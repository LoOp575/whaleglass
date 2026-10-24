#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Probe ringan IP 43.139.210.254 — read-only public surface:
reverse DNS, TCP connect ke port web umum (timeout 3s), HTTP banner/Title,
TLS cert CN/SAN (via cryptography). TANPA scan agresif, TANPA brute force.
"""
import json
import socket
import ssl
import urllib.request

IP = "43.139.210.254"
OUT = {"ip": IP}

# --- 1) reverse DNS via dns.google ------------------------------------------
try:
    with urllib.request.urlopen(
        f"https://dns.google/resolve?name=254.210.139.43.in-addr.arpa&type=PTR",
        timeout=6,
    ) as r:
        d = json.loads(r.read().decode())
    ans = [a.get("data") for a in d.get("Answer", [])]
    OUT["ptr"] = ans or None
except Exception as e:
    OUT["ptr"] = f"err: {e}"

# --- 2) TCP connect sweep (port web umum saja) -------------------------------
PORTS = [80, 443, 8080, 8000, 3000, 5000, 8888, 2053]
open_ports = []
for p in PORTS:
    try:
        s = socket.create_connection((IP, p), timeout=3)
        s.close()
        open_ports.append(p)
    except Exception:
        pass
OUT["open_web_ports"] = open_ports

# --- 3) HTTP banner + judul ---------------------------------------------------
def http_probe(url):
    try:
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 wg-research"})
        with urllib.request.urlopen(req, timeout=6, context=ctx) as r:
            body = r.read(2000).decode("utf-8", "replace")
            hdr = dict(r.headers.items())
            title = ""
            if "<title" in body.lower():
                low = body.lower()
                i = low.find("<title")
                j = low.find(">", i)
                k = low.find("</title>", j)
                if j > 0 and k > j:
                    title = body[j + 1:k].strip()[:120]
            return {"status": r.status, "server": hdr.get("Server", ""), "title": title,
                    "head": body[:300].replace("\n", " ")[:300]}
    except Exception as e:
        return {"err": repr(e)[:140]}

for p in [x for x in open_ports if x in (80, 8080, 8000, 3000, 5000, 8888, 2053)]:
    OUT[f"http_{p}"] = http_probe(f"http://{IP}:{p}/")
if 443 in open_ports:
    OUT["https_443"] = http_probe(f"https://{IP}/")

# --- 4) TLS certificate CN/SAN ------------------------------------------------
if 443 in open_ports:
    try:
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        with socket.create_connection((IP, 443), timeout=6) as sock:
            with ctx.wrap_socket(sock, server_hostname=IP) as ss:
                der = ss.getpeercert(True)
                from cryptography import x509
                from cryptography.hazmat.primitives.serialization import Encoding
                cert = x509.load_der_x509_certificate(der)
                cn = ""
                try:
                    cn = cert.subject.get_attributes_for_oid(x509.NameOID.COMMON_NAME)[0].value
                except Exception:
                    pass
                san = []
                try:
                    ext = cert.extensions.get_extension_for_class(x509.SubjectAlternativeName)
                    san = ext.value.get_values_for_type(x509.DNSName)[:10]
                except Exception:
                    pass
                OUT["tls"] = {"cn": cn, "san": san,
                              "issuer": cert.issuer.rfc4514_string()[:120],
                              "valid_until": cert.not_valid_after_utc.isoformat()}
    except Exception as e:
        OUT["tls"] = f"err: {e}"

print(json.dumps(OUT, indent=1, ensure_ascii=False))
