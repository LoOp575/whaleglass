#!/usr/bin/env python3
"""Dump db/custom.db (SQLite) ke file SQL siap dipipe ke `turso db shell`."""
import sqlite3
import sys

SRC = sys.argv[1] if len(sys.argv) > 1 else "db/custom.db"
OUT = sys.argv[2] if len(sys.argv) > 2 else "/tmp/wg_dump.sql"

con = sqlite3.connect(SRC)
lines = list(con.iterdump())
con.close()

with open(OUT, "w") as f:
    f.write("\n".join(lines))

print(f"{len(lines)} statements -> {OUT}")
