// electron-builder calls this for every Windows program it builds (the app, the installer, the uninstaller, the
// portable exe and their helpers): each is signed with this PC's own "Karaoke Coach" certificate, through the signing
// tool from ~/.claude/CLAUDE.md. The key never leaves the Windows certificate store.
const { execFileSync } = require('node:child_process');
const { homedir } = require('node:os');
const { join } = require('node:path');

exports.default = async function sign(config) {
  execFileSync('python', [join(homedir(), '.claude', 'hooks', 'signed-push.py'), 'sign', '--as', 'Karaoke Coach', config.path], {
    stdio: 'inherit',
  });
};
