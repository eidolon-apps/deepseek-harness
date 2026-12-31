"""Sign-in, status, and sign-out of the Eidolon Infra account, one JSON object per line.

These use the client's own token flow. Its version is pinned, so its internal functions are stable here.
"""

import asyncio
import hmac
import json
import os
import ssl
import tempfile
import webbrowser
from pathlib import Path
from urllib.parse import urlsplit

from . import site as sites

#: Exit code of a command that could not reach the site, so the account is unknown rather than signed out.
UNREACHABLE = 4
#: The client retries an unreachable site for minutes; the Plugins page waits 30 seconds for a command.
REPLY_SECONDS = 12


def emit(**event) -> None:
    print(json.dumps(event, ensure_ascii=False), flush=True)


async def _health(server_url: str) -> bool:
    from grpclib.health.v1.health_grpc import HealthStub
    from grpclib.health.v1.health_pb2 import HealthCheckRequest, HealthCheckResponse
    from modal._utils.grpc_utils import create_channel

    async with asyncio.timeout(REPLY_SECONDS), create_channel(server_url) as channel:
        reply = await HealthStub(channel).Check(HealthCheckRequest())
        return reply.status == HealthCheckResponse.SERVING


def probe(server_url: str) -> int:
    """Check the public gRPC health endpoint using the SDK transport and no account."""
    from grpclib.const import Status
    from grpclib.exceptions import GRPCError, ProtocolError

    try:
        target = sites.server_url(server_url)
        if "[" in target:
            # The pinned SDK splits host:port at every colon.
            reason = "not-sdk"
        else:
            site = sites.load() if (sites.home() / "site.json").exists() else None
            if site is None or site.server_url != target:
                site = sites.Site(target)
            sites.apply(site, anonymous=True)
            if asyncio.run(_health(target)):
                emit(ok=True)
                return 0
            reason = "unavailable"
    except sites.SiteError:
        reason = "invalid"
    except TimeoutError:
        reason = "timeout"
    except ssl.SSLError:
        reason = "tls"
    except ProtocolError:
        reason = "not-sdk"
    except GRPCError as error:
        reason = "unavailable" if error.status == Status.UNAVAILABLE else "not-sdk"
    except Exception:
        # Connection and proxy exceptions can contain credentials.
        reason = "unavailable"
    emit(ok=False, reason=reason)
    return UNREACHABLE


def saved_token() -> dict | None:
    """Use the same credential snapshot as the SDK, including for the final dispatch check."""
    from modal.config import _user_config

    saved = _user_config.get(sites.PROFILE, {})
    return saved if saved.get("token_id") and saved.get("token_secret") else None


async def _identity(client, saved: dict, *, host: bool) -> dict:
    """Only a verified identity with stable account IDs can carry a Host compute permission."""
    from modal.config import config
    from modal_proto import api_pb2

    info = await client._stub.TokenInfoGet(api_pb2.TokenInfoGetRequest())
    account = {"state": "connected", "workspace": info.workspace_name}
    user_id = ""
    if info.HasField("user_identity"):
        account["user"] = info.user_identity.username
        user_id = info.user_identity.user_id
    elif info.HasField("service_user_identity"):
        service = info.service_user_identity
        account["user"] = service.service_user_name
        if service.service_user_id:
            user_id = "service:" + service.service_user_id
    if info.HasField("expires_at") and info.expires_at.seconds > 0:
        account["expires_at"] = info.expires_at.seconds
    if host:
        environment = config.get("environment") or ""
        account.update(environment=environment)
        if info.workspace_id and user_id and info.token_id == saved["token_id"]:
            binding = [client.server_url, info.workspace_id, user_id, environment, info.token_id]
            key = hmac.digest(saved["token_secret"].encode(), json.dumps(binding).encode(), "sha256").hex()
            account.update(workspace_id=info.workspace_id, user_id=user_id, login_key=key)
    return account


def _current(*, host: bool) -> dict:
    from modal._utils.async_utils import synchronizer
    from modal.client import _Client
    from modal.exception import AuthError

    saved = saved_token()
    if saved is None:
        return {"state": "signed-out"}

    @synchronizer.create_blocking
    async def read():
        async with asyncio.timeout(REPLY_SECONDS):
            client = await _Client.from_env()
            return await _identity(client, saved, host=host)

    try:
        return read()
    except AuthError:
        return {"state": "signed-out", "rejected": True}
    except Exception as error:
        return {"state": "unreachable", "error": type(error).__name__}


def status(*, host: bool = False) -> int:
    """Emit the public account details, adding the login binding only for Host checks."""
    account = _current(host=host)
    emit(**account)
    return UNREACHABLE if account["state"] == "unreachable" else 0


def matches_login(expected: str) -> bool:
    """Refuse previously approved compute if the login has changed or cannot be verified."""
    key = _current(host=True).get("login_key")
    return bool(key and expected.isascii() and hmac.compare_digest(key, expected))


def _store(site: sites.Site, saved: dict) -> None:
    """Replace the site's private login only after validation and a complete, owner-only write."""
    from modal._utils.toml_utils import dumps

    content = dumps({sites.PROFILE: {**saved, "active": True, "server_url": site.server_url}})
    path = sites.credentials_path(site)
    with tempfile.TemporaryDirectory(dir=path.parent) as folder:
        pending = Path(folder) / "login.toml"
        with open(os.open(pending, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as stream:
            stream.write(content)
        os.replace(pending, path)


def login(site: sites.Site, lifetime: int | None, *, host: bool = False) -> int:
    """Validate the new token at the intended site before replacing any existing login."""
    from modal._utils.async_utils import synchronizer
    from modal.client import _Client
    from modal.token_flow import _TokenFlow
    from modal_proto import api_pb2

    @synchronizer.create_blocking
    async def run() -> dict:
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
        if not result.token_id or not result.token_secret:
            raise sites.SiteError("Eidolon Infra did not issue a login.")
        saved = {"token_id": result.token_id, "token_secret": result.token_secret}
        async with asyncio.timeout(REPLY_SECONDS), _Client(
            site.server_url, api_pb2.CLIENT_TYPE_CLIENT, credentials=(result.token_id, result.token_secret)
        ) as client:
            account = await _identity(client, saved, host=host)
        if not account["workspace"] or (host and not account.get("login_key")):
            raise sites.SiteError("Cannot verify the new workspace and account.")
        _store(site, saved)
        return account

    account = run()
    if host:
        emit(event="complete", **account)
    else:
        emit(event="complete", workspace=account["workspace"])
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
