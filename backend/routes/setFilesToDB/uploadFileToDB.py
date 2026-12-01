"""Build an uploaded relation privately and publish it after processing."""

import asyncio
from pathlib import Path

# custom modules
from .parseCSVdata import parseCSVdata, ParsedData
from .createTable import createTable, discard_staging_table, publish_staging_table
from .insertData import insertData
from backend.routes.columnMetadata.route_columnMetadata import populate_column_metadata
from backend.routes.processData.assignGeoPosToCountry import assign_geo_pos_to_country
from backend.upload_state import NO_ERROR, upload_state
from backend.cache import response_cache
from backend.upload_staging import is_upload_staging_relation, new_upload_staging_relation


async def uploadFileToDB(file_path: Path, upload_id: str):
    """Ingest one CSV snapshot before atomically publishing its relation.

    Args:
        file_path: Uploaded CSV already streamed into its work directory.
        upload_id: Shared progress and error-state key returned to the client.

    Returns:
        ``None`` on success or a dict containing ``error`` or ``restart``.

    The public relation stays intact while a private table receives the CSV
    rows and optional country assignments. Publication swaps the completed
    table into place in one PostgreSQL transaction. Filename and relation
    locks use Redis across workers when available; publication also uses a
    PostgreSQL advisory lock. Cache invalidation immediately follows publish.
    Metadata enrichment remains best-effort after publication.
    """
    file_name = Path(file_path).name
    relation_lock_key: str | None = None
    staging_table: str | None = None

    # Prevent duplicate processing of the same file (Redis-backed lock,
    # shared across all Gunicorn workers)
    if not upload_state.try_acquire_file_lock(file_name):
        print(f"File {file_name} is already being processed, skipping duplicate request")
        return {"error": f"File {file_name} is already being processed"}

    try:
        # *** PARSE *** #
        data: ParsedData = await parseCSVdata(file_path)
        parse_error = checkErrors(data)
        if parse_error:
            return parse_error
        if is_upload_staging_relation(data.db_name):
            return {"error": "CSV filename resolves to a reserved upload relation name"}

        # Different filenames can sanitize to the same public relation.
        requested_lock_key = f"relation:{data.db_name}"
        if not upload_state.try_acquire_file_lock(requested_lock_key):
            return {"error": f"Relation {data.db_name} is already being processed"}
        relation_lock_key = requested_lock_key
        staging_table = new_upload_staging_relation()

        has_geometry = "geometry" in data.sanitized_column_names
        upload_state.set_phase(upload_id, "db")
        upload_state.set_has_geometry(upload_id, has_geometry)
        upload_state.set_db_progress(upload_id, 0.0)
        upload_state.set_country_progress(upload_id, 0.0)

        # *** BUILD UNPUBLISHED SNAPSHOT *** #
        # Rolling forecast columns can change between uploads. Keep the old
        # public relation visible while building the new schema and rows.
        create_error = checkErrors(await createTable(data, staging_table))
        if create_error:
            return create_error

        # *** INSERT *** #
        # Run insert synchronously since we're already in an async function
        # This allows proper sequential processing of multiple files
        try:
            inserted_rows = await insertData(data, upload_id, staging_table)
        except Exception as e:
            return {"error": f"Insert failed: {str(e)}"}

        insert_error = upload_state.get_status(upload_id)["error"]
        if inserted_rows is None or insert_error != NO_ERROR:
            return {"error": insert_error if insert_error != NO_ERROR else "COPY did not complete"}

        # *** ASSIGN COUNTRIES *** #
        # Geometry is detected from the sanitized CSV header, which is also
        # the actual PostgreSQL column name created above.
        if has_geometry:
            upload_state.set_phase(upload_id, "country")
            upload_state.set_country_progress(upload_id, 0.0)

            def report_country_progress(processed_rows: int, total_rows: int) -> None:
                """Convert processed-row counts to a bounded percentage."""
                ratio = processed_rows / total_rows if total_rows else 1.0
                upload_state.set_country_progress(
                    upload_id, min(100.0, ratio * 100)
                )

            try:
                updated_count = await asyncio.to_thread(
                    assign_geo_pos_to_country,
                    staging_table,
                    skip_existing=True,
                    progress_callback=report_country_progress,
                    total_rows=inserted_rows,
                    update_metadata=False,
                )
                upload_state.set_country_progress(upload_id, 100.0)
                print(
                    f"[uploadFileToDB] Assigned countries for '{data.db_name}' "
                    f"({updated_count} rows updated)"
                )
            except Exception as e:
                return {"error": f"Country assignment failed: {str(e)}"}

        # *** PUBLISH AND INVALIDATE *** #
        # DROP and RENAME commit together. A failure before commit leaves the
        # old relation intact; the staging relation is discarded below.
        try:
            publish_staging_table(staging_table, data.db_name)
        except Exception as e:
            return {"error": f"Could not publish uploaded relation: {e}"}
        staging_table = None  # The rename consumed the private relation.

        # The public relation has changed. Invalidate before optional metadata
        # work so a metadata failure cannot skip invalidation.
        cache_error: str | None = None
        try:
            evicted = response_cache.invalidate(data.db_name)
            print(f"[CACHE] Invalidated '{data.db_name}' after upload ({evicted} local entries)")
        except Exception as e:
            cache_error = f"Dataset published, but cache invalidation failed: {e}"
            print(f"ERROR: {cache_error}")

        # *** POPULATE COLUMN METADATA *** #
        # The private relation has no public metadata. Country columns are
        # included here because their staging assignment skipped that update.
        metadata_columns = list(data.column_names)
        metadata_types = dict(zip(data.column_names, data.column_sql_types))
        if has_geometry:
            for country_column in ("iso_a3", "admin"):
                if country_column not in data.sanitized_column_names:
                    metadata_columns.append(country_column)
                    metadata_types[country_column] = "varchar"
        try:
            populate_column_metadata(
                data.db_name,
                metadata_columns,
                resolved_sql_types=metadata_types,
                replace_existing=True,
            )
        except Exception as e:
            print(f"WARNING: Column metadata population failed: {e}")

        return {"error": cache_error} if cache_error else None

    finally:
        # Cleanup failures must not hide the original upload result.
        if staging_table:
            try:
                discard_staging_table(staging_table)
            except Exception as cleanup_error:
                print(f"WARNING: Could not remove staging table {staging_table}: {cleanup_error}")
        if relation_lock_key is not None:
            upload_state.release_file_lock(relation_lock_key)
        upload_state.release_file_lock(file_name)


def checkErrors(result):
    """Pass through error or restart result dictionaries.

    Args:
        result: Result dictionary whose error state is checked.
    """
    if isinstance(result, dict):
        if "error" in result:
            return result
        if "restart" in result:
            return result
    return False
