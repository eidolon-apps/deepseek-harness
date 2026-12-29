"""Entry point: `eidolon auth …`, `eidolon python …`, and every other argument unchanged to the client."""

import argparse
import os
import runpy
import sys
from collections.abc import Callable

from . import auth, site as sites

#: Client commands that change or show an account on the hosted service instead of on Eidolon Infra.
REPLACED = {
    "setup": "eidolon auth login",
    "token": "eidolon auth status, login, or logout",
    "profile": "eidolon auth status",
    "dashboard": "the Eidolon Infra console in the browser",
    "skills": "the eidolon-infra skill",
}


#: Ends every message about a missing or refused sign-in. The DSH plugin looks for it to check the account again.
SIGN_IN = "Sign in on the Eidolon Infra plugin page in DSH."

HELP = """
    The command line of Eidolon Infra.

    It runs programs written with the Modal Python API. `eidolon auth` manages the account of this computer.
"""


def _auth(site: sites.Site, arguments: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="eidolon auth", description="The Eidolon Infra account of this computer")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("status", help="show the signed-in account")
    login = commands.add_parser("login", help="sign in through the browser")
    login.add_argument("--expires-in-seconds", type=int, default=None, help="default: the longest the workspace allows")
    commands.add_parser("logout", help="revoke the token and forget it")
    parsed = parser.parse_args(arguments)
    if parsed.command == "status":
        return auth.status()
    if parsed.command == "login":
        return auth.login(site, parsed.expires_in_seconds)
    return auth.logout(site)


def _python(arguments: list[str]) -> int:
    if not arguments or arguments[0].startswith("-"):
        print("Usage: eidolon python <script.py> [arguments]", file=sys.stderr)
        return 2
    sys.argv = arguments
    _signed_in(lambda: runpy.run_path(arguments[0], run_name="__main__"))
    return 0


def _signed_in(work: Callable[[], object]) -> None:
    """Do the work, and when the site refuses the saved token, say where to sign in instead of the client's advice."""
    from modal.exception import AuthError

    try:
        work()
    except Exception as error:
        # `run` and `deploy` wrap what the user's own file raised.
        if not isinstance(error, AuthError) and not isinstance(error.__cause__, AuthError):
            raise
        print(f"eidolon: Eidolon Infra refused the saved sign-in; it expired or was revoked. {SIGN_IN}", file=sys.stderr)
        sys.exit(3)


def main() -> None:
    arguments = sys.argv[1:]
    try:
        site = sites.load()
    except sites.SiteError as error:
        print(f"eidolon: {error}", file=sys.stderr)
        sys.exit(2)
    command = arguments[0] if arguments else None
    # Shell wrappers can hide a submission from DSH's command review. Refuse before importing the user's job.
    if (
        command == "run"
        and arguments[1:] not in (["--help"], ["-h"])
        and os.environ.get("DSH_SHELL") == "1"
        and os.environ.get("DSH_EIDOLON_RUN") != "1"
    ):
        print(
            "eidolon: no job submitted. Run the bundled eidolon run --detach job.py command directly "
            "in the DSH shell so the user can review it. Stop if approval was denied.",
            file=sys.stderr,
        )
        sys.exit(2)
    if command in REPLACED:
        print(f"eidolon: `{command}` is not available here; use {REPLACED[command]}.", file=sys.stderr)
        sys.exit(2)
    sites.apply(site)
    if command == "auth":
        sys.exit(_auth(site, arguments[1:]))
    if command is not None and not command.startswith("-") and "--help" not in arguments and auth.saved_token() is None:
        # The client's own message would send people to modal.com.
        print(f"eidolon: not signed in to Eidolon Infra. {SIGN_IN}", file=sys.stderr)
        sys.exit(3)
    if command == "python":
        sys.exit(_python(arguments[1:]))
    import modal.__main__ as client
    from modal.cli.entry_point import entrypoint_cli

    entrypoint_cli.help = HELP
    for name in REPLACED:
        entrypoint_cli.commands.pop(name, None)
    sys.argv = ["eidolon", *arguments]
    # The client's own handler would print the error before it could be replaced here.
    client.entrypoint_cli = lambda: _signed_in(entrypoint_cli)
    client.main()


if __name__ == "__main__":
    main()
