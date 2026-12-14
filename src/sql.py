"""One disposable DuckDB database per request. Only trusted code opens files."""
import json
import re
import resource
import sys
import time
import duckdb


def query(files, sql):
    # DuckDB's buffer budget excludes Python objects and some expression allocations.
    if sys.platform == "linux":
        resource.setrlimit(resource.RLIMIT_AS, (384 * 1024**2, 384 * 1024**2))
    db = duckdb.connect(config={"threads": 1, "memory_limit": "96MB", "temp_directory": "",
                                "autoload_known_extensions": False, "autoinstall_known_extensions": False,
                                "python_enable_replacements": False})
    for i, path in enumerate(files, 1):
        reader = "read_csv_auto" if path.endswith(".csv") else "read_json_auto"
        db.execute(f"CREATE TABLE source_{i} AS SELECT * FROM {reader}(?)", [path])
        db.execute(f"CREATE VIEW file_{i} AS SELECT * FROM source_{i}")
    union = " UNION ALL BY NAME ".join(f"SELECT * FROM file_{i+1}" for i in range(len(files)))
    db.execute("CREATE VIEW data AS " + union)
    db.execute("SET enable_external_access=false")
    db.execute("SET lock_configuration=true")
    db.execute("BEGIN TRANSACTION READ ONLY")
    start = time.perf_counter()
    if not re.match(r"\s*(select|with)\b", sql, re.I):
        raise ValueError()
    statements = db.extract_statements(sql)
    if len(statements) != 1 or statements[0].type != duckdb.StatementType.SELECT:
        raise ValueError()
    result = db.sql(sql).limit(1001)
    columns = result.columns
    rows = result.fetchall()
    return dict(columns=columns, types=list(map(str, result.types)), rows=rows[:1000],
                truncated=len(rows) > 1000, ms=round((time.perf_counter() - start) * 1000, 1))


try:
    print(json.dumps(query(**json.load(sys.stdin)), default=str, allow_nan=False))
except (ValueError, duckdb.Error, OverflowError):
    print(json.dumps({"error": "Use one read-only SELECT or WITH query. Check column names and functions."}))
