'use strict';
const fs = require('node:fs'),
  path = require('node:path');

// Each test process owns a separate scratch directory. Screenshots are kept
// outside it so that a failed desktop run can still be inspected.
const output = path.resolve(__dirname, '../test-output');

const base = fs.realpathSync(require('node:os').tmpdir());
const scratch = fs.mkdtempSync(path.join(base, 'codetrace-test-'));
async function capture(page, name, failed = false) {
  if (!failed && process.env.CT_SCREENSHOTS !== '1') return;
  fs.mkdirSync(output, { recursive: true });
  await page.screenshot({ path: path.join(output, name + '.png'), scale: 'css', timeout: 30000 });
}
function fixture(files) {
  const root = fs.mkdtempSync(path.join(scratch, 'case-'));
  for (const [file, source] of Object.entries(files)) {
    const f = path.join(root, file);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, source);
  }
  return root;
}
process.once('beforeExit', async () => {
  try {
    if (fs.realpathSync(scratch) === scratch && path.dirname(scratch) === base)
      await fs.promises.rm(scratch, { recursive: true, maxRetries: 6 });
  } catch (error) {
    console.error('Failed to clean the test workspace', error.message);
    process.exitCode = 1;
  }
});
module.exports = { capture, fixture, scratch };
