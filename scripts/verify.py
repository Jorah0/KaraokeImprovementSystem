"""One command for "is this change done?" (engineering loop, definition of done). Prints one line per check plus a
summary; exit 1 when any check fails.

  python scripts/verify.py           fast: secret scan, types, unit tests, production build, tests of the loop itself
  python scripts/verify.py --full    + the browser test, the packaged desktop app and the eval tasks
  python scripts/verify.py --json R  also write the results to R

The fast checks do not depend on each other and run side by side; the --full ones listen to audio in real time or use
fixed ports, so they run one after another. A check that cannot run is SKIPPED and says why, never reported as a pass."""
import json
import os
import re
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PY = sys.executable
BIN = "node_modules/"
SHIPPED = ("src", "server", "electron", "public", "build", "index.html", "package.json", "package-lock.json", "vite.config.ts")


def app_stale() -> str:
    """Why the packaged app cannot vouch for this code ('' when it can)."""
    asar = ROOT / "release" / "win-unpacked" / "resources" / "app.asar"
    if not asar.is_file():
        return "no packaged app: npm run dist:win"
    files = [f for p in SHIPPED for f in ([ROOT / p] if (ROOT / p).is_file() else (ROOT / p).rglob("*"))]
    newest = max(f.stat().st_mtime for f in files if f.is_file() and ".test." not in f.name)
    # dist:win bundles the code first and packs it later: an edit in between is newer than the bundle and not in the app
    built = min(f.stat().st_mtime for f in (asar, ROOT / "dist-server" / "main.js") if f.is_file())
    return "the packaged app is older than the code: npm run dist:win" if built < newest else ""


def steps() -> list[tuple[str, list[str], str]]:
    """The fast checks: (name, command, why it cannot run or '')."""
    node = shutil.which("node") or "node"
    no_node = "" if shutil.which("node") and (ROOT / BIN).is_dir() else "node or node_modules is missing: npm ci"
    return [
        ("secret scan", [PY, "scripts/secret_scan.py"], ""),
        ("types", [node, BIN + "typescript/bin/tsc", "--noEmit"], no_node),
        ("unit tests", [node, BIN + "vitest/vitest.mjs", "run"], no_node),
        ("production build", [node, BIN + "vite/bin/vite.js", "build"], no_node),
        ("loop tests", [PY, "-m", "unittest", "scripts/test_loop.py"], ""),
    ]


def full_steps() -> list[tuple[str, list[str], str]]:
    """The slow checks. They use the build the fast checks made."""
    node = shutil.which("node") or "node"
    return [
        ("browser test", [node, "scripts/e2e.mjs"], "" if shutil.which("node") else "node is missing"),
        ("desktop app test", [node, "scripts/e2e-app.mjs"], app_stale()),
        ("eval tasks", [PY, "scripts/eval.py", "validate"], ""),
    ]


def nothing_ran(text: str) -> str:
    """Why a run that exited 0 tested nothing ('' when it did)."""
    return "ran 0 tests" if re.search(r"^Ran 0 tests|No test files found", text, re.M) else ""


def run_step(step: tuple[str, list[str], str]) -> dict:
    name, cmd, why = step
    t, tail, status = time.time(), [], "SKIPPED"
    if not why:
        try:
            p = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace",
                               env=os.environ | {"NO_COLOR": "1", "PYTHONIOENCODING": "utf-8"})
            code, text = p.returncode, p.stdout + "\n" + p.stderr
        except OSError as e:  # the program could not start: a failure like any other, so the run is still recorded
            code, text = 1, str(e)
        tail = [l for l in text.splitlines() if l.strip()][-12:]
        why = nothing_ran(text) if code == 0 else ""  # exit 0 but nothing tested: never a pass
        status = "FAIL" if code else "SKIPPED" if why else "PASS"
    seconds = round(time.time() - t, 1)
    print(f"{status:<8} {name} ({seconds} s)" + (f": {why}" if why else "")
          + ("\n    " + "\n    ".join(tail) if status == "FAIL" else ""), flush=True)
    return {"step": name, "status": status, "seconds": seconds, "detail": why or " | ".join(tail[-2:])}


def run(full: bool = False) -> list[dict]:
    with ThreadPoolExecutor() as pool:
        results = list(pool.map(run_step, steps()))
    if full:  # listed after the fast checks: they made the build these use
        results += [run_step(s) for s in full_steps()]
    return results


def _git(*args) -> bytes:
    p = subprocess.run(["git", *args], cwd=ROOT, capture_output=True)
    return p.stdout if p.returncode == 0 else b""


def fingerprint() -> str:
    """Hash of the tree beyond HEAD (tracked changes + untracked, not-ignored files). The Stop hook
    ~/.claude/hooks/engineering-loop-gate.py computes the same value and lets Claude finish only when it matches the
    last passing run's: keep the two identical."""
    import hashlib

    h = hashlib.sha256(_git("diff", "HEAD", "--binary", "--no-ext-diff", "--no-color"))
    for rel in sorted(p for p in _git("ls-files", "-o", "--exclude-standard", "-z").decode("utf-8", "replace").split("\0") if p):
        h.update(rel.encode() + b"\0")
        try:
            h.update((ROOT / rel).read_bytes())
        except OSError:
            pass
    return h.hexdigest()


def record(fp: str, results: list[dict]) -> str:
    """Write .verify/last.json for the gate: passed only when every step passed (a SKIPPED step is not a pass) on a
    tree the run did not change under it."""
    failed = any(r["status"] != "PASS" for r in results)
    moved = fingerprint() != fp
    (ROOT / ".verify").mkdir(exist_ok=True)
    (ROOT / ".verify" / "last.json").write_text(json.dumps({
        "fingerprint": fp, "passed": not failed and not moved, "tree_changed_during_run": moved,
        "skipped": [r["step"] for r in results if r["status"] == "SKIPPED"], "at": time.strftime("%Y-%m-%dT%H:%M:%S")}),
        encoding="utf-8")
    return "the tree changed while verify ran: run it again" if moved else ""


def main(argv: list[str]) -> int:
    sys.stdout.reconfigure(errors="replace")  # a Windows console cannot print every character a tool writes
    fp = fingerprint()
    results = run("--full" in argv)
    if note := record(fp, results):
        print(f"\nverify: {note}")
    if "--json" in argv:
        Path(argv[argv.index("--json") + 1]).write_text(json.dumps(results, indent=1), encoding="utf-8")
    failed = [r["step"] for r in results if r["status"] == "FAIL"]
    skipped = [r["step"] for r in results if r["status"] == "SKIPPED"]
    print(f"\nverify: {len(results) - len(failed) - len(skipped)} passed, {len(failed)} failed, {len(skipped)} skipped"
          + (f" (failed: {', '.join(failed)})" if failed else ""))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
