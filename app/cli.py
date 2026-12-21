"""CLI entrypoints — owner bootstrap / password rotate."""

from __future__ import annotations

import argparse
import asyncio
import getpass
import sys

from cryptography.fernet import Fernet

from app.db import SessionLocal
from app.services.auth import create_or_rotate_owner


async def _bootstrap(username: str, password: str, display_name: str | None) -> None:
    async with SessionLocal() as session:
        user = await create_or_rotate_owner(
            session,
            username=username,
            password=password,
            display_name=display_name,
        )
        await session.commit()
        print(f"Owner ready: id={user.id} username={user.username}")


def cmd_bootstrap(args: argparse.Namespace) -> int:
    password = args.password or getpass.getpass("Password: ")
    confirm = args.password or getpass.getpass("Confirm password: ")
    if password != confirm:
        print("Passwords do not match", file=sys.stderr)
        return 1
    if len(password) < 10:
        print("Password must be at least 10 characters", file=sys.stderr)
        return 1
    asyncio.run(_bootstrap(args.username, password, args.display_name))
    return 0


def cmd_gen_fernet(_args: argparse.Namespace) -> int:
    print(Fernet.generate_key().decode("utf-8"))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="cadence", description="Cadence management CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    bootstrap = sub.add_parser("bootstrap-owner", help="Create or rotate the owner account")
    bootstrap.add_argument("--username", required=True)
    bootstrap.add_argument("--password", default=None, help="Prefer interactive prompt")
    bootstrap.add_argument("--display-name", default=None)
    bootstrap.set_defaults(func=cmd_bootstrap)

    gen = sub.add_parser("gen-fernet-key", help="Generate a Fernet key for FERNET_KEY")
    gen.set_defaults(func=cmd_gen_fernet)

    return parser


def main(argv: list[str] | None = None) -> None:
    parser = build_parser()
    args = parser.parse_args(argv)
    raise SystemExit(args.func(args))


if __name__ == "__main__":
    main()
