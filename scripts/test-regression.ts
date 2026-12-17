import fs from 'node:fs';
import path from 'node:path';
import { REGRESSION_CASES, runRegressionCase } from '../src/lib/regressionSuite';

const results = REGRESSION_CASES.map(runRegressionCase);
let assertionCount = 0;
for (const testCase of REGRESSION_CASES) {
  const result = results.find((item) => item.caseId === testCase.id)!;
  assertionCount += result.assertions.length;
  const passedAssertions = result.assertions.filter((item) => item.ok).length;
  console.log(`${result.status === 'passed' ? 'PASS' : 'FAIL'} ${testCase.id} ${passedAssertions}/${result.assertions.length} ${result.durationMs}ms`);
  result.assertions.filter((item) => !item.ok).forEach((assertion) => console.log(`  - ${assertion.label}: ${assertion.actual}`));
}
const failed = results.filter((item) => item.status === 'failed').length;
console.log(`SUMMARY: ${results.length - failed}/${results.length} cases, ${assertionCount} assertions, ${failed} failed`);

if (process.argv.includes('--report')) {
  const directory = path.join(process.cwd(), 'release');
  fs.mkdirSync(directory, { recursive: true });
  const report = {
    application: 'UBI Forge 1.1 Reliability',
    runAt: new Date().toISOString(),
    cases: results.length,
    assertions: assertionCount,
    failed,
    results,
  };
  fs.writeFileSync(path.join(directory, 'regression-results.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log('Report: release/regression-results.json');
}
if (failed) process.exit(1);
