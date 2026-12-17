import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronRight,
  Clipboard,
  Cog,
  Download,
  FileCode2,
  FileInput,
  FolderOpen,
  HardDrive,
  Library,
  LoaderCircle,
  Play,
  Search,
  ShieldCheck,
  TerminalSquare,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { BlockProject, Diagnostic } from '../types';
import LibraryManager from './LibraryManager';
import { analyzeCompileLog, type CompileIssue } from '../lib/compileDiagnostics';
import { generateVerificationSketch } from '../lib/ubiGenerator';
import { saveArtifact, openExternalResource } from '../lib/desktopBridge';
import {
  chooseActualSketch,
  chooseArduinoCli,
  chooseCompilerWorkspace,
  compileArduinoSketch,
  defaultCompilerWorkspace,
  hasNeutralinoRuntime,
  locateArduinoCli,
  previewCompileCommand,
  runArduinoDoctor,
  splitCliArguments,
  type CommandResult,
  type CompilerSettings,
} from '../lib/arduinoCli';

const SETTINGS_KEY = 'ubi-forge.arduino-cli.v1';
const DEFAULT_SETTINGS: CompilerSettings = { cliPath: '', fqbn: 'esp32:esp32:esp32', workspace: '', extraArgs: '--warnings default' };
const BOARDS = [
  { fqbn: 'esp32:esp32:esp32', label: 'ESP32 Dev Module · core 2.0.17' },
  { fqbn: 'esp32:esp32:esp32s3', label: 'ESP32-S3 Dev Module' },
  { fqbn: 'esp8266:esp8266:generic', label: 'ESP8266 Generic' },
  { fqbn: 'arduino:avr:uno', label: 'Arduino Uno' },
  { fqbn: 'arduino:avr:mega', label: 'Arduino Mega 2560' },
];
const LIBRARY_HINTS: Record<string, string> = {
  'DHT.h': 'DHT sensor library',
  'TFT_eSPI.h': 'TFT_eSPI',
  'Adafruit_GFX.h': 'Adafruit GFX Library',
  'PubSubClient.h': 'PubSubClient',
  'Servo.h': 'Servo',
  'OneWire.h': 'OneWire',
  'DallasTemperature.h': 'DallasTemperature',
};

function readSettings(): CompilerSettings {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; } catch { return DEFAULT_SETTINGS; }
}
function quote(value: string): string { return `"${value.replace(/"/g, '\\"')}"`; }

interface CompileCenterProps {
  project: BlockProject;
  sourceDirty: boolean;
  onNavigate: (diagnostic: Diagnostic) => void;
  onOpenFixes: () => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export default function CompileCenter({ project, sourceDirty, onNavigate, onOpenFixes, onNotify }: CompileCenterProps) {
  const native = hasNeutralinoRuntime();
  const [settings, setSettings] = useState<CompilerSettings>(readSettings);
  const [sourceMode, setSourceMode] = useState<'verification' | 'actual'>('verification');
  const [actual, setActual] = useState<{ path: string; name: string; content: string } | null>(null);
  const [doctor, setDoctor] = useState<{ version: CommandResult; cores: CommandResult; libraries: CommandResult } | null>(null);
  const [result, setResult] = useState<CommandResult | null>(null);
  const [busy, setBusy] = useState<'detect' | 'doctor' | 'compile' | ''>('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [logOpen, setLogOpen] = useState(true);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const actualInputRef = useRef<HTMLInputElement>(null);
  const verification = useMemo(() => generateVerificationSketch(project), [project]);
  const includes = useMemo(() => project.declarations.filter((item) => item.kind === 'include').map((item) => item.raw.match(/#include\s*[<"]([^>"]+)[>"]/)?.[1] ?? item.raw), [project.declarations]);
  const issues = useMemo(() => result ? analyzeCompileLog(result.log, project) : [], [project, result]);
  const command = useMemo(() => {
    try {
      if (sourceMode === 'verification') return previewCompileCommand(settings, project.name);
      const path = actual?.path || '<путь к итоговому sketch.ino>';
      return [quote(settings.cliPath || 'arduino-cli'), 'compile', '--fqbn', quote(settings.fqbn), ...splitCliArguments(settings.extraArgs).map(quote), quote(path)].join(' ');
    } catch (reason) {
      return `# Ошибка настройки команды: ${reason instanceof Error ? reason.message : 'проверьте путь и аргументы'}`;
    }
  }, [actual?.path, project.name, settings, sourceMode]);
  const coreText = doctor ? `${doctor.cores.stdOut}\n${doctor.cores.stdErr}` : '';
  const libraryText = doctor ? `${doctor.libraries.stdOut}\n${doctor.libraries.stdErr}` : '';

  useEffect(() => {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* Settings remain valid for this session. */ }
  }, [settings]);

  const update = <K extends keyof CompilerSettings>(key: K, value: CompilerSettings[K]) => setSettings((current) => ({ ...current, [key]: value }));
  const detect = async () => {
    setBusy('detect'); setError('');
    try {
      const path = settings.cliPath || await locateArduinoCli();
      const workspace = settings.workspace || await defaultCompilerWorkspace();
      setSettings((current) => ({ ...current, cliPath: path, workspace }));
      await runDoctor(path);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось найти Arduino CLI'); }
    finally { setBusy(''); }
  };
  const runDoctor = async (path = settings.cliPath) => {
    if (!path) { setError('Сначала укажите Arduino CLI.'); return; }
    setBusy('doctor'); setError('');
    try { setDoctor(await runArduinoDoctor(path)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось проверить среду'); }
    finally { setBusy(''); }
  };
  const chooseCli = async () => {
    try { update('cliPath', await chooseArduinoCli(settings.cliPath)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Диалог выбора файла закрыт'); }
  };
  const chooseWorkspace = async () => {
    try { update('workspace', await chooseCompilerWorkspace(settings.workspace)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Диалог выбора папки закрыт'); }
  };
  const openActual = async () => {
    setError('');
    try {
      if (native) {
        const selected = await chooseActualSketch();
        if (selected) { setActual(selected); setSourceMode('actual'); setResult(null); }
      } else actualInputRef.current?.click();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось открыть .ino'); }
  };
  const compile = async () => {
    if (!native) { await copyCommand(); return; }
    if (sourceMode === 'verification' && sourceDirty) { setError('В исходнике есть неприменённые изменения. Сначала нажмите «Разобрать скетч».'); return; }
    if (sourceMode === 'actual' && !actual) { setError('Откройте итоговый .ino из FLProg или выберите проверочный источник.'); return; }
    setBusy('compile'); setError(''); setResult(null);
    try {
      const sketch = sourceMode === 'verification' ? verification : actual!.content;
      const projectName = sourceMode === 'verification' ? project.name : actual!.name.replace(/\.ino$/i, '');
      const compiled = await compileArduinoSketch({ ...settings, projectName, sketch });
      setResult(compiled);
      setLogOpen(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Ошибка запуска Arduino CLI');
    } finally { setBusy(''); }
  };
  const copyCommand = async () => {
    await navigator.clipboard.writeText(command);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };
  const openIssue = (item: CompileIssue) => onNavigate({ id: item.id, level: 'error', title: item.title, detail: item.explanation, section: item.section, portId: item.portId });
  const libraryStatus = (header: string) => {
    if (['Wire.h', 'SPI.h', 'Arduino.h'].includes(header)) return { label: 'Ядро', ok: true };
    if (!doctor) return { label: 'Не проверено', ok: false };
    const hint = LIBRARY_HINTS[header] ?? header.replace(/\.h(?:pp)?$/i, '');
    const found = libraryText.toLocaleLowerCase().includes(hint.toLocaleLowerCase());
    return { label: found ? 'Найдено в lib list' : 'Не найдено в списке', ok: found };
  };

  return (
    <div className="compile-center page-enter">
      <div className="compile-center__hero">
        <div className="compile-center__hero-icon"><TerminalSquare size={25} /></div>
        <div><span className="eyebrow">UBI FORGE 1.3 · ARDUINO CLI</span><h2>Проверка в один клик</h2><p>{native ? 'Neutralino запускает настоящий arduino-cli и возвращает код выхода и журнал.' : 'Web-режим: готовая команда и скетч. Компиляция выполняется только на вашем компьютере.'}</p></div>
        <span className={native ? 'runtime-badge is-native' : 'runtime-badge'}>{native ? 'NATIVE API' : 'WEB FALLBACK'}</span>
      </div>

      <div className="compile-center__layout">
        <div className="compile-center__main">
          <section className="compiler-panel">
            <div className="panel-heading"><div><span className="eyebrow">01 / СРЕДА</span><h3>Arduino CLI и плата</h3></div><Cog size={18} /></div>
            <div className="compiler-form">
              <label className="field compiler-form__path"><span>Путь к arduino-cli{native && window.NL_OS === 'Windows' ? '.exe' : ''}</span><div className="field-with-button"><input value={settings.cliPath} onChange={(event) => update('cliPath', event.target.value)} placeholder={native ? 'Найти автоматически или выбрать файл' : 'arduino-cli'} spellCheck={false} />{native && <button className="button button--secondary button--small" onClick={chooseCli}><FolderOpen size={14} /></button>}</div></label>
              <label className="field"><span>FQBN платы</span><input value={settings.fqbn} onChange={(event) => update('fqbn', event.target.value)} spellCheck={false} /></label>
              <label className="field"><span>Готовые варианты</span><select value={BOARDS.some((board) => board.fqbn === settings.fqbn) ? settings.fqbn : ''} onChange={(event) => { if (event.target.value) update('fqbn', event.target.value); }}><option value="">Выбрать плату…</option>{BOARDS.map((board) => <option key={board.fqbn} value={board.fqbn}>{board.label}</option>)}</select></label>
              <label className="field compiler-form__path"><span>Рабочая папка скетчей</span><div className="field-with-button"><input value={settings.workspace} onChange={(event) => update('workspace', event.target.value)} placeholder={native ? 'Документы/UBI-Forge' : '<Documents>/UBI-Forge'} spellCheck={false} />{native && <button className="button button--secondary button--small" onClick={chooseWorkspace}><FolderOpen size={14} /></button>}</div></label>
              <label className="field compiler-form__wide"><span>Дополнительные аргументы</span><input value={settings.extraArgs} onChange={(event) => update('extraArgs', event.target.value)} placeholder="--warnings default" spellCheck={false} /><small>Метасимволы shell запрещены; аргументы передаются только в Arduino CLI.</small></label>
            </div>
            <div className="compiler-panel__actions">
              {native ? <><button className="button button--secondary" onClick={detect} disabled={Boolean(busy)}>{busy === 'detect' ? <LoaderCircle size={15} className="spin" /> : <Search size={15} />} Найти и проверить</button><button className="button button--ghost" onClick={() => void runDoctor()} disabled={Boolean(busy) || !settings.cliPath}>{busy === 'doctor' ? <LoaderCircle size={15} className="spin" /> : <Wrench size={15} />} Core / Libraries</button></> : <button className="button button--secondary" onClick={() => void openExternalResource('https://arduino.github.io/arduino-cli/latest/installation/')}><Download size={15} /> Установить Arduino CLI</button>}
              {doctor && <span className="compiler-version"><CheckCircle2 size={13} /> {doctor.version.stdOut.split('\n')[0] || `exit ${doctor.version.exitCode}`}</span>}
            </div>
          </section>

          <section className="compiler-panel">
            <div className="panel-heading"><div><span className="eyebrow">02 / ИСТОЧНИК</span><h3>Что компилировать</h3></div><FileCode2 size={18} /></div>
            <div className="compile-source-tabs"><button className={sourceMode === 'verification' ? 'is-active' : ''} onClick={() => { setSourceMode('verification'); setResult(null); }}><ShieldCheck size={15} /><span><strong>Проверочный .ino</strong><small>Из текущего проекта с параметрами по умолчанию</small></span></button><button className={sourceMode === 'actual' ? 'is-active' : ''} onClick={openActual}><FileInput size={15} /><span><strong>Итоговый .ino из FLProg</strong><small>{actual ? actual.name : 'Выбрать файл для проверки всего проекта'}</small></span></button></div>
            {sourceDirty && sourceMode === 'verification' && <div className="compiler-warning"><AlertTriangle size={15} /><span>Сначала повторно разберите скетч: исходный код изменился после последнего разбора.</span></div>}
            <div className="compile-target"><span>Проект</span><strong>{sourceMode === 'verification' ? project.label : actual?.name ?? 'Файл не выбран'}</strong><code>{sourceMode === 'verification' ? `${verification.split('\n').length} строк` : actual ? `${actual.content.split('\n').length} строк` : '—'}</code></div>
            <div className="compile-command"><div><span>Команда запуска</span><button className="icon-button" onClick={copyCommand} title="Копировать команду">{copied ? <Check size={14} /> : <Clipboard size={14} />}</button></div><code>{command}</code></div>
            <button className="button button--primary compile-run" onClick={compile} disabled={busy === 'compile' || (sourceMode === 'verification' && sourceDirty && native)}>{busy === 'compile' ? <LoaderCircle size={17} className="spin" /> : native ? <Play size={17} /> : <Clipboard size={17} />}{busy === 'compile' ? 'Компиляция…' : native ? 'Скомпилировать' : 'Скопировать команду'}</button>
          </section>

          {error && <div className="compiler-error"><AlertCircle size={17} /><div><strong>Не удалось выполнить операцию</strong><span>{error}</span></div></div>}
          {result && <section className={`compiler-result ${result.exitCode === 0 ? 'is-success' : 'is-failed'}`}>
            <div className="compiler-result__summary">{result.exitCode === 0 ? <CheckCircle2 size={21} /> : <XCircle size={21} />}<div><h3>{result.exitCode === 0 ? 'Компиляция завершена успешно' : `Ошибка компиляции · exit ${result.exitCode}`}</h3><p>{(result.durationMs / 1000).toFixed(1)} с · {result.sketchPath}</p></div>{issues.length > 0 && <button className="button button--secondary button--small" onClick={onOpenFixes}><Wrench size={14} /> Исправления</button>}<button className="button button--secondary button--small" onClick={() => setLogOpen((current) => !current)}>{logOpen ? 'Скрыть журнал' : 'Показать журнал'}</button><button className="icon-button" title="Сохранить журнал" onClick={() => { void saveArtifact('report', `${project.name}-arduino-cli.log`, `${result.command}\n\n${result.log}`); }}><Download size={16} /></button></div>
            {issues.length > 0 && <div className="compiler-result__issues">{issues.slice(0, 8).map((item, index) => <button key={`${item.id}_${index}`} onClick={() => openIssue(item)}><AlertCircle size={14} /><span><strong>{item.title}</strong><small>{item.recommendation}</small></span><ChevronRight size={14} /></button>)}</div>}
            {logOpen && <pre className="compiler-result__log">{result.log || 'Журнал пуст.'}</pre>}
          </section>}
        </div>

        <aside className="compile-center__side">
          <section className="compiler-panel">
            <div className="panel-heading"><div><span className="eyebrow">ЗАВИСИМОСТИ</span><h3>Библиотеки проекта</h3></div><Library size={17} /></div>
            <div className="dependency-list">{includes.length ? includes.map((header) => { const status = libraryStatus(header); return <div key={header}><code>{header}</code><span className={status.ok ? 'is-ok' : ''}>{status.label}</span>{LIBRARY_HINTS[header] && <small>{LIBRARY_HINTS[header]}</small>}</div>; }) : <p>Внешние #include не обнаружены.</p>}</div>
            <button className="button button--secondary library-manager-open" onClick={() => setLibraryOpen(true)}><Library size={14} /> Управление библиотеками</button>
            {doctor && <div className="core-inventory"><strong>Установленные ядра</strong><pre>{coreText || 'Список пуст'}</pre></div>}
          </section>
          <section className="compiler-panel compiler-panel__note"><HardDrive size={17} /><div><strong>Граница проверки</strong><p>Успешная компиляция проверочного .ino подтверждает только его код. Для проверки именно блока выберите итоговый .ino, созданный FLProg. Работу на физической плате нужно проверять отдельно.</p></div></section>
        </aside>
      </div>
      <input ref={actualInputRef} type="file" accept=".ino,.txt" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void file.text().then((content) => { setActual({ path: '', name: file.name, content }); setSourceMode('actual'); setResult(null); }); event.target.value = ''; }} />
      {libraryOpen && <LibraryManager project={project} cliPath={settings.cliPath} onCliPathChange={(path) => update('cliPath', path)} onClose={() => setLibraryOpen(false)} onNotify={onNotify} />}
    </div>
  );
}
