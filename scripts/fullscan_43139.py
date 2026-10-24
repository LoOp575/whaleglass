#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Full TCP connect sweep 1-65535 (SEKALI jalan, throttled 500 thread, timeout 0.35s,
connect-only tanpa payload). Port terbuka (selain RDP 3389) di-probe HTTP GET
ringan ke path standar + banner grab. TANPA exploit, TANPA brute force, RDP DILEWATI.
"""
import json
import concurrent.futures
import socket

IP = "43.139.210.254"
SKIP = {3389}  # RDP — akses pribadi owner, JANGAN disentuh

def try_port(p):
    if p in SKIP:
        return None
    try:
        s = socket.create_connection((IP, p), timeout=0.35)
        s.close()
        return p
    except Exception:
        return None

opened = []
with concurrent.futures.ThreadPoolExecutor(max_workers=500) as ex:
    for i, res in enumerate(ex.map(try_port, range(1, 65536)), 1):
        if res:
            opened.append(res)
            print(f"[+] port {res} OPEN", flush=True)

out = {"ip": IP, "open_ports": opened, "scanned": "1-65535 (skip 3389)"}

# probe ringan utk port non-RDP
PATHS = ["/", "/api/", "/api/v1/", "/docs", "/openapi.json", "/health", "/status"]
import ssl
import urllib.request

def http_probe(port, path):
    scheme = "https" if port in (443, 8443, 8843, 9443) else "http"
    url = f"{scheme}://{IP}:{port}{path}"
    try:
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (research)"})
        with urllib.request.urlopen(req, timeout=4, context=ctx) as r:
            body = r.read(800).decode("utf-8", "replace")
            return {"url": url, "status": r.status, "server": r.headers.get("Server", ""),
                    "head": body[:160].replace("\n", " ")}
    except urllib.error.HTTPError as e:
        return {"url": url, "status": e.code, "err": "HTTPError"}
    except Exception as e:
        return None

def banner_grab(port):
    try:
        s = socket.create_connection((IP, port), timeout=3)
        s.settimeout(2.5)
        s.sendall(b"\r\n")
        data = s.recv(200)
        s.close()
        return data[:160].decode("utf-8", "replace").replace("\n", " ")
    except Exception:
        return None

hits = []
for p in opened:
    if p in SKIP:
        continue
    b = banner_grab(p)
    if b:
        out[f"banner_{p}"] = b
    for path in PATHS:
        r = http_probe(p, path)
        if r and r.get("status"):
            hits.append(r)
out["http_hits"] = hits

print(json.dumps(out, indent=1, ensure_ascii=False))
