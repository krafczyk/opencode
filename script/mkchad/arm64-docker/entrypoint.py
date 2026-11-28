"""Container-only bounded build/pack/installed smoke; retain compact failure logs.

Arguments are install, build and smoke bounds in seconds and timeout scale. All
dependencies, source and runtime state live in the disposable container layer;
only selected artifacts/receipts/logs are copied to /out before exit.
"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tarfile
import time


def _hash(file):
    digest = hashlib.sha256()
    with file.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _main():
    install_bound, build_bound, smoke_bound, scale = map(int, sys.argv[1:])
    out, work = Path("/out"), Path("/work")
    result = {"status": "running", "executionProfile": "docker-emulated-arm64",
              "nativeHardwareQualification": False, "commands": []}
    env = {"PATH": "/usr/local/bin:/usr/sbin:/usr/bin:/bin", "LANG": "C.UTF-8", "TERM": "xterm-256color",
           "SHELL": "/bin/sh", "CI": "1", "HUSKY": "0",
           "DISABLE_TELEMETRY": "1", "OPENCODE_DISABLE_MODELS_FETCH": "1", "OPENCODE_DISABLE_AUTOUPDATE": "1",
           "OPENCODE_DISABLE_DEFAULT_PLUGINS": "1", "OPENCODE_CONFIG_PROJECT_DISABLE": "1"}
    for key, suffix in {
        "HOME": "home", "OPENCODE_TEST_HOME": "home", "XDG_CONFIG_HOME": "config", "XDG_DATA_HOME": "data",
        "XDG_STATE_HOME": "state", "XDG_CACHE_HOME": "cache", "XDG_RUNTIME_DIR": "runtime",
        "XDG_CONFIG_DIRS": "config-dirs", "XDG_DATA_DIRS": "data-dirs", "TMPDIR": "tmp", "TMP": "tmp", "TEMP": "tmp",
        "BUN_INSTALL": "bun", "BUN_INSTALL_CACHE_DIR": "cache/bun", "BUN_RUNTIME_TRANSPILER_CACHE_PATH": "cache/transpiler",
        "npm_config_cache": "cache/npm", "npm_config_prefix": "prefix", "OPENCODE_CONFIG_DIR": "config/opencode",
        "OPENCODE_SERVICE_DIR": "service",
    }.items():
        directory = work / "bootstrap" / suffix
        directory.mkdir(parents=True, exist_ok=True)
        env[key] = str(directory)
    env["OPENCODE_DB"] = str(work / "bootstrap/data/fixture.db")
    for key in ("npm_config_userconfig", "npm_config_globalconfig"):
        file = work / "bootstrap" / key
        file.touch()
        env[key] = str(file)
    source, cli, smoke = work / "source", work / "source/packages/cli", work / "smoke"

    def save():
        (out / "container-result.json").write_text(json.dumps(result, indent=2) + "\n")

    def command(argv, label, bound, cwd=cli):
        receipt = {"argv": argv, "cwd": str(cwd), "stderr": str(out / f"{label}.stderr"), "boundSeconds": bound, "started": time.time(), "timeout": False}
        result["commands"].append(receipt)
        save()
        print(f"[{label}] running; limit {bound}s; logs: /out/{label}.log, /out/{label}.stderr", flush=True)
        with (out / f"{label}.log").open("wb") as stream, (out / f"{label}.stderr").open("wb") as errors:
            child = subprocess.Popen(argv, env=env, cwd=cwd, stdout=stream, stderr=errors, start_new_session=True)
            try:
                code = child.wait(timeout=bound)
                if code:
                    raise RuntimeError(f"{label} exited {code}")
            except BaseException as error:
                receipt["timeout"] = isinstance(error, subprocess.TimeoutExpired)
                raise
            finally:
                # The leader is still owned (not a serialized PID); kill only its group.
                if child.poll() is None:
                    os.killpg(child.pid, signal.SIGKILL)
                    child.wait(timeout=10)
                receipt.update(exit=child.returncode, ended=time.time())
                save()
        return (out / f"{label}.log").read_text().strip()

    def interrupted(signum, _frame):
        raise InterruptedError(f"Interrupted by signal {signum}")

    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, interrupted)
    try:
        command(["tar", "-xzf", "/input/source.tar.gz", "-C", str(work)], "extract", 120, work)
        manifest = json.loads((work / "source-manifest.json").read_text())
        result.update(sourceCommit=manifest["baselineCommit"], sourceTree=manifest["sourceTree"])
        result["node"] = json.loads(command(["node", "-p", 'JSON.stringify({version:process.version,arch:process.arch,platform:process.platform})'], "node", 60, work))
        result["bun"] = json.loads(command(["bun", "-e", 'console.log(JSON.stringify({version:Bun.version,revision:Bun.revision,arch:process.arch,platform:process.platform}))'], "bun", 60, work))
        if not (result["node"]["arch"] == result["bun"]["arch"] == "arm64"
                and result["node"]["platform"] == result["bun"]["platform"] == "linux"
                and result["node"]["version"].startswith("v24.") and result["bun"]["version"] == "1.4.2"):
            raise RuntimeError("Expected actual Linux ARM64 Node24 and Bun1.4.2")
        version = json.loads((cli / "package.json").read_text())["version"] + "-mkchad.1"
        env.update(OPENCODE_VERSION=version, OPENCODE_CHANNEL="stable")
        command(["bun", "install", "--frozen-lockfile", "--filter", "opencode", "--filter", "@opencode/cli",
                 "--filter", "@opencode/core", "--filter", "@opencode/client", "--filter", "@opencode/app"],
                "dependencies", install_bound, source)
        command(["bun", "run", "build", "--single", "--skip-install", "--outdir=/work/build"], "build", build_bound)
        command(["bun", "run", "script/package-mkchad-release.ts", "--build-dir", "/work/build/cli-linux-arm64",
                 "--output-dir", "/work/packages", "--target", "linux-arm64", "--version", version], "package", 120)
        for item in manifest["files"]:
            file = source / item["path"]
            digest = hashlib.sha256(os.fsencode(os.readlink(file))).hexdigest() if item["mode"] == "120000" else _hash(file)
            if digest != item["sha256"]:
                raise RuntimeError(f"Build changed snapshot source: {item['path']}")
        package = work / "packages" / f"opencode-ai-{version}-linux-arm64.tgz"
        result["package"] = package.name
        result["digests"] = {"package": _hash(package), "binary": _hash(work / "build/cli-linux-arm64/bin/opencode"),
                             "web": _hash(work / "build/cli-linux-arm64/app-archive.bin")}
        shutil.copyfile(package, out / package.name)
        shutil.copyfile(work / "build/cli-linux-arm64/package.json", out / "package-metadata.json")
        shutil.copyfile(work / "build/cli-linux-arm64/app-archive.bin", out / "app-archive.bin")
        env.update(MKCHAD_SMOKE_TARBALL=str(package), MKCHAD_SMOKE_SHA256=result["digests"]["package"],
                   MKCHAD_SMOKE_TARGET="linux-arm64", MKCHAD_SMOKE_COMMIT=manifest["baselineCommit"],
                   MKCHAD_SMOKE_TREE=manifest["sourceTree"], MKCHAD_SMOKE_WEB="/work/build/cli-linux-arm64/app-archive.bin",
                   MKCHAD_SMOKE_NODE="/usr/local/bin/node", MKCHAD_SMOKE_NPM="/usr/local/lib/node_modules/npm/bin/npm-cli.js",
                   MKCHAD_SMOKE_ROOT=str(smoke), MKCHAD_SMOKE_TIMEOUT_SCALE=str(scale),
                   MKCHAD_SMOKE_EXECUTION_PROFILE="docker-emulated-arm64")
        command(["bun", "test", "test/mkchad-package-smoke.test.ts"], "smoke", smoke_bound)
        evidence = json.loads((smoke / "evidence.json").read_text())
        if evidence["status"] != "passed":
            raise RuntimeError("Installed smoke did not pass")
        result["status"] = "passed"
    except Exception as error:
        result.update(status="failed", error=f"{type(error).__name__}: {error}")
        print(result["error"], file=sys.stderr)
    finally:
        if (smoke / "evidence.json").is_file():
            shutil.copyfile(smoke / "evidence.json", out / "smoke-evidence.json")
        if smoke.is_dir():
            with tarfile.open(out / "smoke-logs.tar.gz", "w:gz") as tar:
                for file in smoke.iterdir():
                    if file.is_file() and (file.suffix in (".stdout", ".stderr", ".log") or file.name.endswith("capabilities.json")):
                        tar.add(file, arcname=file.name, recursive=False)
        save()
    return 0 if result["status"] == "passed" else 1


if __name__ == "__main__":
    sys.exit(_main())
