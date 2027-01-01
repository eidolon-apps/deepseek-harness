"""Large inputs and volume reads reach a site that NO_PROXY exempts, against a local stand-in for the site."""

import asyncio
import contextlib
import hashlib
import json
import os
import subprocess
import sys
import threading

import grpclib
import pytest
from aiohttp import web
from grpclib.server import Server
from modal._utils.http_utils import run_temporary_http_server
from modal_proto import api_grpc, api_pb2

STORED = b"stored result" * 1000
#: The proxy of the user's shell. Nothing listens on this port, so a request sent through it fails.
DEAD_PROXY = "http://127.0.0.1:9"
JOB = """
import modal
call = modal.Function.from_name("app", "run").spawn({"content": "x" * 20_000})
data = b"".join(modal.Volume.from_name("results").read_file("run/model.bin"))
print(call.object_id, len(data))
"""


class Site(api_grpc.ModalClientBase):
    """Answers only the calls of one submission and one volume read. Every other call is unimplemented."""

    def __init__(self, files):
        self.files = files
        self.inputs = []

    async def ClientHello(self, stream):
        await stream.recv_message()
        await stream.send_message(api_pb2.ClientHelloResponse())

    async def FunctionGet(self, stream):
        await stream.recv_message()
        metadata = api_pb2.FunctionHandleMetadata(function_name="run", function_type=api_pb2.Function.FUNCTION_TYPE_FUNCTION)
        function = api_pb2.FunctionData(ranked_functions=[api_pb2.FunctionData.RankedFunction(function=api_pb2.Function(function_name="run"))])
        await stream.send_message(api_pb2.FunctionGetResponse(function_id="fu-1", handle_metadata=metadata, function=function))

    async def BlobCreate(self, stream):
        await stream.recv_message()
        await stream.send_message(api_pb2.BlobCreateResponse(blob_ids=["bl-1"], upload_urls=api_pb2.UploadUrlList(items=[f"{self.files}/input"])))

    async def FunctionMap(self, stream):
        request = await stream.recv_message()
        self.inputs += [row.input.args_blob_id for row in request.pipelined_inputs]
        rows = [api_pb2.FunctionPutInputsResponseItem(input_id="in-1")]
        await stream.send_message(api_pb2.FunctionMapResponse(function_call_id="fc-1", pipelined_inputs=rows))

    async def VolumeGetOrCreate(self, stream):
        await stream.recv_message()
        await stream.send_message(api_pb2.VolumeGetOrCreateResponse(volume_id="vo-1"))

    async def VolumeGetFile2(self, stream):
        await stream.recv_message()
        await stream.send_message(api_pb2.VolumeGetFile2Response(get_urls=[f"{self.files}/output"], size=len(STORED), len=len(STORED)))


async def _unimplemented(self, stream):
    raise grpclib.GRPCError(grpclib.const.Status.UNIMPLEMENTED)


for _name in Site.__abstractmethods__:
    setattr(Site, _name, _unimplemented)
Site.__abstractmethods__ = frozenset()


@contextlib.contextmanager
def serve():
    """Run the site on two loopback ports: one for calls, one for the content of inputs and files."""
    ready, stop, running = threading.Event(), None, {}

    async def work():
        nonlocal stop
        stop = asyncio.Event()
        running["loop"] = asyncio.get_running_loop()

        async def receive(request):
            content = await request.read()
            running["received"] = len(content)
            return web.Response(headers={"ETag": f'"{hashlib.md5(content).hexdigest()}"'})

        async def send(request):
            return web.Response(body=STORED)

        app = web.Application(client_max_size=1 << 24)
        app.router.add_put("/input", receive)
        app.router.add_get("/output", send)
        async with run_temporary_http_server(app) as files:
            site = running["site"] = Site(files)
            server = Server([site])
            await server.start("127.0.0.1", 0)
            running["port"] = server._server.sockets[0].getsockname()[1]
            ready.set()
            await stop.wait()
            server.close()
            await server.wait_closed()

    thread = threading.Thread(target=asyncio.run, args=(work(),))
    thread.start()
    assert ready.wait(10)
    try:
        yield running
    finally:
        running["loop"].call_soon_threadsafe(stop.set)
        thread.join(10)


@pytest.fixture
def job(tmp_path):
    def start(port, **environment):
        origin = f"http://127.0.0.1:{port}"
        (tmp_path / "site.json").write_text(json.dumps({"server_url": origin}))
        (tmp_path / "job.py").write_text(JOB)
        script = (
            "import os\nfrom eidolon_cli import main, site\n"
            "path = site.credentials_path(site.load())\n"
            "path.write_text('[eidolon]\\ntoken_id = \"ak-test\"\\ntoken_secret = \"as-test\"\\n')\n"
            "main.main()\n"
        )
        kept = {name: value for name, value in os.environ.items() if not name.lower().endswith("_proxy") and not name.startswith(("MODAL_", "DSH_"))}
        return subprocess.run(
            [sys.executable, "-c", script, "python", str(tmp_path / "job.py")], capture_output=True, text=True, timeout=60,
            env={**kept, "EIDOLON_HOME": str(tmp_path), **environment},
        )
    return start


def test_an_exempt_site_receives_large_inputs_and_volume_reads_directly(job):
    with serve() as site:
        result = job(site["port"], HTTPS_PROXY=DEAD_PROXY, HTTP_PROXY=DEAD_PROXY, NO_PROXY="127.0.0.1")
    assert result.returncode == 0, result.stderr[-2000:]
    assert result.stdout.split() == ["fc-1", str(len(STORED))]
    # The content itself traveled over HTTP, not inside the call.
    assert site["site"].inputs == ["bl-1"]
    assert site["received"] > 20_000
