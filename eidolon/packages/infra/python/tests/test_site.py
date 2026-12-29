"""The command stays on Eidolon Infra, whatever the user's own shell or files say."""

import json
import os
import socket
import subprocess
import sys

import pytest

from eidolon_cli import site as sites


@pytest.fixture
def folder(tmp_path, monkeypatch):
    monkeypatch.setenv("EIDOLON_HOME", str(tmp_path))
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, port, *args, **kwargs: (host, port))
    monkeypatch.setattr(os, "environ", os.environ.copy())
    return tmp_path


def write(folder, **settings):
    (folder / "site.json").write_text(json.dumps(settings))


def test_an_unset_address_is_an_error_and_never_a_default(folder):
    with pytest.raises(sites.SiteError, match="not set"):
        sites.load()


@pytest.mark.parametrize(
    "address",
    ["https://api.modal.com", "https://API.MODAL.COM.", "https://modal.com", "http://api.example.com", "api.example.com", ""],
)
def test_an_address_that_is_not_an_infra_site_is_refused(folder, address):
    write(folder, server_url=address)
    with pytest.raises(sites.SiteError):
        sites.load()


def test_a_name_that_only_looks_similar_is_accepted(folder):
    write(folder, server_url="https://api.notmodal.com")
    assert sites.load().server_url == "https://api.notmodal.com"


def test_unknown_settings_and_half_a_tunnel_are_refused(folder):
    write(folder, server_url="https://api.example.com", token="x")
    with pytest.raises(sites.SiteError, match="unknown"):
        sites.load()
    write(folder, server_url="https://api.example.com", tunnel_domain="example.com")
    with pytest.raises(sites.SiteError, match="together"):
        sites.load()


def test_the_shell_cannot_choose_another_site_or_account(folder):
    os.environ.update(
        MODAL_SERVER_URL="https://api.modal.com",
        MODAL_TOKEN_ID="ak-other",
        MODAL_TOKEN_SECRET="as-other",
        MODAL_ACCESS_TOKEN="other",
        MODAL_PROFILE="other",
        MODAL_ENVIRONMENT="other",
        MODAL_LOGLEVEL="DEBUG",
    )
    write(folder, server_url="https://api.example.com")
    sites.apply(sites.load())
    assert {name: value for name, value in os.environ.items() if name.startswith("MODAL_")} == {
        "MODAL_SERVER_URL": "https://api.example.com",
        "MODAL_CONFIG_PATH": str(folder / "credentials-api.example.com.toml"),
        "MODAL_PROFILE": "eidolon",
        "MODAL_LOGLEVEL": "DEBUG",
    }


@pytest.mark.parametrize("host", ["api.modal.com", "modal.com", b"api.modal.com", "x.modal.run", "Api.Modal.Com."])
def test_the_hosted_service_is_unreachable(folder, host):
    write(folder, server_url="https://api.example.com")
    sites.apply(sites.load())
    with pytest.raises(socket.gaierror):
        socket.getaddrinfo(host, 443)


def test_a_tunnel_moves_only_the_sites_https_hosts(folder):
    os.environ["https_proxy"] = os.environ["HTTPS_PROXY"] = "http://127.0.0.1:1"
    write(folder, server_url="https://api.site.test", tunnel_domain="site.test", tunnel_port=8443)
    sites.apply(sites.load())
    assert socket.getaddrinfo("api.site.test", 443) == ("127.0.0.1", 8443)
    assert socket.getaddrinfo("api.site.test", 80) == ("api.site.test", 80)
    assert socket.getaddrinfo("evilsite.test", 443) == ("evilsite.test", 443)
    assert not {"https_proxy", "HTTPS_PROXY"} & os.environ.keys()


def test_the_sign_in_page_moves_to_the_local_console(folder):
    link = "https://console.site.test/api/v1/auth/token-flow?port=5"
    assert sites.console_link(sites.Site("https://a"), link) == link
    local = sites.Site("https://a", console_url="http://localhost:3000")
    assert sites.console_link(local, link) == "http://localhost:3000/api/v1/auth/token-flow?port=5"


def run(folder, *arguments):
    environment = {**os.environ, "EIDOLON_HOME": str(folder)}
    # The real limit only makes the unreachable site slower to test.
    start = "from eidolon_cli import auth, main; auth.REPLY_SECONDS = 2; main.main()"
    return subprocess.run([sys.executable, "-c", start, *arguments], capture_output=True, text=True, env=environment)


@pytest.mark.parametrize("command", ["setup", "token", "profile", "dashboard", "skills"])
def test_hosted_account_commands_point_to_their_replacement(folder, command):
    write(folder, server_url="https://api.example.com")
    result = run(folder, command)
    assert result.returncode == 2
    assert "use " in result.stderr


def test_indirect_run_stops_before_loading_the_job_or_signing_in(folder, monkeypatch):
    write(folder, server_url="https://api.example.invalid")
    monkeypatch.setenv("DSH_SHELL", "1")
    monkeypatch.delenv("DSH_EIDOLON_RUN", raising=False)
    result = run(folder, "run", "--detach", "job.py")
    assert result.returncode == 2
    assert "no job submitted" in result.stderr
    assert run(folder, "run", "--help").returncode == 0
    assert run(folder, "auth", "status").returncode == 0
    monkeypatch.setenv("DSH_EIDOLON_RUN", "1")
    reviewed = run(folder, "run", "--detach", "job.py")
    assert reviewed.returncode == 3
    assert "not signed in" in reviewed.stderr


def test_without_an_account_status_is_signed_out_and_sign_out_is_harmless(folder):
    write(folder, server_url="https://api.example.invalid")
    status = run(folder, "auth", "status")
    assert (status.returncode, json.loads(status.stdout)) == (0, {"state": "signed-out"})
    logout = run(folder, "auth", "logout")
    assert (logout.returncode, json.loads(logout.stdout)) == (0, {"state": "signed-out", "revoked": True})


def test_an_unreachable_site_keeps_the_account_until_sign_out(folder):
    write(folder, server_url="http://127.0.0.1:9")
    saved = save_token(folder, "127.0.0.1_9")
    status = run(folder, "auth", "status")
    assert (status.returncode, json.loads(status.stdout)["state"]) == (4, "unreachable")
    assert saved.exists()
    logout = run(folder, "auth", "logout")
    assert json.loads(logout.stdout) == {"state": "signed-out", "revoked": False}
    assert not saved.exists()


@pytest.mark.parametrize("arguments", [["app", "list"], ["run", "job.py"], ["python", "job.py"]])
def test_without_an_account_the_message_points_to_the_plugin_page(folder, arguments):
    write(folder, server_url="https://api.example.invalid")
    result = run(folder, *arguments)
    assert result.returncode == 3
    assert "Eidolon Infra plugin page" in result.stderr
    assert "modal" not in result.stderr.lower()


def test_help_describes_infra_and_leaves_out_the_replaced_commands(folder):
    write(folder, server_url="https://api.example.invalid")
    result = run(folder, "--help")
    assert result.returncode == 0
    assert "command line of Eidolon Infra" in result.stdout
    assert "modal.com" not in result.stdout
    assert not {"token", "profile", "setup"} & {line.split()[0] for line in result.stdout.splitlines() if line.strip()}


def save_token(folder, host):
    saved = folder / f"credentials-{host}.toml"
    saved.write_text('[eidolon]\ntoken_id = "ak-1"\ntoken_secret = "as-1"\nactive = true\n')
    saved.chmod(0o600)
    return saved


def test_a_script_runs_with_the_infra_settings(folder):
    write(folder, server_url="https://api.example.com")
    save_token(folder, "api.example.com")
    script = folder / "job.py"
    script.write_text("import os, sys\nprint(os.environ['MODAL_SERVER_URL'], sys.argv[1:])\n")
    result = run(folder, "python", str(script), "--size", "2")
    assert result.stdout.strip() == "https://api.example.com ['--size', '2']"


@pytest.mark.parametrize("command", ["python", "run"])
def test_a_refused_sign_in_points_to_the_plugin_page_instead_of_the_clients_advice(folder, command):
    write(folder, server_url="https://api.example.invalid")
    save_token(folder, "api.example.invalid")
    script = folder / "job.py"
    script.write_text("from modal.exception import AuthError\nraise AuthError('Run `modal token new`')\n")
    result = run(folder, command, str(script))
    assert result.returncode == 3
    assert result.stderr.strip().endswith("Sign in on the Eidolon Infra plugin page in DSH.")
    assert "modal token new" not in result.stdout + result.stderr


def test_another_error_of_a_script_is_left_alone(folder):
    write(folder, server_url="https://api.example.invalid")
    save_token(folder, "api.example.invalid")
    script = folder / "job.py"
    script.write_text("raise ValueError('bad batch size')\n")
    result = run(folder, "python", str(script))
    assert result.returncode == 1
    assert "ValueError: bad batch size" in result.stderr


def test_another_address_does_not_inherit_the_token(folder):
    save_token(folder, "api.example.com")
    write(folder, server_url="https://api.other.invalid")
    assert json.loads(run(folder, "auth", "status").stdout) == {"state": "signed-out"}


@pytest.mark.parametrize(
    ("console", "origin"),
    [("http://localhost:3000", "http://localhost:3000"), (None, "https://console.infra.test")],
)
def test_the_page_that_opens_may_ask_for_the_pending_sign_in(folder, monkeypatch, capsys, console, origin):
    import contextlib
    import types

    import modal.client
    import modal.token_flow

    from eidolon_cli import auth

    site = sites.Site("https://api.infra.test", console_url=console)
    flows = []

    class Flow:
        def __init__(self, client):
            flows.append(self)

        @contextlib.asynccontextmanager
        async def start(self, expires_in_seconds=None):
            self.web_origin = "https://console.infra.test"
            yield "tf-1", "https://console.infra.test/api/v1/auth/token-flow?port=5", "ABCD-EFGH"

        async def finish(self):
            return types.SimpleNamespace(token_id="ak-1", token_secret="as-1", workspace_username="team")

    class Client:
        @staticmethod
        @contextlib.asynccontextmanager
        async def anonymous(server_url):
            yield None

    async def save(*args, **kwargs):
        sites.credentials_path(site).write_text("")

    monkeypatch.setattr(modal.token_flow, "_TokenFlow", Flow)
    monkeypatch.setattr(modal.token_flow, "_set_token", save)
    monkeypatch.setattr(modal.client, "_Client", Client)
    monkeypatch.setattr(auth.webbrowser, "open_new_tab", lambda link: True)

    assert auth.login(site, None) == 0
    assert flows[0].web_origin == origin
    link, complete = map(json.loads, capsys.readouterr().out.splitlines())
    assert link["url"].startswith(origin + "/") and link["opened"] is (console is not None)
    assert complete == {"event": "complete", "workspace": "team"}
