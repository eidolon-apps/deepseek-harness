"""The command stays on Eidolon Infra, whatever the user's own shell or files say."""

import contextlib
import json
import os
import socket
import ssl
import subprocess
import sys
import tomllib
import types

import pytest

from eidolon_cli import auth, main, site as sites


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


@pytest.mark.parametrize("address", [
    "https://name:secret@api.example.com", "https://@api.example.com", "https://api.example.com/auth",
    "https://api.example.com?", "https://api.example.com/#", "https://api.example.com?access=secret",
    "https://api.example.com:0", "https://api.example.com:65536", "https://api.example.com:",
    "https://bad_label.example", "https://api.example.com,https://other.example", "https://api.ex\nample.com",
    "http://127.1", "https://0x7f000001", "https://api.modal.run", "https://app.modal.host",
])
def test_only_sdk_origins_are_accepted(folder, address):
    write(folder, server_url=address)
    with pytest.raises(sites.SiteError) as caught:
        sites.load()
    assert "secret" not in str(caught.value)


def test_host_metadata_does_not_change_the_sdk_origin_or_login(folder):
    write(folder, server_url="HTTPS://API.Example.com:443/", default_server_url="https://other.test", auto_compute="abc")
    site = sites.load()
    assert site == sites.Site("https://api.example.com")
    assert sites.credentials_path(site) == folder / "credentials-api.example.com.toml"
    assert sites.credentials_path(sites.Site("https://a.example:52308/")) == folder / "credentials-a.example_52308.toml"


def test_each_scheme_and_port_has_a_separate_login():
    origins = ["http://localhost", "https://localhost", "http://localhost:443", "https://localhost:80",
               "http://[::1]", "https://[::1]", "https://[::1]:4430"]
    assert len({sites.credentials_path(sites.Site(origin)) for origin in origins}) == len(origins)
    assert sites.credentials_path(sites.Site("https://localhost")).name != "credentials-localhost.toml"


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


@pytest.mark.parametrize("exempt, direct", [("api.site.test", "1"), ("other.test", None)])
def test_only_a_site_that_no_proxy_exempts_is_reached_directly(folder, exempt, direct):
    os.environ.update(https_proxy="http://127.0.0.1:1", no_proxy=exempt, NO_PROXY=exempt)
    write(folder, server_url="https://api.site.test")
    sites.apply(sites.load())
    assert os.environ.get("MODAL_DISABLE_API_PROXY") == direct


def test_the_sign_in_page_moves_to_the_local_console(folder):
    link = "https://console.site.test/api/v1/auth/token-flow?port=5"
    assert sites.console_link(sites.Site("https://api.site.test"), link) == link
    local = sites.Site("https://a", console_url="http://localhost:3000")
    assert sites.console_link(local, link) == "http://localhost:3000/api/v1/auth/token-flow?port=5"


def test_login_uses_the_approved_console_port():
    link = "https://infra.site.test:2222/authorize?port=12345"
    assert sites.console_link(sites.Site("https://infra.site.test:1111"), link) == link


@pytest.mark.parametrize("link", [
    "https://other.site.test/authorize", "https://console.site.test.other/authorize",
    "https://console.site.test@evil.test/authorize", "http://console.site.test/authorize",
    "https://console.site.test/redirect", "https://console.site.test/authorize?next_url=evil",
    "https://console.site.test/authorize?port=70000", "https://console.site.test/authorize#fake",
])
def test_browser_sign_in_only_offers_device_approval_on_a_trusted_origin(link):
    with pytest.raises(sites.SiteError):
        sites.console_link(sites.Site("https://api.site.test"), link)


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


@pytest.mark.parametrize("command", [["run", "--detach", "job.py"], ["deploy", "job.py"], ["python", "job.py"], ["volume", "rm", "data", "x"]])
def test_a_guarded_command_hidden_in_a_script_stops_before_signing_in(folder, monkeypatch, command):
    write(folder, server_url="https://api.example.invalid")
    monkeypatch.setenv("DSH_SHELL", "1")
    monkeypatch.setenv("DSH_EIDOLON_COMMANDS", "image build,shell")
    hidden = run(folder, *command)
    assert hidden.returncode == 2
    assert "nothing was submitted" in hidden.stderr
    monkeypatch.setenv("DSH_EIDOLON_COMMANDS", "run,deploy,python,volume rm")
    reviewed = run(folder, *command)
    assert reviewed.returncode == 3
    assert "not signed in" in reviewed.stderr


def test_help_and_read_only_commands_need_no_review(folder, monkeypatch):
    write(folder, server_url="https://api.example.invalid")
    monkeypatch.setenv("DSH_SHELL", "1")
    monkeypatch.delenv("DSH_EIDOLON_COMMANDS", raising=False)
    assert run(folder, "run", "--help").returncode == 0
    assert run(folder, "auth", "status").returncode == 0
    assert run(folder, "app", "list").returncode == 3


def test_without_an_account_status_is_signed_out_and_sign_out_is_harmless(folder):
    write(folder, server_url="https://api.example.invalid")
    status = run(folder, "auth", "status")
    assert (status.returncode, json.loads(status.stdout)) == (0, {"state": "signed-out"})
    logout = run(folder, "auth", "logout")
    assert (logout.returncode, json.loads(logout.stdout)) == (0, {"state": "signed-out", "revoked": True})


def test_an_unreachable_site_keeps_the_account_until_sign_out(folder):
    write(folder, server_url="http://127.0.0.1:9")
    saved = save_token(sites.credentials_path(sites.load()))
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


def save_token(saved):
    saved.write_text('[eidolon]\ntoken_id = "ak-1"\ntoken_secret = "as-1"\nactive = true\n')
    saved.chmod(0o600)
    return saved


def test_a_script_runs_with_the_infra_settings(folder):
    write(folder, server_url="https://api.example.com")
    save_token(folder / "credentials-api.example.com.toml")
    script = folder / "job.py"
    script.write_text("import os, sys\nprint(os.environ['MODAL_SERVER_URL'], sys.argv[1:])\n")
    result = run(folder, "python", str(script), "--size", "2")
    assert result.stdout.strip() == "https://api.example.com ['--size', '2']"


def test_an_agent_reads_the_whole_address_of_a_deployed_page(folder, monkeypatch):
    monkeypatch.delenv("COLUMNS", raising=False)
    write(folder, server_url="https://api.example.com")
    save_token(folder / "credentials-api.example.com.toml")
    address = f"https://{'w' * 63}.apps.infra.example.com:52308"
    script = folder / "created.py"
    script.write_text(f"""
import modal
from modal._output.manager import OutputManager
from modal._output.status import FunctionCreationStatus
from modal_proto import api_pb2
with modal.enable_output(), OutputManager.get().display_object_tree(), FunctionCreationStatus("web function", "page") as row:
    metadata = api_pb2.FunctionHandleMetadata(web_url="{address}")
    row.set_response(api_pb2.FunctionCreateResponse(handle_metadata=metadata))
""")
    result = run(folder, "python", str(script))
    assert address in result.stdout.split(), result.stdout + result.stderr


@pytest.mark.parametrize("command", ["python", "run"])
def test_a_refused_sign_in_points_to_the_plugin_page_instead_of_the_clients_advice(folder, command):
    write(folder, server_url="https://api.example.invalid")
    save_token(folder / "credentials-api.example.invalid.toml")
    script = folder / "job.py"
    script.write_text("from modal.exception import AuthError\nraise AuthError('Run `modal token new`')\n")
    result = run(folder, command, str(script))
    assert result.returncode == 3
    assert result.stderr.strip().endswith("Sign in on the Eidolon Infra plugin page.")
    assert "modal token new" not in result.stdout + result.stderr


def test_another_error_of_a_script_is_left_alone(folder):
    write(folder, server_url="https://api.example.invalid")
    save_token(folder / "credentials-api.example.invalid.toml")
    script = folder / "job.py"
    script.write_text("raise ValueError('bad batch size')\n")
    result = run(folder, "python", str(script))
    assert result.returncode == 1
    assert "ValueError: bad batch size" in result.stderr


def test_another_address_does_not_inherit_the_token(folder):
    save_token(folder / "credentials-api.example.com.toml")
    write(folder, server_url="https://api.other.invalid")
    assert json.loads(run(folder, "auth", "status").stdout) == {"state": "signed-out"}


@pytest.fixture
def login_flow(folder, monkeypatch):
    import modal.client
    import modal.token_flow
    from modal_proto import api_pb2

    info = api_pb2.TokenInfoGetResponse(
        workspace_name="team", workspace_id="ws-1", token_id="ak-1",
        user_identity=api_pb2.UserIdentity(username="user", user_id="us-1"),
    )
    state = types.SimpleNamespace(info=info)

    class Flow:
        def __init__(self, client):
            state.flow = self

        @contextlib.asynccontextmanager
        async def start(self, expires_in_seconds=None):
            self.web_origin = "https://console.infra.test"
            yield "tf-1", "https://console.infra.test/api/v1/auth/token-flow?port=5", "ABCD-EFGH"

        async def finish(self):
            return types.SimpleNamespace(token_id="ak-1", token_secret="as-1", workspace_username="team")

    class Client:
        def __init__(self, server_url, client_type, *, credentials):
            self.server_url = server_url
            self._stub = self
            assert credentials == ("ak-1", "as-1")

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return None

        async def TokenInfoGet(self, request):
            return info

        @classmethod
        async def from_env(cls):
            return cls(state.origin, 1, credentials=("ak-1", "as-1"))

        @staticmethod
        @contextlib.asynccontextmanager
        async def anonymous(server_url):
            state.origin = server_url
            yield None

    monkeypatch.setattr(modal.token_flow, "_TokenFlow", Flow)
    monkeypatch.setattr(modal.client, "_Client", Client)
    monkeypatch.setattr(auth.webbrowser, "open_new_tab", lambda link: True)
    monkeypatch.setattr(auth, "saved_token", lambda: {"token_id": "ak-1", "token_secret": "as-1"})
    return state


@pytest.mark.parametrize(
    ("console", "origin"),
    [("http://localhost:3000", "http://localhost:3000"), (None, "https://console.infra.test")],
)
def test_the_page_that_opens_may_ask_for_the_pending_sign_in(login_flow, capsys, console, origin):
    site = sites.Site("https://api.infra.test", console_url=console)

    assert auth.login(site, None) == 0
    assert login_flow.flow.web_origin == origin
    link, complete = map(json.loads, capsys.readouterr().out.splitlines())
    assert link["url"].startswith(origin + "/") and link["opened"] is (console is not None)
    assert complete == {"event": "complete", "workspace": "team"}
    path = sites.credentials_path(site)
    assert tomllib.loads(path.read_text())["eidolon"]["server_url"] == site.server_url
    assert path.stat().st_mode & 0o777 == 0o600


def test_switch_verifies_new_account_without_changing_the_active_site(folder, login_flow, capsys):
    write(folder, server_url="https://old.test", console_url="http://localhost:3000", ca_file="old.pem")
    old = save_token(folder / "credentials-old.test.toml")
    before = old.read_bytes()
    target = "https://api.infra.test"
    assert main._auth(["login", "--server-url", target, "--host"], None) == 0
    assert login_flow.origin == target
    assert "MODAL_EXTRA_CA_CERT_FILE" not in os.environ
    assert os.environ["MODAL_CONFIG_PATH"] == os.devnull
    assert sites.load().server_url == "https://old.test"
    assert old.read_bytes() == before
    body = capsys.readouterr().out
    assert "ak-1" not in body and "as-1" not in body
    link, complete = map(json.loads, body.splitlines())
    assert link["url"].startswith("https://console.infra.test/")
    assert complete.pop("event") == "complete"
    assert complete["state"] == "connected" and complete["user_id"] == "us-1" and complete["workspace_id"] == "ws-1"
    assert len(complete["login_key"]) == 64
    assert auth.status(host=True) == 0
    assert json.loads(capsys.readouterr().out) == complete
    assert auth.status() == 0
    assert json.loads(capsys.readouterr().out) == {"state": "connected", "workspace": "team", "user": "user"}


def test_an_unverified_relogin_keeps_the_previous_account(folder, login_flow):
    old = folder / "credentials-api.infra.test.toml"
    old.write_text("previous account")
    login_flow.info.ClearField("workspace_id")
    with pytest.raises(sites.SiteError, match="verify"):
        auth.login(sites.Site("https://api.infra.test"), None, host=True)
    assert old.read_text() == "previous account"


def test_host_permission_tracks_site_workspace_user_and_login(login_flow, monkeypatch):
    login_flow.origin = "https://api.infra.test"
    key = auth._current(host=True)["login_key"]
    assert auth.matches_login(key)
    login_flow.origin = "https://api.infra.test:4431"
    assert not auth.matches_login(key)
    login_flow.origin = "https://api.infra.test"
    login_flow.info.workspace_id = "ws-2"
    assert not auth.matches_login(key)
    login_flow.info.workspace_id = "ws-1"
    login_flow.info.user_identity.user_id = "us-2"
    assert not auth.matches_login(key)
    login_flow.info.user_identity.user_id = "us-1"
    monkeypatch.setattr(auth, "saved_token", lambda: {"token_id": "ak-1", "token_secret": "as-other"})
    assert not auth.matches_login(key)
    login_flow.info.service_user_identity.service_user_id = "us-1"
    assert auth._current(host=True)["user_id"] == "service:us-1"


def test_agent_shell_cannot_retarget_login_or_request_a_host_binding(folder, monkeypatch):
    monkeypatch.setenv("DSH_SHELL", "1")
    for args in (["status", "--host"], ["login", "--server-url", "https://new.example"]):
        result = run(folder, "auth", *args)
        assert result.returncode == 2
        assert "Plugins page" in result.stderr
        assert not result.stdout


def test_changed_destination_or_login_refuses_before_loading_user_code(folder, monkeypatch, capsys):
    write(folder, server_url="https://api.infra.test")
    monkeypatch.setattr(sys, "argv", ["eidolon", "python", "job.py"])
    monkeypatch.setattr(main, "_python", lambda _: pytest.fail("user code should not run"))
    monkeypatch.setattr(auth, "_current", lambda *, host: {"state": "unreachable"})
    for field, expected in [("DSH_EIDOLON_SITE", 2), ("DSH_EIDOLON_LOGIN", 3)]:
        monkeypatch.setenv(field, "do-not-echo")
        with pytest.raises(SystemExit) as result:
            main.main()
        assert result.value.code == expected
        assert "do-not-echo" not in capsys.readouterr().err
        assert field not in os.environ


def test_user_script_does_not_inherit_login_binding(folder, login_flow, monkeypatch, capsys):
    login_flow.origin = "https://api.infra.test"
    write(folder, server_url=login_flow.origin, auto_compute="granted")
    monkeypatch.setenv("DSH_EIDOLON_SITE", login_flow.origin)
    monkeypatch.setenv("DSH_EIDOLON_LOGIN", auth._current(host=True)["login_key"])
    monkeypatch.setenv("DSH_EIDOLON_GRANT", "granted")
    script = folder / "job.py"
    script.write_text("import os\nprint(any(key.startswith('DSH_EIDOLON_') for key in os.environ))\n")
    monkeypatch.setattr(sys, "argv", ["eidolon", "python", str(script)])
    with pytest.raises(SystemExit) as result:
        main.main()
    assert result.value.code == 0
    assert capsys.readouterr().out.strip() == "False"


@pytest.mark.parametrize("replacement", [None, "another-grant"])
def test_permission_revoked_during_the_account_check_prevents_dispatch(folder, monkeypatch, capsys, replacement):
    site = "https://api.infra.test"
    write(folder, server_url=site, auto_compute="granted")
    monkeypatch.setenv("DSH_EIDOLON_LOGIN", "binding")
    monkeypatch.setenv("DSH_EIDOLON_GRANT", "granted")
    monkeypatch.setattr(sys, "argv", ["eidolon", "python", "job.py"])
    monkeypatch.setattr(main, "_python", lambda _: pytest.fail("user code should not run"))

    def checked(key):
        write(folder, server_url=site, **({"auto_compute": replacement} if replacement else {}))
        return True

    monkeypatch.setattr(auth, "matches_login", checked)
    with pytest.raises(SystemExit) as result:
        main.main()
    assert result.value.code == 2
    error = capsys.readouterr().err
    assert "Request approval again" in error
    assert "granted" not in error and "binding" not in error


@pytest.mark.parametrize("field", ["DSH_EIDOLON_LOGIN", "DSH_EIDOLON_GRANT"])
def test_incomplete_automatic_permission_cannot_start_a_job(folder, monkeypatch, capsys, field):
    write(folder, server_url="https://api.infra.test", auto_compute="granted")
    monkeypatch.setenv(field, "granted")
    monkeypatch.setattr(auth, "matches_login", lambda _: True)
    monkeypatch.setattr(sys, "argv", ["eidolon", "python", "job.py"])
    with pytest.raises(SystemExit) as result:
        main.main()
    assert result.value.code == 2
    assert "Request approval again" in capsys.readouterr().err


@pytest.mark.parametrize("active", [True, False])
def test_probe_calls_public_health_rpc_without_config_or_account_writes(folder, monkeypatch, capsys, active):
    from grpclib.health.service import Health
    from grpclib.testing import ChannelFor
    from modal._utils import grpc_utils

    target = "https://api.infra.test:4431"
    write(folder, server_url=target if active else "https://old.test", ca_file="test.pem")
    save_token(folder / "credentials-api.infra.test_4431.toml")
    before = {p.name: p.read_bytes() for p in folder.iterdir()}
    monkeypatch.setenv("MODAL_TOKEN_ID", "ak-unused")
    monkeypatch.setenv("MODAL_TOKEN_SECRET", "as-unused")

    def channel(origin):
        assert origin == target
        assert os.environ["MODAL_CONFIG_PATH"] == os.devnull
        assert "MODAL_TOKEN_ID" not in os.environ and "MODAL_TOKEN_SECRET" not in os.environ
        assert ("MODAL_EXTRA_CA_CERT_FILE" in os.environ) == active
        return ChannelFor([Health()])

    monkeypatch.setattr(grpc_utils, "create_channel", channel)
    assert main._auth(["probe", target], None) == 0
    assert json.loads(capsys.readouterr().out) == {"ok": True}
    assert {p.name: p.read_bytes() for p in folder.iterdir()} == before


@pytest.mark.parametrize(("error", "reason"), [
    (ssl.SSLCertVerificationError("sensitive"), "tls"), (TimeoutError(), "timeout"),
    (ConnectionRefusedError("sensitive"), "unavailable"), (None, "not-sdk"),
])
def test_probe_returns_only_a_safe_failure_reason(folder, monkeypatch, capsys, error, reason):
    from grpclib.const import Status
    from grpclib.exceptions import GRPCError

    async def health(target):
        raise error or GRPCError(Status.UNIMPLEMENTED, "sensitive")

    monkeypatch.setattr(auth, "_health", health)
    assert auth.probe("https://api.infra.test") == 4
    assert json.loads(capsys.readouterr().out) == {"ok": False, "reason": reason}
    assert auth.probe("https://user:sensitive@api.infra.test") == 4
    assert json.loads(capsys.readouterr().out) == {"ok": False, "reason": "invalid"}
