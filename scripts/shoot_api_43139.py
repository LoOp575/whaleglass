#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Tembak API ringan (read-only): TCP connect sweep ~200 port umum (timeout 0.6s,
100 thread — setara 'nmap --top-ports'), lalu HTTP GET ke port yang terbuka
dgn path API standar. TANPA exploit, TANPA brute force, single host only.
"""
import json
import socket
import ssl
import concurrent.futures
import urllib.request

IP = "43.139.210.254"
PORTS = [
    20,21,22,23,25,53,80,110,111,123,135,137,139,143,161,389,443,445,465,500,
    514,543,554,587,623,631,636,873,990,993,995,1080,1099,1194,1433,1434,1521,
    1723,1812,2049,2082,2083,2086,2087,2095,2181,2375,2376,2379,2601,3000,3128,
    3306,3389,3690,4000,4444,5000,5001,5060,5222,5353,5432,5555,5601,5672,5800,
    5900,5901,5984,6000,6001,6379,6443,6543,6667,7000,7001,7077,7443,7474,7687,
    7777,7899,8000,8001,8002,8005,8008,8009,8010,8042,8060,8069,8080,8081,8082,
    8083,8085,8086,8087,8088,8089,8090,8091,8095,8123,8161,8181,8222,8281,8333,
    8404,8443,8500,8600,8765,8800,8834,8843,8899,8983,9000,9001,9002,9003,9009,
    9010,9042,9060,9080,9090,9091,9092,9093,9100,9200,9256,9300,9443,9418,9500,
    9600,9869,9999,10000,10001,11211,1337,18080,18081,20000,2053,2054,2083,2087,
    2096,27017,28017,32768,50000,50070,54321,55443,61616
]

def try_port(p):
    try:
        s = socket.create_connection((IP, p), timeout=0.6)
        s.close()
        return p
    except Exception:
        return None

with concurrent.futures.ThreadPoolExecutor(max_workers=100) as ex:
    opened = sorted(x for x in ex.map(try_port, PORTS) if x)

out = {"ip": IP, "open_ports": opened}

# --- HTTP GET ke port terbuka dgn path API umum ------------------------------
PATHS = ["/", "/api/", "/api/v1/", "/docs", "/openapi.json", "/swagger.json",
         "/health", "/status", "/api/health", "/actuator/health", "/login",
         "/index.html", "/favicon.ico", "/.well-known/security.txt"]

def http_probe(port, path):
    scheme = "https" if port in (443, 8443, 8843, 9443, 2053, 2083, 2087, 2096) else "http"
    url = f"{scheme}://{IP}:{port}{path}"
    try:
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (research)"})
        with urllib.request.urlopen(req, timeout=5, context=ctx) as r:
            body = r.read(1200).decode("utf-8", "replace")
            title = ""
            low = body.lower()
            if "<title" in low:
                i = low.find("<title"); j = low.find(">", i); k = low.find("</title>", j)
                if j > 0 and k > j:
                    title = body[j + 1:k].strip()[:100]
            return {"url": url, "status": r.status, "server": r.headers.get("Server", ""),
                    "ctype": r.headers.get("Content-Type", ""), "title": title,
                    "head": body[:200].replace("\n", " ")}
    except urllib.error.HTTPError as e:
        return {"url": url, "status": e.code, "err": "HTTPError"}
    except Exception as e:
        return {"url": url, "err": repr(e)[:100]}

hits = []
for p in opened:
    for path in PATHS:
        r = http_probe(p, path)
        if r.get("status") and r["status"] < 500 and "refused" not in str(r.get("err", "")):
            hits.append(r)
out["http_hits"] = hits

print(json.dumps(out, indent=1, ensure_ascii=False))
