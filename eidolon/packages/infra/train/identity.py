"""Identify the signed-in workspace for report approvals and recheck it inside the launcher."""

import contextlib
import io
import json
import os
from urllib.parse import urlsplit

from eidolon_cli import auth
from modal.config import config


class SiteUnreachable(RuntimeError):
    """A transport failure is independent of account credentials."""


def identity(*, host: bool = False) -> dict[str, str]:
    """Use the same CLI profile and authenticated client as the call about to run."""
    status = io.StringIO()
    with contextlib.redirect_stdout(status):
        code = auth.status(host=True) if host else auth.status()
    account = json.loads(status.getvalue())
    if account.get("state") == "unreachable":
        raise SiteUnreachable
    if code or account["state"] != "connected":
        raise RuntimeError("The Eidolon Infra workspace is unavailable.")
    server = os.environ["MODAL_SERVER_URL"]
    url = urlsplit(server)
    if url.username or url.password or url.query or url.fragment:
        raise RuntimeError("The site address contains private parameters.")
    return {
        **({"loginKey": account["login_key"]} if host and account.get("login_key") else {}),
        "site": server,
        "workspace": account["workspace"],
        "user": account.get("user", ""),
        "environment": config.get("environment") or "",
    }


if __name__ == "__main__":
    try:
        print(json.dumps(identity(host=True)))
    except SiteUnreachable:
        raise SystemExit(4) from None
