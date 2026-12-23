"""Secret scan (engineering loop): no credential may sit in a file git tracks or is about to. Scans every tracked and new
file (with --staged: the staged version of the files in the next commit) for the shapes real keys take. Stdlib only, so
scripts/verify.py and the pre-commit hook run it with no install. Exit 1 with file:line for each hit; the value itself is
never printed.

usage: python scripts/secret_scan.py [--staged]"""
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PATTERNS = {
    "Anthropic key": r"sk-ant-[A-Za-z0-9_-]{20,}",
    "OpenAI key": r"\bsk-(?!ant-|or-v1-)(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}",
    "OpenRouter key": r"sk-or-v1-[a-f0-9]{40,}",
    "Groq key": r"\bgsk_[A-Za-z0-9]{40,}",
    "xAI key": r"\bxai-[A-Za-z0-9]{40,}",
    "Hugging Face token": r"\bhf_[A-Za-z0-9]{30,}",
    "AWS access key": r"\bAKIA[0-9A-Z]{16}\b",
    "GitHub token": r"\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})",
    "Slack token": r"\bxox[abprs]-[A-Za-z0-9-]{10,}",
    "Google API key": r"\bAIza[0-9A-Za-z_-]{35}\b",
    "Google OAuth client secret": r"\bGOCSPX-[A-Za-z0-9_-]{20,}",
    "private key": r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED )?PRIVATE KEY-----",
    # NAME_PASSWORD="..." / password: '...' anywhere (a quoted literal of 8+ characters, not a __PLACEHOLDER__), and an
    # .env-style line SMTP_PASS=value (the name starts the line). A variable, a call or an env lookup is no literal.
    "password assignment": r"(?i)(?:^|[^A-Za-z0-9])[A-Za-z0-9_]*(?:password|passwd|_pass|secret|api_key|apikey|token)"
                           r"[\"']?\]?\s*[=:]\s*[\"'](?!__\w+__[\"'])[^\"'\s]{8,}[\"']",
    "env secret": r"^\s*(?:export\s+)?[A-Z0-9_]*(?:PASSWORD|PASSWD|_PASS|SECRET|API_KEY|TOKEN)\s*=\s*(?![\"'$%<])[^\s()\[\]{}]{8,}\s*$",
    "app password": r"(?i)(?:app[_ ]?password|smtp_pass)\w*\s*[=:]\s*[\"']?[a-z]{4} [a-z]{4} [a-z]{4} [a-z]{4}",
}
RX = {k: re.compile(v) for k, v in PATTERNS.items()}
# a fake key on purpose: allowed only in a test file (*.test.ts, test_*.py) and only with this marker on the line
ALLOW = "secret-scan: fake"
TEST_FILE = re.compile(r"(\.test\.tsx?|(^|[/\\])test_\w+\.py)$")
SKIP_SUFFIX = (".png", ".jpg", ".ico", ".gz", ".zip", ".pdf", ".docx", ".apk", ".jar", ".woff2")


def scan_text(name: str, text: str) -> list[str]:
    hits = []
    fixture = bool(TEST_FILE.search(name))
    for i, line in enumerate(text.splitlines(), 1):
        if ALLOW in line and fixture:
            continue
        for kind, rx in RX.items():
            if rx.search(line):
                hits.append(f"{name}:{i}: {kind}")
    return hits


def _git(*args: str) -> bytes:
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, check=True).stdout


def _names(out: bytes) -> list[str]:
    return [n for n in out.decode("utf-8", "surrogateescape").split("\0") if n]


def decode(data: bytes) -> str:
    """Text in whatever encoding it was saved: a key is plain ASCII in all of them, so odd bytes elsewhere do not matter."""
    return data.decode("utf-16" if data[:2] in (b"\xff\xfe", b"\xfe\xff") else "utf-8-sig", "replace")


def main(argv: list[str]) -> int:
    if "--staged" in argv:
        files = [(n, lambda n=n: _git("show", f":{n}")) for n in _names(_git("diff", "--cached", "--name-only", "--diff-filter=d", "--ignore-submodules=all", "-z"))]
    else:  # tracked and new files alike (never ignored ones): a key is caught before `git add`, not after
        names = _names(_git("ls-files", "-co", "--exclude-standard", "-z"))
        files = [(n, (ROOT / n).read_bytes) for n in names if (ROOT / n).is_file()]
    hits = [h for n, load in files if not n.lower().endswith(SKIP_SUFFIX) for h in scan_text(n, decode(load()))]
    for h in hits:
        print(h)
    print(f"secret scan: {len(hits)} finding(s)" if hits else "secret scan: clean")
    return 1 if hits else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(errors="backslashreplace")  # a file name the console cannot print
    sys.exit(main(sys.argv[1:]))
