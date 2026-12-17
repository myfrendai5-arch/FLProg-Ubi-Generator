import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const config = JSON.parse(fs.readFileSync(path.join(root, 'neutralino.config.json'), 'utf8'));
const sources = ['src/lib/arduinoCli.ts'].map((file) => fs.readFileSync(path.join(root, file), 'utf8'));
const used = new Map<string, string>();
for (const source of sources) {
  for (const match of source.matchAll(/\b(os|filesystem)\.([A-Za-z0-9_]+)\s*\(/g)) {
    const method = `${match[1]}.${match[2]}`;
    if (!used.has(method)) used.set(method, `${match[1]}.${match[2]}`);
  }
}
const allow = new Set<string>(Array.isArray(config.nativeAllowList) ? config.nativeAllowList : []);
function allowed(method: string): boolean {
  const namespace = method.split('.')[0];
  return allow.has(method) || allow.has(`${namespace}.*`) || allow.has('*');
}
const sorted = [...used.keys()].sort();
const missing = sorted.filter((method) => !allowed(method));
console.log(`Native methods used by Desktop bridge: ${sorted.join(', ')}`);
if (missing.length) throw new Error(`Native API methods are used but not allowed: ${missing.join(', ')}`);
if (!config.enableNativeAPI) throw new Error('enableNativeAPI must be true');
if (!config.modes?.window?.injectGlobals) throw new Error('modes.window.injectGlobals must be true');
if (!allow.has('os.showSaveDialog')) throw new Error('os.showSaveDialog is required for saving .ubi/.ino/.json');
if (!allow.has('filesystem.writeBinaryFile')) throw new Error('filesystem.writeBinaryFile is required for UTF-16LE .ubi');
if (!allow.has('filesystem.writeFile')) throw new Error('filesystem.writeFile is required for text artifacts');
if (!allow.has('filesystem.getStats')) throw new Error('filesystem.getStats is required for write verification');
for (const command of ['arduino-cli', '*arduino-cli.exe', 'where.exe']) {
  if (!Array.isArray(config.commandAllowList) || !config.commandAllowList.includes(command)) throw new Error(`commandAllowList is missing ${command}`);
}
if (config.nativeAllowList.includes('*')) throw new Error('Wildcard native permissions are not allowed');
console.log('PASS native permissions: every used os/filesystem method is explicitly allowed; command allowlist is restricted');
console.log('NOTE: static permission contract test, not a Windows runtime test.');

if (process.argv.includes('--report')) {
  fs.mkdirSync(path.join(root, 'release'), { recursive: true });
  fs.writeFileSync(path.join(root, 'release', 'native-permissions-results.json'), JSON.stringify({
    application: 'UBI Forge native permissions',
    runAt: new Date().toISOString(),
    passed: true,
    methodsUsed: sorted,
    missing,
    nativeAllowList: config.nativeAllowList,
    commandAllowList: config.commandAllowList,
    windowsRuntimeTested: false,
  }, null, 2), 'utf8');
  console.log('Report: release/native-permissions-results.json');
}
