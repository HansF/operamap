"""Rebuild from the repository root with .venv/bin/python etl/run_all.py.

Install binary wheels with: uv pip install --only-binary=:all: duckdb pyoxigraph verovio
"""

from pathlib import Path
from tempfile import TemporaryDirectory

from build_corago import DB, build
from geocode_theaters import geocode
from fetch_rism import harvest, save
from export_slices import export


def main():
    # Keep the last complete database available if a remote service fails.
    with TemporaryDirectory(dir=DB.parent, prefix=".opera-build-") as directory:
        db = Path(directory) / DB.name
        build(db)
        geocode(db)
        save(harvest(db), db)
        export(db, install_db=True)


if __name__ == "__main__":
    main()
