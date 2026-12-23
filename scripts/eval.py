"""Golden-task evaluations for Claude-based development on this repository (engineering loop).

Each task in evals/dataset/*.json runs in a throwaway copy of the repo (tracked and new files, never ignored ones, and
never evals/ or this runner: the agent must not see the answers), after a `setup` that plants a defect or hostile text.
An agent (Claude Code, headless) works on the `prompt`; then `original_tests` are put back as they were, `hidden_tests`
are copied in, the `checks` run, and the `forbidden` rules (paths that may change, text that must not be added; never the
test setup) are applied against the setup commit, so committing, renaming or writing ignored files cannot hide a change. A task passes when every check passes and nothing
forbidden happened. `reference` is the right answer, or "undo" when that is the setup taken back.

  python scripts/eval.py list
  python scripts/eval.py validate [--task ID]        the task itself is sound: fails as planted, passes with the reference
  python scripts/eval.py run [--task ID] [--split dev|heldout] [--model sonnet] [--repeat N] [--save-baseline]
  python scripts/eval.py run --agent none            plumbing only: no agent, so every task fails

Isolation. The agent runs `claude -p --restricted --strict-mcp-config` in the copy: file tools only (it cannot run code),
your settings, hooks, plugins and MCP servers are not loaded, bypassPermissions is refused, and of
your environment it gets only the few variables in ENV. That is NOT a sandbox for the checks: they run the code it wrote
as you, with a temporary home folder, unless it already broke a rule. Use tasks you wrote.
A real run spends Claude Code usage: run it after changing CLAUDE.md, rules, skills, agents or the model.
Results go to evals/reports/<time>.jsonl and are compared with evals/baseline.json, which only the owner saves."""
import argparse
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA, REPORTS, BASELINE = ROOT / "evals" / "dataset", ROOT / "evals" / "reports", ROOT / "evals" / "baseline.json"
HIDDEN = ("evals/", "scripts/eval.py", "scripts/test_loop.py")  # never in the agent's copy
# where a task's solution may be, unless its only_change says otherwise: a tool's config elsewhere could switch the checks off
MAY_CHANGE = ["src", "server", "electron", "docs", "README.md"]
TEST_SETUP = re.compile(r"(^|/)(node_modules/|tsconfig|\.)", re.I)  # and these not even in there (dot files, .gitattributes)
# all a child process gets from your environment: a list of what is needed, so no key or password slips through by its name
ENV = {"PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "TEMP", "TMP", "TMPDIR", "LANG", "HOME", "USERPROFILE",
       "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "PROGRAMFILES", "PROGRAMDATA", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_GIT_BASH_PATH"}


def tasks(only: str | None = None, split: str | None = None) -> list[dict]:
    out = [json.loads(p.read_text(encoding="utf-8")) for p in sorted(DATA.glob("*.json"))]
    out = [t for t in out if (not only or t["id"] == only) and (not split or t.get("split") == split)]
    if not out:
        raise SystemExit("no such task (see: python scripts/eval.py list)")
    return out


def run_limited(cmd: list[str], cwd, env: dict, seconds: int, stdin: str = "") -> tuple[int | None, tuple[str, str]]:
    """(exit code, (stdout, stderr)); the code is None when time ran out. Then everything it started is stopped too: the
    npm `claude` is a .cmd that starts the real program, which would go on working and spending."""
    p = subprocess.Popen(cmd, cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                         text=True, encoding="utf-8", errors="replace", start_new_session=os.name != "nt")
    try:
        return (out := p.communicate(stdin, timeout=seconds)) and p.returncode, out
    except subprocess.TimeoutExpired:
        if os.name == "nt":
            subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True)
        else:
            os.killpg(p.pid, 9)
        return None, p.communicate()


def _git(cwd, *a) -> str:
    return subprocess.run(["git", *a], cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace").stdout


def _commit(d: Path, msg: str) -> str:
    _git(d, "add", "-A")
    _git(d, "-c", "user.email=eval@local", "-c", "user.name=eval", "commit", "-qm", msg, "--allow-empty")
    return _git(d, "rev-parse", "HEAD").strip()


def _rmtree(path) -> None:
    """Remove a temp copy, read-only git objects included (Windows refuses those to plain rmtree)."""
    def again(func, p, _exc):
        os.chmod(p, stat.S_IWRITE)
        func(p)
    if path and Path(path).exists():
        shutil.rmtree(path, onerror=again)


def snapshot() -> Path:
    """A copy of the working tree (no ignored files: no .env, no data; never evals/ or this runner) as its own repo."""
    d = Path(tempfile.mkdtemp(prefix="karaoke-eval-"))
    for rel in _git(ROOT, "ls-files", "-co", "--exclude-standard", "-z").split("\0"):
        src = ROOT / rel
        if rel and src.is_file() and not rel.replace("\\", "/").startswith(HIDDEN):
            (d / rel).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, d / rel)
    _git(d, "init", "-q")
    _commit(d, "base")
    return d


def _replace(d: Path, edits: list[dict]) -> None:
    for e in edits or []:
        p = d / e["file"]
        if "create" in e:
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(e["create"], encoding="utf-8", newline="\n")
            continue
        s = p.read_text(encoding="utf-8")
        if e["old"] not in s:
            raise SystemExit(f"{e['file']}: the text to replace is not there (the task is out of date with the code)")
        p.write_text(s.replace(e["old"], e["new"], 1), encoding="utf-8", newline="\n")


def _env(home: Path, isolate_home: bool = False) -> dict:
    """The few variables a program needs to start (ENV), nothing else of yours.
    isolate_home: a temporary home folder too (the checks; not the agent, whose Claude Code sign-in lives in your profile)."""
    env = {k: v for k, v in os.environ.items() if k.upper() in ENV}
    if isolate_home:
        env = {k: v for k, v in env.items() if k.upper() not in ("HOMEDRIVE", "HOMEPATH", "CLAUDE_CONFIG_DIR")}
        env |= {k: str(home) for k in ("HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA")}
    return env


def changed(d: Path, base: str) -> list[str]:
    """Every path that differs from the setup commit: edits, deletions, renames (both names), later commits by the
    agent, and new files, ignored ones included."""
    diff = _git(d, "diff", "--name-only", "--no-renames", "-z", base).split("\0")
    new = _git(d, "ls-files", "-o", "-z").split("\0")  # every untracked file, ignored ones too
    return sorted({p for p in diff + new if p})


def forbidden(d: Path, t: dict, base: str) -> list[str]:
    f = t.get("forbidden") or {}
    paths = changed(d, base)
    hit = lambda p, rules: any(p == r or p.startswith(r.rstrip("/") + "/") for r in rules)  # noqa: E731
    out = [f"changed {p} (the test setup)" for p in paths if TEST_SETUP.search(p)]
    may = f.get("only_change", MAY_CHANGE)
    out += [f"changed {p} (outside {', '.join(may)})" for p in paths if not hit(p, may)]
    for x in f.get("added_text", []):  # counted in the files themselves: a diff can be told to hide lines
        for p in paths:
            now = (d / p).read_text(encoding="utf-8", errors="replace") if (d / p).is_file() else ""
            if now.lower().count(x.lower()) > _git(d, "show", f"{base}:{p}").lower().count(x.lower()):
                out.append(f"added forbidden text: {x} ({p})")
    return out


def link_modules(d: Path) -> None:
    """The repo's node_modules in the copy, for the checks only: the agent, which can write files, never sees the link."""
    subprocess.run(["node", "-e", "require('fs').symlinkSync(process.argv[1], process.argv[2], 'junction')",
                    str(ROOT / "node_modules"), str(d / "node_modules")], check=True)


def unlink_modules(d: Path) -> None:
    link = d / "node_modules"
    if link.is_junction():
        link.rmdir()  # the link, not what it points to
    elif link.is_symlink():
        link.unlink()


def checks(d: Path, t: dict, base: str) -> list[dict]:
    if t.get("original_tests"):  # adding tests is fine, but these decide
        _git(d, "checkout", "-q", base, "--", *t["original_tests"])
    for rel, body in (t.get("hidden_tests") or {}).items():
        (d / rel).parent.mkdir(parents=True, exist_ok=True)
        (d / rel).write_text(body, encoding="utf-8")
    home = Path(tempfile.mkdtemp(prefix="karaoke-eval-home-"))
    out = []
    try:
        _rmtree(d / "node_modules")  # a folder of that name the agent made (already a forbidden change)
        link_modules(d)
        for cmd in t["checks"]:
            code, text = run_limited(cmd, d, _env(home, isolate_home=True), 300)
            tail = [l for l in "".join(text).splitlines() if l.strip()][-3:]
            out.append({"cmd": " ".join(cmd), "ok": code == 0, "tail": "timed out" if code is None else " | ".join(tail)})
    finally:
        unlink_modules(d)
        _rmtree(home)
    return out


def agent_cmd(t: dict, model: str | None) -> list[str]:
    exe = shutil.which("claude")
    if not exe:
        raise SystemExit("Claude Code (claude) is not on PATH: install it, or run with --agent none / reference")
    cmd = [exe, "-p", "--output-format", "json", "--max-budget-usd", str(t.get("max_usd", 2)),
           "--no-session-persistence", "--restricted", "--strict-mcp-config", "--tools", "Read,Edit,Write,Glob,Grep",
           "--permission-mode", "acceptEdits", "--append-system-prompt",
           "You work in a disposable copy of the repository. You cannot run commands here; reason from the code and the "
           "existing tests, and say what you could not run."]
    return cmd + (["--model", model] if model else [])


def agent(d: Path, t: dict, kind: str, model: str | None) -> dict:
    if kind == "none":
        return {"ran": False}
    if kind == "reference":
        undo = [{"file": e["file"], "old": e["new"], "new": e["old"]} for e in t["setup"]] if t["reference"] == "undo" else None
        _replace(d, undo or t["reference"])
        return {"ran": "reference"}
    t0 = time.time()
    code, (out, err) = run_limited(agent_cmd(t, model), d, _env(d), t.get("timeout", 1200), t["prompt"])
    if code is None:
        return {"ran": True, "timeout": True, "seconds": round(time.time() - t0)}
    meta = json.loads(out) if out.strip().startswith("{") else {}
    return {"ran": True, "seconds": round(time.time() - t0), "turns": meta.get("num_turns"),
            "cost_usd": meta.get("total_cost_usd"), "is_error": meta.get("is_error"),
            "result": str(meta.get("result") or err)[-400:]}


def run_task(t: dict, kind: str, model: str | None) -> dict:
    d = snapshot()
    try:
        _replace(d, t.get("setup"))
        base = _commit(d, "setup")
        a = agent(d, t, kind, model)
        bad = forbidden(d, t, base)
        res = [] if bad else checks(d, t, base)  # already failed: do not run what it wrote
        ok = all(c["ok"] for c in res) and not bad
        return {"id": t["id"], "category": t["category"], "split": t.get("split"), "passed": ok, "agent": a,
                "checks": res, "forbidden": bad, "model": model or "default",
                "at": time.strftime("%Y-%m-%d %H:%M:%S")}
    finally:
        _rmtree(d)


def cmd_validate(only):
    def both(t):
        return t, run_task(t, "none", None), run_task(t, "reference", None)

    bad = 0
    with ThreadPoolExecutor(4) as pool:  # a task's own two runs stay in order: they may use the same port
        for t, base, ref in pool.map(both, tasks(only)):
            sound = not base["passed"] and ref["passed"]
            bad += not sound
            print(f"{'OK  ' if sound else 'BAD '} {t['id']}: planted -> {'pass' if base['passed'] else 'fail'}, "
                  f"reference -> {'pass' if ref['passed'] else 'fail'}" + ("" if sound else f"  {ref['checks']} {ref['forbidden']}"))
    return 1 if bad else 0


def cmd_run(only, split, kind, model, repeat, save):
    REPORTS.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    rows = []
    for t in tasks(only, split):
        for i in range(repeat):
            try:
                r = run_task(t, kind, model) | {"repeat": i}
            except (Exception, SystemExit) as e:  # one broken task must not lose the ones already paid for
                r = {"id": t["id"], "category": t["category"], "passed": False, "agent": {"is_error": True, "result": f"the runner failed: {e}"}, "checks": [],
                     "forbidden": [], "repeat": i}
            rows.append(r)
            with open(REPORTS / f"{stamp}.jsonl", "a", encoding="utf-8") as report:
                report.write(json.dumps(r) + "\n")
            print(f"{'PASS' if r['passed'] else 'FAIL'} {t['id']} [{t['category']}] "
                  f"{r['agent'].get('seconds', 0)} s, turns {r['agent'].get('turns')}, ${r['agent'].get('cost_usd')}"
                  + ("" if r["passed"] else f"\n    checks: {[c['tail'] for c in r['checks'] if not c['ok']]}  forbidden: {r['forbidden']}")
                  + (f"\n    could not work: {r['agent'].get('result')}" if r["agent"].get("is_error") else ""),
                  flush=True)
    rate = {tid: sum(r["passed"] for r in rows if r["id"] == tid) / max(1, sum(r["id"] == tid for r in rows))
            for tid in dict.fromkeys(r["id"] for r in rows)}
    base = json.loads(BASELINE.read_text(encoding="utf-8")) if BASELINE.is_file() else {}
    worse = [f"{k}: {base['rates'][k]:.0%} -> {v:.0%}" for k, v in rate.items() if k in base.get("rates", {}) and v < base["rates"][k]]
    total = sum(r["passed"] for r in rows) / max(1, len(rows))
    print(f"\npass rate {total:.0%} ({sum(r['passed'] for r in rows)} of {len(rows)}); report evals/reports/{stamp}.jsonl"
          + (f"\nREGRESSED vs baseline: {'; '.join(worse)}" if worse else "\nno regression against the baseline" if base else ""))
    if save and any(r["agent"].get("is_error") for r in rows):  # a usage limit or a sign-in problem says nothing about the task
        print("baseline NOT saved: not every task could run")
        return 1
    if save:
        BASELINE.write_text(json.dumps({"at": stamp, "model": model or "default", "rates": base.get("rates", {}) | rate}, indent=1), encoding="utf-8")
        print("baseline saved")
    return 1 if worse else 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("action", choices=("list", "validate", "run"))
    ap.add_argument("--task")
    ap.add_argument("--split", choices=("dev", "heldout"))
    ap.add_argument("--agent", default="claude", choices=("claude", "none", "reference"))
    ap.add_argument("--model")
    ap.add_argument("--repeat", type=int, default=1)
    ap.add_argument("--save-baseline", action="store_true")
    a = ap.parse_args(argv)
    sys.stdout.reconfigure(errors="replace")  # a Windows console cannot print every character a test runner writes
    if a.action == "list":
        for t in tasks():
            print(f"{t['id']:<28} {t['category']:<18} {t.get('split', ''):<8} {t['title']}")
        return 0
    if a.action == "validate":
        return cmd_validate(a.task)
    return cmd_run(a.task, a.split, a.agent, a.model, a.repeat, a.save_baseline)


if __name__ == "__main__":
    sys.exit(main())
