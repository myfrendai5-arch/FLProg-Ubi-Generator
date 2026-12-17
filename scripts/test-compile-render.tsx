import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { renderToString } from 'react-dom/server';
import CompileCenter from '../src/components/CompileCenter';
import { parseArduinoProject } from '../src/lib/arduinoParser';
import { DEFAULT_EXAMPLE } from '../src/lib/examples';

const values = new Map<string, string>();
Object.assign(globalThis, {
  window: globalThis,
  localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, String(value)); },
  },
  NL_OS: 'Windows',
  NL_PORT: 12345,
  NL_TOKEN: 'render-test',
});
const project = parseArduinoProject(DEFAULT_EXAMPLE.code, DEFAULT_EXAMPLE.fileName).project;
const settingsKey = 'ubi-forge.arduino-cli.v1';
const configurations = [
  { name: 'defaults', value: null },
  { name: 'empty workspace', value: JSON.stringify({ cliPath: '', workspace: '', fqbn: 'esp32:esp32:esp32', extraArgs: '--warnings default' }) },
  { name: 'unsafe user input', value: JSON.stringify({ cliPath: 'bad;path', workspace: '<bad>', fqbn: 'esp32:esp32:esp32', extraArgs: '--warnings all;whoami' }) },
];
for (const configuration of configurations) {
  if (configuration.value === null) values.delete(settingsKey);
  else values.set(settingsKey, configuration.value);
  const html = renderToString(<CompileCenter project={project} sourceDirty={false} onNavigate={() => undefined} onOpenFixes={() => undefined} onNotify={() => undefined} />);
  if (!html.includes('Проверка в один клик') || !html.includes('Arduino CLI')) throw new Error(`CompileCenter is blank for ${configuration.name}`);
  console.log(`PASS CompileCenter render: ${configuration.name}`);
}
console.log('NOTE: render test checks error containment, not Arduino CLI execution.');
if (process.argv.includes('--report')) {
  const directory = path.join(process.cwd(), 'release');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'compile-render-results.json'), JSON.stringify({
    application: 'UBI Forge 1.3.1 CompileCenter render',
    runAt: new Date().toISOString(),
    passed: true,
    configurations: configurations.map((item) => item.name),
    realArduinoCliExecution: false,
  }, null, 2), 'utf8');
  console.log('Report: release/compile-render-results.json');
}
