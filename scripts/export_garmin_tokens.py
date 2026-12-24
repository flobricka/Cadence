#!/usr/bin/env python3
"""Export a garminconnect token bundle for Cadence Workout Push import.

Run this on a home computer (not the OVH VPS) when Garmin SSO blocks
datacenter IPs. Paste or upload the printed JSON into Cadence →
Sync & settings → Garmin Workout Push → Import token bundle.

Usage:
  python scripts/export_garmin_tokens.py
  python scripts/export_garmin_tokens.py --out garmin_tokens.json
  python scripts/export_garmin_tokens.py --base64

Requires: pip install 'garminconnect>=0.3.22'
"""

from __future__ import annotations

import argparse
import base64
import getpass
import json
import sys
from pathlib import Path


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--out",
        type=Path,
        help="Write the token JSON to this file (mode 0600) instead of stdout",
    )
    parser.add_argument(
        "--base64",
        action="store_true",
        help="Print/write a base64 encoding of the JSON (easier to paste)",
    )
    parser.add_argument("--email", help="Garmin account email (else prompt)")
    args = parser.parse_args()

    try:
        from garminconnect import Garmin
    except ImportError:
        print(
            "Install garminconnect first: pip install 'garminconnect>=0.3.22'",
            file=sys.stderr,
        )
        return 1

    email = (args.email or input("Garmin email: ")).strip()
    password = getpass.getpass("Garmin password: ")

    client = Garmin(email, password, return_on_mfa=True)
    status, client_state = client.login()
    if status == "needs_mfa":
        code = input("MFA code: ").strip()
        client.resume_login(client_state, code)

    tokens = client.client.dumps()
    # Validate round-trip shape
    data = json.loads(tokens)
    if not data.get("di_token") or not data.get("di_refresh_token"):
        print("Login succeeded but token dump looks incomplete.", file=sys.stderr)
        return 1

    payload = json.dumps(data, separators=(",", ":"))
    output = (
        base64.b64encode(payload.encode("utf-8")).decode("ascii")
        if args.base64
        else payload
    )

    if args.out:
        args.out.write_text(output + "\n", encoding="utf-8")
        try:
            args.out.chmod(0o600)
        except OSError:
            pass
        print(f"Wrote token bundle to {args.out}", file=sys.stderr)
    else:
        print(output)

    print(
        "\nImport this bundle in Cadence → Sync & settings → Garmin Workout Push.\n"
        "Treat it like a password: it grants persistent Garmin account access.",
        file=sys.stderr,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
