"""Stream CSV rows into PostgreSQL COPY while reporting upload progress."""

import os
from pathlib import Path
import time
from .parseCSVdata import ParsedData, snanitize_date, stream_csv_records
from .createTable import prepare_column_types
from .db_utils import get_db_connection
from psycopg import sql
from backend.upload_staging import require_upload_staging_relation


async def insertData(data: ParsedData, upload_id: str, staging_table: str) -> int | None:
    """Stream CSV rows through PostgreSQL COPY and report database progress.

    The CSV header order and resolved SQL types determine each COPY row.
    Progress uses bytes consumed and stops at 99 percent; the upload route
    sets 100 only after the whole file batch succeeds. On success, return the
    inserted row count and remove this file. On failure, record the error in
    upload state and return ``None``.

    Args:
        data: ParsedData containing the CSV path, destination relation, and resolved SQL types.
        upload_id: Upload UUID returned when the file batch was accepted.
        staging_table: Unpublished relation receiving the COPY rows.
    """
    from backend.upload_state import NO_ERROR, upload_state

    require_upload_staging_relation(staging_table)
    print(f"Starting COPY insert into {staging_table}")

    # Compute inferred types once so value casting matches the schema.
    _, column_sql_types = prepare_column_types(data)

    # Validate file path exists
    if not data.file_path:
        upload_state.set_error(upload_id, "File path is missing from parsed data")
        return

    # Progress is derived from bytes consumed vs. file size — no row-counting
    # pre-pass over the file is needed.
    file_size = data.file_size or data.file_path.stat().st_size or 1

    try:
        # Use a pooled psycopg connection for COPY command (much more efficient than INSERT)
        with get_db_connection() as conn:
            with conn.cursor() as cur:
                # Use psycopg.sql for safe identifiers
                safe_columns = [sql.Identifier(col) for col in data.sanitized_column_names]
                column_identifiers = sql.SQL(', ').join(safe_columns)
                copy_query = sql.SQL("COPY {} ({}) FROM STDIN").format(
                    sql.Identifier(staging_table),
                    column_identifiers
                )

                # The frontend polls once per second. Four combined Redis
                # updates per second keep it smooth without excessive I/O.
                col_specs = list(zip(data.column_names, column_sql_types))
                last_progress_written_at = 0.0
                last_progress_fraction = -1.0
                i = -1
                with cur.copy(copy_query) as copy:
                    for i, (row_values, bytes_read) in enumerate(
                        stream_csv_records(data.file_path, data.column_names)
                    ):
                        # 100 is reserved for completion of the whole upload batch.
                        progress_fraction = min(1.0, bytes_read / file_size)
                        progressVal: float = progress_fraction * 99
                        now = time.monotonic()
                        reached_end_since_last_update = (
                            progress_fraction >= 1.0
                            and last_progress_fraction < 1.0
                        )
                        if (
                            now - last_progress_written_at >= 0.25
                            or reached_end_since_last_update
                        ):
                            upload_state.set_db_ingestion_progress(
                                upload_id,
                                progressVal,
                                progress_fraction * 100,
                            )
                            last_progress_written_at = now
                            last_progress_fraction = progress_fraction

                        row_data = []
                        current_col = ""

                        try:
                            for (col, col_type), value in zip(col_specs, row_values):
                                current_col = col

                                match col_type:
                                    case "float4":
                                        value = float(value) if value != "" else 0.0
                                    case "int4":
                                        value = int(value) if value != "" else 0
                                    case "date":
                                        value = (
                                            snanitize_date(value)
                                            if value != ""
                                            else "0001-01-01"
                                        )
                                    case _:
                                        # copy.write_row() performs PostgreSQL
                                        # escaping, so quotes, tabs, and newlines
                                        # stay byte-for-byte intact.
                                        value = value or ""

                                row_data.append(value)

                            copy.write_row(row_data)
                        except Exception as row_error:
                            print(
                                f"ERROR processing row {i}, col {current_col}: "
                                f"{row_error}"
                            )
                            upload_state.set_error(
                                upload_id,
                                f"ERROR processing column: {current_col} in row: "
                                f"{i} of file: {data.db_name} problem: {row_error}",
                            )
                            raise

                conn.commit()
        upload_state.set_db_ingestion_progress(upload_id, 99.0, 100.0)
        cleanUp(data.file_path)  # Only clean up the specific file

        print(f"Successfully inserted {i + 1} rows into {staging_table}")
        return i + 1

    except Exception as e:
        print(f"ERROR in insertData: {e}")
        if upload_state.get_status(upload_id)["error"] == NO_ERROR:
            upload_state.set_error(upload_id, f"ERROR inserting data: {e}")
        return


def cleanUp(file_path=None):
    """Clean up the specific processed file

    Args:
        file_path: Filesystem path to the uploaded or processed CSV file.
    """
    if file_path:
        # Only delete the specific file that was processed
        try:
            if Path(file_path).exists():
                os.remove(file_path)
                print(f"Cleaned up: {file_path}")
        except Exception as e:
            print(f"Warning: Could not delete {file_path}: {e}")
    else:
        # Fallback: clean all files (legacy behavior)
        from backend.index import dataPaths
        existing_files: list[str] = [f for f in os.listdir(dataPaths.data_sets_save_location) if Path.is_file(Path.joinpath(dataPaths.data_sets_save_location, f))]
        if existing_files:
            print("Cleaning up all files: ")
        for index, file_to_delete in enumerate(existing_files):
            os.remove(Path.joinpath(dataPaths.data_sets_save_location, file_to_delete))
            print(f"{index}: {file_to_delete} removed")
