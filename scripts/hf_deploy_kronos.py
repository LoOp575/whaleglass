# Deploy paket Kronos Space ke Hugging Face (create repo + upload folder)
# Jalankan: HF_TOKEN=hf_xxx WG_SPACE_KEY_VALUE=wgk_xxx .venv/bin/python ../scripts/hf_deploy_kronos.py
import os
import sys

sys.path.insert(0, "/home/z/my-project/kronos-space/.venv/lib/python3.12/site-packages")

from huggingface_hub import HfApi

token = os.environ.get("HF_TOKEN", "").strip()
key = os.environ.get("WG_SPACE_KEY_VALUE", "").strip()
if not token.startswith("hf_"):
    sys.exit("FAIL: HF_TOKEN kosong/salah")

api = HfApi(token=token)
me = api.whoami()
user = me["name"]
repo_id = f"{user}/kronos-shadow"
print("user:", user, "| repo:", repo_id)

# 1) buat Space (SDK docker, hardware default cpu-basic gratis)
api.create_repo(
    repo_id=repo_id,
    repo_type="space",
    space_sdk="docker",
    private=False,
    exist_ok=True,
)
print("1/3 Space dibuat (atau sudah ada)")

# 2) set secret pengaman WG_SPACE_KEY (best-effort; kalau gagal, Space tetap public-open)
if key:
    import requests
    try:
        r = requests.post(
            f"https://huggingface.co/api/spaces/{repo_id}/secrets",
            headers={"Authorization": f"Bearer {token}"},
            json={"key": "WG_SPACE_KEY", "value": key},
            timeout=20,
        )
        print("2/3 secret WG_SPACE_KEY set:", r.status_code)
    except Exception as e:  # noqa: BLE001
        print("2/3 secret skip (bukan fatal):", e)
else:
    print("2/3 secret dilewati (tidak diisi)")

# 3) upload seluruh paket (venv & cache dikecualikan eksplisit)
api.upload_folder(
    folder_path="/home/z/my-project/kronos-space",
    repo_id=repo_id,
    repo_type="space",
    commit_message="Kronos shadow API v1 (Kronos-small, CPU)",
    ignore_patterns=[".venv*", "**/.venv/**", "**/__pycache__/**", "*.pyc"],
)
print("3/3 UPLOAD OK — build dimulai otomatis oleh HF")
