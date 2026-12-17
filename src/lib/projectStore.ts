import type { BlockProject } from '../types';
import { makeId } from './arduinoParser';
import { generateUbi, safeFileName, downloadBlob } from './ubiGenerator';

export const PROJECTS_STORAGE_KEY = 'ubi-forge.projects.v1';
export const HISTORY_STORAGE_KEY = 'ubi-forge.project-history.v1';
export type ProjectStatus = 'draft' | 'exported' | 'verified' | 'error';

export interface ProjectWorkspace {
  application: 'ubi-forge';
  version: 3;
  project: BlockProject;
  sourceDraft: string;
  sourceName: string;
  exampleId?: string;
}

export interface ProjectRecord {
  workspace: ProjectWorkspace;
  status: ProjectStatus;
  createdAt: number;
  updatedAt: number;
  exportedAt?: number;
  verifiedAt?: number;
}

export interface ProjectSnapshot {
  id: string;
  projectId: string;
  kind: 'manual' | 'before-open' | 'before-parse' | 'before-restore' | 'before-fix' | 'export';
  note: string;
  createdAt: number;
  workspace: ProjectWorkspace;
  stats: { ports: number; lines: number; functions: number };
}

const MAX_SNAPSHOTS_PER_PROJECT = 16;

function read<T>(key: string, fallback: T): T {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    return value ?? fallback;
  } catch { return fallback; }
}
function write(key: string, value: unknown): void {
  localStorage.setItem(key, JSON.stringify(value));
}
function records(): ProjectRecord[] {
  const value = read<ProjectRecord[]>(PROJECTS_STORAGE_KEY, []);
  return Array.isArray(value) ? value.filter((item) => item?.workspace?.project?.id) : [];
}
function saveRecords(value: ProjectRecord[]): void {
  write(PROJECTS_STORAGE_KEY, value);
}

export function listProjects(): ProjectRecord[] {
  return records().sort((a, b) => b.updatedAt - a.updatedAt);
}
export function getProjectRecord(projectId: string): ProjectRecord | undefined {
  return records().find((item) => item.workspace.project.id === projectId);
}
export function upsertProject(workspace: ProjectWorkspace, status?: ProjectStatus): ProjectRecord {
  const all = records();
  const index = all.findIndex((item) => item.workspace.project.id === workspace.project.id);
  const now = Date.now();
  const previous = index >= 0 ? all[index] : undefined;
  const next: ProjectRecord = {
    workspace: { ...workspace, project: { ...workspace.project, updatedAt: now } },
    status: status ?? previous?.status ?? 'draft',
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
    exportedAt: status === 'exported' ? now : previous?.exportedAt,
    verifiedAt: status === 'verified' ? now : previous?.verifiedAt,
  };
  if (index >= 0) all[index] = next;
  else all.unshift(next);
  saveRecords(all);
  return next;
}
export function setProjectStatus(projectId: string, status: ProjectStatus): ProjectRecord | undefined {
  const record = getProjectRecord(projectId);
  if (!record) return undefined;
  return upsertProject(record.workspace, status);
}
export function removeProject(projectId: string): void {
  saveRecords(records().filter((item) => item.workspace.project.id !== projectId));
  write(HISTORY_STORAGE_KEY, allSnapshots().filter((item) => item.projectId !== projectId));
}
export function duplicateProject(projectId: string): ProjectRecord | undefined {
  const source = getProjectRecord(projectId);
  if (!source) return undefined;
  const now = Date.now();
  const baseName = source.workspace.project.label.replace(/\s+(?:—\s*)?(?:копия|copy)(?:\s+\d+)?$/i, '');
  const project: BlockProject = {
    ...source.workspace.project,
    id: makeId('project'),
    label: `${baseName} — копия`,
    name: `${safeFileName(source.workspace.project.name)}_copy`,
    updatedAt: now,
  };
  const workspace: ProjectWorkspace = {
    ...source.workspace,
    project,
    sourceName: `${safeFileName(project.name)}.ino`,
  };
  return upsertProject(workspace, 'draft');
}

function allSnapshots(): ProjectSnapshot[] {
  const value = read<ProjectSnapshot[]>(HISTORY_STORAGE_KEY, []);
  return Array.isArray(value) ? value.filter((item) => item?.workspace?.project?.id) : [];
}

function snapshotStats(workspace: ProjectWorkspace): ProjectSnapshot['stats'] {
  return {
    ports: workspace.project.ports.filter((port) => port.enabled).length,
    lines: Object.values(workspace.project.sections).reduce((sum, section) => sum + section.split('\n').length, 0),
    functions: workspace.project.sections.functions.split(/\r?\n/).filter((line) => /\)\s*\{?\s*$/.test(line)).length,
  };
}
function workspaceFingerprint(workspace: ProjectWorkspace): string {
  return JSON.stringify({ ...workspace, project: { ...workspace.project, updatedAt: 0 } });
}

export function createSnapshot(workspace: ProjectWorkspace, kind: ProjectSnapshot['kind'], note = ''): ProjectSnapshot {
  const history = allSnapshots();
  const latest = history.find((item) => item.projectId === workspace.project.id);
  if (latest && workspaceFingerprint(latest.workspace) === workspaceFingerprint(workspace)) return latest;
  const snapshot: ProjectSnapshot = {
    id: makeId('snapshot'),
    projectId: workspace.project.id,
    kind,
    note: note.trim() || (kind === 'manual' ? 'Ручная точка сохранения' : 'Автоматический снимок'),
    createdAt: Date.now(),
    workspace: JSON.parse(JSON.stringify(workspace)) as ProjectWorkspace,
    stats: snapshotStats(workspace),
  };
  const otherProjects = history.filter((item) => item.projectId !== workspace.project.id);
  const own = [snapshot, ...history.filter((item) => item.projectId === workspace.project.id)].slice(0, MAX_SNAPSHOTS_PER_PROJECT);
  write(HISTORY_STORAGE_KEY, [...own, ...otherProjects]);
  return snapshot;
}
export function listSnapshots(projectId: string): ProjectSnapshot[] {
  return allSnapshots().filter((item) => item.projectId === projectId).sort((a, b) => b.createdAt - a.createdAt);
}
export function removeSnapshot(snapshotId: string): void {
  write(HISTORY_STORAGE_KEY, allSnapshots().filter((item) => item.id !== snapshotId));
}

function utf16LeBytes(text: string): Uint8Array {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes[0] = 0xff;
  bytes[1] = 0xfe;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    bytes[2 + index * 2] = code & 0xff;
    bytes[3 + index * 2] = code >> 8;
  }
  return bytes;
}

export async function exportLibraryZip(projectRecords = listProjects()): Promise<{ projects: number; blocks: number; rejected: number; fileName: string }> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const manifest: Array<Record<string, unknown>> = [];
  let blocks = 0;
  let rejected = 0;
  projectRecords.forEach((record, index) => {
    const { project } = record.workspace;
    const base = `${String(index + 1).padStart(2, '0')}-${safeFileName(project.name)}`;
    zip.file(`projects/${base}.ubiproject.json`, JSON.stringify(record.workspace, null, 2));
    const result = generateUbi(project);
    const errors = result.diagnostics.filter((item) => item.level === 'error');
    if (!errors.length) {
      zip.file(`blocks/${base}.ubi`, utf16LeBytes(result.xml));
      blocks += 1;
    } else {
      rejected += 1;
      zip.file(`reports/${base}-errors.txt`, errors.map((item) => `${item.title}\n${item.detail}\n`).join('\n'));
    }
    manifest.push({
      name: project.label,
      fileName: `${base}.ubi`,
      status: record.status,
      exported: errors.length === 0,
      errors: errors.map((item) => item.title),
      warnings: result.diagnostics.filter((item) => item.level === 'warning').map((item) => item.title),
    });
  });
  zip.file('manifest.json', JSON.stringify({ application: 'ubi-forge-library', version: 1, createdAt: new Date().toISOString(), projects: manifest }, null, 2));
  zip.file('README.txt', `UBI Forge — библиотека проектов\n\nprojects/ — редактируемые .ubiproject.json\nblocks/ — готовые пользовательские блоки .ubi для FLProg 9.7.1\nreports/ — ошибки, из-за которых .ubi не был включён\n\nИмпорт ZIP в UBI Forge создаёт независимые копии проектов и не перезаписывает текущую работу.\n`);
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  const fileName = `UBI-Forge-Library-${new Date().toISOString().slice(0, 10)}.zip`;
  downloadBlob(new Blob([bytes as BlobPart], { type: 'application/zip' }), fileName);
  return { projects: projectRecords.length, blocks, rejected, fileName };
}

export async function importLibraryZip(file: File): Promise<number> {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const paths = Object.keys(zip.files).filter((name) => /^projects\/.*\.ubiproject\.json$/i.test(name) && !zip.files[name].dir);
  let imported = 0;
  for (const path of paths) {
    const workspace = JSON.parse(await zip.file(path)!.async('string')) as ProjectWorkspace;
    if (workspace.application !== 'ubi-forge' || !workspace.project?.sections || !Array.isArray(workspace.project.ports)) continue;
    const project = {
      ...workspace.project,
      id: makeId('project'),
      updatedAt: Date.now(),
      settings: { ...workspace.project.settings, allowMultipleInstances: workspace.project.settings.allowMultipleInstances ?? true },
    };
    upsertProject({
      ...workspace,
      version: 3,
      project,
      sourceDraft: workspace.sourceDraft ?? workspace.project.source ?? '',
      sourceName: workspace.sourceName ?? workspace.project.fileName ?? `${safeFileName(project.name)}.ino`,
    }, 'draft');
    imported += 1;
  }
  if (!imported) throw new Error('В ZIP не найдено корректных проектов UBI Forge.');
  return imported;
}

export function diffWorkspaces(current: ProjectWorkspace, snapshot: ProjectWorkspace): { linesAdded: number; linesRemoved: number; portsChanged: number; settingsChanged: number } {
  const currentLines = current.sourceDraft.split('\n');
  const snapshotLines = snapshot.sourceDraft.split('\n');
  const currentSet = new Set(currentLines);
  const snapshotSet = new Set(snapshotLines);
  const portsA = new Set(current.project.ports.map((port) => `${port.name}:${port.type}:${port.role}:${port.enabled}`));
  const portsB = new Set(snapshot.project.ports.map((port) => `${port.name}:${port.type}:${port.role}:${port.enabled}`));
  return {
    linesAdded: currentLines.filter((line) => !snapshotSet.has(line)).length,
    linesRemoved: snapshotLines.filter((line) => !currentSet.has(line)).length,
    portsChanged: [...portsA].filter((item) => !portsB.has(item)).length + [...portsB].filter((item) => !portsA.has(item)).length,
    settingsChanged: Object.keys(current.project.settings).filter((key) => current.project.settings[key as keyof typeof current.project.settings] !== snapshot.project.settings[key as keyof typeof snapshot.project.settings]).length,
  };
}
