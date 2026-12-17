import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { renderToString } from 'react-dom/server';
import LibraryManager from '../src/components/LibraryManager';
import { parseArduinoProject } from '../src/lib/arduinoParser';
import { requiredLibraries, libraryInstallScript, libraryReport } from '../src/lib/libraryCatalog';
import { installArduinoLibrary, searchArduinoLibraries, setArduinoCliDriverForTests, type ArduinoCliDriver } from '../src/lib/arduinoCli';

const code = `#include <DHT.h>\n#include <TFT_eSPI.h>\n#include <Wire.h>\n#include <CustomSensor.h>\nDHT dht(4, DHT22);\nTFT_eSPI tft;\nvoid setup() { dht.begin(); tft.init(); }\nvoid loop() {}`;
const project = parseArduinoProject(code, 'libraries.ino').project;
const requirements = requiredLibraries(project);
function assert(condition: unknown, message: string): void { if (!condition) throw new Error(message); }
assert(requirements.length === 4, 'All includes must produce requirements');
assert(requirements.find((item) => item.header === 'DHT.h')?.packageName === 'DHT sensor library', 'DHT package mapping is wrong');
assert(requirements.find((item) => item.header === 'TFT_eSPI.h')?.packageName === 'TFT_eSPI', 'TFT package mapping is wrong');
assert(requirements.find((item) => item.header === 'Wire.h')?.kind === 'core', 'Wire must be treated as core');
assert(requirements.find((item) => item.header === 'CustomSensor.h')?.packageName === 'CustomSensor', 'Unknown header fallback is wrong');

const script = libraryInstallScript(requirements, 'arduino-cli');
assert(script.includes('lib install "DHT sensor library"'), 'Install script misses DHT');
assert(script.includes('lib install "TFT_eSPI"'), 'Install script misses TFT');
assert(!script.includes('lib install "Wire"'), 'Core library must not be installed by script');
assert(script.includes('lib install "CustomSensor"'), 'Unknown header search/install candidate missing');
const unsafeScript = libraryInstallScript([{ header: 'Bad&whoami.h', packageName: 'Bad&whoami', kind: 'library', note: '' }], 'C:\\Tools\\arduino-cli.exe%PATH%');
assert(!unsafeScript.includes('Bad&whoami') && !unsafeScript.includes('%PATH%'), 'Batch metacharacters were not sanitized');
const report = libraryReport(project, requirements, 'Mock installed list');
assert(report.includes('DHT.h') && report.includes('Mock installed list'), 'Dependency report is incomplete');

const commands: string[] = [];
const driver: ArduinoCliDriver = {
  async execCommand(command) { commands.push(command); return { exitCode: 0, stdOut: 'Registry result', stdErr: '' }; },
  async createDirectory() {},
  async writeFile() {},
};
setArduinoCliDriverForTests(driver);
const search = await searchArduinoLibraries('arduino-cli', 'TFT_eSPI');
assert(search.exitCode === 0 && search.log.includes('Registry result'), 'Library search result was not propagated');
assert(commands[0].includes('"lib"') && commands[0].includes('"search"') && commands[0].includes('"TFT_eSPI"'), 'lib search command is malformed');
const install = await installArduinoLibrary('arduino-cli', 'DHT sensor library');
assert(install.exitCode === 0, 'Library install result was not propagated');
assert(commands[1].includes('"install"') && commands[1].includes('"DHT sensor library"'), 'lib install command is malformed');
setArduinoCliDriverForTests(null);

Object.assign(globalThis, { window: globalThis, NL_OS: 'Windows', NL_PORT: 12345, NL_TOKEN: 'library-render' });
const html = renderToString(<LibraryManager project={project} cliPath="arduino-cli" onCliPathChange={() => undefined} onClose={() => undefined} onNotify={() => undefined} />);
assert(html.includes('DHT sensor library') && html.includes('TFT_eSPI'), 'Library manager render misses requirements');
console.log('PASS library manager: catalog, core handling, script, report, search/install, render');
console.log('NOTE: registry commands use a mock process; no packages were installed.');

if (process.argv.includes('--report')) {
  const directory = path.join(process.cwd(), 'release');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'library-manager-results.json'), JSON.stringify({
    application: 'UBI Forge 1.5 Library Manager',
    runAt: new Date().toISOString(),
    passed: true,
    requirementsChecked: requirements.length,
    commandsChecked: commands.length,
    packagesInstalled: false,
  }, null, 2), 'utf8');
  console.log('Report: release/library-manager-results.json');
}
