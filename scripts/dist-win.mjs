// Builds the signed Windows installer and portable exe (npm run dist:win runs verify and the server bundle first).
// electron-builder stages some programs in TEMP before signing them; the signing tool only signs files under
// ~/source/repos, so TEMP points inside this repo for the build and is removed afterwards.
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const temp = join(repo, 'release', '.tmp');
mkdirSync(temp, { recursive: true });
try {
  const r = spawnSync('npx', ['electron-builder', '--win', 'nsis', 'portable'], {
    cwd: repo,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, TEMP: temp, TMP: temp },
  });
  process.exitCode = r.status ?? 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
