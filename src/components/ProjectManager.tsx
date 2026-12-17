import { useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  Download,
  FileClock,
  FileInput,
  FilePlus2,
  FolderKanban,
  History,
  LoaderCircle,
  PackageOpen,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { Modal } from './Modals';
import { generateUbi, safeFileName } from '../lib/ubiGenerator';
import { saveArtifact } from '../lib/desktopBridge';
import {
  diffWorkspaces,
  duplicateProject,
  exportLibraryZip,
  importLibraryZip,
  listProjects,
  listSnapshots,
  removeProject,
  removeSnapshot,
  setProjectStatus,
  upsertProject,
  type ProjectRecord,
  type ProjectSnapshot,
  type ProjectStatus,
  type ProjectWorkspace,
} from '../lib/projectStore';

const STATUS_LABEL: Record<ProjectStatus, string> = { draft: 'Черновик', exported: 'Экспортирован', verified: 'Проверен', error: 'Есть ошибка' };
const SNAPSHOT_LABEL: Record<ProjectSnapshot['kind'], string> = {
  manual: 'Вручную', 'before-open': 'Перед открытием', 'before-parse': 'Перед разбором', 'before-restore': 'Перед откатом', 'before-fix': 'До исправления', export: 'При экспорте',
};

interface ProjectManagerProps {
  current: ProjectWorkspace;
  onOpen: (workspace: ProjectWorkspace, reason: 'before-open' | 'before-restore') => void;
  onNew: () => void;
  onSnapshot: (note: string) => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  onClose: () => void;
}

export default function ProjectManager({ current, onOpen, onNew, onSnapshot, onNotify, onClose }: ProjectManagerProps) {
  const [records, setRecords] = useState<ProjectRecord[]>(() => { upsertProject(current); return listProjects(); });
  const [tab, setTab] = useState<'projects' | 'history'>('projects');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('all');
  const [sort, setSort] = useState<'updated' | 'name'>('updated');
  const [historyProjectId, setHistoryProjectId] = useState(current.project.id);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [expandedSnapshot, setExpandedSnapshot] = useState<string | null>(null);
  const [snapshotNote, setSnapshotNote] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const importRef = useRef<HTMLInputElement>(null);
  const refresh = () => setRecords(listProjects());
  const snapshots = useMemo(() => listSnapshots(historyProjectId), [historyProjectId, historyVersion, records]);
  const visible = useMemo(() => records.filter((record) => {
    const haystack = `${record.workspace.project.label} ${record.workspace.project.name} ${record.workspace.sourceName} ${record.workspace.project.description}`.toLocaleLowerCase();
    return (!query || haystack.includes(query.toLocaleLowerCase())) && (statusFilter === 'all' || record.status === statusFilter);
  }).sort((a, b) => sort === 'name'
    ? a.workspace.project.label.localeCompare(b.workspace.project.label, 'ru')
    : b.updatedAt - a.updatedAt), [query, records, sort, statusFilter]);

  const openRecord = (record: ProjectRecord) => {
    onOpen(record.workspace, 'before-open');
    onClose();
  };
  const duplicate = (record: ProjectRecord) => {
    const copy = duplicateProject(record.workspace.project.id);
    refresh();
    if (copy) onNotify(`Создана копия «${copy.workspace.project.label}»`);
  };
  const deleteRecord = (record: ProjectRecord) => {
    const isCurrent = record.workspace.project.id === current.project.id;
    // Create the replacement first: newProject() preserves the old workspace.
    // Only then remove it, otherwise the safety snapshot would resurrect it.
    if (isCurrent) onNew();
    removeProject(record.workspace.project.id);
    setDeleteId(null);
    refresh();
    onNotify(`Проект «${record.workspace.project.label}» удалён`, 'info');
  };
  const exportOne = async (record: ProjectRecord) => {
    setBusy(`ubi:${record.workspace.project.id}`);
    try {
      const result = generateUbi(record.workspace.project);
      if (result.diagnostics.some((item) => item.level === 'error')) {
        setProjectStatus(record.workspace.project.id, 'error');
        onNotify('Экспорт остановлен: в проекте есть ошибки', 'error');
      } else {
        const saved = await saveArtifact('ubi', `${safeFileName(record.workspace.project.name)}.ubi`, result.xml);
        if (saved.error) throw new Error(saved.error);
        if (!saved.canceled) {
          setProjectStatus(record.workspace.project.id, 'exported');
          onNotify(`Блок «${record.workspace.project.label}» экспортирован`);
        }
      }
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Ошибка экспорта', 'error');
    } finally {
      setBusy('');
      refresh();
    }
  };
  const exportAll = async () => {
    setBusy('zip');
    try {
      const result = await exportLibraryZip(records);
      onNotify(`ZIP создан: ${result.blocks} блоков, ${result.projects} проектов${result.rejected ? `, ${result.rejected} с ошибками` : ''}`);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Не удалось создать ZIP', 'error');
    } finally { setBusy(''); }
  };
  const importZip = async (file: File) => {
    setBusy('import');
    try {
      const count = await importLibraryZip(file);
      refresh();
      onNotify(`Импортировано проектов: ${count}. Текущие работы не перезаписаны.`);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Ошибка импорта ZIP', 'error');
    } finally { setBusy(''); }
  };
  const manualSnapshot = () => {
    onSnapshot(snapshotNote);
    setSnapshotNote('');
    setHistoryVersion((value) => value + 1);
    setHistoryProjectId(current.project.id);
    onNotify('Точка сохранения создана');
  };
  const restore = (snapshot: ProjectSnapshot) => {
    onOpen(snapshot.workspace, 'before-restore');
    onClose();
  };
  const markVerified = (record: ProjectRecord) => {
    setProjectStatus(record.workspace.project.id, record.status === 'verified' ? 'exported' : 'verified');
    refresh();
  };

  return (
    <Modal title="Проекты и история" subtitle="Несколько независимых работ, резервные снимки и переносимая библиотека блоков." onClose={onClose} wide>
      <div className="project-manager">
        <div className="project-manager__toolbar">
          <div className="project-manager__tabs"><button className={tab === 'projects' ? 'is-active' : ''} onClick={() => setTab('projects')}><FolderKanban size={15} /> Проекты <span>{records.length}</span></button><button className={tab === 'history' ? 'is-active' : ''} onClick={() => { setTab('history'); setHistoryProjectId(current.project.id); setHistoryVersion((value) => value + 1); }}><History size={15} /> История <span>{listSnapshots(current.project.id).length}</span></button></div>
          <div className="project-manager__actions">
            <button className="button button--secondary button--small" onClick={() => { onNew(); onClose(); }}><FilePlus2 size={14} /> Новый</button>
            <button className="button button--secondary button--small" onClick={() => importRef.current?.click()} disabled={busy === 'import'}>{busy === 'import' ? <LoaderCircle size={14} className="spin" /> : <FileInput size={14} />} Импорт ZIP</button>
            <button className="button button--primary button--small" onClick={exportAll} disabled={busy === 'zip' || !records.length}>{busy === 'zip' ? <LoaderCircle size={14} className="spin" /> : <Archive size={14} />} Экспорт библиотеки</button>
          </div>
        </div>

        {tab === 'projects' && <>
          <div className="project-manager__filters"><label><Search size={14} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Название, файл или описание…" /></label><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as 'all' | ProjectStatus)}><option value="all">Все статусы</option><option value="draft">Черновики</option><option value="exported">Экспортированные</option><option value="verified">Проверенные</option><option value="error">С ошибками</option></select><select value={sort} onChange={(event) => setSort(event.target.value as 'updated' | 'name')}><option value="updated">Сначала изменённые</option><option value="name">По названию</option></select></div>
          <div className="project-record-list">
            {visible.map((record) => {
              const project = record.workspace.project;
              const isCurrent = project.id === current.project.id;
              return <article className={`project-record ${isCurrent ? 'is-current' : ''}`} key={project.id}>
                <div className="project-record__identity"><span className={`project-status project-status--${record.status}`}>{record.status === 'verified' ? <CheckCircle2 size={13} /> : record.status === 'error' ? <X size={13} /> : <Circle size={13} />}{STATUS_LABEL[record.status]}</span>{isCurrent && <span className="project-current">Открыт</span>}<h3>{project.label}</h3><code>{record.workspace.sourceName}</code><p>{project.description.split('\n').filter(Boolean).slice(0, 2).join(' ') || 'Описание не задано'}</p></div>
                <div className="project-record__stats"><span><strong>{project.ports.filter((port) => port.enabled).length}</strong> элементов</span><span><strong>{record.workspace.sourceDraft.split('\n').length}</strong> строк</span><span><strong>{listSnapshots(project.id).length}</strong> снимков</span><small>{new Date(record.updatedAt).toLocaleString('ru-RU')}</small></div>
                <div className="project-record__actions">
                  <button className="button button--primary button--small" onClick={() => openRecord(record)}><PackageOpen size={14} /> Открыть</button>
                  <button className="icon-button" title="Дублировать" onClick={() => duplicate(record)}><Copy size={15} /></button>
                  <button className="icon-button" title="Экспорт .ubi" onClick={() => void exportOne(record)} disabled={busy === `ubi:${project.id}`}>{busy === `ubi:${project.id}` ? <LoaderCircle size={15} className="spin" /> : <Download size={15} />}</button>
                  <button className={record.status === 'verified' ? 'icon-button is-active' : 'icon-button'} title={record.status === 'verified' ? 'Снять отметку проверки' : 'Отметить проверенным в FLProg'} onClick={() => markVerified(record)}><ShieldCheck size={15} /></button>
                  <button className="icon-button" title="История проекта" onClick={() => { setHistoryProjectId(project.id); setTab('history'); setHistoryVersion((value) => value + 1); }}><FileClock size={15} /></button>
                  <button className="icon-button project-record__delete" title="Удалить проект" onClick={() => setDeleteId(project.id)}><Trash2 size={15} /></button>
                </div>
                {deleteId === project.id && <div className="project-record__confirm"><span>Удалить проект и его снимки? Текущий экспортированный .ubi останется на диске.</span><button className="button button--danger button--small" onClick={() => deleteRecord(record)}>Удалить</button><button className="button button--ghost button--small" onClick={() => setDeleteId(null)}>Отмена</button></div>}
              </article>;
            })}
            {!visible.length && <div className="project-manager__empty"><FolderKanban size={28} /><strong>Проекты не найдены</strong><span>Измените поиск или создайте новую работу.</span></div>}
          </div>
        </>}

        {tab === 'history' && <div className="history-workspace">
          <div className="history-workspace__controls"><select value={historyProjectId} onChange={(event) => { setHistoryProjectId(event.target.value); setExpandedSnapshot(null); }}>{records.map((record) => <option value={record.workspace.project.id} key={record.workspace.project.id}>{record.workspace.project.label}</option>)}</select><div className="history-snapshot-create"><input value={snapshotNote} onChange={(event) => setSnapshotNote(event.target.value)} placeholder="Комментарий к снимку текущего проекта" onKeyDown={(event) => { if (event.key === 'Enter') manualSnapshot(); }} /><button className="button button--secondary button--small" onClick={manualSnapshot}><FileClock size={14} /> Создать снимок</button></div></div>
          {historyProjectId !== current.project.id && <div className="history-workspace__hint">Для нового снимка откройте этот проект. Ниже доступны просмотр и восстановление уже сохранённых версий.</div>}
          <div className="snapshot-list">
            {snapshots.map((snapshot) => {
              const expanded = expandedSnapshot === snapshot.id;
              const diff = diffWorkspaces(historyProjectId === current.project.id ? current : records.find((item) => item.workspace.project.id === historyProjectId)?.workspace ?? current, snapshot.workspace);
              return <article className="snapshot-record" key={snapshot.id}>
                <div className="snapshot-record__main"><button className="icon-button" onClick={() => setExpandedSnapshot(expanded ? null : snapshot.id)}>{expanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button><span className="snapshot-record__kind">{SNAPSHOT_LABEL[snapshot.kind]}</span><div><h3>{snapshot.note}</h3><span>{new Date(snapshot.createdAt).toLocaleString('ru-RU')}</span></div><div className="snapshot-record__stats"><span>{snapshot.stats.ports} элементов</span><span>{snapshot.stats.lines} строк</span></div><button className="button button--secondary button--small" onClick={() => restore(snapshot)}><RotateCcw size={14} /> Восстановить</button><button className="icon-button" title="Удалить снимок" onClick={() => { removeSnapshot(snapshot.id); setHistoryVersion((value) => value + 1); }}><Trash2 size={14} /></button></div>
                {expanded && <div className="snapshot-record__details"><div className="snapshot-diff"><span className="is-added">+{diff.linesAdded} строк</span><span className="is-removed">−{diff.linesRemoved} строк</span><span>{diff.portsChanged} изменений портов</span><span>{diff.settingsChanged} настроек</span></div><pre>{snapshot.workspace.sourceDraft}</pre><button className="button button--ghost button--small" onClick={() => { void saveArtifact('json', `${safeFileName(snapshot.workspace.project.name)}-snapshot.ubiproject.json`, JSON.stringify(snapshot.workspace, null, 2)); }}><Upload size={14} /> Сохранить снимок JSON</button></div>}
              </article>;
            })}
            {!snapshots.length && <div className="project-manager__empty"><History size={28} /><strong>Снимков пока нет</strong><span>Создайте точку сохранения вручную или экспортируйте блок — автоматические снимки появятся здесь.</span></div>}
          </div>
        </div>}
        <div className="project-manager__footer"><Check size={12} /><span>При открытии другой работы текущее состояние сохраняется автоматически. Восстановление версии также создаёт защитный снимок.</span></div>
      </div>
      <input ref={importRef} type="file" accept=".zip" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void importZip(file); event.target.value = ''; }} />
    </Modal>
  );
}
