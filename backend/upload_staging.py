"""Recognize private PostgreSQL relations used during CSV ingestion."""

import re
import uuid


UPLOAD_STAGING_PREFIX = "_davis_upload_"
_UPLOAD_STAGING_PATTERN = re.compile(r"^_davis_upload_[0-9a-f]{32}$")


def is_upload_staging_relation(name: str) -> bool:
    """Return whether a relation name belongs to the CSV staging namespace.

    Args:
        name: PostgreSQL relation name to classify.
    """
    return bool(_UPLOAD_STAGING_PATTERN.fullmatch(name))


def new_upload_staging_relation() -> str:
    """Return a unique relation name below PostgreSQL's 63-byte limit."""
    return f"{UPLOAD_STAGING_PREFIX}{uuid.uuid4().hex}"


def require_upload_staging_relation(name: str) -> None:
    """Reject an unsafe name before upload cleanup or publication.

    Args:
        name: Expected private upload relation name.
    """
    if not is_upload_staging_relation(name):
        raise ValueError(f"Invalid upload staging table name: {name!r}")
