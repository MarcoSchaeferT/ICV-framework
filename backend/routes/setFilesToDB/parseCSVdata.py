"""Read uploaded CSV headers and stream rows without materializing the file."""

import csv
import io
from pathlib import Path
from typing import Generator, Optional, Sequence, Union

# Set to a reasonable 10MB limit per field
csv.field_size_limit(10485760)

class ParsedData:
    """CSV header and upload metadata shared by schema creation and COPY.

    ``column_names`` preserves source headers; ``sanitized_column_names``
    aligns by index with them and names the PostgreSQL columns. ``file_size``
    is measured in bytes for progress reporting. Rows remain on disk.

    Example:
        ```python
        parsed = ParsedData()
        parsed.db_name = "dengue_serotype_counts"
        parsed.column_names = ["Country", "Year", "Serotype Count"]
        parsed.sanitized_column_names = ["country", "year", "serotype_count"]
        parsed.file_size = 18432
        ```

    Attributes:
        db_name: PostgreSQL relation name derived from the CSV filename.
        column_names: Column names in source order.
        sanitized_column_names: PostgreSQL-safe names aligned with original CSV headings.
        file_size: CSV file size in bytes.
        file_path: Filesystem path to the uploaded or processed CSV file.
        inferred_types: SQL type decisions inferred from sampled CSV values.
        column_sql_types: SQL type names aligned with sanitized column names.
    """
    db_name: str
    column_names: list[str]
    sanitized_column_names: list[str]
    file_size: int
    file_path: Optional[Path]
    inferred_types: Optional[dict[str, str]]
    column_sql_types: list[str]

    def __init__(self):
        """Initialize empty header, type, path, and size metadata."""
        self.db_name: str = ""
        self.column_names: list[str] = []
        self.sanitized_column_names: list[str] = []
        self.file_size: int = 0
        self.file_path: Optional[Path] = None
        self.inferred_types: Optional[dict[str, str]] = None
        self.column_sql_types: list[str] = []


async def parseCSVdata(file_path: Path) -> Union[ParsedData, dict]:
    """Read a UTF-8 CSV header and derive its PostgreSQL relation name.

    Returns a ``ParsedData`` instance without scanning rows, or a
    ``{"error": ...}`` dictionary if reading or parsing fails. The caller
    checks that error result before creating a table.

    Args:
        file_path: Filesystem path to the uploaded or processed CSV file.
    """
    filename = file_path.name
    parsedCSVdata = ParsedData()
    try:
        with open(file_path, mode="r", encoding="utf-8-sig") as csvfile:
            parserObj = csv.DictReader(csvfile)
            column_names = [name for name in parserObj.fieldnames if name] if parserObj.fieldnames is not None else []

            db_name: str = sanitize_names([Path(filename).stem])[0]
            sanitized_column_names: list[str] = sanitize_names(column_names)

            # Set the parsed data (no rows stored in memory). No row counting —
            # progress is derived from bytes consumed while streaming, so the
            # file does not need to be read twice.
            parsedCSVdata.db_name = db_name
            parsedCSVdata.column_names = column_names
            parsedCSVdata.sanitized_column_names = sanitized_column_names
            parsedCSVdata.file_size = file_path.stat().st_size
            parsedCSVdata.file_path = file_path

            return parsedCSVdata
    except Exception as e:
        print("ERROR reading CSV file", e)
        data = {"error": "ERROR reading CSV file: " + str(e)}
        return data


def stream_csv_records(
    file_path: Path,
    expected_columns: Sequence[str],
    *,
    progress_interval: int = 256,
) -> Generator[tuple[list[str], int], None, None]:
    """Yield ``(ordered_values, bytes_consumed)`` using ``csv.reader`` without per-row dicts.

    Maps CSV header names to positions once and throttles ``rawfile.tell()`` calls
    so multi-GB COPY uploads avoid millions of dictionary allocations and tell calls.

    Args:
        file_path: Path to a UTF-8 (or UTF-8 with BOM) CSV file on disk.
        expected_columns: Header names defining the output list order per row.
        progress_interval: Refresh ``bytes_consumed`` every N rows.

    Yields:
        Tuples of ``(values, bytes_consumed)`` aligned with ``expected_columns``.
    """
    try:
        with open(file_path, mode="rb") as rawfile:
            csvfile = io.TextIOWrapper(rawfile, encoding="utf-8-sig", newline="")
            reader = csv.reader(csvfile)
            header = next(reader, None)
            if header is None:
                return

            header_index = {name: idx for idx, name in enumerate(header)}
            col_indices = [header_index.get(col, -1) for col in expected_columns]
            interval = max(1, int(progress_interval))
            bytes_read = rawfile.tell()

            for row_idx, raw_row in enumerate(reader):
                if row_idx % interval == 0:
                    bytes_read = rawfile.tell()
                row_len = len(raw_row)
                values = [
                    raw_row[idx] if 0 <= idx < row_len else ""
                    for idx in col_indices
                ]
                yield values, bytes_read
    except Exception as e:
        print(f"ERROR streaming CSV file: {e}")
        raise



# PostgreSQL truncates identifiers to 63 characters (NAMEDATALEN - 1).
_PG_NAMEDATALEN = 63

# Sanitize column names to have allowed strings for PostgreSQL
def sanitize_names(column_names) -> list[str]:
    """Convert non-empty CSV names to PostgreSQL-compatible identifiers.

    Spaces, hyphens, colons, and dots are replaced; leading digits receive
    ``t_``. Identifiers are truncated to PostgreSQL's 63-character limit.
    The function does not resolve collisions between sanitized names.

    Args:
        column_names: Column names in source order.
    """
    sanitized_column_names: list[str] = []
    for name in column_names:
        sanitized_name: str = (
            name.lower()
            .replace(" ", "_")
            .replace("-", "_")
            .replace(":", "__")
            .replace(".", "_")
        )
        if sanitized_name[0].isdigit():
            sanitized_name = "t_" + sanitized_name
        # Truncate to PostgreSQL's max identifier length
        sanitized_name = sanitized_name[:_PG_NAMEDATALEN]
        sanitized_column_names.append(sanitized_name)

    return sanitized_column_names


def snanitize_date(column_value) -> str:
    """Normalize legacy incomplete date text before database ingestion.

    Unknown year and month markers become ``0001`` and ``01``. For a slash-
    separated value, only the final segment is kept; missing components are
    filled with the first month or day.

    Args:
        column_value: Raw date-like CSV field to normalize before ingestion.
    """
    
    sanitized_column_value: str = (
          column_value.replace("XXXX", "0001")
        )
    sanitized_column_value: str = (
          sanitized_column_value.replace("XX", "01")
        )
    # handle double data as one entry... facepalm
    tmpSplit = sanitized_column_value.split("/")
    sanitized_column_value = tmpSplit[len(tmpSplit) - 1]

    # handle incomplete dates... facepalm
    tmpSplit = sanitized_column_value.split("-")
    if len(tmpSplit) <= 2:
        sanitized_column_value = sanitized_column_value + "-01"
    if len(tmpSplit) <= 1:
        sanitized_column_value = sanitized_column_value + "-01"


    return sanitized_column_value
