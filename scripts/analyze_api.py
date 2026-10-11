#!/usr/bin/env python3
"""Analyze PumpGlass API response structures."""
import json


def describe(obj, name="root", depth=0, max_depth=4):
    """Recursively describe JSON structure."""
    pad = "  " * depth
    if depth > max_depth:
        return
    if isinstance(obj, dict):
        print(f"{pad}{name}: dict ({len(obj)} keys)")
        for k, v in list(obj.items())[:15]:
            if isinstance(v, (dict, list)):
                describe(v, k, depth + 1, max_depth)
            else:
                vs = str(v)
                if len(vs) > 60:
                    vs = vs[:60] + "..."
                print(f"{pad}  {k}: {type(v).__name__} = {vs}")
    elif isinstance(obj, list):
        print(f"{pad}{name}: list ({len(obj)} items)")
        if obj:
            describe(obj[0], f"{name}[0]", depth + 1, max_depth)
    else:
        print(f"{pad}{name}: {type(obj).__name__} = {str(obj)[:80]}")


for fname in ["api_board", "api_symbols", "api_token", "api_history"]:
    print("=" * 70)
    print(f"FILE: {fname}.json")
    print("=" * 70)
    try:
        with open(f"/home/z/my-project/{fname}.json") as f:
            data = json.load(f)
        describe(data, "root", 0, 3)
    except Exception as e:
        print(f"  ERROR: {e}")
    print()
