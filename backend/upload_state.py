"""
Shared upload state (progress, phase, geometry flag, and error) backed by Redis,
keyed by upload_id.

Gunicorn runs multiple worker processes, so module-level globals are
per-process: the worker handling an upload writes its own copy of the
progress/error state while the frontend's polling requests land on other
workers and read stale values. Redis gives all workers one shared view.

State is keyed by the upload_id generated in route_setFilesToDB and returned
to the client, so concurrent uploads (multiple users/tabs) don't clobber each
other's progress. The client polls GET /api/uploadStatus?id=<upload_id>.

Falls back to process-local state when Redis is unreachable (e.g. local
development with the single-process Flask dev server and no Redis running).

Configuration:
  REDIS_URL — connection URL (default: redis://localhost:6379/0)
"""

import os
import time
import threading

import redis

REDIS_URL = os.getenv("REDIS_URL", "redis://localhost:6379/0")

# Redis keys — upload_id is a UUID, so the per-upload keys cannot collide
# with the file-lock namespace below.
_FILE_LOCK_PREFIX = "icv:upload:processing:"
_REDIS_RETRY_SECONDS = 30.0


def _progress_key(upload_id: str) -> str:
    """Return the Redis key for an upload's overall percentage.

    Args:
        upload_id: Upload UUID returned when the file batch was accepted.
    """
    return f"icv:upload:{upload_id}:progress"


def _error_key(upload_id: str) -> str:
    """Return the Redis key for an upload's error message.

    Args:
        upload_id: Upload UUID returned when the file batch was accepted.
    """
    return f"icv:upload:{upload_id}:error"


def _phase_key(upload_id: str) -> str:
    """Return the Redis key for an upload's processing phase.

    Args:
        upload_id: Upload UUID returned when the file batch was accepted.
    """
    return f"icv:upload:{upload_id}:phase"


def _has_geometry_key(upload_id: str) -> str:
    """Return the Redis key for the geometry-presence flag.

    Args:
        upload_id: Upload UUID returned when the file batch was accepted.
    """
    return f"icv:upload:{upload_id}:has_geometry"


def _db_progress_key(upload_id: str) -> str:
    """Return the Redis key for database-ingestion progress.

    Args:
        upload_id: Upload UUID returned when the file batch was accepted.
    """
    return f"icv:upload:{upload_id}:db_progress"


def _country_progress_key(upload_id: str) -> str:
    """Return the Redis key for country-assignment progress.

    Args:
        upload_id: Upload UUID returned when the file batch was accepted.
    """
    return f"icv:upload:{upload_id}:country_progress"


# Progress/error state is transient — expire keys so stale values never
# survive long past an upload.
_STATE_TTL_SECONDS = 24 * 3600

# Per-file processing lock TTL: safety net so a worker that dies without
# releasing the lock cannot block re-uploads of that file forever.
_FILE_LOCK_TTL_SECONDS = 30 * 60

# Returned for ids whose keys are missing (e.g. evicted under memory
# pressure). 1.0 means "in progress": the next set_progress() write recreates
# the key, so a benign default self-heals; reporting an error here would
# abort a healthy upload on the client.
_DEFAULT_PROGRESS = 1.0
_DEFAULT_PHASE = "db"
NO_ERROR = "false"


class _UploadState:
    """Thread-safe accessor for the shared per-upload progress/error state."""

    def __init__(self):
        """Initialize lazy Redis access and the process-local fallback maps."""
        self._client: redis.Redis | None = None
        self._client_lock = threading.Lock()
        self._warned = False
        self._redis_down_until: float = 0.0

        # Process-local fallback (only used when Redis is unreachable)
        self._local_lock = threading.Lock()
        self._local_progress: dict[str, float] = {}
        self._local_errors: dict[str, str] = {}
        self._local_phases: dict[str, str] = {}
        self._local_has_geometry: dict[str, bool] = {}
        self._local_db_progress: dict[str, float] = {}
        self._local_country_progress: dict[str, float] = {}
        self._local_file_locks: set[str] = set()

    # ------------------------------------------------------------------
    # Redis client (lazy, created per worker process after fork)
    # ------------------------------------------------------------------

    def _redis(self) -> redis.Redis:
        """Create a Redis client lazily for the current worker."""
        if self._client is None:
            with self._client_lock:
                if self._client is None:
                    self._client = redis.Redis.from_url(
                        REDIS_URL,
                        decode_responses=True,
                        socket_connect_timeout=1.0,
                        socket_timeout=2.0,
                        health_check_interval=30,
                    )
        return self._client

    def _redis_failed(self, err: Exception) -> None:
        """Warn once and switch to local state during a Redis retry interval.

        Args:
            err: Exception raised by the failed Redis operation.
        """
        if not self._warned:
            self._warned = True
            print(
                f"WARNING: Redis unavailable ({err}) — falling back to "
                "process-local upload state. Progress/error polling is NOT "
                "reliable with multiple Gunicorn workers in this mode."
            )
        self._redis_down_until = time.monotonic() + _REDIS_RETRY_SECONDS

    # ------------------------------------------------------------------
    # Per-upload progress/error state
    # ------------------------------------------------------------------

    def start(self, upload_id: str) -> None:
        """Initialize state for a new upload (progress=1, no error).

        Called by the upload route BEFORE it returns the upload_id to the
        client, so the keys always exist by the time polling starts.

        Args:
            upload_id: Upload UUID returned when the file batch was accepted.
        """
        if time.monotonic() < self._redis_down_until:
            with self._local_lock:
                self._local_progress[upload_id] = _DEFAULT_PROGRESS
                self._local_errors[upload_id] = NO_ERROR
                self._local_phases[upload_id] = _DEFAULT_PHASE
                self._local_has_geometry[upload_id] = False
                self._local_db_progress[upload_id] = 0.0
                self._local_country_progress[upload_id] = 0.0
            return
        try:
            pipe = self._redis().pipeline()
            pipe.set(_progress_key(upload_id), _DEFAULT_PROGRESS, ex=_STATE_TTL_SECONDS)
            pipe.set(_error_key(upload_id), NO_ERROR, ex=_STATE_TTL_SECONDS)
            pipe.set(_phase_key(upload_id), _DEFAULT_PHASE, ex=_STATE_TTL_SECONDS)
            pipe.set(_has_geometry_key(upload_id), "false", ex=_STATE_TTL_SECONDS)
            pipe.set(_db_progress_key(upload_id), 0.0, ex=_STATE_TTL_SECONDS)
            pipe.set(_country_progress_key(upload_id), 0.0, ex=_STATE_TTL_SECONDS)
            pipe.execute()
        except (redis.RedisError, OSError) as e:
            self._redis_failed(e)
            with self._local_lock:
                self._local_progress[upload_id] = _DEFAULT_PROGRESS
                self._local_errors[upload_id] = NO_ERROR
                self._local_phases[upload_id] = _DEFAULT_PHASE
                self._local_has_geometry[upload_id] = False
                self._local_db_progress[upload_id] = 0.0
                self._local_country_progress[upload_id] = 0.0

    def set_progress(self, upload_id: str, progress: float) -> None:
        """Store the overall upload percentage in Redis or local fallback.

        Args:
            upload_id: Upload UUID returned when the file batch was accepted.
            progress: Completion percentage reported to upload-status clients.
        """
        if time.monotonic() < self._redis_down_until:
            with self._local_lock:
                self._local_progress[upload_id] = float(progress)
            return
        try:
            self._redis().set(
                _progress_key(upload_id), float(progress), ex=_STATE_TTL_SECONDS
            )
        except (redis.RedisError, OSError) as e:
            self._redis_failed(e)
            with self._local_lock:
                self._local_progress[upload_id] = float(progress)

    def set_error(self, upload_id: str, message: str) -> None:
        """Store the upload error shown by status polling.

        Args:
            upload_id: Upload UUID returned when the file batch was accepted.
            message: Human-readable processing or error message.
        """
        if time.monotonic() < self._redis_down_until:
            with self._local_lock:
                self._local_errors[upload_id] = message
            return
        try:
            self._redis().set(_error_key(upload_id), message, ex=_STATE_TTL_SECONDS)
        except (redis.RedisError, OSError) as e:
            self._redis_failed(e)
            with self._local_lock:
                self._local_errors[upload_id] = message

    def set_phase(self, upload_id: str, phase: str) -> None:
        """Store the active upload phase, such as ``db`` or ``country``.

        Args:
            upload_id: Upload UUID returned when the file batch was accepted.
            phase: Active upload stage, such as ``db`` or ``country``.
        """
        if time.monotonic() < self._redis_down_until:
            with self._local_lock:
                self._local_phases[upload_id] = phase
            return
        try:
            self._redis().set(_phase_key(upload_id), phase, ex=_STATE_TTL_SECONDS)
        except (redis.RedisError, OSError) as e:
            self._redis_failed(e)
            with self._local_lock:
                self._local_phases[upload_id] = phase

    def set_has_geometry(self, upload_id: str, has_geometry: bool) -> None:
        """Record whether the uploaded table has a geometry column.

        Args:
            upload_id: Upload UUID returned when the file batch was accepted.
            has_geometry: Whether the uploaded relation includes a geometry column.
        """
        if time.monotonic() < self._redis_down_until:
            with self._local_lock:
                self._local_has_geometry[upload_id] = has_geometry
            return
        try:
            self._redis().set(
                _has_geometry_key(upload_id),
                "true" if has_geometry else "false",
                ex=_STATE_TTL_SECONDS,
            )
        except (redis.RedisError, OSError) as e:
            self._redis_failed(e)
            with self._local_lock:
                self._local_has_geometry[upload_id] = has_geometry

    def set_db_progress(self, upload_id: str, progress: float) -> None:
        """Store database-ingestion progress as a percentage.

        Args:
            upload_id: Upload UUID returned when the file batch was accepted.
            progress: Completion percentage reported to upload-status clients.
        """
        if time.monotonic() < self._redis_down_until:
            with self._local_lock:
                self._local_db_progress[upload_id] = float(progress)
            return
        try:
            self._redis().set(
                _db_progress_key(upload_id), float(progress), ex=_STATE_TTL_SECONDS
            )
        except (redis.RedisError, OSError) as e:
            self._redis_failed(e)
            with self._local_lock:
                self._local_db_progress[upload_id] = float(progress)

    def set_db_ingestion_progress(
        self, upload_id: str, overall_progress: float, db_progress: float
    ) -> None:
        """Update overall and DB progress in one Redis round-trip.

        Args:
            upload_id: Upload UUID returned when the file batch was accepted.
            overall_progress: Overall upload completion percentage.
            db_progress: Database ingestion completion percentage.
        """
        if time.monotonic() < self._redis_down_until:
            with self._local_lock:
                self._local_progress[upload_id] = float(overall_progress)
                self._local_db_progress[upload_id] = float(db_progress)
            return
        try:
            pipe = self._redis().pipeline()
            pipe.set(
                _progress_key(upload_id),
                float(overall_progress),
                ex=_STATE_TTL_SECONDS,
            )
            pipe.set(
                _db_progress_key(upload_id),
                float(db_progress),
                ex=_STATE_TTL_SECONDS,
            )
            pipe.execute()
        except (redis.RedisError, OSError) as e:
            self._redis_failed(e)
            with self._local_lock:
                self._local_progress[upload_id] = float(overall_progress)
                self._local_db_progress[upload_id] = float(db_progress)

    def set_country_progress(self, upload_id: str, progress: float) -> None:
        """Store country-assignment progress as a percentage.

        Args:
            upload_id: Upload UUID returned when the file batch was accepted.
            progress: Completion percentage reported to upload-status clients.
        """
        if time.monotonic() < self._redis_down_until:
            with self._local_lock:
                self._local_country_progress[upload_id] = float(progress)
            return
        try:
            self._redis().set(
                _country_progress_key(upload_id), float(progress), ex=_STATE_TTL_SECONDS
            )
        except (redis.RedisError, OSError) as e:
            self._redis_failed(e)
            with self._local_lock:
                self._local_country_progress[upload_id] = float(progress)

    def get_status(self, upload_id: str) -> dict:
        """Return the polling payload for one upload ID.

        The payload contains ``progress``, ``error``, ``phase``,
        ``has_geometry``, ``db_progress``, and ``country_progress``. Missing
        or expired keys use in-progress defaults; this method does not verify
        that an upload ID was ever issued. Redis failures use process-local
        state, which other workers cannot observe.

        Args:
            upload_id: Upload UUID returned when the file batch was accepted.
        """
        if time.monotonic() < self._redis_down_until:
            with self._local_lock:
                return {
                    "progress": self._local_progress.get(upload_id, _DEFAULT_PROGRESS),
                    "error": self._local_errors.get(upload_id, NO_ERROR),
                    "phase": self._local_phases.get(upload_id, _DEFAULT_PHASE),
                    "has_geometry": self._local_has_geometry.get(upload_id, False),
                    "db_progress": self._local_db_progress.get(upload_id, 0.0),
                    "country_progress": self._local_country_progress.get(upload_id, 0.0),
                }
        try:
            (
                progress_raw,
                error_raw,
                phase_raw,
                has_geometry_raw,
                db_progress_raw,
                country_progress_raw,
            ) = self._redis().mget(
                _progress_key(upload_id),
                _error_key(upload_id),
                _phase_key(upload_id),
                _has_geometry_key(upload_id),
                _db_progress_key(upload_id),
                _country_progress_key(upload_id),
            )
            return {
                "progress": float(progress_raw) if progress_raw is not None else _DEFAULT_PROGRESS,
                "error": error_raw if error_raw is not None else NO_ERROR,
                "phase": phase_raw if phase_raw is not None else _DEFAULT_PHASE,
                "has_geometry": has_geometry_raw == "true",
                "db_progress": float(db_progress_raw) if db_progress_raw is not None else 0.0,
                "country_progress": float(country_progress_raw) if country_progress_raw is not None else 0.0,
            }
        except (redis.RedisError, OSError, ValueError) as e:
            self._redis_failed(e)
            with self._local_lock:
                return {
                    "progress": self._local_progress.get(upload_id, _DEFAULT_PROGRESS),
                    "error": self._local_errors.get(upload_id, NO_ERROR),
                    "phase": self._local_phases.get(upload_id, _DEFAULT_PHASE),
                    "has_geometry": self._local_has_geometry.get(upload_id, False),
                    "db_progress": self._local_db_progress.get(upload_id, 0.0),
                    "country_progress": self._local_country_progress.get(upload_id, 0.0),
                }

    # ------------------------------------------------------------------
    # Per-file processing lock (prevents two workers processing the same
    # file concurrently — the old in-memory set only guarded one process)
    # ------------------------------------------------------------------

    def try_acquire_file_lock(self, file_name: str) -> bool:
        """Acquire the shared, expiring processing lock for a file basename.

        Return ``False`` when another worker holds it. With Redis unavailable,
        the fallback guards only this worker process.

        Args:
            file_name: Basename used as the per-file processing-lock key.
        """
        if time.monotonic() < self._redis_down_until:
            with self._local_lock:
                if file_name in self._local_file_locks:
                    return False
                self._local_file_locks.add(file_name)
                return True
        try:
            return bool(
                self._redis().set(
                    _FILE_LOCK_PREFIX + file_name,
                    "1",
                    nx=True,
                    ex=_FILE_LOCK_TTL_SECONDS,
                )
            )
        except (redis.RedisError, OSError) as e:
            self._redis_failed(e)
            with self._local_lock:
                if file_name in self._local_file_locks:
                    return False
                self._local_file_locks.add(file_name)
                return True

    def release_file_lock(self, file_name: str) -> None:
        """Release a per-filename processing lock in Redis and local fallback.

        Args:
            file_name: Basename used as the per-file processing-lock key.
        """
        if time.monotonic() < self._redis_down_until:
            with self._local_lock:
                self._local_file_locks.discard(file_name)
            return
        try:
            self._redis().delete(_FILE_LOCK_PREFIX + file_name)
        except (redis.RedisError, OSError) as e:
            self._redis_failed(e)
        with self._local_lock:
            self._local_file_locks.discard(file_name)


# ---------------------------------------------------------------------------
# Module-level singleton — import this in route handlers
# ---------------------------------------------------------------------------

upload_state = _UploadState()
