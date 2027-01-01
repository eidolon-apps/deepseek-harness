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

#: Commands that start compute, publish or delete. `src/gate.ts` asks the user about the same ones.
GUARDED = {
    "run", "deploy", "serve", "shell", "python", "endpoint create", "server deploy", "image build",
    "app rollback", "app rollover", "app promote", "container exec",
    "volume delete", "volume rm", "secret delete", "environment delete", "dict delete", "dict clear", "queue delete", "queue clear",
    "image names delete",
}

#: Width of output that no terminal shows, such as the one an agent reads. The client cuts its status lines at the width,
#: and its default of 80 columns loses the end of a web address.
UNSEEN_COLUMNS = "200"

#: Ends every message about a missing or refused sign-in. The DSH plugin looks for it to check the account again.
SIGN_IN = "Sign in on the Eidolon Infra plugin page."

HELP = """
    The command line of Eidolon Infra.

    It runs programs written with the Modal Python API. `eidolon auth` manages the account of this computer.
"""


def _site(expected: str | None) -> sites.Site:
    site = sites.load()
    if expected is not None and expected != site.server_url:
        raise sites.SiteError("The Eidolon Infra site changed. Review the new destination before running.")
    return site


def _auth(arguments: list[str], expected: str | None) -> int:
    parser = argparse.ArgumentParser(prog="eidolon auth", description="The Eidolon Infra account of this computer")
    commands = parser.add_subparsers(dest="command", required=True)
    probe = commands.add_parser("probe", help="test an SDK address without signing in")
    probe.add_argument("url")
    status = commands.add_parser("status", help="show the signed-in account", allow_abbrev=False)
    status.add_argument("--host", action="store_true", help=argparse.SUPPRESS)
    login = commands.add_parser("login", help="sign in through the browser", allow_abbrev=False)
    login.add_argument("--expires-in-seconds", type=int, default=None, help="default: the longest the workspace allows")
    login.add_argument("--server-url", help=argparse.SUPPRESS)
    login.add_argument("--host", action="store_true", help=argparse.SUPPRESS)
    commands.add_parser("logout", help="revoke the token and forget it")
    parsed = parser.parse_args(arguments)
    if parsed.command == "probe":
        return auth.probe(parsed.url)
    if os.environ.get("DSH_SHELL") == "1" and (
        getattr(parsed, "host", False) or getattr(parsed, "server_url", None) is not None
    ):
        raise sites.SiteError("Manage the Eidolon Infra connection on the Plugins page in DSH.")
    if parsed.command == "login" and parsed.server_url is not None:
        site = sites.Site(sites.server_url(parsed.server_url))
    else:
        site = _site(expected)
    sites.apply(site, anonymous=parsed.command == "login")
    if parsed.command == "status":
        return auth.status(host=parsed.host)
    if parsed.command == "login":
        return auth.login(site, parsed.expires_in_seconds, host=parsed.host)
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


def _guarded(arguments: list[str]) -> str | None:
    """The guarded command these arguments run. A request for the client's own help runs nothing."""
    for size in (1, 2, 3):
        name = " ".join(arguments[:size])
        if name in GUARDED:
            return None if arguments[size:] in (["--help"], ["-h"]) else name
    return None


def main() -> None:
    arguments = sys.argv[1:]
    command = arguments[0] if arguments else None
    expected_site = os.environ.pop("DSH_EIDOLON_SITE", None)
    expected_login = os.environ.pop("DSH_EIDOLON_LOGIN", None)
    expected_grant = os.environ.pop("DSH_EIDOLON_GRANT", None)
    reviewed = os.environ.pop("DSH_EIDOLON_COMMANDS", "").split(",")
    try:
        if command == "auth":
            sys.exit(_auth(arguments[1:], expected_site))
        site = _site(expected_site)
    except sites.SiteError as error:
        print(f"eidolon: {error}", file=sys.stderr)
        sys.exit(2)
    # A script can hide a call from DSH's review of the shell command. Refuse it before importing the user's job.
    guarded = _guarded(arguments)
    if guarded and os.environ.get("DSH_SHELL") == "1" and guarded not in reviewed:
        print(
            f"eidolon: nothing was submitted, published or deleted. Run the bundled `eidolon {guarded}` command directly "
            "in the DSH shell, not from a script, so the user can review it. Stop if approval was denied.",
            file=sys.stderr,
        )
        sys.exit(2)
    if command in REPLACED:
        print(f"eidolon: `{command}` is not available here; use {REPLACED[command]}.", file=sys.stderr)
        sys.exit(2)
    sites.apply(site)
    if expected_login is not None and not auth.matches_login(expected_login):
        print("eidolon: cannot verify the approved login. Check the account and request approval again.", file=sys.stderr)
        sys.exit(3)
    if (expected_grant is not None or expected_login is not None) and (
        not expected_login or not expected_grant or not sites.grant_active(site, expected_grant)
    ):
        print("eidolon: compute permission changed. No job submitted. Request approval again.", file=sys.stderr)
        sys.exit(2)
    if command is not None and not command.startswith("-") and "--help" not in arguments and auth.saved_token() is None:
        # The client's own message would send people to modal.com.
        print(f"eidolon: not signed in to Eidolon Infra. {SIGN_IN}", file=sys.stderr)
        sys.exit(3)
    if not sys.stdout.isatty():
        os.environ.setdefault("COLUMNS", UNSEEN_COLUMNS)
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
