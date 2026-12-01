"""Accept streamed CSV uploads and schedule their database ingestion."""

from flask import request, jsonify, Blueprint
from pathlib import Path
import os
from flasgger import swag_from
import asyncio
from threading import Thread, Lock
import uuid
import shutil

# custom modules
from .uploadFileToDB import uploadFileToDB
from backend.upload_request import UPLOAD_DIR_ENV_KEY
from backend.upload_state import upload_state

# Blueprint configuration
route_setFilesToDB = Blueprint('setFilesToDB', __name__)

# Background event loop for processing.
# Created lazily PER PROCESS: with Gunicorn's preload_app=True this module is
# imported in the master process, and a thread started at import time does not
# survive the fork into workers — the workers would inherit a loop object that
# no thread is running, so scheduled coroutines would never execute. The PID
# check detects the fork and gives each worker its own running loop.
_bg_loop = None
_bg_loop_pid = None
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
  """Recoverable client/server error raised while validating or finalizing an upload batch."""

  def __init__(self, message: str, status_code: int) -> None:
    """Initialize an upload validation error with an HTTP status code.

    Args:
        message: Human-readable error detail returned in the JSON response.
        status_code: HTTP status code associated with the failure.
    """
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
    if not file or not file.filename:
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
      print(f"Streamed file: {file_path}")
    except Exception as exc:
      raise _UploadRequestError(f"Error finalizing file: {exc}", 500) from exc

  if not saved_files:
    raise _UploadRequestError("No files were saved", 400)
  return saved_files


def _prepare_upload_batch() -> tuple[str, Path, list[Path]]:
  """Create a request-scoped upload directory and finalize streamed multipart files.

  Removes ``upload_dir`` if multipart parsing, client disconnect, or file
  finalization fails before background processing takes ownership.
  """
  from backend.index import dataPaths

  upload_id = str(uuid.uuid4())
  upload_dir = Path(dataPaths.data_sets_save_location) / upload_id
  os.makedirs(upload_dir, exist_ok=True)
  request.environ[UPLOAD_DIR_ENV_KEY] = str(upload_dir)
  print(f"Created upload directory: {upload_dir}")
  try:
    return upload_id, upload_dir, _finalize_uploaded_files(upload_dir)
  except Exception:
    shutil.rmtree(upload_dir, ignore_errors=True)
    raise


#***************#
# *** Route *** #
#***************#
@swag_from('../../API_docs/set_files_to_db.yml')
@route_setFilesToDB.route("", methods=[ "POST"])
async def setFilesToDB():
  """Stream multipart files into an upload-specific work directory.

  ``DirectUploadRequest`` writes file parts to disk while Flask parses the
  request. The route initializes Redis-backed status (or local fallback)
  before returning ``upload_id`` and schedules sequential ingestion in a
  worker-local event loop. The HTTP response means processing started, not
  that the database write succeeded.
  Invalid or unsaved files return an error and remove the work directory.
  The client polls ``/api/uploadStatus?id=<upload_id>`` for completion or a
  background error. The work directory is removed after either outcome.
  """
  if request.method == "POST":
    try:
      upload_id, upload_dir, saved_files = _prepare_upload_batch()
    except _UploadRequestError as exc:
      return jsonify({"error": exc.message}), exc.status_code

    # Start background processing and return immediately
    # Frontend will poll /api/uploadStatus?id=<upload_id> for status
    async def process_files():
      """Ingest the saved files sequentially and always remove the work area.

      The batch reaches 100 percent only after all files succeed. Errors are
      recorded in shared upload state and stop further files in the batch.
      """
      try:
        for file_path in saved_files:
          try:
            print(f"Processing file: {file_path}")
            error = await uploadFileToDB(file_path, upload_id)
            if error:
              detail = error.get("error") if isinstance(error, dict) else str(error)
              upload_state.set_error(upload_id, f"Error processing {file_path}: {detail}")
              print(f"Error processing file: {file_path}: {detail}")
              return
            print(f"Completed file: {file_path}")
          except Exception as e:
            upload_state.set_error(upload_id, f"Error processing file {file_path}: {str(e)}")
            print(f"Exception processing file {file_path}: {e}")
            return
        # Progress 100 means the WHOLE batch is done (per-file inserts cap
        # at 99), so a multi-file upload can't signal completion early.
        upload_state.set_progress(upload_id, 100)
        upload_state.set_phase(upload_id, "complete")
      finally:
        # Clean up the upload directory after processing (success or failure)
        shutil.rmtree(upload_dir, ignore_errors=True)
        print(f"Cleaned up upload directory: {upload_dir}")

    try:
      # Initialize the shared progress/error state for this upload BEFORE
      # returning the upload_id, so the client can poll it immediately.
      upload_state.start(upload_id)
      # Schedule background processing
      asyncio.run_coroutine_threadsafe(process_files(), _get_bg_loop())
    except Exception:
      shutil.rmtree(upload_dir, ignore_errors=True)
      raise
    
    # Return immediately - frontend polls for progress
    # Check if tables exist (based on file names)
    tables_exist = False
    try:
      from backend.routes.setFilesToDB.db_utils import query_raw
      from backend.routes.setFilesToDB.parseCSVdata import sanitize_names
      from psycopg import sql
      for file_path in saved_files:
        table_name = sanitize_names([Path(file_path).stem])[0]
        # Use parameterized query for table existence check
        check_query = sql.SQL("SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_name = %s)")
        result = await query_raw(check_query, (table_name,))
        tables_exist = bool(result[0].get('exists', False)) if result else False
    except Exception as e:
      print(f"Error checking table existence: {e}")
      pass

    
    return (
      jsonify(
      {
        "SUCCESS": "Files upload started",
        "upload_id": upload_id,
        "file_paths": [str(f) for f in saved_files],
        "table_exist": tables_exist
      }
      ),
      200,
    )
