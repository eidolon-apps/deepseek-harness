"""Stage a pinned, public model in the connected workspace. Site transfers require an explicit second command."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
from learner import cache_key  # noqa: E402

HOSTS = ("huggingface.co", "hf-mirror.com")
VOLUME = "eidolon-model-cache"


def files(meta, model, revision):
    """Reduce Hub metadata to model assets and checksums. Do not import repository code."""
    if meta["sha"] != revision or meta["id"] != model:
        raise ValueError("The Hub manifest names a different model or revision.")
    assets = {}
    for item in meta["siblings"]:
        name = item["rfilename"]
        if not name.endswith((".json", ".txt", ".safetensors")) and name != "LICENSE":
            continue
        if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*", name) or name in assets:
            raise ValueError("Only unique model file names without directories can be staged.")
        size = item["size"]
        if type(size) is not int or size < 0:
            raise ValueError("Invalid model file size.")
        if "lfs" in item:
            expected = item["lfs"]["sha256"]
            if not re.fullmatch(r"[0-9a-f]{64}", expected):
                raise ValueError("Missing large-file checksum.")
        else:
            expected = item["blobId"]
            if not re.fullmatch(r"[0-9a-f]{40}", expected) or name.endswith(".safetensors"):
                raise ValueError("Expected a Git object id for metadata and SHA-256 for model weights.")
        assets[name] = {"size": size, "digest": expected}
    if "config.json" not in assets or not any(k.endswith(".safetensors") for k in assets):
        raise ValueError("Choose a model with config.json and safetensors weights.")
    return assets


def verify(stream, info, output=None):
    """Count bytes and verify a large file or a small Git object while streaming."""
    size = info["size"]
    if len(info["digest"]) == 64:
        h = hashlib.sha256()
    else:
        h = hashlib.sha1(f"blob {size}\0".encode(), usedforsecurity=False)
    count = 0
    while chunk := stream.read(1024 * 1024):
        count += len(chunk)
        if count > size:
            raise ValueError("Model file exceeds the declared size.")
        h.update(chunk)
        if output is not None:
            output.write(chunk)
    if count != size or h.hexdigest() != info["digest"]:
        raise ValueError("Model file is incomplete or changed.")


def fill(destination, source, model, revision, assets):
    """Keep complete cached files, reject conflicts and verify all missing files before publishing."""
    if source not in HOSTS:
        raise ValueError("Select an allowed model host.")
    cache_key(model, revision)
    if destination.is_symlink():
        raise ValueError("Model directory cannot be a link.")
    if destination.exists() and any(p.name not in assets for p in destination.iterdir()):
        raise ValueError("Model directory contains unexpected files.")
    with tempfile.TemporaryDirectory() as tmp:
        downloaded = []
        for name, info in assets.items():
            target = destination / name
            if target.is_symlink():
                raise ValueError("Model files cannot be links.")
            if target.exists():
                with target.open("rb") as stream:
                    verify(stream, info)
                continue
            url = f"https://{source}/{model}/resolve/{revision}/{name}?download=true"
            with urllib.request.urlopen(url, timeout=120) as response, (Path(tmp) / name).open("xb") as out:
                verify(response, info, out)
            downloaded.append(name)
        destination.mkdir(parents=True, exist_ok=True)
        for name in downloaded:
            with (Path(tmp) / name).open("rb") as src, (destination / name).open("xb") as dest:
                shutil.copyfileobj(src, dest)
        return len(downloaded)


def fetch(source, model, revision, assets):
    """Run in the selected workspace. Read only the public model host and publish to its model cache."""
    import modal

    if modal.is_local():
        raise RuntimeError("Staging requires a site worker.")
    directory = Path("/cache") / cache_key(model, revision)
    added = fill(directory, source, model, revision, assets)
    if added:
        modal.Volume.from_name(VOLUME).commit()
    return added


def at_site(source, model, revision, assets):
    """Dispatch only through the connected CLI. Do not return success without confirmed release."""
    import modal

    sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "train"))
    from identity import identity
    from launch import live_tasks

    account = identity()
    image = modal.Image.debian_slim(python_version="3.13").add_local_file(
        str(Path(__file__).with_name("learner.py")), "/root/learner.py"
    )
    app = modal.App("eidolon-stage-" + str(uuid.uuid4()), include_source=False)
    app.function(
        image=image.add_local_file(__file__, "/root/stage.py"), env={"PYTHONPATH": "/root"},
        volumes={"/cache": modal.Volume.from_name(VOLUME, create_if_missing=True)},
        timeout=1200, memory=4096, retries=0, max_containers=1, single_use_containers=True,
    )(fetch)
    try:
        app.deploy()
        if identity() != account:
            raise RuntimeError("Reconnect to the approved staging workspace.")
        call = modal.Function.from_name(app.name, "fetch").spawn(source, model, revision, assets)
        added = call.get(timeout=1500)
    finally:
        if app.app_id:
            app.stop()
            for _ in range(90):
                if app.info(refresh=True).lifecycle.state.name == "STOPPED" and live_tasks(app.app_id) == 0:
                    break
                time.sleep(1)
            else:
                raise RuntimeError("Staging release unconfirmed.")
    return {"added": added, "state": "STOPPED", "tasks": 0, "callDigest": hashlib.sha256(call.object_id.encode()).hexdigest()}


def connected_cli():
    """Use the configured DSH installation or the client already selected in the shell."""
    home = os.environ.get("EIDOLON_HOME")
    if home:
        command = "Scripts/eidolon.exe" if os.name == "nt" else "bin/eidolon"
        return str((Path(home) / "cli" / command).absolute())
    command = shutil.which("eidolon")
    if not command:
        raise RuntimeError("Select the connected Eidolon Infra CLI.")
    return str(Path(command).absolute())


def from_host(model, revision, assets):
    """Upload verified assets using the local CLI. Keep the user-selected workspace fixed."""
    key = cache_key(model, revision)
    cli = connected_cli()
    identity = [cli, "python", str(Path(__file__).resolve().parents[3] / "train/identity.py")]
    account = json.loads(subprocess.check_output(identity))
    with tempfile.TemporaryDirectory() as tmp:
        fill(Path(tmp), HOSTS[0], model, revision, assets)
        names = json.loads(subprocess.check_output([cli, "volume", "list", "--json"]))
        if account != json.loads(subprocess.check_output(identity)):
            raise RuntimeError("Site or account changed during download.")
        if not any(item["name"] == VOLUME for item in names):
            subprocess.run([cli, "volume", "create", VOLUME], check=True)
            if account != json.loads(subprocess.check_output(identity)):
                raise RuntimeError("Site or account changed before upload.")
        subprocess.run([cli, "volume", "put", VOLUME, tmp, key], check=True)


def main(model, revision, manifest, site_download):
    """Write a public metadata file or stage a model. Never launch remote code from the download-only command."""
    cache_key(model, revision)
    result = {"model": model, "revision": revision}
    if site_download:
        if manifest is None:
            raise ValueError("Create the approved Hub manifest first.")
        assets = files(json.loads(manifest.read_bytes()), model, revision)
        result.update(at_site(site_download, model, revision, assets))
    else:
        url = f"https://huggingface.co/api/models/{model}/revision/{revision}?blobs=true"
        with urllib.request.urlopen(url, timeout=60) as response:
            meta = json.load(response)
        assets = files(meta, model, revision)
        if manifest:
            with manifest.open("x") as out:
                json.dump(meta, out)
        else:
            from_host(model, revision, assets)
    print(json.dumps(dict(**result, files=len(assets))))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model")
    parser.add_argument("revision")
    parser.add_argument("--manifest", type=Path)
    parser.add_argument("--site-download", choices=HOSTS)
    main(**vars(parser.parse_args()))
