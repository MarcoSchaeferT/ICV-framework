"""Typed failures returned by database query modes."""

from dataclasses import dataclass
from enum import Enum
from backend.routes.setFilesToDB.db_utils import format_db_error, is_connection_error


class QueryFailureKind(Enum):
    """Reason a query mode failed, independent of its HTTP representation."""

    EMPTY = "empty"
    UNAVAILABLE = "unavailable"
    INTERNAL = "internal"


@dataclass(frozen=True, slots=True)
class QueryFailure:
    """A query failure with a message and a stable reason category.

    Args:
        message: Text included in the existing HTTP response envelope.
        kind: Category used by the route to choose an HTTP status.
    """

    message: str
    kind: QueryFailureKind


@dataclass(frozen=True, slots=True)
class QueryResult:
    """Payload or typed failure returned by every database query mode.

    Args:
        payload: Mode-specific rows, aggregate, series, grid, or ``None``.
        failure: Failure category and message, or ``None`` on success.
        is_truncated: Whether a bounded selected-row query omitted later rows.

    Example:
        QueryResult(payload=[{"species": "Aedes aegypti"}])
    """

    payload: object = None
    failure: QueryFailure | None = None
    is_truncated: bool = False


def database_failure(error: Exception, context: str = "") -> QueryFailure:
    """Classify a database exception without inspecting its formatted text.

    Args:
        error: Exception raised by a database query.
        context: Optional operation label included in the error message.
    """
    kind = QueryFailureKind.UNAVAILABLE if is_connection_error(error) else QueryFailureKind.INTERNAL
    return QueryFailure(format_db_error(error, context), kind)


def schema_failure(schema: dict) -> QueryFailure:
    """Classify the existing relation-schema error fields.

    Args:
        schema: Schema lookup result containing ``error`` and ``is_connection_error``.
    """
    kind = QueryFailureKind.UNAVAILABLE if schema.get("is_connection_error") else QueryFailureKind.INTERNAL
    return QueryFailure(schema["error"], kind)
