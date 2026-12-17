import fs from 'node:fs';
import path from 'node:path';
import { parseArduinoProject } from '../src/lib/arduinoParser';
import { buildFixPatch, detectFixes, patchErrorCount, transformTypedefDeclarations } from '../src/lib/fixEngine';
import { getPreparedCode } from '../src/lib/ubiGenerator';

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}
function project(code: string) {
  return parseArduinoProject(code, 'fix-test.ino').project;
}

const typedefCode = `typedef struct { int value; } State;\nState state;\nvoid setup() {}\nvoid loop() { state.value++; }`;
const typedefProject = project(typedefCode);
const typedefFix = detectFixes(typedefProject, typedefCode).find((fix) => fix.kind === 'typedef');
assert(typedefFix?.automatic, 'Unambiguous typedef fix was not offered');
const typedefPatch = buildFixPatch(typedefProject, typedefCode, typedefFix!);
assert(typedefPatch.project.sections.declare.includes('struct State'), 'typedef was not converted to struct');
assert(!typedefPatch.project.sections.declare.includes('typedef struct'), 'typedef remained in Declare');
assert(typedefPatch.sourceDraft.includes('struct State'), 'Source sketch was not transformed');
assert(patchErrorCount(typedefPatch) === 0, 'typedef error remains after the patch');

const tagged = transformTypedefDeclarations('typedef struct State { int value; } State;');
assert(tagged.count === 1 && tagged.code.includes('struct State'), 'Matching tag typedef was not converted');
const mismatched = transformTypedefDeclarations('typedef struct Original { int value; } Alias;');
assert(mismatched.count === 0 && mismatched.skipped.length === 1, 'Mismatched tag/alias must not be changed automatically');
const enumResult = transformTypedefDeclarations('typedef enum { One, Two } Mode;');
assert(enumResult.count === 1 && enumResult.code.includes('enum Mode'), 'Supported typedef enum was not converted');

const shadowCode = `int period = 100; // par: Период\nconst char *label = "period";\nvoid setup() {}\nvoid loop() {\n  // period in comment\n  int period = 50;\n  delay(period);\n}`;
const shadowProject = project(shadowCode);
const renameFix = detectFixes(shadowProject, shadowCode).find((fix) => fix.kind === 'rename-parameter');
assert(renameFix?.automatic && renameFix.newParameterName === 'periodLocal', 'Local shadowing rename was not offered');
const renamePatch = buildFixPatch(shadowProject, shadowCode, renameFix!);
assert(renamePatch.project.ports.some((port) => port.name === 'period'), 'Block parameter/interface must stay unchanged');
assert(renamePatch.project.sections.loop.includes('int periodLocal = 50;'), 'Local variable was not renamed');
assert(renamePatch.project.sections.declare.includes('"period"'), 'String literal was changed during rename');
assert(renamePatch.project.sections.loop.includes('// period in comment'), 'Comment was changed during rename');
assert(patchErrorCount(renamePatch) === 0, 'Shadowing error remains after rename');

const scopedCode = `int period = 100; // par\nvoid setup() {}\nvoid helper(int period) { delay(period); }\nvoid loop() {\n  period = 10;\n  if (period > 0) { int period = 50; delay(period); }\n  period = 20;\n}`;
const scopedProject = project(scopedCode);
const scopedFix = detectFixes(scopedProject, scopedCode).find((fix) => fix.kind === 'rename-parameter');
assert(scopedFix, 'Scoped/formal shadow fix was not offered');
const scopedPatch = buildFixPatch(scopedProject, scopedCode, scopedFix!);
assert(scopedPatch.project.sections.functions.includes('helper(int periodLocal)'), 'Formal argument was not renamed locally');
assert(scopedPatch.project.sections.functions.includes('delay(periodLocal)'), 'Formal argument usage was not renamed');
assert(scopedPatch.project.sections.loop.includes('period = 20;'), 'Parameter usage outside local block was incorrectly renamed');
assert(scopedPatch.project.sections.loop.includes('period = 10;'), 'Parameter usage before local block was incorrectly renamed');
assert(patchErrorCount(scopedPatch) === 0, 'Scoped shadow errors remain after local rename');

const isolationProject = project('void setup() { int once = 1; (void)once; }\nvoid loop() { int count = 0; count++; }');
isolationProject.settings.isolateLoop = false;
const isolationFix = detectFixes(isolationProject, isolationProject.source).find((fix) => fix.kind === 'isolation');
assert(isolationFix?.automatic, 'Isolation fix was not offered');
const isolationPatch = buildFixPatch(isolationProject, isolationProject.source, isolationFix!);
assert(isolationPatch.project.settings.isolateLoop, 'Isolation setting was not enabled');
assert(getPreparedCode(isolationPatch.project).loop.includes('{\nint count'), 'Loop scope was not added');
assert(isolationPatch.changes.length >= 1, 'Isolation preview has no diff');

const stringCode = `String topic = "meteo"; // par: Topic\nint length = 0; // out: Length\nvoid setup() {}\nvoid loop() { length = topic.length(); }`;
const stringProject = project(stringCode);
stringProject.settings.parameterSnapshots = false;
const stringFix = detectFixes(stringProject, stringCode).find((fix) => fix.kind === 'string-snapshot');
assert(stringFix?.automatic, 'String method snapshot fix was not offered');
const stringPatch = buildFixPatch(stringProject, stringCode, stringFix!);
assert(getPreparedCode(stringPatch.project).loop.includes('String __ubi_string_topic = String(topic);'), 'String snapshot was not generated');

const guidance = detectFixes(shadowProject, shadowCode).find((fix) => fix.id === 'guidance-delay');
assert(guidance && !guidance.automatic, 'delay must remain a manual recommendation');
console.log('PASS fix engine: typedef, tag mismatch, enum, shadow rename, literals, isolation, String, guidance');

if (process.argv.includes('--report')) {
  const directory = path.join(process.cwd(), 'release');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'fix-engine-results.json'), JSON.stringify({
    application: 'UBI Forge 1.4 Fix Engine',
    runAt: new Date().toISOString(),
    passed: true,
    scenarios: ['typedef', 'matching tag', 'mismatched tag', 'enum', 'parameter rename', 'formal argument scope', 'nested block scope', 'literal/comment preservation', 'isolation', 'String snapshot', 'manual guidance'],
    automaticChangesRequirePreview: true,
  }, null, 2), 'utf8');
  console.log('Report: release/fix-engine-results.json');
}
