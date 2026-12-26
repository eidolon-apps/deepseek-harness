"""Sign-in, status, and sign-out of the Eidolon Infra account, one JSON object per line.

These use the client's own token flow. Its version is pinned, so its internal functions are stable here.
"""

import asyncio
import json
import os
import webbrowser
from urllib.parse import urlsplit

from . import site as sites

#: Exit code of a command that could not reach the site, so the account is unknown rather than signed out.
UNREACHABLE = 4
#: The client retries an unreachable site for minutes; the Plugins page waits 30 seconds for a command.
REPLY_SECONDS = 12


def emit(**event) -> None:
    print(json.dumps(event, ensure_ascii=False), flush=True)


def saved_token() -> dict | None:
    """The sign-in of the current site, or None. Call it after `site.apply`."""
    from modal.config import _read_user_config

    saved = _read_user_config().get(sites.PROFILE, {})
    return saved if saved.get("token_id") and saved.get("token_secret") else None


def status() -> int:
    from modal._utils.async_utils import synchronizer
    from modal.client import _Client
    from modal.exception import AuthError
    from modal_proto import api_pb2

    if saved_token() is None:
        emit(state="signed-out")
        return 0

    @synchronizer.create_blocking
    async def read():
        async with asyncio.timeout(REPLY_SECONDS):
            client = await _Client.from_env()
            return await client._stub.TokenInfoGet(api_pb2.TokenInfoGetRequest())

    try:
        info = read()
    except AuthError:
        # The site refused the saved token: it expired or was revoked.
        emit(state="signed-out", rejected=True)
        return 0
    except Exception as error:
        emit(state="unreachable", error=type(error).__name__)
        return UNREACHABLE
    account = {"workspace": info.workspace_name}
    if info.HasField("user_identity"):
        account["user"] = info.user_identity.username
    if info.HasField("expires_at") and info.expires_at.seconds > 0:
        account["expires_at"] = info.expires_at.seconds
    emit(state="connected", **account)
    return 0


def login(site: sites.Site, lifetime: int | None) -> int:
    from modal._utils.async_utils import synchronizer
    from modal.client import _Client
    from modal.token_flow import _set_token, _TokenFlow

    @synchronizer.create_blocking
    async def run() -> str:
        async with _Client.anonymous(site.server_url) as client:
            flow = _TokenFlow(client)
            async with flow.start(expires_in_seconds=lifetime) as (_, web_url, code):
                link = sites.console_link(site, web_url)
                # The page asks this computer for the pending sign-in, and only the console's own origin gets an answer.
                flow.web_origin = "{0.scheme}://{0.netloc}".format(urlsplit(link))
                # DSH opens the site's https page itself; a console on a local port is http, which it does not accept.
                local = site.console_url is not None and link.startswith("http://")
                opened = local and webbrowser.open_new_tab(link)
                emit(event="link", url=link, code=code, opened=opened)
                result = None
                while result is None:
                    result = await flow.finish()
        await _set_token(
            result.token_id, result.token_secret, profile=sites.PROFILE, activate=True, server_url=site.server_url
        )
        return result.workspace_username

    workspace = run()
    os.chmod(sites.credentials_path(site), 0o600)
    emit(event="complete", workspace=workspace)
    return 0


def logout(site: sites.Site) -> int:
    """Revoke the token on the site, then forget it here. Forgetting never depends on the site being reachable."""
    from modal._utils.async_utils import synchronizer
    from modal.client import _Client
    from modal.exception import AuthError
    from modal_proto import api_pb2

    saved = saved_token()
    revoked = True
    if saved is not None:

        @synchronizer.create_blocking
        async def revoke() -> None:
            async with asyncio.timeout(REPLY_SECONDS):
                client = await _Client.from_credentials(saved["token_id"], saved["token_secret"])
                await client._stub.TokenDelete(api_pb2.TokenDeleteRequest(token_id=saved["token_id"]))

        try:
            revoke()
        except AuthError:
            pass  # The site no longer accepts it, so there is nothing left to revoke.
        except Exception:
            revoked = False
    sites.credentials_path(site).unlink(missing_ok=True)
    emit(state="signed-out", revoked=revoked)
    return 0
