#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Batch-2 probe ringan: port aplikasi umum + ping. Read-only, timeout pendek."""
import json
import socket
import subprocess

IP = "43.139.210.254"
out = {}

# ping (ICMP) — sering diblokir cloud, tapi layak dicek
try:
    r = subprocess.run(["ping", "-c", "2", "-W", "2", IP],
                       capture_output=True, text=True, timeout=10)
    out["ping"] = "reply" if ("ttl=" in r.stdout.lower() or "time=" in r.stdout.lower()) else ("blocked/filtered" if r.returncode != 0 else "no-reply")
except Exception as e:
    out["ping"] = f"err {e}"

# port aplikasi umum (Node/Express/WS/DB mgmt/API gateway)
PORTS = [8443, 9090, 9091, 7001, 4000, 1337, 5555, 6001, 9200, 8081, 8090, 4443, 5173, 6379]
opened = []
for p in PORTS:
    try:
        s = socket.create_connection((IP, p), timeout=2)
        s.close()
        opened.append(p)
    except Exception:
        pass
out["open_app_ports"] = opened

print(json.dumps(out, indent=1))
