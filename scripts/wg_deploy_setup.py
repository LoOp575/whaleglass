#!/usr/bin/env python3
"""Setup deploy key WhaleGlass backup: generate ed25519 + register ke repo via API (Administration:RW)."""
import json
import subprocess
import urllib.request
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization

TOKEN = __import__("os").environ.get("GITHUB_TOKEN", "")
REPO = "LoOp575/whaleglass"
KEY_PRIV = Path("/home/z/my-project/wg_deploy_key")
KEY_PUB = Path("/home/z/my-project/wg_deploy_key.pub")
API = "https://api.github.com"


def api_call(method: str, path: str, payload: dict | None = None) -> dict:
    req = urllib.request.Request(
        f"{API}{path}",
        method=method,
        data=json.dumps(payload).encode() if payload is not None else None,
        headers={
            "Authorization": f"Bearer {TOKEN}",
            "Accept": "application/vnd.github+json",
            "Content-Type": "application/json",
            "User-Agent": "wg-backup",
        },
    )
    try:
        with urllib.request.urlopen(req) as r:
            return json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        body = e.read().decode()
        try:
            return json.loads(body)
        except Exception:
            return {"message": body[:200], "status": e.code}


# 1) generate keypair
priv = Ed25519PrivateKey.generate()
priv_pem = priv.private_bytes(
    serialization.Encoding.PEM,
    serialization.PrivateFormat.OpenSSH,
    serialization.NoEncryption(),
)
pub_ssh = priv.public_key().public_bytes(
    serialization.Encoding.OpenSSH, serialization.PublicFormat.OpenSSH
).decode() + " wg-backup-push"

KEY_PRIV.write_bytes(priv_pem)
KEY_PUB.write_text(pub_ssh + "\n")
KEY_PRIV.chmod(0o600)
print("[1] keypair OK:", KEY_PRIV, "+", KEY_PUB)

# 2) daftarkan deploy key (read_write) via Administration:RW
existing = api_call("GET", f"/repos/{REPO}/keys")
for k in existing if isinstance(existing, list) else []:
    if k.get("title") == "wg-backup-push (sandbox)":
        api_call("DELETE", f"/repos/{REPO}/keys/{k['id']}")
        print("[2] deploy key lama dihapus:", k["id"])

res = api_call("POST", f"/repos/{REPO}/keys", {"title": "wg-backup-push (sandbox)", "key": pub_ssh, "read_only": False})
print("[2] deploy key:", "OK id=" + str(res.get("id")) if res.get("id") else res)

# 3) pastikan .gitignore melindungi key files
gitignore = Path("/home/z/my-project/.gitignore")
txt = gitignore.read_text()
for line in ("wg_deploy_key", "wg_deploy_key.pub"):
    if line not in txt:
        gitignore.write_text(txt.rstrip() + f"\n{line}\n")
        txt = gitignore.read_text()
print("[3] .gitignore melindungi key files OK")
