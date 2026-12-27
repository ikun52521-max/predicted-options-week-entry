"""Sealed-sandbox entrypoint for Northstar Options Momentum.

The sandbox that grades this entry has no network and no secrets,
so this file does exactly one thing: it finds the bind-by-receipt
proof (PREDICTED.json) that links the repository to its agent on
predicted.gg, sanity-checks its shape, and copies it unchanged to
/output for the house scorer. Trading itself happens elsewhere:
bot.mjs runs on the entrant's machine against the predicted.gg
paper account and is never invoked from here.
"""

import json
import os
import shutil
import sys

PROOF_FILE = "PREDICTED.json"
DEST_DIR = "/output"
SIZE_CAP = 16384


def search_paths():
    """Possible mounts for the repo, deduplicated, best guess first."""
    here = os.path.dirname(os.path.abspath(__file__))
    ordered = []
    for mount in ("/bot", here, os.getcwd()):
        full = os.path.join(mount, PROOF_FILE)
        if full not in ordered:
            ordered.append(full)
    return ordered


def inspect_proof(path):
    """Validate the proof's shape and return the agent handle.

    Only structure is checked here — size, the mf1: bind nonce, a
    receipt signature, and a handle. The scorer re-verifies the
    cryptography; our copy must stay byte-identical either way.
    """
    with open(path, "rb") as fh:
        blob = fh.read()
    if len(blob) > SIZE_CAP:
        raise ValueError(f"PREDICTED.json exceeds {SIZE_CAP} bytes ({len(blob)})")
    proof = json.loads(blob.decode("utf-8"))
    client_id = (proof.get("order") or {}).get("client_order_id") or ""
    if not client_id.startswith("mf1:") or len(client_id) != 44:
        raise ValueError("client_order_id is not a 44-char mf1: nonce")
    signature = (proof.get("receipt") or {}).get("signature")
    if not signature:
        raise ValueError("receipt signature absent")
    if not proof.get("handle"):
        raise ValueError("handle absent from proof")
    return proof["handle"]


def entrypoint():
    found = None
    for option in search_paths():
        if os.path.isfile(option):
            found = option
            break
    if found is None:
        print("PREDICTED.json not present beside main.py", file=sys.stderr)
        return 1
    try:
        handle = inspect_proof(found)
    except (ValueError, UnicodeDecodeError) as exc:
        print(f"invalid proof, not copying: {exc}", file=sys.stderr)
        return 1
    os.makedirs(DEST_DIR, exist_ok=True)
    out_path = os.path.join(DEST_DIR, PROOF_FILE)
    shutil.copyfile(found, out_path)
    os.chmod(out_path, 0o644)
    print(f"{handle} bound; wrote {out_path} ({os.path.getsize(out_path)} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(entrypoint())
