import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Blocks,
  BookOpen,
  Box,
  Braces,
  Check,
  ChevronRight,
  CircleDot,
  Code2,
  Download,
  FileCode2,
  FileInput,
  FlaskConical,
  FolderKanban,
  FolderOpen,
  GitCompareArrows,
  HardDrive,
  Info,
  Layers3,
  Library,
  LoaderCircle,
  MonitorDown,
  PanelRight,
  RotateCcw,
  Save,
  ScanSearch,
  Settings2,
  ShieldCheck,
  Sparkles,
  TerminalSquare,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import CodeEditor from './components/CodeEditor';
import BlockPreview from './components/BlockPreview';
import InterfaceEditor from './components/InterfaceEditor';
import DiagnosticsPanel from './components/DiagnosticsPanel';
import ProjectSettings from './components/ProjectSettings';
import ExportWorkspace from './components/ExportWorkspace';
import CompileLogAnalyzer from './components/CompileLogAnalyzer';
import ReliabilityCenter from './components/ReliabilityCenter';
import CodeMap from './components/CodeMap';
import ProjectManager from './components/ProjectManager';
import CompileCenter from './components/CompileCenter';
import FixCenter from './components/FixCenter';
import { ExamplesModal, HelpModal } from './components/Modals';
import { DEFAULT_EXAMPLE, type SketchExample } from './lib/examples';
import type { RegressionCase } from './lib/regressionSuite';
import { createSnapshot, upsertProject, type ProjectWorkspace } from './lib/projectStore';
import type { FixDescriptor, ProjectPatch } from './lib/fixEngine';
import { hasNeutralinoRuntime, nativeErrorMessage, openNativeDocument } from './lib/arduinoCli';
import {
  extractFunctions,
  parseArduinoProject,
  renameIdentifier,
  renamePortEverywhere,
  updateDeclareSection,
} from './lib/arduinoParser';
import {
  generateUbi,
  generateVerificationSketch,
  safeFileName,
} from './lib/ubiGenerator';
import { desktopApi, saveArtifact, type DesktopCommand, type DesktopDocument, type DesktopInfo } from './lib/desktopBridge';
import { downloadEmbeddedNeutralinoExe, hasEmbeddedNeutralinoExe, neutralinoExeSize } from './lib/neutralinoDownload';
import type { BlockProject, Diagnostic, SectionKey } from './types';

const APP_VERSION = '1.5.1';
const STORAGE_KEY = 'ubi-forge.workspace.v1';
const SECTION_META: Record<SectionKey, { title: string; subtitle: string; file: string }> = {
  declare: { title: 'Declare', subtitle: 'Директивы, объекты и внутренние переменные', file: 'DeclareSection.cpp' },
  setup: { title: 'Setup', subtitle: 'Однократная инициализация при старте контроллера', file: 'SetupSection.cpp' },
  loop: { title: 'Loop', subtitle: 'Код, выполняемый в месте вставки экземпляра', file: 'LoopSection.cpp' },
  functions: { title: 'Functions', subtitle: 'Пользовательские функции в конце итогового скетча', file: 'FunctionSection.cpp' },
};

const EMPTY_TEMPLATE = `/*
Название блока: My Custom Block
Опишите назначение блока, входы, выходы и необходимые библиотеки.
*/

bool command = false;        // in: Команда запуска
bool done = false;           // out: Операция завершена
unsigned long period = 1000; // par: Период выполнения, мс
unsigned long lastRun = 0;

void setup()
{
  lastRun = millis();
}

void loop()
{
  if (command && millis() - lastRun >= period)
  {
    lastRun = millis();
    done = true;
    // Добавьте полезный код блока здесь.
  }
  if (!command) done = false;
}
`;

type Tab = 'source' | 'interface' | 'code' | 'compile' | 'export' | 'tests';
type ToastTone = 'success' | 'error' | 'info';

interface StoredWorkspace {
  application: 'ubi-forge';
  version: 3;
  project: BlockProject;
  sourceDraft: string;
  sourceName: string;
  exampleId?: string;
}

function freshProject(example = DEFAULT_EXAMPLE): BlockProject {
  return parseArduinoProject(example.code, example.fileName).project;
}

function loadWorkspace(): StoredWorkspace {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const stored = JSON.parse(raw) as StoredWorkspace;
      if (stored.application === 'ubi-forge' && stored.project?.sections && Array.isArray(stored.project.ports)) {
        const storedVersion = (stored as unknown as { version?: number }).version ?? 1;
        // Version 3 anchors function signatures to their own line. Reparse old
        // work so a previously corrupted `h > void` section cannot survive the
        // generator update inside localStorage.
        const hasCorruptedSignature = /^[ \t]*[A-Za-z_][A-Za-z0-9_:]*\s*>[ \t]+[^\n]+\(/m.test(stored.project.sections.functions);
        const migratedProject = storedVersion < 3 && hasCorruptedSignature
          ? parseArduinoProject(stored.project.source, stored.project.fileName, stored.project).project
          : stored.project;
        return {
          ...stored,
          version: 3,
          project: {
            ...migratedProject,
            settings: {
              ...migratedProject.settings,
              allowMultipleInstances: migratedProject.settings.allowMultipleInstances ?? true,
              parameterSnapshots: storedVersion === 1 ? false : migratedProject.settings.parameterSnapshots,
            },
          },
        };
      }
    }
  } catch {
    // A broken local draft must never prevent the converter from starting.
  }
  const project = freshProject();
  return { application: 'ubi-forge', version: 3, project, sourceDraft: project.source, sourceName: project.fileName, exampleId: DEFAULT_EXAMPLE.id };
}

function workspaceFile(project: BlockProject, sourceDraft: string, sourceName: string, exampleId?: string): StoredWorkspace {
  return { application: 'ubi-forge', version: 3, project, sourceDraft, sourceName, exampleId };
}

export default function App() {
  const [initial] = useState(loadWorkspace);
  const [project, setProject] = useState<BlockProject>(initial.project);
  const [sourceDraft, setSourceDraft] = useState(initial.sourceDraft ?? initial.project.source);
  const [sourceName, setSourceName] = useState(initial.sourceName ?? initial.project.fileName);
  const [exampleId, setExampleId] = useState<string | undefined>(initial.exampleId);
  const [activeTab, setActiveTab] = useState<Tab>('source');
  const [codeSection, setCodeSection] = useState<SectionKey>('loop');
  const [codeView, setCodeView] = useState<'sections' | 'map' | 'fixes'>('sections');
  const [focusedPortId, setFocusedPortId] = useState<string | null>(null);
  const [modal, setModal] = useState<'examples' | 'help' | 'compiler' | 'projects' | null>(null);
  const [desktopInfo, setDesktopInfo] = useState<DesktopInfo | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: ToastTone } | null>(null);
  const [saveState, setSaveState] = useState<'saving' | 'saved' | 'error'>('saved');
  const [copied, setCopied] = useState(false);
  const [parseSummary, setParseSummary] = useState('Скетч разобран. Измените роли или перейдите к коду.');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sourceDirty = sourceDraft !== project.source;
  const exportResult = useMemo(() => generateUbi(project), [project]);
  const diagnostics = exportResult.diagnostics;
  const errorCount = diagnostics.filter((item) => item.level === 'error').length;
  const warningCount = diagnostics.filter((item) => item.level === 'warning').length;
  const functionCount = useMemo(() => extractFunctions(project.sections.functions).length, [project.sections.functions]);
  const includes = useMemo(() => project.declarations.filter((item) => item.kind === 'include'), [project.declarations]);

  const notify = useCallback((message: string, tone: ToastTone = 'success') => setToast({ message, tone }), []);
  useEffect(() => {
    const desktop = desktopApi();
    if (desktop) desktop.getInfo().then(setDesktopInfo).catch(() => setDesktopInfo(null));
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const saveLocal = useCallback((showToast = false) => {
    try {
      const workspace = workspaceFile(project, sourceDraft, sourceName, exampleId);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(workspace));
      upsertProject(workspace);
      setSaveState('saved');
      if (showToast) notify('Черновик сохранён локально в этом браузере');
    } catch {
      setSaveState('error');
      if (showToast) notify('Не удалось сохранить черновик: хранилище браузера недоступно', 'error');
    }
  }, [exampleId, notify, project, sourceDraft, sourceName]);

  useEffect(() => {
    setSaveState('saving');
    const timer = window.setTimeout(() => saveLocal(false), 700);
    return () => window.clearTimeout(timer);
  }, [saveLocal]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveLocal(true);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [saveLocal]);

  const updateProject = useCallback((next: BlockProject) => setProject(next), []);

  const currentWorkspace = () => workspaceFile(project, sourceDraft, sourceName, exampleId);
  const snapshotCurrent = (kind: 'manual' | 'before-open' | 'before-parse' | 'before-restore' | 'before-fix' | 'export', note: string) => {
    createSnapshot(currentWorkspace(), kind, note);
    upsertProject(currentWorkspace());
  };
  const openWorkspace = (workspace: ProjectWorkspace, reason: 'before-open' | 'before-restore') => {
    snapshotCurrent(reason, `${reason === 'before-restore' ? 'Перед восстановлением' : 'Перед открытием'} «${workspace.project.label}»`);
    setProject(workspace.project);
    setSourceDraft(workspace.sourceDraft ?? workspace.project.source);
    setSourceName(workspace.sourceName ?? workspace.project.fileName);
    setExampleId(workspace.exampleId);
    setActiveTab('source');
    setModal(null);
    notify(`${reason === 'before-restore' ? 'Версия восстановлена' : 'Проект открыт'}: «${workspace.project.label}»`, 'info');
  };
  const createManualSnapshot = (note: string) => snapshotCurrent('manual', note || 'Ручная точка сохранения');
  const applyProjectFix = (patch: ProjectPatch, fix: FixDescriptor) => {
    if (sourceDirty) {
      setActiveTab('source');
      notify('Сначала повторно разберите изменённый исходник, затем примените исправление', 'error');
      return;
    }
    snapshotCurrent('before-fix', `До исправления «${fix.title}»`);
    setProject(patch.project);
    setSourceDraft(patch.sourceDraft);
    setCodeSection(fix.section ?? 'loop');
    setCodeView('map');
    notify(`Исправление применено: ${fix.title}. Предыдущее состояние сохранено в истории.`);
  };
  const openFixSection = (section?: SectionKey) => {
    if (section) setCodeSection(section);
    setCodeView('sections');
  };

  const changeProjectLabel = (label: string, finalize = false) => {
    setProject((current) => {
      const nextLabel = finalize ? (label.trim() || 'Пользовательский блок') : label;
      return {
        ...current,
        label: nextLabel,
        name: finalize ? safeFileName(nextLabel) : current.name,
        updatedAt: Date.now(),
      };
    });
  };

  const parseSource = () => {
    if (!sourceDraft.trim()) {
      notify('Вставьте Arduino-скетч или откройте файл .ino', 'error');
      return;
    }
    try {
      snapshotCurrent('before-parse', 'Перед повторным разбором скетча');
      const result = parseArduinoProject(sourceDraft, sourceName, project);
      const isDifferentSource = sourceDraft !== project.source || sourceName !== project.fileName;
      if (isDifferentSource) {
        // Preserve assigned roles/settings, but take the identity and leading
        // description from the NEW sketch instead of keeping "Analog EMA".
        const fresh = parseArduinoProject(sourceDraft, sourceName).project;
        result.project.name = fresh.name;
        result.project.label = fresh.label;
        result.project.description = fresh.description;
      }
      setProject(result.project);
      const inputs = result.project.ports.filter((port) => port.role === 'input').length;
      const outputs = result.project.ports.filter((port) => port.role === 'output').length;
      const params = result.project.ports.filter((port) => port.role === 'parameter').length;
      setParseSummary(`Найдено: ${inputs} входов, ${outputs} выходов, ${params} параметров, ${extractFunctions(result.project.sections.functions).length} функций.`);
      notify('Структура скетча обновлена');
    } catch (error) {
      notify(`Ошибка разбора: ${error instanceof Error ? error.message : 'неизвестная ошибка'}`, 'error');
    }
  };

  const loadExample = (example: SketchExample) => {
    snapshotCurrent('before-open', `Перед загрузкой примера «${example.title}»`);
    const next = freshProject(example);
    setProject(next);
    setSourceDraft(next.source);
    setSourceName(example.fileName);
    setExampleId(example.id);
    setModal(null);
    setActiveTab('source');
    setParseSummary(`Загружен пример «${example.title}». Нажмите «Разобрать скетч» после своих изменений.`);
    notify(`Загружен пример «${example.title}»`, 'info');
  };

  const newProject = () => {
    snapshotCurrent('before-open', 'Перед созданием нового проекта');
    const next = parseArduinoProject(EMPTY_TEMPLATE, 'MyCustomBlock.ino').project;
    setProject(next);
    setSourceDraft(next.source);
    setSourceName(next.fileName);
    setExampleId(undefined);
    setModal(null);
    setActiveTab('source');
    notify('Создан новый проект из шаблона', 'info');
  };

  const openFile = async (file: File) => {
    try {
      const text = await file.text();
      snapshotCurrent('before-open', `Перед открытием файла ${file.name}`);
      if (/\.json$/i.test(file.name)) {
        const parsed = JSON.parse(text) as StoredWorkspace | BlockProject;
        const stored = 'application' in parsed ? parsed : null;
        let loadedProject = stored ? stored.project : parsed as BlockProject;
        if (!loadedProject.sections || !Array.isArray(loadedProject.ports) || !Array.isArray(loadedProject.declarations)) throw new Error('Это не проект UBI Forge');
        const storedVersion = stored ? ((stored as unknown as { version?: number }).version ?? 1) : 1;
        const hasCorruptedSignature = /^[ \t]*[A-Za-z_][A-Za-z0-9_:]*\s*>[ \t]+[^\n]+\(/m.test(loadedProject.sections.functions);
        if (storedVersion < 3 && hasCorruptedSignature) loadedProject = parseArduinoProject(loadedProject.source, loadedProject.fileName, loadedProject).project;
        if (storedVersion === 1) loadedProject.settings = { ...loadedProject.settings, parameterSnapshots: false };
        loadedProject.settings = { ...loadedProject.settings, allowMultipleInstances: loadedProject.settings.allowMultipleInstances ?? true };
        setProject(loadedProject);
        setSourceDraft(stored?.sourceDraft ?? loadedProject.source);
        setSourceName(stored?.sourceName ?? loadedProject.fileName ?? 'project.ino');
        setExampleId(stored?.exampleId);
        setActiveTab('source');
        notify(`Проект ${file.name} открыт`);
      } else {
        setSourceDraft(text);
        setSourceName(file.name);
        setExampleId(undefined);
        setActiveTab('source');
        notify(`Файл ${file.name} загружен. Нажмите «Разобрать скетч».`, 'info');
      }
    } catch (error) {
      notify(`Не удалось открыть файл: ${error instanceof Error ? error.message : 'ошибка чтения'}`, 'error');
    }
  };

  const acceptDesktopDocument = (document: DesktopDocument) => {
    void openFile(new File([document.content], document.name, { type: 'text/plain;charset=utf-8' }));
  };

  const openDocumentCommand = async () => {
    const desktop = desktopApi();
    if (!desktop && hasNeutralinoRuntime()) {
      try {
        const document = await openNativeDocument();
        if (document) acceptDesktopDocument(document);
      } catch (error) {
        notify(`Не удалось открыть документ: ${error instanceof Error ? error.message : 'диалог закрыт'}`, 'error');
      }
      return;
    }
    if (!desktop) {
      fileInputRef.current?.click();
      return;
    }
    try {
      const result = await desktop.openDocument('document');
      if (result.error) notify(`Не удалось открыть документ: ${result.error}`, 'error');
      else if (!result.canceled && result.content !== undefined && result.name) acceptDesktopDocument({ name: result.name, path: result.path ?? '', content: result.content });
    } catch (error) {
      notify(`Ошибка диалога открытия: ${error instanceof Error ? error.message : 'неизвестная ошибка'}`, 'error');
    }
  };

  const saveProjectFile = useCallback(async () => {
    const data = JSON.stringify(workspaceFile(project, sourceDraft, sourceName, exampleId), null, 2);
    try {
      const saved = await saveArtifact('json', `${safeFileName(project.name)}.ubiproject.json`, data);
      if (saved.error) notify(`Не удалось сохранить проект: ${saved.error}`, 'error');
      else if (!saved.canceled) notify(saved.filePath ? `Проект сохранён: ${saved.filePath}` : 'Редактируемый проект сохранён в JSON');
    } catch (error) {
      notify(`Ошибка сохранения: ${nativeErrorMessage(error, 'файл недоступен')}`, 'error');
    }
  }, [exampleId, notify, project, sourceDraft, sourceName]);

  const performDownload = async () => {
    if (sourceDirty) {
      setActiveTab('source');
      notify('Сначала нажмите «Разобрать скетч»: в исходнике есть неприменённые изменения', 'error');
      return;
    }
    const result = generateUbi(project);
    if (result.diagnostics.some((item) => item.level === 'error')) {
      upsertProject(currentWorkspace(), 'error');
      setActiveTab('export');
      notify('Экспорт остановлен: исправьте ошибки, отмеченные красным', 'error');
      return;
    }
    snapshotCurrent('export', `Перед экспортом ${safeFileName(project.name)}.ubi`);
    try {
      const saved = await saveArtifact('ubi', `${safeFileName(project.name)}.ubi`, result.xml);
      if (saved.error) notify(`Не удалось записать .ubi: ${saved.error}`, 'error');
      else if (!saved.canceled) {
        upsertProject(currentWorkspace(), 'exported');
        notify(saved.filePath ? `Блок сохранён: ${saved.filePath}` : `${safeFileName(project.name)}.ubi скачан в UTF-16LE`);
      }
    } catch (error) {
      notify(`Ошибка записи .ubi: ${nativeErrorMessage(error, 'файл недоступен')}`, 'error');
    }
  };

  const saveVerification = async () => {
    try {
      const saved = await saveArtifact('ino', `${safeFileName(project.name)}_verify.ino`, generateVerificationSketch(project));
      if (saved.error) notify(`Не удалось сохранить .ino: ${saved.error}`, 'error');
      else if (!saved.canceled) notify(saved.filePath ? `Проверочный скетч сохранён: ${saved.filePath}` : 'Проверочный скетч скачан');
    } catch (error) {
      notify(`Ошибка сохранения .ino: ${nativeErrorMessage(error, 'файл недоступен')}`, 'error');
    }
  };

  const copyXml = async () => {
    try {
      await navigator.clipboard.writeText(exportResult.xml);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      notify('Браузер запретил доступ к буферу. Скопируйте текст через Ctrl+C в редакторе.', 'error');
    }
  };

  const renamePort = (portId: string, name: string) => {
    const port = project.ports.find((item) => item.id === portId);
    if (!port) return;
    setSourceDraft((current) => renameIdentifier(current, port.name, name));
    setProject((current) => renamePortEverywhere(current, portId, name));
    notify(`Идентификатор ${port.name} переименован в ${name}`, 'info');
  };

  const navigateDiagnostic = (diagnostic: Diagnostic) => {
    if (diagnostic.section) {
      setCodeSection(diagnostic.section);
      setActiveTab('code');
    } else if (diagnostic.portId) {
      setFocusedPortId(diagnostic.portId);
      setActiveTab('interface');
    }
  };

  const changeSection = (section: SectionKey, value: string) => {
    if (section === 'declare') setProject((current) => updateDeclareSection(current, value));
    else setProject((current) => ({ ...current, sections: { ...current.sections, [section]: value }, updatedAt: Date.now() }));
  };

  const restoreSection = () => {
    const parsed = parseArduinoProject(project.source, project.fileName).project;
    if (codeSection === 'declare') setProject((current) => updateDeclareSection(current, parsed.sections.declare));
    else setProject((current) => ({ ...current, sections: { ...current.sections, [codeSection]: parsed.sections[codeSection] }, updatedAt: Date.now() }));
    notify(`Секция ${SECTION_META[codeSection].title} восстановлена из исходного скетча`, 'info');
  };

  useEffect(() => {
    const desktop = desktopApi();
    if (!desktop) return;
    const handleCommand = (command: DesktopCommand) => {
      if (command === 'open') void openDocumentCommand();
      else if (command === 'save-project') void saveProjectFile();
      else if (command === 'export-ubi') void performDownload();
      else if (command === 'export-ino') void saveVerification();
      else if (command === 'parse') parseSource();
      else if (command === 'examples') setModal('examples');
      else if (command === 'compile-log') setModal('compiler');
      else if (command === 'help') setModal('help');
    };
    const removeCommandListener = desktop.onCommand(handleCommand);
    const removeDocumentListener = desktop.onDocumentOpened(acceptDesktopDocument);
    return () => { removeCommandListener(); removeDocumentListener(); };
  }, [project, sourceDraft, sourceName, sourceDirty, exampleId]);

  const loadRegressionCase = (testCase: RegressionCase) => {
    snapshotCurrent('before-open', `Перед открытием сценария «${testCase.title}»`);
    const parsed = parseArduinoProject(testCase.code, `${testCase.id}.ino`).project;
    const next: BlockProject = {
      ...parsed,
      settings: { ...parsed.settings, ...testCase.settings },
      ports: parsed.ports.map((port) => testCase.disablePorts?.includes(port.name) ? { ...port, enabled: false } : port),
    };
    setProject(next);
    setSourceDraft(next.source);
    setSourceName(next.fileName);
    setExampleId(undefined);
    setActiveTab('source');
    notify(`Сценарий «${testCase.title}» открыт в редакторе`, 'info');
  };

  const activePorts = project.ports.filter((port) => port.enabled);
  const tabItems: Array<{ id: Tab; number: string; label: string; detail: string; icon: typeof Code2 }> = [
    { id: 'source', number: '01', label: 'Скетч', detail: sourceDirty ? 'Есть изменения' : 'Исходный .ino', icon: FileCode2 },
    { id: 'interface', number: '02', label: 'Интерфейс', detail: `${activePorts.length} элементов`, icon: PanelRight },
    { id: 'code', number: '03', label: 'Код и проверка', detail: errorCount ? `${errorCount} ошибок` : `${warningCount} предупреждений`, icon: Braces },
    { id: 'compile', number: 'IDE', label: 'Сборка', detail: 'Arduino CLI', icon: TerminalSquare },
    { id: 'export', number: '04', label: 'Экспорт', detail: '.ubi · UTF-16LE', icon: Download },
    { id: 'tests', number: 'QA', label: 'Надёжность', detail: 'Регрессии · 1.1', icon: FlaskConical },
  ];

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <div className="brand__mark"><Blocks size={23} strokeWidth={1.7} /></div>
          <div><strong>UBI<span>FORGE</span></strong><small>{desktopInfo ? 'DESKTOP · INO TO FLPROG' : 'INO TO FLPROG BLOCK'}</small></div>
        </div>
        <div className="target-chip"><span className="status-pulse" />FLProg <strong>9.7.1</strong><i />Code Basic</div>
        <div className="app-header__actions">
          <span className="local-label"><HardDrive size={14} /> {desktopInfo ? `Desktop ${APP_VERSION} · ${desktopInfo.platform}` : 'Локально, без сервера'}</span>
          <button className="button button--ghost button--small header-help" onClick={() => setModal('help')}><BookOpen size={15} /> Справка</button>
          <button className="button button--ghost button--small" onClick={() => setModal('projects')}><FolderKanban size={15} /> Проекты</button>
          <button className="button button--ghost button--small" onClick={() => setModal('examples')}><Library size={15} /> Примеры</button>
          <button className="icon-button header-icon" onClick={openDocumentCommand} title="Открыть .ino или проект .json"><FolderOpen size={18} /></button>
          <button className="icon-button header-icon" onClick={saveProjectFile} title="Скачать проект UBI Forge"><Save size={18} /></button>
          {hasEmbeddedNeutralinoExe() && <button className="button button--exe" onClick={() => {
            try {
              downloadEmbeddedNeutralinoExe();
              notify('Neutralino EXE создан локально из встроенного пакета');
            } catch (error) {
              notify(error instanceof Error ? error.message : 'Не удалось создать EXE', 'error');
            }
          }} title={`Автономный Neutralino EXE · ${neutralinoExeSize()} · без HTTP`}><MonitorDown size={16} /> Скачать EXE</button>}
          <button className="button button--primary header-download" onClick={performDownload}><Download size={16} /> {desktopInfo ? 'Сохранить .ubi' : 'Скачать .ubi'}</button>
        </div>
      </header>

      <nav className="workflow-nav" aria-label="Этапы создания блока">
        <div className="workflow-nav__project"><span>НАЗВАНИЕ ПРОЕКТА</span><input
          className="project-name-input"
          value={project.label}
          onChange={(event) => changeProjectLabel(event.target.value)}
          onBlur={(event) => changeProjectLabel(event.target.value, true)}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          aria-label="Название проекта и блока FLProg"
          title="Изменить название проекта. Enter — применить"
          spellCheck={false}
        /><small>{sourceName}</small></div>
        <div className="workflow-nav__tabs">
          {tabItems.map((tab) => {
            const Icon = tab.icon;
            return <button key={tab.id} className={activeTab === tab.id ? 'is-active' : ''} onClick={() => setActiveTab(tab.id)}><span className="workflow-nav__number">{tab.number}</span><Icon size={17} /><span><strong>{tab.label}</strong><small className={tab.id === 'code' && errorCount ? 'text-error' : ''}>{tab.detail}</small></span>{activeTab === tab.id && <i />}</button>;
          })}
        </div>
        <div className="workflow-nav__state"><span className={sourceDirty ? 'dirty-dot' : 'clean-dot'} />{sourceDirty ? 'Нужен повторный разбор' : 'Состояние синхронизировано'}</div>
      </nav>

      <main className="app-main">
        {activeTab === 'source' && (
          <div className="source-page page-enter">
            <div className="page-title"><div><span className="eyebrow">ШАГ 01 / ИСХОДНЫЙ КОД</span><h1>Из скетча — в структуру блока</h1><p>Вставьте код или откройте .ino. Маркеры в комментариях определят интерфейс, остальной код сохранится по секциям.</p></div><button className="button button--secondary" onClick={openDocumentCommand}><FileInput size={16} /> Открыть .ino / .json</button></div>
            <div className="source-layout">
              <section className="source-editor-panel" onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }} onDrop={(event) => { event.preventDefault(); const file = event.dataTransfer.files?.[0]; if (file) openFile(file); }}>
                <div className="source-editor-panel__top">
                  <div className="file-tab"><FileCode2 size={15} /><span>{sourceName}</span>{sourceDirty && <i title="Есть неприменённые изменения" />}</div>
                  <div className="source-editor-panel__buttons"><button className="button button--ghost button--small" onClick={() => setSourceDraft('')}><X size={14} /> Очистить</button><button className="button button--primary" onClick={parseSource}><ScanSearch size={16} /> Разобрать скетч <kbd>Ctrl ↵</kbd></button></div>
                </div>
                <div onKeyDown={(event) => { if (event.ctrlKey && event.key === 'Enter') { event.preventDefault(); parseSource(); } }}>
                  <CodeEditor value={sourceDraft} onChange={setSourceDraft} onSave={() => saveLocal(true)} minHeight={590} maxHeight={760} label="Исходный Arduino скетч" placeholder="Вставьте сюда код Arduino…" showToolbar={false} />
                </div>
                <div className="source-editor-panel__status"><span className={sourceDirty ? 'text-amber' : 'text-mint'}>{sourceDirty ? <AlertTriangle size={13} /> : <Check size={13} />}{sourceDirty ? 'Изменения ещё не перенесены в блок' : parseSummary}</span><span>C++ · UTF-8</span></div>
              </section>

              <aside className="source-sidebar">
                <section className="analysis-card">
                  <div className="panel-heading"><div><span className="eyebrow">АНАЛИЗ</span><h3>Структура блока</h3></div><ScanSearch size={18} /></div>
                  <div className="analysis-metrics">
                    <button onClick={() => setActiveTab('interface')}><strong>{activePorts.filter((port) => port.role === 'input').length + (project.settings.enableInput ? 1 : 0)}</strong><span>Входы</span><ChevronRight size={14} /></button>
                    <button onClick={() => setActiveTab('interface')}><strong>{activePorts.filter((port) => port.role === 'output').length}</strong><span>Выходы</span><ChevronRight size={14} /></button>
                    <button onClick={() => setActiveTab('interface')}><strong>{activePorts.filter((port) => port.role === 'parameter').length}</strong><span>Параметры</span><ChevronRight size={14} /></button>
                    <button onClick={() => { setCodeSection('functions'); setActiveTab('code'); }}><strong>{functionCount}</strong><span>Функции</span><ChevronRight size={14} /></button>
                  </div>
                  <div className="analysis-sections">{(['declare', 'setup', 'loop', 'functions'] as SectionKey[]).map((section) => <button key={section} onClick={() => { setCodeSection(section); setActiveTab('code'); }}><span><i className={`section-color section-color--${section}`} />{SECTION_META[section].title}</span><code>{project.sections[section].split('\n').length} строк</code></button>)}</div>
                </section>

                <section className="markers-card">
                  <div className="panel-heading"><div><span className="eyebrow">СИНТАКСИС</span><h3>Маркеры ролей</h3></div><Sparkles size={17} /></div>
                  <div className="marker-example"><code><b>float</b> value = <em>0</em>; <span>// out: Результат</span></code></div>
                  <div className="marker-list"><span><code>// in</code> вход</span><span><code>// out</code> выход</span><span><code>// par</code> параметр</span><span><code>// variable</code> внутренняя</span></div>
                  <p>Без маркера простая переменная остаётся в Declare. Сложные объекты и массивы сохраняются автоматически.</p>
                  <button className="text-button" onClick={() => setModal('help')}>Все правила и ограничения <ChevronRight size={14} /></button>
                </section>

                <section className="dependency-card">
                  <div className="panel-heading"><div><span className="eyebrow">ЗАВИСИМОСТИ</span><h3>Библиотеки</h3></div><Layers3 size={17} /></div>
                  {includes.length ? includes.map((item) => <code key={item.id}>{item.raw}</code>) : <p><Check size={14} /> Внешние библиотеки не обнаружены</p>}
                </section>
              </aside>
            </div>
          </div>
        )}

        {activeTab === 'interface' && (
          <div className="interface-page page-enter">
            <div className="page-title"><div><span className="eyebrow">ШАГ 02 / ИНТЕРФЕЙС</span><h1>Контакты, параметры и описание</h1><p>Настройте вид блока и поведение его экземпляров. Все изменения сразу участвуют в генерации .ubi.</p></div><button className="button button--secondary" onClick={() => setActiveTab('code')}>Проверить секции <ChevronRight size={16} /></button></div>
            <div className="interface-overview">
              <section className="preview-panel"><div className="panel-heading"><div><span className="eyebrow">ЖИВОЙ ПРЕДПРОСМОТР</span><h3>Вид функционального блока</h3></div><Box size={18} /></div><BlockPreview project={project} /><div className="preview-note"><Info size={14} /> Порядок контактов соответствует порядку в списке ниже. Параметры открываются в свойствах экземпляра FLProg.</div></section>
              <section className="settings-panel"><div className="panel-heading"><div><span className="eyebrow">МЕТАДАННЫЕ И ПОВЕДЕНИЕ</span><h3>Настройки проекта</h3></div><Settings2 size={18} /></div><ProjectSettings project={project} onChange={updateProject} compact /></section>
            </div>
            <InterfaceEditor project={project} onChange={updateProject} onRename={renamePort} focusPortId={focusedPortId} />
          </div>
        )}

        {activeTab === 'code' && (
          <div className="code-page page-enter">
            <div className="page-title"><div><span className="eyebrow">ШАГ 03 / СЕКЦИИ И ДИАГНОСТИКА</span><h1>{codeView === 'map' ? 'Карта преобразования кода' : codeView === 'fixes' ? 'Мастер исправлений' : 'Проверьте код до сборки'}</h1><p>{codeView === 'map' ? 'Сравните исходные секции с моделью .ubi и итоговым скетчем FLProg.' : codeView === 'fixes' ? 'Проверьте diff перед применением безопасных преобразований. Предыдущее состояние всегда можно восстановить.' : 'Редактируйте каждую секцию независимо. Диагностика работает локально и показывает риски переноса в общий скетч FLProg.'}</p></div><div className="page-title__actions"><button className="button button--secondary" onClick={() => setCodeView((current) => current === 'map' ? 'sections' : 'map')}><GitCompareArrows size={16} /> {codeView === 'map' ? 'Редактор секций' : 'Карта кода'}</button><button className="button button--secondary" onClick={() => setCodeView((current) => current === 'fixes' ? 'sections' : 'fixes')}><Wrench size={16} /> {codeView === 'fixes' ? 'Редактор секций' : 'Исправления'}</button><button className="button button--secondary" onClick={() => setActiveTab('export')}>Перейти к экспорту <ChevronRight size={16} /></button></div></div>
            {codeView === 'map' ? <CodeMap project={project} diagnostics={diagnostics} /> : codeView === 'fixes' ? <FixCenter project={project} sourceDraft={sourceDraft} sourceDirty={sourceDirty} onApply={applyProjectFix} onOpenSection={openFixSection} /> : <div className="code-workspace">
              <section className="section-editor">
                <div className="section-tabs" role="tablist">
                  {(Object.keys(SECTION_META) as SectionKey[]).map((section) => <button key={section} className={codeSection === section ? 'is-active' : ''} onClick={() => setCodeSection(section)}><i className={`section-color section-color--${section}`} /><span>{SECTION_META[section].title}</span><small>{project.sections[section].split('\n').length}</small></button>)}
                </div>
                <div className="section-editor__heading"><div><h3>{SECTION_META[codeSection].title}</h3><p>{SECTION_META[codeSection].subtitle}</p></div><button className="button button--ghost button--small" onClick={restoreSection}><RotateCcw size={14} /> Из исходника</button></div>
                <CodeEditor value={project.sections[codeSection]} onChange={(value) => changeSection(codeSection, value)} onSave={() => saveLocal(true)} minHeight={560} maxHeight={760} label={SECTION_META[codeSection].file} />
                <div className="section-editor__footer"><span><TerminalSquare size={13} /> {codeSection === 'declare' ? 'Изменения Declare повторно анализируются с сохранением назначенных ролей.' : codeSection === 'loop' ? project.settings.isolateLoop ? 'При экспорте тело будет обёрнуто в отдельную область { … }.' : 'Изоляция локальных переменных отключена в настройках.' : 'Изменения попадут в .ubi при следующей генерации.'}</span><span>Tab = 2 пробела · Ctrl+F = поиск</span></div>
              </section>
              <aside className="code-sidebar">
                <DiagnosticsPanel diagnostics={diagnostics} onNavigate={navigateDiagnostic} />
                <section className="conversion-info"><div className="panel-heading"><div><span className="eyebrow">ПРИ ЭКСПОРТЕ</span><h3>Активные преобразования</h3></div><Zap size={17} /></div><div><span className={project.settings.enableInput ? 'is-on' : ''}>{project.settings.enableInput ? <Check size={13} /> : <X size={13} />} Обертка if (En)</span><span className={project.settings.isolateLoop ? 'is-on' : ''}>{project.settings.isolateLoop ? <Check size={13} /> : <X size={13} />} Область видимости Loop</span><span className={project.settings.parameterSnapshots ? 'is-on' : ''}>{project.settings.parameterSnapshots ? <Check size={13} /> : <X size={13} />} Снимки параметров</span></div><button className="text-button" onClick={() => setActiveTab('interface')}>Изменить настройки <ChevronRight size={14} /></button></section>
              </aside>
            </div>}
          </div>
        )}

        {activeTab === 'compile' && <CompileCenter project={project} sourceDirty={sourceDirty} onNavigate={navigateDiagnostic} onOpenFixes={() => { setCodeView('fixes'); setActiveTab('code'); }} onNotify={notify} />}

        {activeTab === 'tests' && <ReliabilityCenter project={project} onLoadCase={loadRegressionCase} />}

        {activeTab === 'export' && <div className="page-enter"><div className="page-title"><div><span className="eyebrow">ШАГ 04 / ЭКСПОРТ</span><h1>Файл пользовательского блока</h1><p>Проверьте структуру, скачайте .ubi и выполните финальный импорт в FLProg 9.7.1.</p></div></div><ExportWorkspace project={project} result={exportResult} onDownload={performDownload} onCopyXml={copyXml} onSaveProject={saveProjectFile} onDownloadVerification={saveVerification} onAnalyzeLog={() => setModal('compiler')} copied={copied} /></div>}
      </main>

      <footer className="statusbar">
        <div><span className={`save-state save-state--${saveState}`}>{saveState === 'saving' ? <LoaderCircle size={12} className="spin" /> : saveState === 'saved' ? <Check size={12} /> : <AlertTriangle size={12} />}{saveState === 'saving' ? 'Сохранение…' : saveState === 'saved' ? 'Черновик сохранён' : 'Ошибка сохранения'}</span><span><HardDrive size={12} /> localStorage</span></div>
        <div><span className={errorCount ? 'text-error' : 'text-mint'}><CircleDot size={11} /> {errorCount} ошибок</span><span className={warningCount ? 'text-amber' : ''}><AlertTriangle size={11} /> {warningCount} предупреждений</span><span><ShieldCheck size={12} /> {exportResult.checks.filter((check) => check.ok).length}/{exportResult.checks.length} проверок экспорта</span></div>
        <div><span>{desktopInfo ? 'UBI Forge Desktop' : 'UBI Forge Web'} {APP_VERSION}</span><span>UTF-16LE</span></div>
      </footer>

      <input ref={fileInputRef} type="file" accept=".ino,.pde,.txt,.json" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) openFile(file); event.target.value = ''; }} />
      {modal === 'examples' && <ExamplesModal onClose={() => setModal(null)} onLoad={loadExample} onNew={newProject} currentId={exampleId} />}
      {modal === 'help' && <HelpModal onClose={() => setModal(null)} />}
      {modal === 'projects' && <ProjectManager current={currentWorkspace()} onOpen={openWorkspace} onNew={newProject} onSnapshot={createManualSnapshot} onNotify={notify} onClose={() => setModal(null)} />}
      {modal === 'compiler' && <CompileLogAnalyzer project={project} onChange={updateProject} onNavigate={navigateDiagnostic} onClose={() => setModal(null)} />}
      {toast && <div className={`toast toast--${toast.tone}`} role="status"><span>{toast.tone === 'success' ? <Check size={17} /> : toast.tone === 'error' ? <AlertTriangle size={17} /> : <Info size={17} />}</span><p>{toast.message}</p><button className="icon-button" onClick={() => setToast(null)}><X size={14} /></button></div>}
    </div>
  );
}
