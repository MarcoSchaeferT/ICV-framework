"""HTTP routes for uploading, listing, and fetching PDB structures and score matrices."""

import asyncio
import os
import shutil
import time
import uuid
from pathlib import Path
from threading import Lock, Thread

from flasgger import swag_from
from flask import Blueprint, Response, jsonify, request

from backend.cache import response_cache
from backend.routes.setFilesToDB.db_utils import (
    db_error_response,
    get_db_connection,
)
from backend.upload_request import UPLOAD_DIR_ENV_KEY
from backend.upload_state import upload_state

from .pdb_parser import (
    ALLOWED_CSV_EXTENSIONS,
    iter_pdb_entries,
    iter_score_matrix_entries,
    list_pdb_filenames,
)
from .pdb_storage import (
    PDB_TABLE_NAME,
    ensure_pdb_table_exists,
    fetch_pdb_column,
    find_existing_pdb_filenames,
    inspect_score_matrix_targets,
    list_pdb_metadata,
    populate_pdb_column_metadata,
    update_pdb_score_matrix,
    upsert_pdb_content,
)

route_pdb = Blueprint("pdb", __name__)

_bg_loop: asyncio.AbstractEventLoop | None = None
_bg_loop_pid: int | None = None
_bg_loop_lock = Lock()


def _get_bg_loop() -> asyncio.AbstractEventLoop:
    """Return a running background event loop owned by the current worker.

    Gunicorn preloads modules before forking, so a PID change discards an
    inherited loop and starts a new daemon thread in the child process.
    """
    global _bg_loop, _bg_loop_pid
    with _bg_loop_lock:
        if _bg_loop is None or _bg_loop_pid != os.getpid():
            _bg_loop = asyncio.new_event_loop()
            Thread(target=_bg_loop.run_forever, daemon=True).start()
            _bg_loop_pid = os.getpid()
        return _bg_loop


class _UploadRequestError(Exception):
    def __init__(self, message: str, status_code: int) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def _finalize_uploaded_files(upload_dir: Path) -> list[Path]:
    """Flush streamed multipart files in ``upload_dir`` or raise ``_UploadRequestError``.

    Args:
        upload_dir: Request-scoped temporary directory receiving the streamed upload files.
    """
    if "files" not in request.files:
        raise _UploadRequestError("No files part in the request", 400)
    files = request.files.getlist("files")
    if not files:
        raise _UploadRequestError("No selected files", 400)

    saved_files: list[Path] = []
    resolved_dir = upload_dir.resolve()
    for file in files:
        if not file.filename:
            continue
        try:
            stream_name = getattr(file.stream, "name", None)
            if not isinstance(stream_name, (str, os.PathLike)):
                raise ValueError("Upload stream has no filesystem destination")
            file_path = Path(stream_name).resolve()
            if file_path.parent != resolved_dir:
                raise ValueError("Upload stream is outside its work directory")
            file.stream.flush()
            file.close()
            saved_files.append(file_path)
        except Exception as exc:
            raise _UploadRequestError(f"Error finalizing file: {exc}", 500) from exc

    if not saved_files:
        raise _UploadRequestError("No files were saved", 400)
    return saved_files


def _prepare_upload_batch() -> tuple[str, Path, list[Path]]:
    from backend.index import dataPaths

    upload_id = str(uuid.uuid4())
    upload_dir = Path(dataPaths.data_sets_save_location) / upload_id
    os.makedirs(upload_dir, exist_ok=True)
    request.environ[UPLOAD_DIR_ENV_KEY] = str(upload_dir)
    try:
        return upload_id, upload_dir, _finalize_uploaded_files(upload_dir)
    except Exception:
        shutil.rmtree(upload_dir, ignore_errors=True)
        raise


def _schedule_pdb_upload_task(
    upload_id: str,
    upload_dir: Path,
    ingest_fn,
    *,
    populate_metadata: bool = False,
) -> None:
    upload_state.start(upload_id)
    upload_state.set_phase(upload_id, "db")
    upload_state.set_has_geometry(upload_id, False)
    upload_state.set_db_progress(upload_id, 0.0)

    async def process_batch() -> None:
        try:
            try:
                await asyncio.to_thread(ingest_fn)
            except Exception as exc:
                upload_state.set_error(upload_id, str(exc))
                return
            try:
                response_cache.invalidate(PDB_TABLE_NAME)
            except Exception as exc:
                print(f"WARNING: Cache invalidation failed for '{PDB_TABLE_NAME}': {exc}")
            if populate_metadata:
                await asyncio.to_thread(populate_pdb_column_metadata, replace_existing=True)
            upload_state.set_db_progress(upload_id, 100.0)
            upload_state.set_progress(upload_id, 100.0)
            upload_state.set_phase(upload_id, "complete")
        finally:
            shutil.rmtree(upload_dir, ignore_errors=True)

    asyncio.run_coroutine_threadsafe(process_batch(), _get_bg_loop())


@swag_from("../../API_docs/upload_pdb_files.yml")
@route_pdb.route("/upload", methods=["POST"])
async def upload_pdb_files():
    """Stream multipart PDB files and schedule their PostgreSQL ingestion."""
    try:
        upload_id, upload_dir, saved_files = _prepare_upload_batch()
    except _UploadRequestError as exc:
        return jsonify({"error": exc.message}), exc.status_code

    candidate_filenames: list[str] = []
    existing_files: list[str] = []
    try:
        candidate_filenames = list_pdb_filenames(saved_files)
        existing_files = find_existing_pdb_filenames(candidate_filenames)
    except Exception as exc:
        print(f"Error checking PDB entry existence: {exc}")

    total = max(1, len(candidate_filenames))

    def _ingest_saved_files() -> None:
        ensure_pdb_table_exists()
        last_progress_at = 0.0
        with get_db_connection() as conn:
            for idx, (entry_name, entry_content, byte_size) in enumerate(
                iter_pdb_entries(saved_files), start=1
            ):
                upsert_pdb_content(
                    entry_name,
                    entry_content,
                    conn=conn,
                    commit=False,
                    file_size=byte_size,
                )
                pct = min(99.0, (idx / total) * 100.0)
                now = time.monotonic()
                if now - last_progress_at >= 0.25 or idx == total:
                    upload_state.set_db_ingestion_progress(upload_id, pct, pct)
                    last_progress_at = now
            conn.commit()

    _schedule_pdb_upload_task(upload_id, upload_dir, _ingest_saved_files, populate_metadata=True)
    return jsonify({
        "SUCCESS": "PDB upload started",
        "upload_id": upload_id,
        "file_paths": [str(f) for f in saved_files],
        "entry_exists": bool(existing_files),
        "existing_files": existing_files,
    }), 200


@swag_from("../../API_docs/upload_pdb_score_matrices.yml")
@route_pdb.route("/score-matrices/upload", methods=["POST"])
async def upload_pdb_score_matrices():
    """Schedule CSV score-matrix uploads for existing PDB structures.

    Reads multipart CSV or flat ZIP uploads, matches CSV filename stems to
    stored structures, and schedules validation and storage in the background.
    Unmatched direct CSV uploads are rejected; unmatched ZIP members are skipped.

    Returns:
        A JSON response and status code, with the upload ID and matched,
        existing-matrix, and unmatched filenames on success, or an error.
    """
    try:
        upload_id, upload_dir, saved_files = _prepare_upload_batch()
    except _UploadRequestError as exc:
        return jsonify({"error": exc.message}), exc.status_code

    try:
        candidate_filenames = list_pdb_filenames(saved_files, ALLOWED_CSV_EXTENSIONS)
        matched_files, existing_files, unmatched_files = inspect_score_matrix_targets(candidate_filenames)
    except ValueError as exc:
        shutil.rmtree(upload_dir, ignore_errors=True)
        return jsonify({"error": str(exc)}), 400
    except Exception as exc:
        shutil.rmtree(upload_dir, ignore_errors=True)
        return db_error_response(exc, "Failed to check matching PDB structures")

    direct_csvs = {f.name for f in saved_files if f.suffix.lower() == ".csv"}
    unmatched_direct = [name for name in unmatched_files if name in direct_csvs]
    if unmatched_direct:
        shutil.rmtree(upload_dir, ignore_errors=True)
        return jsonify({"error": f"No matching PDB structure found for: {', '.join(unmatched_direct)}", "unmatched_files": unmatched_direct}), 400
    if not matched_files:
        shutil.rmtree(upload_dir, ignore_errors=True)
        return jsonify({"error": "None of the uploaded CSV files match an existing PDB structure.", "unmatched_files": unmatched_files}), 400

    matched_set = set(matched_files)
    total = max(1, len(matched_files))

    def _ingest_matrices() -> None:
        ensure_pdb_table_exists()
        last_progress_at = 0.0
        with get_db_connection() as conn:
            for idx, (entry_name, entry_bytes) in enumerate(
                iter_score_matrix_entries(saved_files, allowed_names=matched_set),
                start=1,
            ):
                update_pdb_score_matrix(entry_name, entry_bytes, conn=conn)
                pct = min(99.0, (idx / total) * 100.0)
                now = time.monotonic()
                if now - last_progress_at >= 0.25 or idx == total:
                    upload_state.set_db_ingestion_progress(upload_id, pct, pct)
                    last_progress_at = now
            conn.commit()

    _schedule_pdb_upload_task(upload_id, upload_dir, _ingest_matrices)
    return jsonify({
        "SUCCESS": "Score matrix upload started",
        "upload_id": upload_id,
        "matched_files": matched_files,
        "existing_files": existing_files,
        "unmatched_files": unmatched_files,
    }), 200


@swag_from("../../API_docs/list_pdb_structures.yml")
@route_pdb.route("", methods=["GET"])
def list_pdb_structures():
    """Return metadata for all stored PDB structures without the raw coordinate text.

    Results are ordered by ``residue_count DESC``. Omitting ``pdb_content``
    keeps list queries lightweight while PostgreSQL stores the coordinate payload
    out-of-line via TOAST.
    """
    try:
        return jsonify(list_pdb_metadata()), 200
    except Exception as exc:
        return db_error_response(exc, "Failed to list PDB structures")


@swag_from("../../API_docs/get_pdb_structure.yml")
@route_pdb.route("/<string:identifier>", methods=["GET"])
def get_pdb_structure(identifier: str):
    """Serve the raw PDB coordinate text for one stored structure.

    ``identifier`` may be the exact ``filename`` (such as ``peptide_01.pdb``)
    or the ``structure_name`` stem (``peptide_01``). The response uses
    ``chemical/x-pdb; charset=utf-8`` so Mol* can load the endpoint URL directly
    as ``structureUrl``.

    Args:
        identifier: Exact ``filename`` or ``structure_name`` stem.
    """
    clean_id = identifier.strip()
    if not clean_id:
        return jsonify({"error": "Missing PDB identifier"}), 400

    try:
        row = fetch_pdb_column(clean_id, "pdb_content")
    except Exception as exc:
        return db_error_response(exc, "Failed to fetch PDB structure")

    if row is None:
        return jsonify({"error": f"PDB structure '{clean_id}' not found"}), 404

    filename, pdb_content = row
    # The database stores bytes, so decode to string for the response
    response = Response(pdb_content, status=200, mimetype="chemical/x-pdb")
    response.headers["Content-Disposition"] = f'inline; filename="{filename}"'
    response.headers["Cache-Control"] = "no-cache"
    return response


@swag_from("../../API_docs/get_pdb_score_matrix.yml")
@route_pdb.route("/<string:identifier>/score-matrix", methods=["GET"])
def get_pdb_score_matrix(identifier: str):
    """Return the stored score matrix for a PDB filename or structure-name stem.

    Args:
        identifier: Exact PDB filename or structure-name stem to look up.

    Returns:
        A JSON response and status code. Successful responses contain the
        filename, a matrix-presence flag, and UTF-8 CSV text or ``None``.
        Empty identifiers and missing structures return errors.
    """
    clean_id = identifier.strip()
    if not clean_id:
        return jsonify({"error": "Missing PDB identifier"}), 400

    try:
        row = fetch_pdb_column(clean_id, "score_matrix")
    except Exception as exc:
        return db_error_response(exc, "Failed to fetch PDB score matrix")

    if row is None:
        return jsonify({"error": f"PDB structure '{clean_id}' not found"}), 404

    filename, matrix_bytes = row
    matrix_text = (
        bytes(matrix_bytes).decode("utf-8-sig", errors="replace")
        if matrix_bytes is not None
        else None
    )
    return jsonify({
        "filename": filename,
        "has_score_matrix": matrix_bytes is not None,
        "score_matrix": matrix_text,
    }), 200
