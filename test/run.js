/* Runs every test file in this folder and reports a single pass/fail.
   No test framework — each file prints its own findings and a failure count. */
'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const files = fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.js')).sort();
let failed = 0;

for (const f of files) {
  process.stdout.write(`\n── ${f} ${'─'.repeat(Math.max(0, 46 - f.length))}\n`);
  // Each file owns a scratch database; start from a clean one every run.
  for (const d of fs.readdirSync(__dirname)) {
    if (d.endsWith('data')) fs.rmSync(path.join(__dirname, d), { recursive: true, force: true });
  }
  let out = '';
  try {
    out = execFileSync(process.execPath, [path.join(__dirname, f)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    out = (err.stdout || '') + (err.stderr || '');
    failed += 1;
  }
  // The SQLite experimental warning is expected and just noise here.
  const lines = out.split('\n').filter((l) => l && !/ExperimentalWarning|trace-warnings/.test(l));
  console.log(lines.map((l) => '  ' + l).join('\n'));
  if (/FAILURES|failures: [1-9]/.test(out)) failed += 1;
}

// Leave no scratch databases behind.
for (const d of fs.readdirSync(__dirname)) {
  if (d.endsWith('data')) fs.rmSync(path.join(__dirname, d), { recursive: true, force: true });
}

console.log(`\n${failed ? `${failed} test file(s) reported failures` : 'all tests pass'}\n`);
process.exit(failed ? 1 : 0);
