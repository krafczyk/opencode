"""Hermetic R20/R22 launcher contracts: disposable Git and fake Docker only.

Run with `python3 -B script/mkchad/arm64-docker/test_launcher.py`. No Docker engine,
network, host emulator or task-local prerequisite artifact is used.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import unittest
from unittest.mock import patch

LAUNCHER = Path(__file__).resolve().parents[1] / "qualify-arm64-docker.py"
spec = importlib.util.spec_from_file_location("launcher", LAUNCHER)
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)

FAKE = r'''#!/usr/bin/env python3
import hashlib,json,os,signal,sys,tarfile,time
from pathlib import Path
a=sys.argv[1:]
root=Path(os.environ["FAKE_ROOT"])
with (root/"calls.jsonl").open("a") as f: f.write(json.dumps(a)+"\n")
mode=os.environ.get("FAKE_MODE", "passed")
if a[0]=="version": print('{"Client":{"Version":"fake"}}')
elif a[0]=="pull": pass
elif a[:2]==["image","inspect"]:
    print("fake Docker diagnostic on stderr",file=sys.stderr)
    print(json.dumps([{"Id":"sha256:tools" if "mkchad-arm64" in a[2] else "sha256:base",
                       "Architecture":"arm64","Os":"linux","RepoDigests":[a[2]+"@sha256:resolved"]}]))
elif a[0]=="run":
    if mode=="preflight-failure": sys.exit(1)
    if mode=="timeout": time.sleep(20)
    print('{"arch":"arm64","node":"v24.fake"}')
elif a[0]=="create":
    mounts=[a[i+1] for i,x in enumerate(a) if x=="--mount"]
    source=Path(mounts[0].split("src=",1)[1].split(",dst=",1)[0])
    out=Path(mounts[1].split("src=",1)[1].split(",dst=",1)[0])
    (root/"out").write_text(str(out))
    with tarfile.open(source) as t: manifest=json.load(t.extractfile("source-manifest.json"))
    (out/"package.tgz").write_bytes(b"fake package, not ARM evidence")
    evidence={"status":"passed", "executionProfile":"docker-emulated-arm64", "measuredPlatform":"linux",
              "measuredArch":"arm64", "target":"linux-arm64", "timeoutScale":int(a[-1]),
              "sourceTree":manifest["sourceTree"], "sourceCommit":manifest["baselineCommit"],
              "tarballSha256":hashlib.sha256((out/"package.tgz").read_bytes()).hexdigest(),
              "helper":{"snapshot":{"text":"U29_EMBEDDED_PTY"}},"teardownErrors":[]}
    if mode=="wrong-profile": evidence["executionProfile"]="direct-native"
    if mode!="missing-evidence": (out/"smoke-evidence.json").write_text(json.dumps(evidence))
    (out/"container-result.json").write_text(json.dumps({"status":"passed","executionProfile":"docker-emulated-arm64","package":"package.tgz"}))
elif a[0]=="start":
    if mode=="failure": sys.exit(7)
    if mode=="interrupt":
        os.kill(os.getppid(),signal.SIGTERM)
        time.sleep(20)
elif a[0]=="inspect": print('[{"State":{"Running":false,"ExitCode":0}}]')
elif a[0]=="rm":
    print("fake removal diagnostic: "+a[-1],file=sys.stderr)
    if a[-1].endswith("-qualification"):
        if mode=="cleanup-failure": sys.exit(9)
        if mode=="cleanup-timeout": time.sleep(20)
elif a[0] not in ("build","rm"): sys.exit("Unexpected fake Docker call: "+str(a))
'''

FAULT_DRIVER = r'''
import errno,importlib.util,json,os,sys,traceback
from pathlib import Path
from unittest.mock import patch
spec=importlib.util.spec_from_file_location("fault_launcher",sys.argv[1])
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
fault=sys.argv[2]
sys.argv=[sys.argv[1],*sys.argv[3:]]
root=Path(os.environ["FAKE_ROOT"])
save,opened=module._json,Path.open
observed={"fault":fault,"hits":[],"result":None}
def persist(file,value):
    if file.name=="result.json":
        observed["result"]=value
        if (root/"out").exists() and (fault in ("receipt","combined") or
                fault=="forward" and (observed["hits"] or value["commands"][-1]["argv"][1]=="start") or
                fault=="final" and value["status"]=="passed" and len(value["cleanup"])==2):
            observed["hits"].append(str(file))
            raise OSError(errno.ENOSPC,"injected receipt ENOSPC",str(file))
    return save(file,value)
def open_log(file,mode="r",*args,**kwargs):
    if (root/"out").exists() and mode=="wb" and file.name.startswith("cleanup-") and (
            fault=="combined" or fault=="log" and file.suffix==".log" or
            fault=="stderr" and file.suffix==".stderr"):
        observed["hits"].append(str(file))
        raise OSError(errno.EDQUOT,"injected cleanup-log EDQUOT",str(file))
    return opened(file,mode,*args,**kwargs)
with patch.object(module,"_json",persist),patch.object(Path,"open",open_log):
    try:
        code=module._main()
    except BaseException:
        traceback.print_exc()
        code=1
print("FAULT_OBSERVATION:"+json.dumps(observed),flush=True)
sys.exit(code)
'''


class LauncherContract(unittest.TestCase):
    """Exercise actual CLI, snapshot and failure cleanup with an observed fake CLI."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="arm64-contract-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.repo = self.root / "repo"
        self.repo.mkdir()
        self.bin = self.root / "bin"
        self.bin.mkdir()
        (self.bin / "docker").write_text(FAKE)
        (self.bin / "docker").chmod(0o755)
        self.env = {**os.environ, "PATH": str(self.bin) + os.pathsep + os.environ["PATH"], "FAKE_ROOT": str(self.root)}
        self.git("init", "-q")
        (self.repo / "tracked.txt").write_text("HEAD bytes\n")
        (self.repo / "removed.txt").write_text("deleted working-tree source")
        (self.repo / "link").symlink_to("tracked.txt")
        (self.repo / "executable").write_text("#!/bin/sh\nexit 0\n")
        (self.repo / "executable").chmod(0o755)
        self.git("add", "tracked.txt", "removed.txt", "link", "executable")
        self.git("-c", "user.name=Contract", "-c", "user.email=contract@example.invalid", "-c", "commit.gpgsign=false",
                 "commit", "-qm", "fixture")
        (self.repo / "tracked.txt").write_text("staged bytes\n")
        self.git("add", "tracked.txt")
        (self.repo / "tracked.txt").write_text("actual unstaged bytes\n")
        (self.repo / "removed.txt").unlink()
        (self.repo / "unrelated-private.txt").write_text("must not be snapshotted")
        (self.repo / ".gitignore").write_text("node_modules/\n")
        (self.repo / "node_modules").mkdir()
        (self.repo / "node_modules/host-dependency").write_text("exclude")
        for name in launcher.ASSETS:
            destination = self.repo / name
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(LAUNCHER.parents[2] / name, destination)
        self.index = self.git("ls-files", "--stage", "-z")

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.repo), *args], timeout=10)

    def run_launcher(self, mode="passed", *extra):
        output = self.root / "result"
        done = subprocess.run([sys.executable, "-B", str(self.repo / launcher.ASSETS[0]), "--output", str(output),
                               "--docker-timeout", "1", *extra], env={**self.env, "FAKE_MODE": mode},
                              capture_output=True, text=True, timeout=30)
        calls = [json.loads(line) for line in (self.root / "calls.jsonl").read_text().splitlines()] if (self.root / "calls.jsonl").exists() else []
        self.assertEqual(self.git("ls-files", "--stage", "-z"), self.index)
        return done, output, calls

    def assert_cleanup(self, calls):
        names = [a[a.index("--name") + 1] for a in calls if a[0] in ("run", "create")]
        removed = [a[2] for a in calls if a[:2] == ["rm", "--force"]]
        self.assertEqual(removed, list(reversed(names)))
        self.assertTrue(all(name.startswith("mkchad-arm64-") for name in removed))

    def test_snapshot_and_docker_contract(self):
        done, output, calls = self.run_launcher()
        self.assertEqual(done.returncode, 0, done.stderr)
        result = json.loads((output / "result.json").read_text())
        self.assertEqual(result["status"], "passed")
        self.assertIn("fake Docker diagnostic", (output / "image-0.stderr").read_text())
        self.assertFalse(result["nativeHardwareQualification"])
        self.assertEqual(result["executionProfile"], "docker-emulated-arm64")
        manifest = json.loads((output / "source-manifest.json").read_text())
        self.assertEqual(manifest["archiveSha256"], hashlib.sha256((output / "source.tar.gz").read_bytes()).hexdigest())
        self.assertNotEqual(manifest["sourceTree"], manifest["baselineTree"])
        self.assertIn("tracked.txt", manifest["stagedChanges"])
        self.assertIn("tracked.txt", manifest["unstagedChanges"])
        self.assertEqual(manifest["deleted"], ["removed.txt"])
        with tarfile.open(output / "source.tar.gz") as tar:
            self.assertEqual(tar.extractfile("source/tracked.txt").read(), b"actual unstaged bytes\n")
            self.assertNotIn("source/unrelated-private.txt", tar.getnames())
            self.assertFalse(any("node_modules" in name for name in tar.getnames()))
            for asset in launcher.ASSETS:
                self.assertIn("source/" + asset, tar.getnames())
            self.assertTrue(tar.getmember("source/link").issym())
            self.assertEqual(tar.getmember("source/executable").mode, 0o755)
        # A disposable test index independently verifies the Git-format tree hash.
        self.git("add", "--", "tracked.txt", "removed.txt", *launcher.ASSETS)
        self.assertEqual(manifest["sourceTree"], self.git("write-tree").decode().strip())
        for call in calls:
            if call[0] in ("run", "create", "build", "pull"):
                self.assertIn("--platform=linux/arm64", call)
            self.assertNotIn("--privileged", call)
            self.assertNotIn("--network=host", call)
            self.assertNotIn("--env", call)
            self.assertFalse(any("docker.sock" in arg for arg in call))
        create = next(call for call in calls if call[0] == "create")
        self.assertEqual(create[create.index("--user") + 1], f"{os.getuid()}:{os.getgid()}")
        mounts = [create[i + 1] for i, value in enumerate(create) if value == "--mount"]
        self.assertEqual(len(mounts), 2)
        self.assertIn("dst=/input/source.tar.gz,readonly", mounts[0])
        self.assertIn(f"src={output / 'artifacts'},dst=/out", mounts[1])
        self.assert_cleanup(calls)

    def test_existing_output_refuses_without_docker(self):
        (self.root / "result").mkdir()
        (self.root / "result/keep").write_text("owned by somebody else")
        done, output, calls = self.run_launcher()
        self.assertNotEqual(done.returncode, 0)
        self.assertEqual(calls, [])
        self.assertEqual((output / "keep").read_text(), "owned by somebody else")

    def test_failure_timeout_interrupt_and_missing_evidence(self):
        for mode in ("failure", "timeout", "interrupt", "missing-evidence", "wrong-profile", "preflight-failure"):
            with self.subTest(mode=mode):
                done, output, calls = self.run_launcher(mode)
                self.assertNotEqual(done.returncode, 0, done.stdout)
                result = json.loads((output / "result.json").read_text())
                self.assertEqual(result["status"], "failed")
                self.assertEqual(any(item["timeout"] for item in result["commands"]), mode == "timeout")
                self.assert_cleanup(calls)
                if mode in ("preflight-failure", "timeout"):
                    self.assertFalse(any(call[0] == "build" for call in calls))
                if mode == "preflight-failure":
                    self.assertIn("docker run --privileged --rm tonistiigi/binfmt --install arm64", done.stderr)
                shutil.rmtree(output)
                (self.root / "calls.jsonl").unlink()

    def test_invalid_options_refuse_before_docker(self):
        for args in (("--timeout-scale", "11"), ("--build-timeout", "0")):
            with self.subTest(args=args):
                done, output, calls = self.run_launcher("passed", *args)
                self.assertEqual(done.returncode, 2)
                self.assertFalse(output.exists())
                self.assertEqual(calls, [])

    def run_storage_fault(self, fault, mode="passed"):
        """Run the real copied launcher with post-create I/O faults and fake Docker.

        Return observed in-memory evidence; all CLI calls still cross real subprocesses.
        Faults use errno injection, independent of UID or filesystem permissions.
        """
        case = self.root / f"fault-{fault}-{mode}"
        case.mkdir()
        output = case / "result"
        started = time.monotonic()
        done = subprocess.run([sys.executable, "-B", "-c", FAULT_DRIVER,
                               str(self.repo / launcher.ASSETS[0]), fault,
                               "--output", str(output), "--docker-timeout", "1"],
                              env={**self.env, "FAKE_MODE": mode, "FAKE_ROOT": str(case)},
                              capture_output=True, text=True, timeout=30)
        elapsed = time.monotonic() - started
        calls = [json.loads(line) for line in (case / "calls.jsonl").read_text().splitlines()]
        observed = json.loads(done.stdout.split("FAULT_OBSERVATION:", 1)[1])
        print(json.dumps({"fault": fault, "mode": mode, "exit": done.returncode,
                          "elapsed": elapsed, "calls": [a for a in calls if a[0] in ("run", "create", "start", "rm")],
                          "observation": observed, "diagnostics": done.stderr}, indent=2), flush=True)
        self.assertEqual(self.git("ls-files", "--stage", "-z"), self.index)
        self.assertTrue(observed["hits"])
        self.assertEqual(len([a for a in calls if a[0] in ("run", "create")]), 2)
        self.assert_cleanup(calls)
        self.assertLess(elapsed, 10, "each removal must honor its one-second bound")
        self.assertNotEqual(done.returncode, 0, done.stdout)
        self.assertEqual(observed["result"]["status"], "failed")
        self.assertIn("injected", done.stderr)
        if fault in ("stderr", "combined"):
            self.assertIn("fake removal diagnostic", done.stderr)
        self.assertTrue((output / "source.tar.gz").is_file())
        self.assertTrue((output / "create.log").is_file())
        self.assertNotIn("passed: Docker-emulated", done.stdout)
        if fault in ("receipt", "combined", "forward"):
            self.assertFalse(any(a[0] == "start" for a in calls), "forward work must fail closed")
            self.assertIn("injected receipt ENOSPC", observed["result"]["error"])
            self.assertNotEqual(json.loads((output / "result.json").read_text())["status"], "passed")
        else:
            retained = json.loads((output / "result.json").read_text())
            self.assertNotEqual(retained["status"], "passed")
            if fault != "final":
                self.assertEqual(retained["status"], "failed")
                self.assertTrue(retained["persistenceErrors"])
        return observed["result"], output

    def test_post_create_storage_errors_do_not_block_exact_cleanup(self):
        """R20/R22: incomplete receipts/logs fail qualification but never gate removal."""
        for fault in ("receipt", "forward", "log", "stderr", "combined", "final"):
            with self.subTest(fault=fault):
                result, output = self.run_storage_fault(fault)
                self.assertTrue(all(item["removed"] for item in result["cleanup"]))
                removals = [item for item in result["commands"] if item["argv"][1:3] == ["rm", "--force"]]
                self.assertEqual(len(removals), 2)
                self.assertTrue(all(item["boundSeconds"] == 1 and item["exit"] == 0
                                    and not item["timeout"] for item in removals))
                if fault in ("stderr", "combined"):
                    self.assertTrue(result["persistenceErrors"])

    def test_cleanup_log_failure_preserves_original_command_diagnostic(self):
        """R22: best-effort cleanup evidence cannot replace the original forward failure."""
        result, output = self.run_storage_fault("log", "failure")
        self.assertIn("qualification exited 7", result["error"])
        self.assertTrue(all(item["removed"] for item in result["cleanup"]))
        self.assertIn("fake removal diagnostic", (output / "cleanup-0.stderr").read_text())

    def test_storage_failure_keeps_failed_and_timed_out_removals_truthful(self):
        """R20/R22: failed/timed-out exact removal cannot prevent the next owned attempt."""
        for mode in ("cleanup-failure", "cleanup-timeout"):
            with self.subTest(mode=mode):
                result, output = self.run_storage_fault("combined", mode)
                self.assertFalse(result["cleanup"][0]["removed"])
                self.assertTrue(result["cleanup"][1]["removed"])
                removals = [item for item in result["commands"] if item["argv"][1:3] == ["rm", "--force"]]
                self.assertEqual(removals[0]["timeout"], mode == "cleanup-timeout")
                self.assertNotEqual(removals[0]["exit"], 0)
                self.assertEqual(removals[1]["exit"], 0)
                self.assertTrue(result["persistenceErrors"])

    def test_container_bootstraps_before_bun_without_package_preloads(self):
        spec = importlib.util.spec_from_file_location("inner", Path(__file__).with_name("entrypoint.py"))
        inner = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(inner)
        work, out = self.root / "work", self.root / "artifacts"
        (work / "source/packages/cli").mkdir(parents=True)
        (work / "source/packages/cli/package.json").write_text('{"version":"2.0.26"}')
        (work / "source-manifest.json").write_text(json.dumps({"baselineCommit": "a" * 40, "sourceTree": "b" * 40}))
        out.mkdir()
        observed = []

        def popen(argv, **options):
            observed.append(argv)
            env = options["env"]
            self.assertNotIn("FAKE_ROOT", env)
            self.assertNotIn("NODE_OPTIONS", env)
            self.assertNotIn("OPENCODE_RELEASE", env)
            for key in ("HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME",
                        "XDG_RUNTIME_DIR", "XDG_CONFIG_DIRS", "XDG_DATA_DIRS", "TMPDIR", "OPENCODE_SERVICE_DIR"):
                self.assertTrue(Path(env[key]).is_dir(), key)
                self.assertTrue(env[key].startswith(str(work)), key)
            self.assertTrue(env["OPENCODE_DB"].startswith(str(work)))
            code = 0
            if argv[0] in ("node", "bun") and argv[1] in ("-p", "-e"):
                self.assertEqual(options["cwd"], work, "Bun must not preload absent package dependencies")
                options["stderr"].write(b"fake tool diagnostic on stderr\n")
                identity = {"arch": "arm64", "platform": "linux", "version": "v24.fake" if argv[0] == "node" else "1.4.2"}
                options["stdout"].write(json.dumps(identity).encode())
            if argv[:2] == ["bun", "install"]:
                self.assertIn("--frozen-lockfile", argv)
                self.assertNotIn("--ignore-scripts", argv)
                code = 7  # A failed source install must retain failure, never run build/smoke.

            class Finished:
                returncode = code

                def wait(self, timeout):
                    return code

                def poll(self):
                    return code

            return Finished()

        def mapped_path(value):
            return {"/work": work, "/out": out}.get(value, Path(value))

        with patch.object(inner, "Path", mapped_path), patch.object(inner.subprocess, "Popen", popen), \
                patch.object(inner.sys, "argv", ["entrypoint.py", "30", "30", "30", "4"]), \
                patch.object(inner.signal, "signal"):
            self.assertEqual(inner._main(), 1)
        result = json.loads((out / "container-result.json").read_text())
        self.assertEqual(result["status"], "failed")
        self.assertIn("dependencies exited 7", result["error"])
        self.assertEqual(result["commands"][-1]["exit"], 7)
        self.assertEqual([argv[0] for argv in observed], ["tar", "node", "bun", "bun"])
        self.assertFalse((out / "smoke-evidence.json").exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
