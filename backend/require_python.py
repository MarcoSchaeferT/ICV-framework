"""Check the interpreter before installing backend dependencies."""

import sys


if sys.version_info[:2] != (3, 12):
    raise SystemExit(
        f"Python 3.12 is required (found {sys.version.split()[0]}). "
        "Recreate backend/.venv with Python 3.12."
    )
