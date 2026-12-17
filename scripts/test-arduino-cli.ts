import fs from 'node:fs';
import path from 'node:path';
import {
  compileArduinoSketch,
  previewCompileCommand,
  setArduinoCliDriverForTests,
  splitCliArguments,
  type ArduinoCliDriver,
} from '../src/lib/arduinoCli';

const commands: string[] = [];
const directories: string[] = [];
const files = new Map<string, string>();
const driver: ArduinoCliDriver = {
  async execCommand(command) {
    commands.push(command);
    const failed = [...files.values()].some((content) => content.includes('#error'));
    return failed
      ? { exitCode: 1, stdOut: 'Compiling mock sketch...', stdErr: 'mock.ino:2:1: error: #error expected' }
      : { exitCode: 0, stdOut: 'Sketch uses 1000 bytes (mock)', stdErr: '' };
  },
  async createDirectory(directory) { directories.push(directory); },
  async writeFile(filename, data) { files.set(filename, data); },
  async getPath() { return '/mock/Documents'; },
};
function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}
async function expectFailure(action: () => Promise<unknown>, pattern: RegExp): Promise<void> {
  let message = '';
  try { await action(); } catch (error) { message = error instanceof Error ? error.message : String(error); }
  assert(pattern.test(message), `Expected failure ${pattern}, received: ${message || 'no error'}`);
}

setArduinoCliDriverForTests(driver);
const settings = { cliPath: 'C:\\Tools\\arduino-cli.exe', fqbn: 'esp32:esp32:esp32', workspace: '/mock/Builds', extraArgs: '--warnings default' };
const compiled = await compileArduinoSketch({ ...settings, projectName: 'Analog EMA', sketch: 'void setup() {}\nvoid loop() {}' });
const expectedSketch = '/mock/Builds/Analog_EMA_verify/Analog_EMA_verify.ino';
assert(directories.includes('/mock/Builds/Analog_EMA_verify'), 'Sketch directory was not created');
assert(files.has(expectedSketch), `Sketch was not written to ${expectedSketch}`);
assert(compiled.exitCode === 0 && compiled.stdOut.includes('1000 bytes'), 'Successful exit code/output was not propagated');
assert(commands[0].includes('"compile"') && commands[0].includes('"--fqbn"') && commands[0].includes('"esp32:esp32:esp32"'), 'Compile arguments are malformed');
assert(commands[0].includes(`"${expectedSketch}"`), 'Sketch path is missing from command');
assert(previewCompileCommand(settings, 'Analog EMA').includes('Analog_EMA_verify'), 'Command preview points to another sketch');
const emptyWorkspacePreview = previewCompileCommand({ ...settings, workspace: '' }, 'Analog EMA');
assert(emptyWorkspacePreview.includes('Documents/UBI-Forge'), 'Empty workspace preview must not throw or contain shell metacharacters');

files.clear();
const failed = await compileArduinoSketch({ ...settings, projectName: 'Failure Case', sketch: '#error expected\nvoid setup() {}\nvoid loop() {}' });
assert(failed.exitCode === 1, 'Compiler failure exit code was not propagated');
assert(failed.log.includes('Compiling mock sketch') && failed.log.includes('#error expected'), 'stdout/stderr were not combined in the log');

assert(splitCliArguments('--warnings all --build-property "key=value with spaces"').length === 4, 'Quoted CLI arguments were parsed incorrectly');
await expectFailure(() => compileArduinoSketch({ ...settings, extraArgs: '--warnings all; echo unsafe', projectName: 'Unsafe', sketch: 'void loop() {}' }), /недопустимые символы/i);
await expectFailure(() => compileArduinoSketch({ ...settings, fqbn: 'not-a-fqbn', projectName: 'Wrong board', sketch: 'void loop() {}' }), /FQBN/i);
await expectFailure(() => compileArduinoSketch({ ...settings, cliPath: 'arduino-cli.exe\nwhoami', projectName: 'Unsafe path', sketch: 'void loop() {}' }), /недопустимые символы/i);
setArduinoCliDriverForTests(null);

console.log('PASS arduino-cli bridge: sketch folder, file write, arguments, exit codes, logs, validation');
console.log('NOTE: protocol test uses a mock process, not an ESP32 toolchain.');

if (process.argv.includes('--report')) {
  const directory = path.join(process.cwd(), 'release');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'arduino-cli-bridge-results.json'), JSON.stringify({
    application: 'UBI Forge 1.3 Arduino CLI bridge',
    runAt: new Date().toISOString(),
    passed: true,
    mockProcess: true,
    realEsp32ToolchainUsed: false,
    checks: ['directory', 'sketch write', 'arguments', 'success exit', 'failure exit', 'stdout/stderr', 'argument parsing', 'shell rejection', 'FQBN validation'],
    commandsExecuted: commands.length,
  }, null, 2), 'utf8');
  console.log('Report: release/arduino-cli-bridge-results.json');
}
