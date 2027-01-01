"""Which Eidolon Infra site to use, and the process settings that keep the client on it."""

import hashlib
import ipaddress
import json
import os
import re
import socket
import sys
from dataclasses import dataclass, replace
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import proxy_bypass

PROFILE = "eidolon"
#: Settings from the user's own shell that never select a site or an account.
KEPT_SETTINGS = {"MODAL_LOGLEVEL", "MODAL_TRACEBACK"}
PROXY_SETTINGS = ("http_proxy", "https_proxy", "all_proxy")
#: The hosted service this client was written for; `eidolon` never talks to it.
FOREIGN_DOMAINS = ("modal.com", "modal.run", "modal.host")
LOOPBACK = {"localhost", "127.0.0.1", "::1"}
ORIGIN = re.compile(r"(https?)://([a-z0-9.-]+|\[[0-9a-f:.]+\])(?::([0-9]{1,5}))?/?", re.ASCII | re.I)
DNS_LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")


class SiteError(Exception):
    """The site settings are missing or unusable; the message is for the user."""


@dataclass(frozen=True)
class Site:
    server_url: str
    #: Replaces the origin of the sign-in page, for a site whose console is reached through a local port.
    console_url: str | None = None
    #: Certificate authority of a site that has no public certificate.
    ca_file: str | None = None
    #: Sends port 443 of every host under a domain to a local port, for a site reached through a tunnel.
    tunnel_domain: str | None = None
    tunnel_port: int | None = None


def home() -> Path:
    """The folder that holds `site.json` and the credentials: `EIDOLON_HOME`, or the parent of this environment."""
    configured = os.environ.get("EIDOLON_HOME")
    return Path(configured) if configured else Path(sys.prefix).parent


def credentials_path(site: Site) -> Path:
    """Keep existing HTTPS names where the normalized hostname and port have an unambiguous encoding."""
    origin = server_url(site.server_url)
    url = urlsplit(origin)
    key = url.netloc.replace(":", "_")
    # Legacy local names did not distinguish HTTP and HTTPS.
    if url.hostname in LOOPBACK or "[" in key or len(key) > 230:
        key = "origin~" + hashlib.sha256(origin.encode()).hexdigest()
    return home() / f"credentials-{key}.toml"


def is_foreign(host: str) -> bool:
    name = host.rstrip(".").lower()
    return any(name == domain or name.endswith("." + domain) for domain in FOREIGN_DOMAINS)


def server_url(value: str) -> str:
    """Normalize an SDK origin without accepting private URL parameters or alternative numeric host spellings."""
    match = ORIGIN.fullmatch(value) if isinstance(value, str) else None
    if not match:
        raise SiteError("Use the HTTPS SDK address without a path or credentials.")
    scheme, host, port = match.groups()
    scheme, host = scheme.lower(), host.lower()
    if host.startswith("["):
        try:
            host = f"[{ipaddress.IPv6Address(host[1:-1])}]"
        except ValueError:
            raise SiteError("Invalid IP address.") from None
    else:
        labels = host.split(".")
        if len(host) > 253 or not all(DNS_LABEL.fullmatch(label) for label in labels) or is_foreign(host):
            raise SiteError("Invalid Eidolon Infra host.")
        if labels[-1].isdigit() or re.fullmatch("0x[0-9a-f]*", labels[-1]):
            try:
                ipaddress.IPv4Address(host)
            except ValueError:
                raise SiteError("Invalid IP address.") from None
    if scheme == "http" and host.strip("[]") not in LOOPBACK:
        raise SiteError("HTTP is only available on this computer.")
    if port is not None and not 1 <= int(port) <= 65535:
        raise SiteError("Invalid SDK port.")
    default = 443 if scheme == "https" else 80
    suffix = f":{int(port)}" if port and int(port) != default else ""
    return f"{scheme}://{host}{suffix}"


def load() -> Site:
    path = home() / "site.json"
    try:
        raw = json.loads(path.read_text("utf-8"))
    except FileNotFoundError:
        raise SiteError(f"The Eidolon Infra address is not set: {path} does not exist.") from None
    except ValueError:
        raise SiteError(f"{path} is not valid JSON.") from None
    if isinstance(raw, dict):
        # Only the Host owns the configured default and the stored permission.
        raw.pop("default_server_url", None)
        raw.pop("auto_compute", None)
    try:
        site = Site(**raw)
    except TypeError:
        raise SiteError(f"{path} has unknown or missing settings.") from None
    if (site.tunnel_domain is None) != (site.tunnel_port is None):
        raise SiteError("tunnel_domain and tunnel_port must be set together.")
    return replace(site, server_url=server_url(site.server_url))


def grant_active(site: Site, expected: str) -> bool:
    """Recheck the Host's grant after the account RPC, including changes made by another Host."""
    try:
        raw = json.loads((home() / "site.json").read_text("utf-8"))
    except (OSError, ValueError):
        return False
    return bool(expected and isinstance(raw, dict) and raw.get("server_url") == site.server_url
                and raw.get("auto_compute") == expected)


def apply(site: Site, *, anonymous: bool = False) -> None:
    """Point this process at the site. Call it before the first `import modal`, which reads these settings once."""
    for name in [name for name in os.environ if name.startswith("MODAL_") and name not in KEPT_SETTINGS]:
        del os.environ[name]
    os.environ["MODAL_SERVER_URL"] = site.server_url
    os.environ["MODAL_CONFIG_PATH"] = os.devnull if anonymous else str(credentials_path(site))
    os.environ["MODAL_PROFILE"] = PROFILE
    if site.ca_file is not None:
        os.environ["MODAL_EXTRA_CA_CERT_FILE"] = site.ca_file
        os.environ["SSL_CERT_FILE"] = site.ca_file
    if site.tunnel_domain is not None:
        # A proxy would look the names up itself and miss the tunnel.
        os.environ["MODAL_DISABLE_API_PROXY"] = "1"
        for name in PROXY_SETTINGS:
            os.environ.pop(name, None)
            os.environ.pop(name.upper(), None)
    elif proxy_bypass(urlsplit(site.server_url).hostname or ""):
        # The client's gRPC channel honors NO_PROXY. Its HTTP session, used for large inputs and volume reads, does not.
        os.environ["MODAL_DISABLE_API_PROXY"] = "1"
    _guard_lookups(site)


def _guard_lookups(site: Site) -> None:
    lookup = socket.getaddrinfo
    zone = None if site.tunnel_domain is None else "." + site.tunnel_domain

    def getaddrinfo(host, port, *args, **kwargs):
        name = host.decode() if isinstance(host, bytes) else host
        if isinstance(name, str):
            if is_foreign(name):
                raise socket.gaierror(f"eidolon connects only to Eidolon Infra, not to {name}")
            if zone is not None and name.endswith(zone) and str(port) == "443":
                return lookup("127.0.0.1", site.tunnel_port, *args, **kwargs)
        return lookup(host, port, *args, **kwargs)

    socket.getaddrinfo = getaddrinfo


def console_link(site: Site, link: str) -> str:
    """Allow the site's device approval page or an explicitly configured console origin."""
    if not link.isascii() or any(ord(c) <= 32 for c in link) or "\\" in link:
        raise SiteError("Invalid sign-in page.")
    try:
        page = urlsplit(link)
    except ValueError:
        raise SiteError("Invalid sign-in page.") from None
    if page.path not in {"/authorize", "/api/v1/auth/token-flow"} or page.fragment:
        raise SiteError("Invalid sign-in page.")
    if page.query and (not re.fullmatch(r"port=[0-9]{1,5}", page.query) or not 1 <= int(page.query[5:]) <= 65535):
        raise SiteError("Invalid sign-in port.")
    origin = server_url(site.console_url or f"{page.scheme}://{page.netloc}")
    if site.console_url is None:
        host = urlsplit(site.server_url).hostname
        trusted = {host}
        if host and host.startswith("api.") and host.count(".") >= 2:
            trusted.add("console." + host[4:])
        if page.scheme != "https" or page.hostname not in trusted:
            raise SiteError("Unexpected sign-in host. Check the console address.")
    return origin + page.path + ("?" + page.query if page.query else "")
