#!/usr/bin/env python3
"""Build and smoke the current tracked working bytes in Docker-emulated ARM64.

Run from any cwd with Python 3, Git and a working local Docker engine. CLI options
bound each phase and select an exclusive retained output directory. No host
emulator setup is performed. Failure/interrupt retains available receipts and
attempts bounded removal of only this invocation's named containers, even if
artifact persistence fails (reported as failure). Success is emulated evidence,
never native hardware qualification. See docs/mkchad/v2-release.md.
"""
import argparse
from contextlib import ExitStack
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tarfile
import time
import uuid

ASSETS = (
    "script/mkchad/qualify-arm64-docker.py",
    "script/mkchad/arm64-docker/Dockerfile",
    "script/mkchad/arm64-docker/entrypoint.sh",
    "script/mkchad/arm64-docker/entrypoint.py",
    "script/mkchad/arm64-docker/test_launcher.py",
)
PROFILE = "docker-emulated-arm64"
NODE_IMAGE = "node:24-bookworm"
BUN_IMAGE = "oven/bun:1.4.2-debian"


def _json(file, value):
    file.write_text(json.dumps(value, indent=2) + "\n")


def _sha(file):
    digest = hashlib.sha256()
    with file.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _git(repo, *args):
    return subprocess.check_output(
        ["git", "-C", str(repo), *args], timeout=30,
        env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"},
    )


def _snapshot(repo, output):
    entries = {}
    for entry in _git(repo, "ls-files", "--stage", "-z").split(b"\0"):
        if not entry:
            continue
        meta, name = entry.split(b"\t", 1)
        mode, _, stage = meta.decode().split()
        if stage != "0" or mode == "160000":
            raise ValueError("Resolve unmerged entries/submodules before snapshotting")
        entries[os.fsdecode(name)] = mode
    for name in ASSETS:
        entries.setdefault(name, "100644")
    files, deleted, tree = [], [], {}
    archive = output / "source.tar.gz"
    with tarfile.open(archive, "w:gz") as tar:
        for name in sorted(entries):
            file = repo / name
            if not file.exists() and not file.is_symlink():
                if name in ASSETS:
                    raise ValueError(f"Missing launcher asset: {name}")
                deleted.append(name)
                continue
            link = file.is_symlink()
            data = os.fsencode(os.readlink(file)) if link else file.read_bytes()
            mode = "120000" if link else ("100755" if file.stat().st_mode & 0o111 else "100644")
            files.append({"path": name, "mode": mode, "sha256": hashlib.sha256(data).hexdigest()})
            node = tree
            parts = name.split("/")
            for part in parts[:-1]:
                node = node.setdefault(part, {})
            node[parts[-1]] = (mode, hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).digest())
            info = tarfile.TarInfo("source/" + name)
            info.mode = 0o755 if mode == "100755" else 0o644
            if link:
                info.type, info.linkname = tarfile.SYMTYPE, os.fsdecode(data)
                tar.addfile(info)
            else:
                info.size = len(data)
                tar.addfile(info, io.BytesIO(data))

        def tree_hash(node):
            payload = b""
            for name in sorted(node, key=lambda key: key + ("/" if isinstance(node[key], dict) else "")):
                entry = node[name]
                mode, digest = ("40000", tree_hash(entry)) if isinstance(entry, dict) else entry
                payload += mode.encode() + b" " + os.fsencode(name) + b"\0" + digest
            return hashlib.sha1(b"tree " + str(len(payload)).encode() + b"\0" + payload).digest()

        manifest = {
            "baselineCommit": _git(repo, "rev-parse", "HEAD").decode().strip(),
            "baselineTree": _git(repo, "rev-parse", "HEAD^{tree}").decode().strip(),
            "sourceTree": tree_hash(tree).hex(), "files": files, "deleted": deleted,
            "includedLauncherAssets": list(ASSETS),
            "stagedChanges": _git(repo, "diff", "--cached", "--name-status", "-z").decode(),
            "unstagedChanges": _git(repo, "diff", "--name-status", "-z").decode(),
        }
        data = (json.dumps(manifest, indent=2) + "\n").encode()
        info = tarfile.TarInfo("source-manifest.json")
        info.size, info.mode = len(data), 0o644
        tar.addfile(info, io.BytesIO(data))
    manifest["archiveSha256"] = _sha(archive)
    _json(output / "source-manifest.json", manifest)
    return manifest


def _bounded(value):
    number = int(value)
    if not 1 <= number <= 86400:
        raise argparse.ArgumentTypeError("seconds must be in 1..86400")
    return number


def _scale(value):
    number = int(value)
    if not 1 <= number <= 10:
        raise argparse.ArgumentTypeError("timeout scale must be in 1..10")
    return number


def _main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, help="fresh output path (existing paths refuse)")
    parser.add_argument("--timeout-scale", type=_scale, default=4)
    for name, default in (("docker", 600), ("image", 1800), ("install", 1800), ("build", 3600), ("smoke", 3600)):
        parser.add_argument(f"--{name}-timeout", type=_bounded, default=default, help=f"seconds (default {default})")
    args = parser.parse_args()
    repo = Path(__file__).resolve().parents[2]
    token = uuid.uuid4().hex
    output = (args.output or Path("/tmp/mkchad-v1/opencode-v2-port") / f"arm64-docker-{token}").absolute()
    output.mkdir(mode=0o700, parents=True, exist_ok=False)
    print(f"Docker-emulated ARM64 evidence: {output}", flush=True)
    artifacts = output / "artifacts"
    artifacts.mkdir()
    result = {"executionProfile": PROFILE, "nativeHardwareQualification": False, "status": "running",
              "output": str(output), "commands": [], "cleanup": [], "bounds": vars(args) | {"output": str(output)}}
    names = []
    docker = shutil.which("docker")

    def command(argv, label, bound):
        log = output / f"{label}.log"
        diagnostic = output / f"{label}.stderr"
        receipt = {"argv": argv, "log": str(log), "stderr": str(diagnostic), "boundSeconds": bound, "started": time.time(), "timeout": False}
        result["commands"].append(receipt)
        _json(output / "result.json", result)
        print(f"[{label}] running; limit {bound}s; log: {log}", flush=True)
        with log.open("wb") as stream, diagnostic.open("wb") as errors:
            child = subprocess.Popen(argv, stdout=stream, stderr=errors)
            try:
                code = child.wait(timeout=bound)
                receipt["exit"] = code
                if code:
                    raise RuntimeError(f"{label} exited {code}; see {log} and {diagnostic}")
            except BaseException as error:
                receipt["timeout"] = isinstance(error, subprocess.TimeoutExpired)
                child.kill()
                child.wait(timeout=10)
                raise
            finally:
                receipt.update(exit=child.returncode, ended=time.time())
                _json(output / "result.json", result)
        return log.read_text()

    def interrupted(signum, _frame):
        raise InterruptedError(f"Interrupted by signal {signum}")

    def persistence_error(file, error):
        message = f"Could not persist {file}: {type(error).__name__}: {error}"
        result.setdefault("persistenceErrors", []).append(message)
        result["status"] = "failed"
        print(message, file=sys.stderr, flush=True)

    def save_cleanup():
        try:
            _json(output / "result.json", result)
        except OSError as error:
            persistence_error(output / "result.json", error)

    previous = {sig: signal.signal(sig, interrupted) for sig in (signal.SIGINT, signal.SIGTERM)}
    try:
        if not docker:
            raise RuntimeError("Docker CLI is required; install/configure Docker on the operator host")
        manifest = _snapshot(repo, output)
        result["sourceTree"] = manifest["sourceTree"]
        context = output / "image-context"
        context.mkdir()
        # Build context comes from the same bytes as the source receipt.
        with tarfile.open(output / "source.tar.gz") as tar:
            for name in ("Dockerfile", "entrypoint.sh", "entrypoint.py"):
                member = tar.extractfile(f"source/script/mkchad/arm64-docker/{name}")
                (context / name).write_bytes(member.read())
        command([docker, "version", "--format", "{{json .}}"], "docker-version", args.docker_timeout)
        images = []
        for index, ref in enumerate((NODE_IMAGE, BUN_IMAGE)):
            command([docker, "pull", "--platform=linux/arm64", ref], f"pull-{index}", args.docker_timeout)
            info = json.loads(command([docker, "image", "inspect", ref], f"image-{index}", args.docker_timeout))[0]
            if info["Architecture"] != "arm64" or info["Os"] != "linux":
                raise RuntimeError(f"Image {ref} did not resolve to Linux ARM64")
            images.append(info)
            if index == 0:
                name = f"mkchad-arm64-{token}-preflight"
                names.append(name)
                try:
                    command([docker, "run", "--platform=linux/arm64", "--name", name, "--network=none",
                             "--entrypoint", "node", info["Id"], "-e",
                             'console.log(JSON.stringify({arch:process.arch,node:process.version}));'
                             'if(process.arch!=="arm64" || !process.version.startsWith("v24.")) process.exit(1)'],
                            "arm64-preflight", args.docker_timeout)
                except RuntimeError as error:
                    raise RuntimeError(f"ARM64 execution preflight failed. If binfmt is absent, the operator may explicitly run:\n"
                                       f"docker run --privileged --rm tonistiigi/binfmt --install arm64\n{error}") from error
        result["baseImages"] = images
        _json(output / "images.json", images)
        image = f"mkchad-arm64-u29:{token}"
        result["toolsImageTag"] = image
        pins = [info.get("RepoDigests", [])[0] if info.get("RepoDigests") else info["Id"] for info in images]
        command([docker, "build", "--platform=linux/arm64", "--tag", image,
                 "--build-arg", f"NODE_IMAGE={pins[0]}", "--build-arg", f"BUN_IMAGE={pins[1]}", str(context)],
                "tools-build", args.image_timeout)
        tools = json.loads(command([docker, "image", "inspect", image], "tools-image", args.docker_timeout))[0]
        result["toolsImage"] = tools
        name = f"mkchad-arm64-{token}-qualification"
        names.append(name)
        command([docker, "create", "--platform=linux/arm64", "--name", name, "--init",
                 "--user", f"{os.getuid()}:{os.getgid()}",
                 "--mount", f"type=bind,src={output / 'source.tar.gz'},dst=/input/source.tar.gz,readonly",
                 "--mount", f"type=bind,src={artifacts},dst=/out", tools["Id"],
                 str(args.install_timeout), str(args.build_timeout), str(args.smoke_timeout), str(args.timeout_scale)],
                "create", args.docker_timeout)
        command([docker, "start", "--attach", name], "qualification",
                args.install_timeout + args.build_timeout + args.smoke_timeout + 600)
        state = json.loads(command([docker, "inspect", name], "container-state", args.docker_timeout))[0]["State"]
        result["containerState"] = state
        if state["Running"] or state["ExitCode"] != 0:
            raise RuntimeError("Container did not finish successfully")
        smoke = json.loads((artifacts / "smoke-evidence.json").read_text())
        inner = json.loads((artifacts / "container-result.json").read_text())
        if not (inner["status"] == smoke["status"] == "passed"
                and smoke["executionProfile"] == inner["executionProfile"] == PROFILE
                and smoke["measuredPlatform"] == "linux" and smoke["measuredArch"] == "arm64"
                and smoke["target"] == "linux-arm64" and smoke["timeoutScale"] == args.timeout_scale
                and smoke["sourceTree"] == manifest["sourceTree"]
                and smoke["sourceCommit"] == manifest["baselineCommit"]
                and smoke["tarballSha256"] == _sha(artifacts / inner["package"])
                and "U29_EMBEDDED_PTY" in smoke["helper"]["snapshot"]["text"]
                and smoke["teardownErrors"] == []):
            raise RuntimeError("Missing/mismatched passed ARM64 installed smoke evidence")
        result["status"] = "passed"
    except (Exception, KeyboardInterrupt) as error:
        result.update(status="failed", error=f"{type(error).__name__}: {error}")
        print(result["error"], file=sys.stderr, flush=True)
    finally:
        # Ignore a second interrupt only during exact, individually bounded cleanup.
        for sig in previous:
            signal.signal(sig, signal.SIG_IGN)
        # Do not persist a pass before cleanup and its final receipt are complete.
        if result["status"] == "passed":
            result["status"] = "running"
        for name in reversed(names):
            label = f"cleanup-{len(result['cleanup'])}"
            log, diagnostic = output / f"{label}.log", output / f"{label}.stderr"
            receipt = {"argv": [docker, "rm", "--force", name], "log": str(log), "stderr": str(diagnostic),
                       "boundSeconds": args.docker_timeout, "started": time.time(), "timeout": False, "exit": None}
            cleanup = {"container": name, "removed": False}
            result["commands"].append(receipt)
            result["cleanup"].append(cleanup)
            save_cleanup()
            streams, stack, child = [], ExitStack(), None
            # Artifact storage cannot gate exact removal; failed log opens inherit the console.
            for file in (log, diagnostic):
                try:
                    streams.append(stack.enter_context(file.open("wb")))
                except OSError as error:
                    persistence_error(file, error)
                    streams.append(None)
            try:
                child = subprocess.Popen(receipt["argv"], stdout=streams[0], stderr=streams[1])
                try:
                    code = child.wait(timeout=args.docker_timeout)
                except subprocess.TimeoutExpired:
                    receipt["timeout"] = True
                    child.kill()
                    child.wait(timeout=10)
                    raise
                if code:
                    raise RuntimeError(f"{label} exited {code}; see {log} and {diagnostic}")
                cleanup["removed"] = True
            except Exception as error:
                cleanup["error"] = f"{type(error).__name__}: {error}"
                result["status"] = "failed"
                print(f"Removal failed for {name}: {cleanup['error']}", file=sys.stderr, flush=True)
            finally:
                receipt.update(exit=child.returncode if child else None, ended=time.time())
                try:
                    stack.close()
                except OSError as error:
                    persistence_error(f"{log} / {diagnostic}", error)
                save_cleanup()
        if result["status"] == "running":
            result["status"] = "passed"
        save_cleanup()
        for sig, handler in previous.items():
            signal.signal(sig, handler)
    print(f"{result['status']}: Docker-emulated ARM64; native hardware qualification: false; {output / 'result.json'}")
    return 0 if result["status"] == "passed" else 1


if __name__ == "__main__":
    sys.exit(_main())
