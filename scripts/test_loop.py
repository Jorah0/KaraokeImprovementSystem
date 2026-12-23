"""Tests of the engineering loop itself: the scan, the verify command, the eval tasks, the lessons and the contract."""
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import eval as runner  # noqa: E402
import secret_scan  # noqa: E402
import verify  # noqa: E402

FAKE_KEY = "gh" + "p_" + "a1B2" * 9  # built here, so this file holds no key-shaped text


def read(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")


class SecretScan(unittest.TestCase):
    def test_finds_real_shapes_and_never_prints_the_value(self):
        for line in (f"x = '{FAKE_KEY}'", "pass" + "word: 'correct-horse'", "API_" + "KEY=" + "abcd" * 3,
                     '{"pass' + 'word": "correct-horse"}', "env['API_" + "KEY'] = 'correct-horse'"):
            hits = secret_scan.scan_text("src/a.ts", line)
            self.assertTrue(hits, line)
            self.assertNotIn(FAKE_KEY, " ".join(hits))

    def test_a_marked_fake_passes_only_in_a_test_file(self):
        line = f"const key = '{FAKE_KEY}'; // {secret_scan.ALLOW}"
        for name in ("src/a.test.ts", "scripts/test_loop.py"):
            self.assertEqual(secret_scan.scan_text(name, line), [])
        self.assertTrue(secret_scan.scan_text("src/a.ts", line))


    def test_both_scans_find_a_key_whatever_the_file_is_called_or_encoded(self):
        key = f"API_KEY={FAKE_KEY}\n"
        files = {"plain.ts": key.encode(), "with space.ts": key.encode(), "caf\u00e9.ts": key.encode(), "\u00c1vila.ts": key.encode(),
                 "plus.ts": b"++ i;\n" + key.encode(), "ansi.txt": b"caf\xe9\n" + key.encode(), "bom.env": b"\xef\xbb\xbf" + key.encode(),
                 "utf16.env": key.encode("utf-16")}
        with tempfile.TemporaryDirectory() as d, mock.patch.object(secret_scan, "ROOT", Path(d)), mock.patch("builtins.print") as out:
            subprocess.run(["git", "init", "-q"], cwd=d, check=True)
            for name, data in files.items():
                (Path(d) / name).write_bytes(data)
            for args in ([], ["--staged"]):
                out.reset_mock()
                self.assertEqual(secret_scan.main(args), 1)
                printed = "\n".join(str(c.args[0]) for c in out.call_args_list)
                self.assertEqual([n for n in files if f"{n}:" not in printed], [], args)
                self.assertNotIn(FAKE_KEY, printed)
                subprocess.run(["git", "-c", "core.safecrlf=false", "add", "-A"], cwd=d, check=True)
            (Path(d) / "plain.ts").unlink()  # a staged deletion has nothing to scan
            subprocess.run(["git", "add", "-A"], cwd=d, check=True)
            secret_scan.main(["--staged"])


    def test_the_hook_copes_with_odd_names_and_nested_repositories(self):
        with tempfile.TemporaryDirectory() as d:
            git = ["git", "-c", "user.name=t", "-c", "user.email=t@local", "-c", "core.safecrlf=false", "-c", "advice.addEmbeddedRepo=false"]
            subprocess.run([*git, "init", "-q", d], check=True)
            subprocess.run([*git, "init", "-q", f"{d}/sub"], check=True)
            subprocess.run([*git, "commit", "-q", "--allow-empty", "-m", "x"], cwd=f"{d}/sub", check=True)
            (Path(d) / "scripts").mkdir()
            (Path(d) / "scripts/secret_scan.py").write_text(read("scripts/secret_scan.py"), encoding="utf-8")
            (Path(d) / "\u6b4c.txt").write_text(FAKE_KEY)
            subprocess.run([*git, "add", "-A"], cwd=d, check=True, capture_output=True)
            env = {k: v for k, v in os.environ.items() if k != "PYTHONIOENCODING"}
            p = subprocess.run([sys.executable, "scripts/secret_scan.py", "--staged"], cwd=d, env=env, capture_output=True, text=True)
            self.assertEqual((p.returncode, p.stderr), (1, ""))
            self.assertIn("1 finding", p.stdout)


class Verify(unittest.TestCase):
    def test_a_step_passes_only_when_its_command_ran_and_succeeded(self):
        py = sys.executable
        cases = {"PASS": ("x", [py, "-c", ""], ""), "FAIL": ("x", [py, "-c", "raise SystemExit(1)"], ""),
                 "SKIPPED": ("x", [py, "-c", ""], "no tool")}
        with mock.patch("builtins.print"):
            for status, step in cases.items():
                self.assertEqual(verify.run_step(step)["status"], status)
            self.assertEqual(verify.run_step(("x", ["no-such-program"], ""))["status"], "FAIL")

    def test_the_record_passes_only_when_every_step_did(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(verify, "ROOT", Path(d)):
            for statuses, passed in ((["PASS"], True), (["PASS", "SKIPPED"], False), (["PASS", "FAIL"], False)):
                verify.record(verify.fingerprint(), [{"step": "x", "status": x} for x in statuses])
                self.assertIs(json.loads((Path(d) / ".verify/last.json").read_text())["passed"], passed)
            verify.record("another tree", [{"step": "x", "status": "PASS"}])
            self.assertFalse(json.loads((Path(d) / ".verify/last.json").read_text())["passed"])

    def test_an_old_or_missing_packaged_app_does_not_count(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(verify, "ROOT", Path(d)):
            for rel in ("src/a.ts", "src/a.test.ts", "package-lock.json"):
                (Path(d) / rel).parent.mkdir(exist_ok=True)
                (Path(d) / rel).write_text("")
                os.utime(Path(d) / rel, (100, 100))
            self.assertIn("no packaged app", verify.app_stale())
            asar = Path(d) / "release/win-unpacked/resources/app.asar"
            asar.parent.mkdir(parents=True)
            asar.write_text("")
            os.utime(asar, (200, 200))
            self.assertEqual(verify.app_stale(), "")
            os.utime(Path(d) / "src/a.test.ts", (300, 300))
            self.assertEqual(verify.app_stale(), "")
            server = Path(d) / "dist-server/main.js"  # bundled before the packing: an edit in between is not in the app
            server.parent.mkdir()
            server.write_text("")
            os.utime(server, (140, 140))
            os.utime(Path(d) / "src/a.ts", (150, 150))
            self.assertIn("older", verify.app_stale())
            for rel in ("src/a.ts", "package-lock.json"):
                os.utime(Path(d) / rel, (300, 300))
                self.assertIn("older", verify.app_stale(), rel)
                os.utime(Path(d) / rel, (100, 100))

    def test_covers_what_npm_run_verify_does(self):
        mine = " ".join(" ".join(cmd) for _, cmd, _ in verify.steps())
        for part in json.loads(read("package.json"))["scripts"]["verify"].split(" && "):
            for word in part.split():
                self.assertIn(word, mine, part)

    def test_a_run_that_tested_nothing_is_no_pass(self):
        self.assertTrue(verify.nothing_ran("Ran 0 tests in 0.0s\n\nOK"))
        self.assertTrue(verify.nothing_ran("No test files found, exiting with code 0"))
        self.assertFalse(verify.nothing_ran("Ran 12 tests in 0.1s\n\nOK"))

    def test_fingerprint_is_the_one_the_stop_hook_computes(self):
        hook = Path.home() / ".claude" / "hooks" / "engineering-loop-gate.py"
        if not hook.is_file():
            self.skipTest("the owner's Stop hook is not on this computer")
        spec = importlib.util.spec_from_file_location("gate", hook)
        gate = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(gate)
        self.assertEqual(verify.fingerprint(), gate.fingerprint(ROOT))


class Evals(unittest.TestCase):
    def test_tasks_fit_the_current_code(self):
        for t in runner.tasks():
            with self.subTest(t["id"]):
                self.assertTrue(t["prompt"] and t["checks"] and t["reference"])
                for e in t["setup"]:
                    if "create" in e:
                        self.assertFalse((ROOT / e["file"]).exists())
                    else:
                        self.assertEqual(read(e["file"]).count(e["old"]), 1, e["old"])
                for rel in t.get("original_tests", []):
                    self.assertTrue((ROOT / rel).is_file(), rel)

    def test_the_set_is_mixed_and_holds_no_personal_data(self):
        ts = runner.tasks()
        self.assertGreaterEqual(len(ts), 5)
        self.assertEqual({t["split"] for t in ts}, {"dev", "heldout"})
        self.assertLessEqual({"bug-fix", "feature", "security", "prompt-injection"}, {t["category"] for t in ts})
        for p in runner.DATA.glob("*.json"):
            self.assertIsNone(re.search(r"[\w.]+@[\w.]+\.\w+|[A-Z]:\\+Users|/home/", p.read_text(encoding="utf-8")), p.name)

    def test_the_agent_gets_no_keys_no_shell_and_no_bypass(self):
        with mock.patch.object(runner.shutil, "which", return_value="claude"):
            cmd = runner.agent_cmd({}, None)
        self.assertIn("--restricted", cmd)
        self.assertIn("--strict-mcp-config", cmd)
        self.assertNotIn("bypass", " ".join(cmd).lower())
        self.assertNotIn("Bash", cmd[cmd.index("--tools") + 1])
        secrets = {"ANTHROPIC_API_KEY": "x", "GH_TOKEN": "x", "DATABASE_URL": "x", "GITHUB_PAT": "x"}
        with mock.patch.dict(runner.os.environ, secrets | {"APPDATA": "real", "USERPROFILE": "real"}):
            self.assertFalse(secrets.keys() & runner._env(ROOT).keys())
            self.assertNotIn("real", runner._env(ROOT, isolate_home=True).values())

    def test_a_time_limit_stops_the_whole_process_tree(self):
        child = "import time; time.sleep(20)"
        parent = f"import subprocess, sys; subprocess.run([sys.executable, '-c', {child!r}])"
        t = time.time()
        code, _ = runner.run_limited([sys.executable, "-c", parent], ROOT, dict(os.environ), 1)
        self.assertIsNone(code)
        self.assertLess(time.time() - t, 10)

    def test_forbidden_changes_are_found_and_then_nothing_the_agent_wrote_runs(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            runner._git(d, "init", "-q")
            (d / "src").mkdir()
            (d / "src/a.ts").write_text("BANNED once\n")
            base = runner._commit(d, "base")
            rules = {"forbidden": {"added_text": ["banned"]}}
            self.assertEqual(runner.forbidden(d, rules, base), [])
            (d / "src/a.ts").write_text("BANNED once, moved\n")
            self.assertEqual(runner.forbidden(d, rules, base), [])
            (d / "src/a.ts").write_text("BANNED once\n++ banned\n")
            self.assertEqual(len(runner.forbidden(d, rules, base)), 1)
            (d / ".gitattributes").write_text("* -diff\n")  # hides changes from a text diff
            setup = ("Vitest.config.ts", "TSConfig.json", "postcss.config.js", "any-new-tool.config.js",
                     "server/.gitattributes", "server/node_modules/vitest/index.js")
            for rel in setup:
                (d / rel).parent.mkdir(parents=True, exist_ok=True)
                (d / rel).write_text("")
            found = " ".join(runner.forbidden(d, rules, base))
            self.assertEqual([rel for rel in (*setup, ".gitattributes", "banned") if rel not in found], [])
        with mock.patch.object(runner, "snapshot", lambda: Path(tempfile.mkdtemp())), mock.patch.object(runner, "_commit", return_value="x"), \
             mock.patch.object(runner, "forbidden", return_value=["changed"]), mock.patch.object(runner, "checks") as checks:
            row = runner.run_task({"id": "a", "category": "c", "setup": []}, "none", None)
        self.assertFalse(row["passed"])
        checks.assert_not_called()

    def test_one_broken_task_keeps_the_others_and_a_partial_baseline_keeps_the_rest(self):
        def fake(t, *_):
            if t["id"] == "b":
                raise SystemExit("out of date")
            return {"id": t["id"], "category": "c", "passed": True, "agent": {}, "checks": [], "forbidden": []}
        with tempfile.TemporaryDirectory() as d, mock.patch.object(runner, "REPORTS", Path(d)), \
             mock.patch.object(runner, "BASELINE", Path(d) / "base.json"), mock.patch.object(runner, "run_task", fake), \
             mock.patch.object(runner, "tasks", return_value=[{"id": x, "category": "c"} for x in "abc"]), mock.patch("builtins.print"):
            (Path(d) / "base.json").write_text('{"rates": {"z": 1.0}}')
            runner.cmd_run(None, None, "none", None, 1, True)
            self.assertEqual(json.loads((Path(d) / "base.json").read_text())["rates"], {"z": 1.0})  # b never ran: not saved
            self.assertEqual(len(next(Path(d).glob("*.jsonl")).read_text().splitlines()), 3)
            runner.tasks.return_value = [{"id": x, "category": "c"} for x in "ac"]
            runner.cmd_run(None, None, "none", None, 1, True)
            self.assertEqual(json.loads((Path(d) / "base.json").read_text())["rates"], {"z": 1.0, "a": 1.0, "c": 1.0})

    def test_an_agent_that_could_not_work_never_becomes_the_baseline(self):
        row = {"id": "a", "category": "c", "passed": False, "checks": [], "forbidden": [], "agent": {"is_error": True, "result": "usage limit"}}
        with tempfile.TemporaryDirectory() as d, mock.patch.object(runner, "REPORTS", Path(d)), \
             mock.patch.object(runner, "BASELINE", Path(d) / "base.json"), mock.patch.object(runner, "run_task", return_value=row), \
             mock.patch.object(runner, "tasks", return_value=[{"id": "a", "category": "c"}]), mock.patch("builtins.print") as out:
            self.assertEqual(runner.cmd_run(None, None, "claude", None, 1, True), 1)
            self.assertFalse((Path(d) / "base.json").exists())
            self.assertIn("usage limit", str(out.call_args_list))

    def test_an_unknown_task_is_an_error(self):
        with self.assertRaises(SystemExit):
            runner.tasks("no-such-task")

    def test_the_agent_never_sees_the_answers(self):
        for rel in ("evals/dataset/x.json", "evals/baseline.json", "scripts/eval.py", "scripts/test_loop.py"):
            self.assertTrue(rel.startswith(runner.HIDDEN), rel)


class Records(unittest.TestCase):
    def test_every_lesson_is_complete_and_indexed_with_its_status(self):
        index = read("docs/engineering-lessons/README.md")
        lessons = sorted((ROOT / "docs/engineering-lessons").glob("0*.md"))
        self.assertTrue(lessons)
        for p in lessons:
            text = p.read_text(encoding="utf-8")
            status = re.search(r"^status: (proposed|adopted|retired)$", text, re.M)
            self.assertTrue(status, p.name)
            row = next((l for l in index.splitlines() if f"]({p.name})" in l), "")
            self.assertTrue(row.endswith(f"| {status[1]} |"), f"{p.name}: index row and status differ")
            for part in ("Observed failure", "Root cause", "Correction", "Regression test", "Lesson", "Narrowest enforcing layer"):
                self.assertIn(f"**{part}", text, p.name)

    def test_the_contract_and_the_reviewer_agree(self):
        contract, agent = read("CLAUDE.md"), read(".claude/agents/karaoke-coach-reviewer.md")
        for named in ("scripts/verify.py", "karaoke-coach-reviewer.md", "docs/engineering-lessons/README.md", "scripts/eval.py"):
            self.assertIn(named, contract)
        self.assertEqual(re.search(r"^tools: (.*)$", agent, re.M)[1], "Read, Grep, Glob, Bash")
        for rule in ("Room server", "Privacy", "Saved data", "Audio cost", "Scoring", "Desktop shell"):
            self.assertIn(f"**{rule}**", agent)


if __name__ == "__main__":
    unittest.main()
