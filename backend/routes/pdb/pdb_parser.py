"""PDB coordinate text and ZIP archive parsing helpers.

Extracts 1D chain sequences and lightweight structural metadata from ``.pdb``
and ``.ent`` payloads using Python's standard library so bulk uploads do not
construct heavy 3D atom object graphs in memory.
"""

import csv
import io
import math
import zipfile
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import TypeVar

from pydantic import Field

from backend.schemas import BaseSchema

ALLOWED_PDB_EXTENSIONS = frozenset({".pdb", ".ent"})
ALLOWED_UPLOAD_EXTENSIONS = frozenset({".pdb", ".ent", ".zip"})
ALLOWED_CSV_EXTENSIONS = frozenset({".csv"})
ALLOWED_CSV_UPLOAD_EXTENSIONS = frozenset({".csv", ".zip"})

# Standard and common modified 3-letter amino-acid codes mapped to 1-letter IUPAC codes.
AA_3TO1: dict[str, str] = {
    "ALA": "A",
    "ARG": "R",
    "ASN": "N",
    "ASP": "D",
    "ASH": "D",
    "CYS": "C",
    "CYX": "C",
    "CYM": "C",
    "GLN": "Q",
    "GLU": "E",
    "GLH": "E",
    "GLY": "G",
    "HIS": "H",
    "HSD": "H",
    "HSE": "H",
    "HSP": "H",
    "HID": "H",
    "HIE": "H",
    "HIP": "H",
    "ILE": "I",
    "LEU": "L",
    "LYS": "K",
    "LYN": "K",
    "MET": "M",
    "MSE": "M",
    "PHE": "F",
    "PRO": "P",
    "SER": "S",
    "THR": "T",
    "TRP": "W",
    "TYR": "Y",
    "VAL": "V",
    "SEC": "U",
    "PYL": "O",
}

SOLVENT_RESIDUES = frozenset({"HOH", "WAT", "SOL", "TIP", "TIP3", "DOD"})
IGNORED_ZIP_FILENAMES = frozenset({".ds_store", "thumbs.db"})

MAX_ZIP_ENTRIES = 10_000
MAX_ZIP_MEMBER_BYTES = 100 * 1024 * 1024  # 100 MB per archive member
MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024  # 1 GB total per archive
_ZIP_READ_CHUNK_BYTES = 64 * 1024

_T = TypeVar("_T")


class PdbChainSummary(BaseSchema):
    """Per-chain residue count and 1-letter sequence extracted from a PDB file.

    Attributes:
        chain_id: Single-character PDB chain identifier, for example ``A``.
        residue_count: Number of resolved amino-acid residues in the chain.
        sequence: One-letter amino-acid sequence for the chain.

    Example:
        ```python
        chain = PdbChainSummary(chain_id="A", residue_count=12, sequence="ACDEFGHIKLMN")
        ```
    """

    chain_id: str = Field(min_length=1)
    residue_count: int = Field(ge=0)
    sequence: str = ""


class PdbMetadata(BaseSchema):
    """Structural summary extracted from a raw PDB text payload.

    Attributes:
        filename: Original filename including extension, for example ``peptide_01.pdb``.
        structure_name: Filename stem without extension, for example ``peptide_01``.
        title: Concatenated PDB ``TITLE`` record text, or empty string when absent.
        header: PDB ``HEADER`` classification/ID line, or empty string when absent.
        sequence: Joined 1-letter amino-acid sequence across chains (``/``-separated).
        chains: Ordered per-chain summaries extracted from the first model.
        residue_count: Total residue count across chains in the first model.
        atom_count: Number of ``ATOM`` and ``HETATM`` coordinate records in the first model.
        file_size: UTF-8 byte length of the stored PDB content.

    Example:
        ```python
        meta = PdbMetadata(
            filename="peptide_01.pdb",
            structure_name="peptide_01",
            title="ANTIMICROBIAL PEPTIDE",
            header="ANTIMICROBIAL PROTEIN",
            sequence="GIGKFLHSAKKFGKAFVGEIMNS",
            chains=[PdbChainSummary(chain_id="A", residue_count=23, sequence="GIGKFLHSAKKFGKAFVGEIMNS")],
            residue_count=23,
            atom_count=184,
            file_size=15200,
        )
        ```
    """

    filename: str
    structure_name: str
    title: str = ""
    header: str = ""
    sequence: str = ""
    chains: list[PdbChainSummary] = Field(default_factory=list)
    residue_count: int = Field(ge=0, default=0)
    atom_count: int = Field(ge=0, default=0)
    file_size: int = Field(ge=0, default=0)


def _get_or_init_chain(
    mapping: dict[str, _T],
    chain_order: list[str],
    chain_id: str,
    factory: Callable[[], _T],
) -> _T:
    if chain_id not in mapping:
        mapping[chain_id] = factory()
        if chain_id not in chain_order:
            chain_order.append(chain_id)
    return mapping[chain_id]


def _parse_seqres_line(
    raw_line: str,
    seqres_by_chain: dict[str, list[str]],
    chain_order: list[str],
) -> None:
    chain_id = (raw_line[11:12].strip() or "A") if len(raw_line) > 11 else "A"
    seq_bucket = _get_or_init_chain(seqres_by_chain, chain_order, chain_id, list)
    for res_name in raw_line[19:70].split():
        res_upper = res_name.strip().upper()
        if res_upper and res_upper not in SOLVENT_RESIDUES:
            seq_bucket.append(AA_3TO1.get(res_upper, "X"))


def _parse_atom_line(
    raw_line: str,
    record_type: str,
    atom_residues_by_chain: dict[str, dict[tuple[str, str], str]],
    chain_order: list[str],
) -> None:
    res_name = raw_line[17:20].strip().upper() if len(raw_line) >= 20 else ""
    if not res_name or res_name in SOLVENT_RESIDUES:
        return
    # Include standard ATOM records and modified amino-acid HETATMs only.
    if record_type == "HETATM" and res_name not in AA_3TO1:
        return

    chain_id = (raw_line[21:22].strip() or "A") if len(raw_line) >= 22 else "A"
    res_seq = raw_line[22:26].strip() if len(raw_line) >= 26 else ""
    if not res_seq:
        return
    i_code = raw_line[26:27].strip() if len(raw_line) >= 27 else ""

    chain_residues = _get_or_init_chain(
        atom_residues_by_chain, chain_order, chain_id, dict
    )
    res_key = (res_seq, i_code)
    if res_key not in chain_residues:
        chain_residues[res_key] = AA_3TO1.get(res_name, "X")


def _build_chain_summaries(
    chain_order: list[str],
    atom_residues_by_chain: dict[str, dict[tuple[str, str], str]],
    seqres_by_chain: dict[str, list[str]],
) -> tuple[list[PdbChainSummary], int]:
    chains: list[PdbChainSummary] = []
    total_residues = 0
    for chain_id in chain_order:
        atom_res = atom_residues_by_chain.get(chain_id)
        if atom_res:
            seq = "".join(atom_res.values())
            res_count = len(atom_res)
        else:
            seq_list = seqres_by_chain.get(chain_id, [])
            seq = "".join(seq_list)
            res_count = len(seq_list)
        total_residues += res_count
        chains.append(
            PdbChainSummary(chain_id=chain_id, residue_count=res_count, sequence=seq)
        )
    return chains, total_residues


def parse_pdb_content(
    filename: str,
    content: str,
    *,
    file_size: int | None = None,
) -> PdbMetadata:
    """Validate PDB text and extract header, chains, residue count, and 1D sequence.

    Only the first ``MODEL`` is inspected for residue and atom counts so NMR
    ensembles do not multiply the sequence length by the number of conformers.

    Args:
        filename: Original PDB filename (for example ``1abc.pdb``).
        content: Raw UTF-8 text of the PDB file.
        file_size: Optional precomputed UTF-8 byte length of ``content``.

    Returns:
        Extracted ``PdbMetadata`` ready for database persistence.

    Raises:
        ValueError: If the content contains no ``ATOM`` or ``HETATM`` records.
    """
    header_parts: list[str] = []
    title_parts: list[str] = []
    seqres_by_chain: dict[str, list[str]] = {}
    atom_residues_by_chain: dict[str, dict[tuple[str, str], str]] = {}
    chain_order: list[str] = []

    atom_count = 0
    total_coordinate_records = 0
    in_first_model = True

    for raw_line in io.StringIO(content):
        raw_line = raw_line.rstrip("\r\n")
        record_type = raw_line[:6].strip().upper()
        if record_type == "HEADER":
            text = raw_line[10:80].strip()
            if text:
                header_parts.append(text)
        elif record_type == "TITLE":
            text = raw_line[10:80].strip()
            if text:
                title_parts.append(text)
        elif record_type == "SEQRES":
            _parse_seqres_line(raw_line, seqres_by_chain, chain_order)
        elif record_type == "ENDMDL":
            in_first_model = False
        elif record_type in ("ATOM", "HETATM"):
            total_coordinate_records += 1
            if not in_first_model:
                continue
            atom_count += 1
            _parse_atom_line(
                raw_line, record_type, atom_residues_by_chain, chain_order
            )

    if total_coordinate_records == 0:
        raise ValueError(
            f"File '{filename}' does not contain any valid PDB ATOM or HETATM records."
        )

    chains, total_residues = _build_chain_summaries(
        chain_order, atom_residues_by_chain, seqres_by_chain
    )
    safe_name = Path(filename).name

    return PdbMetadata(
        filename=safe_name,
        structure_name=Path(safe_name).stem,
        title=" ".join(title_parts),
        header=" ".join(header_parts),
        sequence="/".join(c.sequence for c in chains if c.sequence),
        chains=chains,
        residue_count=total_residues,
        atom_count=atom_count,
        file_size=file_size if file_size is not None else len(content.encode("utf-8")),
    )


def _iter_zip_pdb_members(
    zf: zipfile.ZipFile,
    zip_name: str,
    allowed_exts: frozenset[str] = ALLOWED_PDB_EXTENSIONS,
) -> list[tuple[zipfile.ZipInfo, str]]:
    """Validate and return ``(ZipInfo, base_name)`` pairs for top-level ZIP entries.

    Args:
        zf: Open ZIP archive whose members should be inspected.
        zip_name: Archive filename included in validation error messages.
        allowed_exts: Permitted file extensions for non-ignored archive members.
    """
    ext_label = ", ".join(sorted(allowed_exts))
    members: list[tuple[zipfile.ZipInfo, str]] = []
    declared_total = 0
    for info in zf.infolist():
        raw_name = info.filename.replace("\\", "/")
        if info.is_dir() or raw_name.endswith("/") or raw_name.startswith("__MACOSX/"):
            continue
        base_name = raw_name.rsplit("/", 1)[-1]
        if base_name.startswith("._") or base_name.lower() in IGNORED_ZIP_FILENAMES:
            continue

        if "/" in raw_name.strip("/"):
            raise ValueError(
                f"ZIP archive '{zip_name}' contains subfolder entry '{info.filename}'. "
                f"Please store {ext_label} files directly in the ZIP without subfolders."
            )

        ext = Path(base_name).suffix.lower()
        if ext not in allowed_exts:
            raise ValueError(
                f"ZIP archive '{zip_name}' contains unsupported file '{base_name}'. "
                f"Only {ext_label} files are allowed inside the ZIP."
            )

        if len(members) >= MAX_ZIP_ENTRIES:
            raise ValueError(
                f"ZIP archive '{zip_name}' exceeds maximum allowed entry count ({MAX_ZIP_ENTRIES})."
            )
        if info.file_size > MAX_ZIP_MEMBER_BYTES:
            raise ValueError(
                f"ZIP member '{base_name}' in '{zip_name}' exceeds the "
                f"{MAX_ZIP_MEMBER_BYTES // (1024 * 1024)} MB per-file limit."
            )
        declared_total += info.file_size
        if declared_total > MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES:
            raise ValueError(
                f"ZIP archive '{zip_name}' exceeds the "
                f"{MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES // (1024 * 1024)} MB total uncompressed size limit."
            )

        members.append((info, base_name))
    return members


def _read_zip_member_bounded(
    zf: zipfile.ZipFile,
    info: zipfile.ZipInfo,
    zip_name: str,
    remaining_total_bytes: int,
) -> bytes:
    """Decompress one ZIP member in chunks while enforcing per-file and total byte caps.

    Args:
        zf: Open ZIP archive containing the member to extract.
        info: ZIP directory metadata for the member being read.
        zip_name: Archive filename included in validation error messages.
        remaining_total_bytes: Remaining uncompressed byte budget for this archive.
    """
    member_limit = min(MAX_ZIP_MEMBER_BYTES, remaining_total_bytes)
    chunks: list[bytes] = []
    read_bytes = 0
    with zf.open(info, "r") as member_stream:
        while True:
            chunk = member_stream.read(_ZIP_READ_CHUNK_BYTES)
            if not chunk:
                break
            read_bytes += len(chunk)
            if read_bytes > MAX_ZIP_MEMBER_BYTES:
                raise ValueError(
                    f"ZIP member '{info.filename}' in '{zip_name}' exceeds the "
                    f"{MAX_ZIP_MEMBER_BYTES // (1024 * 1024)} MB per-file limit."
                )
            if read_bytes > member_limit:
                raise ValueError(
                    f"ZIP archive '{zip_name}' exceeds the "
                    f"{MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES // (1024 * 1024)} MB total uncompressed size limit."
                )
            chunks.append(chunk)
    return b"".join(chunks)


def _iter_zip_entries(
    zip_path: Path,
    *,
    allowed_exts: frozenset[str] = ALLOWED_PDB_EXTENSIONS,
    allowed_names: set[str] | None = None,
) -> Iterator[tuple[str, bytes]]:
    ext_label = ", ".join(sorted(allowed_exts))
    try:
        with zipfile.ZipFile(zip_path, "r") as zf:
            members = _iter_zip_pdb_members(zf, zip_path.name, allowed_exts)
            if not members:
                raise ValueError(
                    f"ZIP archive '{zip_path.name}' does not contain any {ext_label} files."
                )
            remaining_total = MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES
            for info, base_name in members:
                if allowed_names is not None and base_name not in allowed_names:
                    continue
                payload = _read_zip_member_bounded(zf, info, zip_path.name, remaining_total)
                remaining_total -= len(payload)
                yield base_name, payload
    except zipfile.BadZipFile as exc:
        raise ValueError(f"File '{zip_path.name}' is not a valid ZIP archive.") from exc


def extract_pdb_entries_from_zip(zip_path: Path) -> list[tuple[str, str]]:
    """Extract top-level ``.pdb`` and ``.ent`` texts from a flat ZIP archive.

    Args:
        zip_path: Path to the uploaded ZIP archive.
    """
    return [
        (name, raw.decode("utf-8", errors="replace"))
        for name, raw in _iter_zip_entries(zip_path, allowed_exts=ALLOWED_PDB_EXTENSIONS)
    ]


def list_pdb_filenames(
    file_paths: list[Path],
    allowed_exts: frozenset[str] = ALLOWED_PDB_EXTENSIONS,
) -> list[str]:
    """Return all target filenames referenced by direct uploads and flat ZIP archives.

    Args:
        file_paths: Paths to uploaded files and ZIP archives.
        allowed_exts: Permitted extensions for direct files and archive members.
    """
    allowed_uploads = allowed_exts | {".zip"}
    ext_label = ", ".join(sorted(allowed_uploads))
    names: list[str] = []
    for file_path in file_paths:
        ext = file_path.suffix.lower()
        if ext not in allowed_uploads:
            raise ValueError(
                f"Unsupported file extension '{ext}' for '{file_path.name}'. "
                f"Only {ext_label} files are allowed."
            )
        if ext == ".zip":
            try:
                with zipfile.ZipFile(file_path, "r") as zf:
                    members = _iter_zip_pdb_members(zf, file_path.name, allowed_exts)
                    if not members:
                        raise ValueError(
                            f"ZIP archive '{file_path.name}' does not contain any {', '.join(sorted(allowed_exts))} files."
                        )
                    names.extend(base_name for _, base_name in members)
            except zipfile.BadZipFile as exc:
                raise ValueError(f"File '{file_path.name}' is not a valid ZIP archive.") from exc
        else:
            names.append(file_path.name)
    return names


def iter_pdb_entries(file_paths: list[Path]) -> Iterator[tuple[str, str, int]]:
    """Stream uploaded ``.pdb``, ``.ent``, and flat ``.zip`` entries one by one.

    Yields ``(filename, decoded_text, byte_size)`` without buffering an entire
    ZIP archive in memory at once.

    Args:
        file_paths: Paths to uploaded PDB, ENT, or flat ZIP files to stream.
    """
    yielded = False
    for file_path in file_paths:
        ext = file_path.suffix.lower()
        if ext not in ALLOWED_UPLOAD_EXTENSIONS:
            raise ValueError(
                f"Unsupported file extension '{ext}' for '{file_path.name}'. "
                "Only .pdb, .ent, and .zip files are allowed."
            )
        if ext == ".zip":
            for name, raw in _iter_zip_entries(file_path, allowed_exts=ALLOWED_PDB_EXTENSIONS):
                yielded = True
                yield name, raw.decode("utf-8", errors="replace"), len(raw)
        else:
            raw = file_path.read_bytes()
            yielded = True
            yield file_path.name, raw.decode("utf-8", errors="replace"), len(raw)

    if not yielded:
        raise ValueError("No PDB structures found in the uploaded files.")


def collect_pdb_entries(file_paths: list[Path]) -> list[tuple[str, str]]:
    """Expand uploaded ``.pdb``, ``.ent``, and flat ``.zip`` files into ``(filename, content)`` pairs.

    Args:
        file_paths: Paths to uploaded PDB, ENT, or flat ZIP files to read.
    """
    return [(name, text) for name, text, _ in iter_pdb_entries(file_paths)]


def validate_and_measure_score_matrix_csv(
    filename: str,
    raw_bytes: bytes,
) -> tuple[bytes, float | None, float | None]:
    """Validate UTF-8 score-matrix CSV bytes and return `(raw_bytes, min_val, max_val)` in one pass.

    Args:
        filename: CSV filename included in validation error messages.
        raw_bytes: Comma- or semicolon-separated CSV bytes, optionally with a UTF-8 BOM.

    Returns:
        Tuple of `(raw_bytes, min_val, max_val)` across numeric rows.
    """
    if not raw_bytes or not raw_bytes.strip():
        raise ValueError(f"Score matrix file '{filename}' is empty.")
    try:
        text = raw_bytes.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise ValueError(f"Score matrix file '{filename}' is not valid UTF-8.") from exc

    first_line = next((line for line in text.splitlines() if line.strip()), "")
    delimiter = ";" if (";" in first_line and "," not in first_line) else ","

    has_finite = False
    min_val: float | None = None
    max_val: float | None = None
    header_seen = False

    for row in csv.reader(io.StringIO(text), delimiter=delimiter):
        if not row:
            continue
        for cell in row:
            raw = cell.strip()
            if not raw:
                continue
            try:
                if math.isfinite(float(raw)):
                    has_finite = True
                    break
            except ValueError:
                continue

        if not header_seen:
            header_seen = True
            if len(row) < 2:
                continue
            continue

        if len(row) >= 2:
            raw_num = row[-1].strip()
            if raw_num:
                try:
                    val = float(raw_num)
                except ValueError:
                    val = math.nan
                if math.isfinite(val):
                    min_val = val if min_val is None or val < min_val else min_val
                    max_val = val if max_val is None or val > max_val else max_val

    if not has_finite:
        raise ValueError(f"Score matrix file '{filename}' contains no numeric values.")
    return raw_bytes, min_val, max_val


def validate_score_matrix_csv(filename: str, raw_bytes: bytes) -> bytes:
    """Validate UTF-8 CSV bytes containing at least one finite numeric cell.

    Args:
        filename: CSV filename included in validation error messages.
        raw_bytes: Comma- or semicolon-separated CSV bytes, optionally with a UTF-8 BOM.

    Returns:
        The original CSV bytes when validation succeeds.

    Raises:
        ValueError: If the payload is empty, is not UTF-8, or has no finite numeric values.
    """
    validated, _, _ = validate_and_measure_score_matrix_csv(filename, raw_bytes)
    return validated


def iter_score_matrix_entries(
    file_paths: list[Path],
    *,
    allowed_names: set[str] | None = None,
) -> Iterator[tuple[str, bytes]]:
    """Stream CSV filenames and raw bytes one entry at a time from uploads or ZIPs.

    When ``allowed_names`` is provided, non-matching archive members are skipped
    before decompression.

    Args:
        file_paths: Paths to uploaded CSV files or flat ZIP archives containing CSVs.
        allowed_names: Optional set of matching CSV filenames to extract.
    """
    yielded = False
    for file_path in file_paths:
        ext = file_path.suffix.lower()
        if ext not in ALLOWED_CSV_UPLOAD_EXTENSIONS:
            raise ValueError(f"Unsupported file '{file_path.name}'. Only .csv and .zip are allowed.")
        if ext == ".zip":
            for name, raw in _iter_zip_entries(
                file_path,
                allowed_exts=ALLOWED_CSV_EXTENSIONS,
                allowed_names=allowed_names,
            ):
                yielded = True
                yield name, raw
        else:
            if allowed_names is not None and file_path.name not in allowed_names:
                continue
            yielded = True
            yield file_path.name, file_path.read_bytes()
    if not yielded and allowed_names is None:
        raise ValueError("No CSV score matrices found in the uploaded files.")


def collect_score_matrix_entries(file_paths: list[Path]) -> list[tuple[str, bytes]]:
    """Collect CSV filenames and raw bytes from direct uploads and flat ZIP archives.

    Args:
        file_paths: Paths to uploaded CSV files or ZIP archives containing CSV files.

    Returns:
        Filename and raw-byte pairs in upload and archive-member order.

    Raises:
        ValueError: If uploads contain unsupported files, invalid or non-flat
            archives, or no CSV entries.
    """
    entries = list(iter_score_matrix_entries(file_paths))
    if not entries:
        raise ValueError("No CSV score matrices found in the uploaded files.")
    return entries
