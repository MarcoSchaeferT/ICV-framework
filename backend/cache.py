"""
In-memory response cache for database queries, with cross-worker
invalidation via Redis epoch counters.

Cached values stay in each Gunicorn worker's memory — they can be hundreds
of MB, far too big for the small Redis instance. Only INVALIDATION is
coordinated through Redis:

  - every entry is tagged at write time with the current epoch of its
    scopes (relation names it depends on)
  - invalidate(scope) bumps the scope's epoch counter in Redis (visible to
    ALL workers) and evicts matching local entries immediately
  - get() compares the entry's stored epochs against Redis (one MGET per
    hit); a mismatch means another worker invalidated the scope, so the
    local entry is evicted and the caller re-fetches from the DB

If Redis is unreachable the cache fails open: entries are stored and served
without epoch checks (per-worker behavior, as before Redis existed), and a
circuit breaker skips Redis for a while so requests don't pay the
connection timeout. Epoch keys evicted by Redis (allkeys-lru) read as 0,
which at worst causes a spurious cache miss — never stale data.

Limits (whichever is hit first triggers LRU eviction):
  - Max entries : CACHE_MAX_ENTRIES (default 256)
  - Max size    : CACHE_TOTAL_MB / Gunicorn workers (default 512 MB total)
  - TTL         : 24 hours

Thread-safe via a threading.Lock.
"""

import sys
import os
import time
import threading
import multiprocessing
from collections import OrderedDict
from typing import Any, Iterable, Optional

import redis

# Same Redis instance that backs the shared upload progress/error state
from backend.upload_state import REDIS_URL

_EPOCH_KEY_PREFIX = "icv:cache:epoch:"
# Implicit scope attached to every entry so clear() can flush all workers
_GLOBAL_SCOPE = "__all__"
# How long to skip Redis after a failure before probing again
_REDIS_RETRY_SECONDS = 30.0


def _epoch_key(scope: str) -> str:
    """Return the Redis invalidation-counter key for a cache scope.

    Args:
        scope: Relation or logical scope whose cache entries are invalidated together.
    """
    return _EPOCH_KEY_PREFIX + scope


# ---------------------------------------------------------------------------
# Deep-size helper – recursively estimates the memory footprint of an object
# ---------------------------------------------------------------------------

def _deep_getsizeof(obj: Any, _seen: Optional[set] = None) -> int:
    """Recursively approximate the memory size of *obj* in bytes.

    Args:
        obj: Python object whose recursive memory size is estimated.
        _seen: Object IDs already counted, preventing recursive double counting.
    """
    if _seen is None:
        _seen = set()

    obj_id = id(obj)
    if obj_id in _seen:
        return 0
    _seen.add(obj_id)

    size = sys.getsizeof(obj)

    if isinstance(obj, dict):
        size += sum(_deep_getsizeof(k, _seen) + _deep_getsizeof(v, _seen) for k, v in obj.items())
    elif isinstance(obj, (list, tuple, set, frozenset)):
        size += sum(_deep_getsizeof(item, _seen) for item in obj)
    elif hasattr(obj, '__dict__'):
        size += _deep_getsizeof(vars(obj), _seen)

    return size


# ---------------------------------------------------------------------------
# Cache configuration defaults from environment variables
# ---------------------------------------------------------------------------

def _configured_worker_count() -> int:
    """Read a positive worker count or use the bounded Gunicorn default."""
    configured = os.getenv("GUNICORN_WORKERS", "").strip()
    if configured.isdigit() and int(configured) > 0:
        return int(configured)
    return min(2 * multiprocessing.cpu_count() + 1, 4)


_legacy_max_gb = os.getenv("CACHE_MAX_GB")
DEFAULT_CACHE_TOTAL_MB = float(os.getenv("CACHE_TOTAL_MB", "512"))
DEFAULT_CACHE_MAX_BYTES = (
    int(float(_legacy_max_gb) * 1024 ** 3)
    if _legacy_max_gb
    else int(DEFAULT_CACHE_TOTAL_MB * 1024 ** 2 / _configured_worker_count())
)
DEFAULT_CACHE_MAX_ENTRIES = int(os.getenv("CACHE_MAX_ENTRIES", "256"))


# ---------------------------------------------------------------------------
# Cache entry
# ---------------------------------------------------------------------------

class _CacheEntry:
    """One local response value with TTL, size, scope, and Redis-epoch metadata."""
    __slots__ = ("value", "created_at", "size_bytes", "scopes", "epochs")

    def __init__(
        self,
        value: Any,
        size_bytes: int,
        scopes: tuple,
        epochs: Optional[tuple],
    ):
        """Record the cached value and scope epochs observed at insertion.

        Args:
            value: Value to normalize or serialize for this operation.
            size_bytes: Estimated size of the cached value in bytes.
            scopes: Relation or logical scopes associated with one cached response.
            epochs: Redis invalidation counters captured for the entry's scopes, or ``None`` when unavailable.
        """
        self.value = value
        self.created_at = time.monotonic()
        self.size_bytes = size_bytes
        # Scopes this entry depends on, and their Redis epochs at write
        # time. epochs is None when Redis was unreachable at write time —
        # such entries are served without cross-worker checks (fail open).
        self.scopes = scopes
        self.epochs = epochs


# ---------------------------------------------------------------------------
# ResponseCache
# ---------------------------------------------------------------------------

class ResponseCache:
    """Thread-safe, TTL + LRU + size-bounded response cache with cross-worker invalidation.

    Coordinates cache invalidation across Gunicorn workers through Redis epoch
    counters while keeping serialized response payloads in process-local memory.

    Args:
        max_entries: Maximum number of cached responses per worker
            (defaults to ``DEFAULT_CACHE_MAX_ENTRIES``).
        max_bytes: Maximum total memory in bytes for cached values per worker
            (defaults to ``DEFAULT_CACHE_MAX_BYTES``).
        ttl_seconds: Time-to-live per entry in seconds (default ``86400`` = 24 h).
    """

    def __init__(
        self,
        max_entries: int = DEFAULT_CACHE_MAX_ENTRIES,
        max_bytes: int = DEFAULT_CACHE_MAX_BYTES,
        ttl_seconds: float = 86_400,       # 24 hours
    ):
        """Initialize the process-local store and lazy Redis invalidation client.

        Args:
            max_entries: Maximum number of responses stored per worker.
            max_bytes: Maximum cached payload size in bytes per worker.
            ttl_seconds: Time-to-live of each cache entry in seconds.
        """
        self._max_entries = max_entries
        self._max_bytes = max_bytes
        self._ttl = ttl_seconds
        self._lock = threading.Lock()

        # OrderedDict keeps insertion / access order → LRU eviction is O(1)
        self._store: OrderedDict[str, _CacheEntry] = OrderedDict()
        self._current_bytes: int = 0

        # Redis client for epoch counters (lazy, created per worker process
        # after fork — same pattern as backend/upload_state.py)
        self._redis_client: Optional[redis.Redis] = None
        self._redis_client_lock = threading.Lock()
        self._redis_down_until: float = 0.0
        self._warned = False

        # Stats
        self._hits: int = 0
        self._misses: int = 0
        self._epoch_evictions: int = 0

    # ------------------------------------------------------------------
    # Redis epoch helpers
    # ------------------------------------------------------------------

    def _redis(self) -> redis.Redis:
        """Create the Redis client lazily in the current worker process."""
        if self._redis_client is None:
            with self._redis_client_lock:
                if self._redis_client is None:
                    self._redis_client = redis.Redis.from_url(
                        REDIS_URL,
                        decode_responses=True,
                        socket_connect_timeout=1.0,
                        socket_timeout=2.0,
                        health_check_interval=30,
                    )
        return self._redis_client

    def _redis_failed(self, err: Exception) -> None:
        """Pause cross-worker invalidation checks after a Redis failure.

        Args:
            err: Exception raised by the failed Redis operation.
        """
        if not self._warned:
            self._warned = True
            print(
                f"WARNING: Redis unavailable ({err}) — response cache falls "
                "back to per-worker invalidation only. Other workers may "
                "serve stale entries until their TTL expires."
            )
        self._redis_down_until = time.monotonic() + _REDIS_RETRY_SECONDS

    @staticmethod
    def _initial_epoch_seed() -> int:
        """Return a positive millisecond epoch seed for newly initialized Redis scope keys."""
        return max(1, int(time.time() * 1000))

    def _current_epochs(
        self,
        scopes: tuple,
        *,
        initialize_missing: bool = False,
    ) -> Optional[tuple]:
        """Fetch the current epoch for each scope.

        When ``initialize_missing`` is ``True`` (used during ``set()``), any
        absent scope key in Redis is atomically initialized via ``SETNX`` to a
        positive millisecond timestamp seed and read back so every stored epoch
        is ``>= 1``. When ``initialize_missing`` is ``False`` (used during
        ``get()``), absent or LRU-evicted keys map to ``0``, which mismatches
        any stored positive epoch and forces a safe cache miss.

        Returns ``None`` when Redis is unreachable (fail open). Never called
        while holding ``self._lock``, so a slow Redis cannot serialize all
        handler threads.

        Args:
            scopes: Relation or logical scopes associated with one cached response.
            initialize_missing: Initialize missing Redis scope keys with ``SETNX`` when ``True``.
        """
        if time.monotonic() < self._redis_down_until:
            return None
        try:
            client = self._redis()
            keys = [_epoch_key(s) for s in scopes]
            values = client.mget(keys)
            if initialize_missing and any(v is None for v in values):
                seed = self._initial_epoch_seed()
                pipe = client.pipeline(transaction=False)
                missing_indices: list[int] = []
                for idx, val in enumerate(values):
                    if val is None:
                        missing_indices.append(idx)
                        pipe.setnx(keys[idx], seed)
                        pipe.get(keys[idx])
                pipe_results = pipe.execute()
                resolved = list(values)
                for offset, idx in enumerate(missing_indices):
                    fetched = pipe_results[offset * 2 + 1]
                    resolved[idx] = fetched if fetched is not None else seed
                values = resolved
            return tuple(int(v) if v is not None else 0 for v in values)
        except (redis.RedisError, OSError, ValueError) as e:
            self._redis_failed(e)
            return None

    def _bump_epoch(self, scope: str) -> None:
        """Increment a scope's epoch so every worker drops entries tagged with it.

        Initializes missing or evicted keys with a positive timestamp seed first
        so post-eviction increments cannot collide with earlier small integers.

        Args:
            scope: Relation or logical scope whose cache entries are invalidated together.
        """
        if time.monotonic() < self._redis_down_until:
            return
        try:
            key = _epoch_key(scope)
            pipe = self._redis().pipeline(transaction=False)
            pipe.setnx(key, self._initial_epoch_seed())
            pipe.incr(key)
            pipe.execute()
        except (redis.RedisError, OSError) as e:
            self._redis_failed(e)

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def get(self, key: str) -> Optional[Any]:
        """Return a live local value, or ``None`` on miss or expiry.

        A Redis epoch mismatch also misses after another worker invalidates
        the entry's relation scope. When Redis is unavailable, the local value
        is served without a cross-worker epoch check.

        Args:
            key: Deterministic cache key built by ``make_cache_key``.

        Returns:
            Cached response value if present and valid, otherwise ``None``.
        """
        with self._lock:
            entry = self._store.get(key)
            if entry is None:
                self._misses += 1
                return None
            # Check TTL
            if (time.monotonic() - entry.created_at) > self._ttl:
                self._evict(key)
                self._misses += 1
                return None
            scopes, stored_epochs, value = entry.scopes, entry.epochs, entry.value

        # Cross-worker invalidation check (outside the lock — Redis I/O)
        if stored_epochs is not None:
            current = self._current_epochs(scopes)
            if current is not None and current != stored_epochs:
                with self._lock:
                    self._evict(key)
                    self._epoch_evictions += 1
                    self._misses += 1
                return None

        with self._lock:
            # Move to end (most-recently used) — entry may have been
            # evicted concurrently, hence the membership check
            if key in self._store:
                self._store.move_to_end(key)
            self._hits += 1
        return value

    def set(
        self,
        key: str,
        value: Any,
        scopes: Iterable[str] = (),
        size_bytes: Optional[int] = None,
    ) -> None:
        """Store ``value`` under ``key``, evicting stale or LRU entries as needed.

        Args:
            key: Deterministic cache key built by ``make_cache_key``.
            value: Response object or serialized payload to cache locally.
            scopes: Relation names the value depends on; invalidating any of
                them from any worker marks this entry stale.
            size_bytes: Optional precalculated byte size so callers that already
                serialized a response avoid the recursive object-graph walk.
        """
        entry_scopes = (_GLOBAL_SCOPE, *scopes)
        epochs = self._current_epochs(entry_scopes, initialize_missing=True)
        size = max(0, int(size_bytes)) if size_bytes is not None else _deep_getsizeof(value)
        with self._lock:
            # If key already cached, evict old entry first
            if key in self._store:
                self._evict(key)

            # Evict expired entries first
            self._evict_expired()

            # Evict LRU entries until both limits are satisfied
            while (
                self._store
                and (
                    len(self._store) >= self._max_entries
                    or self._current_bytes + size > self._max_bytes
                )
            ):
                self._evict_lru()

            # If a single entry is bigger than max_bytes, don't cache it
            if size > self._max_bytes:
                return

            entry = _CacheEntry(value, size, entry_scopes, epochs)
            self._store[key] = entry
            self._current_bytes += size

    def invalidate(self, scope: str) -> int:
        """Invalidate a relation scope locally and across Redis-connected workers.

        Bumps the scope's Redis epoch (other workers drop their entries
        lazily on next access) and evicts every local entry whose key
        contains ``scope`` or whose scope tag matches. Without Redis,
        invalidation remains local to this worker.

        Args:
            scope: Database relation name or logical scope identifier.

        Returns:
            Number of entries evicted from the current worker's local store.
        """
        self._bump_epoch(scope)
        with self._lock:
            # Match by scope tag OR key substring (substring keeps the old
            # behavior for entries whose keys embed the relation name)
            keys_to_remove = [
                k for k, e in self._store.items()
                if scope in e.scopes or scope in k
            ]
            for k in keys_to_remove:
                self._evict(k)
            return len(keys_to_remove)

    def clear(self) -> None:
        """Flush the entire cache — in every worker, via the global epoch."""
        self._bump_epoch(_GLOBAL_SCOPE)
        with self._lock:
            self._store.clear()
            self._current_bytes = 0

    def stats(self) -> dict:
        """Return cache statistics."""
        with self._lock:
            return {
                "hits": self._hits,
                "misses": self._misses,
                "hit_rate": (
                    round(self._hits / (self._hits + self._misses), 3)
                    if (self._hits + self._misses) > 0
                    else 0
                ),
                "entries": len(self._store),
                "max_entries": self._max_entries,
                "size_bytes": self._current_bytes,
                "size_mb": round(self._current_bytes / (1024 ** 2), 2),
                "max_size_gb": round(self._max_bytes / (1024 ** 3), 2),
                "max_size_mb": round(self._max_bytes / (1024 ** 2), 2),
                "configured_total_mb": DEFAULT_CACHE_TOTAL_MB,
                "ttl_seconds": self._ttl,
                "epoch_evictions": self._epoch_evictions,
            }

    # ------------------------------------------------------------------
    # Internal helpers (must be called while holding self._lock)
    # ------------------------------------------------------------------

    def _evict(self, key: str) -> None:
        """Remove one local entry and subtract its estimated byte size.

        Args:
            key: Deterministic key identifying one cached response.
        """
        entry = self._store.pop(key, None)
        if entry is not None:
            self._current_bytes -= entry.size_bytes

    def _evict_lru(self) -> None:
        """Remove the least-recently-used entry."""
        if self._store:
            _key, entry = self._store.popitem(last=False)
            self._current_bytes -= entry.size_bytes

    def _evict_expired(self) -> None:
        """Remove all entries that have exceeded their TTL."""
        now = time.monotonic()
        expired = [
            k for k, e in self._store.items()
            if (now - e.created_at) > self._ttl
        ]
        for k in expired:
            self._evict(k)


# ---------------------------------------------------------------------------
# Module-level singleton  — import this in route handlers
# ---------------------------------------------------------------------------

response_cache = ResponseCache()


def make_cache_key(*args: Any) -> str:
    """Build a deterministic pipe-delimited cache key from positional arguments.

    Args:
        *args: Components of the cache key (endpoint name, relation, filters).

    Returns:
        Pipe-delimited string representation of ``args``.

    Example:
        ```python
        key = make_cache_key(
            "getDataFromDB",
            "world_mosquitos_2014_2025_gdf_mosquito_amount",
            "mosquito_amount",
        )
        ```
    """
    return "|".join(str(a) for a in args)
