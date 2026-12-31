"""Read-only evidence checks for the isolated native restart test profile."""
from contextlib import closing
import json
from pathlib import Path
import sqlite3


def verify_preserved_sqlite(database):
    """Close both cursors and connection even on assertion/error; never leave a Windows file handle."""
    uri = Path(database).resolve(strict=True).as_uri() + "?mode=ro"
    with closing(sqlite3.connect(uri, uri=True)) as connection:
        with closing(connection.cursor()) as cursor:
            cursor.execute("pragma integrity_check")
            if cursor.fetchone() != ("ok",):
                raise AssertionError("Recovered SQLite integrity check failed")
        with closing(connection.cursor()) as cursor:
            cursor.execute("select state_json from tool_sessions where tool_id=?", ("p6-fixture",))
            row = cursor.fetchone()
            if row is None or json.loads(row[0]).get("draft") != "signed restart retained":
                raise AssertionError("Signed restart did not preserve the synthetic SQLite draft")
