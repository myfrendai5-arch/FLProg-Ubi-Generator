import { filesystem, init as neutralinoInit, os } from '@neutralinojs/lib';
import { safeFileName } from './ubiGenerator';

export interface CompilerSettings {
  cliPath: string;
  fqbn: string;
  workspace: string;
  extraArgs: string;
}
export interface CompileRequest extends CompilerSettings {
  projectName: string;
  sketch: string;
}
export interface CommandResult {
  exitCode: number;
  stdOut: string;
  stdErr: string;
  log: string;
  command: string;
  sketchPath?: string;
  durationMs: number;
}
export interface ActualSketch {
  path: string;
  name: string;
  content: string;
}

export interface ArduinoCliDriver {
  execCommand(command: string): Promise<{ exitCode: number; stdOut: string; stdErr: string }>;
  createDirectory(path: string): Promise<void>;
  writeFile(path: string, data: string): Promise<void>;
  getPath?(name: string): Promise<string>;
}
let testDriver: ArduinoCliDriver | null = null;
export function setArduinoCliDriverForTests(driver: ArduinoCliDriver | null): void {
  testDriver = driver;
}

let initPromise: Promise<void> | null = null;
const MAX_LOG_LENGTH = 1_500_000;

export function hasNeutralinoRuntime(): boolean {
  return typeof window !== 'undefined' && typeof window.NL_PORT === 'number' && Boolean(window.NL_TOKEN);
}

/**
 * Neutralino rejects native calls with plain objects ({ code, message }) rather
 * than Error instances. Convert both forms to a useful message for the UI.
 */
export function nativeErrorMessage(error: unknown, fallback = 'операция недоступна'): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error.trim()) return error.trim();
  if (error && typeof error === 'object') {
    const candidate = error as { message?: unknown; code?: unknown };
    const message = typeof candidate.message === 'string' ? candidate.message.trim() : '';
    const code = typeof candidate.code === 'string' ? candidate.code.trim() : '';
    if (message && code && !message.includes(code)) return `${message} (${code})`;
    if (message) return message;
    if (code) return code;
  }
  return fallback;
}

async function ensureNative(): Promise<void> {
  if (testDriver) return;
  if (!hasNeutralinoRuntime()) throw new Error('Нативные операции доступны в Neutralino Desktop. В веб-версии используйте скачивание через Blob.');
  if (!initPromise) {
    // Native calls are queued by the client library until the WebSocket opens,
    // so waiting specifically for the "ready" event is unnecessary and can hang
    // when the event was dispatched before the first API call.
    initPromise = Promise.resolve().then(() => { neutralinoInit(); }).catch((error) => {
      initPromise = null;
      throw new Error(nativeErrorMessage(error, 'Не удалось инициализировать Neutralino native API.'));
    });
  }
  return initPromise;
}

function assertSafeText(value: string, label: string): void {
  if (/[\r\n;&|><`$]/.test(value)) throw new Error(`${label}: недопустимые символы команды.`);
}
function quoteArgument(value: string): string {
  assertSafeText(value, 'Аргумент');
  return `"${value.replace(/"/g, '\\"')}"`;
}
export function splitCliArguments(value: string): string[] {
  assertSafeText(value, 'Дополнительные аргументы');
  const result: string[] = [];
  const pattern = /"((?:\\.|[^"])*)"|'([^']*)'|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value)) !== null) {
    const argument = (match[1] ?? match[2] ?? match[3] ?? '').replace(/\\"/g, '"');
    if (argument) result.push(argument);
  }
  return result;
}
function joinPath(base: string, ...parts: string[]): string {
  const separator = base.includes('\\') ? '\\' : '/';
  return [base.replace(/[\\/]+$/, ''), ...parts.map((part) => part.replace(/^[\\/]+|[\\/]+$/g, ''))].filter(Boolean).join(separator);
}
function commandText(cliPath: string, args: string[]): string {
  return [quoteArgument(cliPath), ...args.map(quoteArgument)].join(' ');
}
function resultFromNative(info: { exitCode: number; stdOut: string; stdErr: string }, command: string, started: number, sketchPath?: string): CommandResult {
  const stdOut = info.stdOut || '';
  const stdErr = info.stdErr || '';
  return {
    exitCode: info.exitCode,
    stdOut,
    stdErr,
    log: [stdOut, stdErr].filter(Boolean).join('\n').slice(-MAX_LOG_LENGTH),
    command,
    sketchPath,
    durationMs: Date.now() - started,
  };
}

async function exec(cliPath: string, args: string[], sketchPath?: string): Promise<CommandResult> {
  await ensureNative();
  assertSafeText(cliPath, 'Путь Arduino CLI');
  args.forEach((argument) => assertSafeText(argument, 'Аргумент Arduino CLI'));
  const command = commandText(cliPath, args);
  const started = Date.now();
  const info = testDriver
    ? await testDriver.execCommand(command)
    : await os.execCommand(command).catch((error: unknown) => {
      throw new Error(nativeErrorMessage(error, 'Не удалось запустить Arduino CLI. Проверьте путь к arduino-cli и разрешения.'));
    });
  return resultFromNative(info, command, started, sketchPath);
}

export async function locateArduinoCli(): Promise<string> {
  await ensureNative();
  const result = await os.execCommand('where.exe arduino-cli');
  if (result.exitCode !== 0 || !result.stdOut.trim()) throw new Error('arduino-cli не найден в PATH. Укажите путь к arduino-cli.exe вручную.');
  return result.stdOut.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)[0];
}
export async function chooseArduinoCli(currentPath = ''): Promise<string> {
  await ensureNative();
  const entries = await os.showOpenDialog('Выберите arduino-cli.exe', {
    defaultPath: currentPath || undefined,
    filters: [{ name: 'Arduino CLI', extensions: ['exe'] }, { name: 'Все файлы', extensions: ['*'] }],
  });
  return entries[0] || currentPath;
}
export async function chooseCompilerWorkspace(currentPath = ''): Promise<string> {
  await ensureNative();
  const defaultPath = currentPath || await os.getPath('documents');
  return await os.showFolderDialog('Папка для проверочных скетчей UBI Forge', { defaultPath }) || currentPath;
}
export async function chooseActualSketch(): Promise<ActualSketch | null> {
  await ensureNative();
  const entries = await os.showOpenDialog('Откройте итоговый .ino из FLProg', {
    filters: [{ name: 'Arduino sketch', extensions: ['ino'] }, { name: 'Текстовые файлы', extensions: ['txt'] }],
  });
  const path = entries[0];
  if (!path) return null;
  return { path, name: path.split(/[\\/]/).pop() || 'sketch.ino', content: await filesystem.readFile(path) };
}
export async function defaultCompilerWorkspace(): Promise<string> {
  await ensureNative();
  const documents = testDriver?.getPath ? await testDriver.getPath('documents') : await os.getPath('documents');
  return joinPath(documents, 'UBI-Forge');
}
export async function runArduinoDoctor(cliPath: string): Promise<{ version: CommandResult; cores: CommandResult; libraries: CommandResult }> {
  const [version, cores, libraries] = await Promise.all([
    exec(cliPath, ['version']),
    exec(cliPath, ['core', 'list']),
    exec(cliPath, ['lib', 'list']),
  ]);
  return { version, cores, libraries };
}
export async function compileArduinoSketch(request: CompileRequest): Promise<CommandResult> {
  await ensureNative();
  if (!request.cliPath.trim()) throw new Error('Укажите путь к arduino-cli.exe.');
  if (!/^[\w.-]+:[\w.-]+:[\w.-]+(?::[^\s]+)?$/.test(request.fqbn.trim())) throw new Error('FQBN должен иметь формат пакет:архитектура:плата, например esp32:esp32:esp32.');
  const workspace = request.workspace.trim() || await defaultCompilerWorkspace();
  const folderName = `${safeFileName(request.projectName)}_verify`;
  const sketchDirectory = joinPath(workspace, folderName);
  const sketchPath = joinPath(sketchDirectory, `${folderName}.ino`);
  if (testDriver) {
    await testDriver.createDirectory(sketchDirectory);
    await testDriver.writeFile(sketchPath, request.sketch);
  } else {
    await filesystem.createDirectory(sketchDirectory);
    await filesystem.writeFile(sketchPath, request.sketch);
  }
  const args = ['compile', '--fqbn', request.fqbn.trim(), ...splitCliArguments(request.extraArgs), sketchPath];
  return exec(request.cliPath.trim(), args, sketchPath);
}

export async function searchArduinoLibraries(cliPath: string, query: string): Promise<CommandResult> {
  if (!query.trim()) throw new Error('Введите название библиотеки для поиска.');
  return exec(cliPath, ['lib', 'search', query.trim()]);
}
export async function installArduinoLibrary(cliPath: string, name: string): Promise<CommandResult> {
  if (!name.trim()) throw new Error('Не указано имя библиотеки.');
  return exec(cliPath, ['lib', 'install', name.trim()]);
}
export async function openNativeDocument(): Promise<{ name: string; path: string; content: string } | null> {
  await ensureNative();
  const entries = await os.showOpenDialog('Открыть скетч или проект UBI Forge', {
    filters: [
      { name: 'Поддерживаемые документы', extensions: ['ino', 'pde', 'txt', 'json'] },
      { name: 'Arduino sketch', extensions: ['ino', 'pde'] },
      { name: 'Проект UBI Forge', extensions: ['json'] },
    ],
  });
  const path = entries[0];
  if (!path) return null;
  return { path, name: path.split(/[\\/]/).pop() || 'document.ino', content: await filesystem.readFile(path) };
}
export async function saveNativeTextArtifact(kind: 'ubi' | 'json' | 'ino' | 'report' | 'script', defaultName: string, content: string): Promise<{ canceled: boolean; filePath?: string; bytes?: number; error?: string }> {
  try {
    await ensureNative();
    const extension = kind === 'ubi' ? 'ubi' : kind === 'json' ? 'json' : kind === 'ino' ? 'ino' : kind === 'script' ? 'cmd' : 'txt';
    let filePath = await os.showSaveDialog(kind === 'ubi' ? 'Сохранить пользовательский блок .ubi' : 'Сохранить файл', {
      defaultPath: defaultName,
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    });
    if (!filePath) return { canceled: true };
    if (!filePath.toLocaleLowerCase().endsWith(`.${extension}`)) filePath = `${filePath}.${extension}`;
    let expectedBytes: number;
    if (kind === 'ubi') {
      const buffer = new ArrayBuffer(2 + content.length * 2);
      const view = new DataView(buffer);
      view.setUint16(0, 0xfeff, true);
      for (let index = 0; index < content.length; index += 1) view.setUint16(2 + index * 2, content.charCodeAt(index), true);
      expectedBytes = buffer.byteLength;
      await filesystem.writeBinaryFile(filePath, buffer);
    } else {
      expectedBytes = new TextEncoder().encode(content).length;
      await filesystem.writeFile(filePath, content);
    }
    try {
      const stats = await filesystem.getStats(filePath);
      if (!stats.isFile) return { canceled: false, filePath, error: 'Файл не был создан. Проверьте выбранную папку и права доступа.' };
      if (typeof stats.size === 'number' && stats.size !== expectedBytes) {
        return { canceled: false, filePath, error: `Записано ${stats.size} байт вместо ${expectedBytes}. Файл может быть повреждён — выберите другую папку.` };
      }
      return { canceled: false, filePath, bytes: stats.size ?? expectedBytes };
    } catch {
      // The write itself resolved successfully; some filesystems may not expose stats immediately.
      return { canceled: false, filePath, bytes: expectedBytes };
    }
  } catch (error) {
    return { canceled: false, error: nativeErrorMessage(error, 'не удалось сохранить файл') };
  }
}

export function previewCompileCommand(settings: CompilerSettings, projectName: string): string {
  const workspace = settings.workspace || 'Documents/UBI-Forge';
  const folderName = `${safeFileName(projectName)}_verify`;
  const sketchPath = joinPath(workspace, folderName, `${folderName}.ino`);
  return commandText(settings.cliPath || 'arduino-cli', ['compile', '--fqbn', settings.fqbn || 'esp32:esp32:esp32', ...splitCliArguments(settings.extraArgs), sketchPath]);
}
