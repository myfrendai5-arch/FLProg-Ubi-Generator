import { downloadBlob, stringToUtf16LeBlob } from './ubiGenerator';
import { hasNeutralinoRuntime, saveNativeTextArtifact } from './arduinoCli';

export type DesktopCommand = 'open' | 'save-project' | 'export-ubi' | 'export-ino' | 'examples' | 'parse' | 'compile-log' | 'help';
export type SaveKind = 'ubi' | 'json' | 'ino' | 'report' | 'script';

export interface DesktopInfo {
  isDesktop: true;
  platform: string;
  appVersion: string;
  electron: string;
  userData: string;
}
export interface DesktopDocument {
  name: string;
  path: string;
  content: string;
}
export interface SaveArtifactResult {
  canceled: boolean;
  filePath?: string;
  bytes?: number;
  error?: string;
}
interface DesktopApi {
  getInfo: () => Promise<DesktopInfo>;
  openDocument: (kind?: 'document' | 'project') => Promise<{ canceled: boolean; error?: string } & Partial<DesktopDocument>>;
  saveFile: (payload: { kind: SaveKind; defaultName: string; content: string }) => Promise<SaveArtifactResult>;
  showInFolder: (filePath: string) => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  getRecent: () => Promise<Array<{ path: string; name: string; kind: string; openedAt: number }>>;
  onCommand: (callback: (command: DesktopCommand) => void) => () => void;
  onDocumentOpened: (callback: (document: DesktopDocument) => void) => () => void;
}

declare global {
  interface Window { ubiDesktop?: DesktopApi }
}

export function desktopApi(): DesktopApi | null {
  return typeof window !== 'undefined' && window.ubiDesktop ? window.ubiDesktop : null;
}

export function isDesktopApp(): boolean {
  return desktopApi() !== null;
}

export async function saveArtifact(kind: SaveKind, defaultName: string, content: string): Promise<SaveArtifactResult> {
  const desktop = desktopApi();
  if (desktop) return desktop.saveFile({ kind, defaultName, content });
  if (hasNeutralinoRuntime()) return saveNativeTextArtifact(kind, defaultName, content);
  const blob = kind === 'ubi'
    ? stringToUtf16LeBlob(content)
    : new Blob([content], { type: kind === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8' });
  downloadBlob(blob, defaultName);
  return { canceled: false, bytes: blob.size };
}

export async function openExternalResource(url: string): Promise<void> {
  const desktop = desktopApi();
  if (desktop) return desktop.openExternal(url);
  window.open(url, '_blank', 'noopener,noreferrer');
}
