"""Which Eidolon Infra site to use, and the process settings that keep the client on it."""

import json
import os
import re
import socket
import sys
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

PROFILE = "eidolon"
#: Settings from the user's own shell that never select a site or an account.
KEPT_SETTINGS = {"MODAL_LOGLEVEL", "MODAL_TRACEBACK"}
PROXY_SETTINGS = ("http_proxy", "https_proxy", "all_proxy")
#: The hosted service this client was written for; `eidolon` never talks to it.
FOREIGN_DOMAINS = ("modal.com", "modal.run", "modal.host")
LOOPBACK = {"localhost", "127.0.0.1", "::1"}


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
    """One file per site, so that changing the address never sends one site's token to another."""
    return home() / f"credentials-{re.sub(r'[^a-z0-9.-]', '_', urlsplit(site.server_url).netloc.lower())}.toml"


def is_foreign(host: str) -> bool:
    name = host.rstrip(".").lower()
    return any(name == domain or name.endswith("." + domain) for domain in FOREIGN_DOMAINS)


def load() -> Site:
    path = home() / "site.json"
    try:
        raw = json.loads(path.read_text("utf-8"))
    except FileNotFoundError:
        raise SiteError(f"The Eidolon Infra address is not set: {path} does not exist.") from None
    except ValueError:
        raise SiteError(f"{path} is not valid JSON.") from None
    try:
        site = Site(**raw)
    except TypeError:
        raise SiteError(f"{path} has unknown or missing settings.") from None
    url = urlsplit(site.server_url)
    if not url.hostname or not (url.scheme == "https" or (url.scheme == "http" and url.hostname in LOOPBACK)):
        raise SiteError(f"The Eidolon Infra address must be an https:// address, not {site.server_url!r}.")
    if is_foreign(url.hostname):
        raise SiteError(f"{url.hostname} is not an Eidolon Infra site.")
    if (site.tunnel_domain is None) != (site.tunnel_port is None):
        raise SiteError("tunnel_domain and tunnel_port must be set together.")
    return site


def apply(site: Site) -> None:
    """Point this process at the site. Call it before the first `import modal`, which reads these settings once."""
    for name in [name for name in os.environ if name.startswith("MODAL_") and name not in KEPT_SETTINGS]:
        del os.environ[name]
    os.environ["MODAL_SERVER_URL"] = site.server_url
    os.environ["MODAL_CONFIG_PATH"] = str(credentials_path(site))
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
    """The sign-in page as the user's browser reaches it."""
    if site.console_url is None:
        return link
    page, console = urlsplit(link), urlsplit(site.console_url)
    return page._replace(scheme=console.scheme, netloc=console.netloc).geturl()
