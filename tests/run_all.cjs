const { spawnSync } = require('child_process');

const tests = [
  'tests/smoke.cjs',
  'tests/window.test.cjs',
  'tests/profile.test.cjs'
];

let failed = false;
for (const test of tests) {
  console.log(`\n=== RUN ${test} ===`);
  const result = spawnSync(process.execPath, [test], { stdio: 'inherit', env: process.env });
  if (result.status !== 0) {
    failed = true;
    console.error(`\nTest failed: ${test}`);
    break;
  }
}

if (failed) process.exit(1);
console.log('\n=== ALL TESTS PASSED ===');
