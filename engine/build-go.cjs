'use strict';
const cp = require('node:child_process');
const file = process.platform === 'win32' ? 'goscan.exe' : 'goscan';
function build() {
  cp.execFileSync('go', ['build', '-trimpath', '-ldflags', '-s -w', '-o', file, 'goscan.go'], {
    cwd: __dirname,
    env: { ...process.env, CGO_ENABLED: '0', GOTOOLCHAIN: 'local', GOOS: '', GOARCH: '' },
    windowsHide: true,
  });
  return file;
}
if (require.main === module) build();
module.exports = { build };
