import { File } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { parseArduinoProject } from '../src/lib/arduinoParser';
import { DEFAULT_EXAMPLE } from '../src/lib/examples';
import {
  PROJECTS_STORAGE_KEY,
  HISTORY_STORAGE_KEY,
  createSnapshot,
  diffWorkspaces,
  duplicateProject,
  exportLibraryZip,
  importLibraryZip,
  listProjects,
  listSnapshots,
  removeProject,
  upsertProject,
  type ProjectWorkspace,
} from '../src/lib/projectStore';

const memory = new Map<string, string>();
const downloads: Array<{ blob: Blob; name: string }> = [];
let lastBlob: Blob | undefined;
const localStorageMock = {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => { memory.set(key, String(value)); },
  removeItem: (key: string) => { memory.delete(key); },
};
Object.assign(globalThis, {
  localStorage: localStorageMock,
  window: globalThis,
  document: {
    body: { appendChild: () => undefined },
    createElement: () => ({
      download: '',
      href: '',
      click() { if (lastBlob) downloads.push({ blob: lastBlob, name: this.download }); },
      remove() {},
    }),
  },
});
Object.assign(URL, { createObjectURL: (blob: Blob) => { lastBlob = blob; return 'blob:project-store-test'; }, revokeObjectURL: () => undefined });

function workspace(suffix = ''): ProjectWorkspace {
  const code = DEFAULT_EXAMPLE.code.replace('Analog EMA', `Analog EMA${suffix}`);
  const project = parseArduinoProject(code, `Test${suffix || 'A'}.ino`).project;
  return { application: 'ubi-forge', version: 3, project, sourceDraft: code, sourceName: project.fileName };
}
function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const first = workspace(' A');
const second = workspace(' B');
upsertProject(first);
upsertProject(second, 'verified');
assert(listProjects().length === 2, 'Two projects were not persisted');
assert(listProjects().find((item) => item.workspace.project.id === second.project.id)?.status === 'verified', 'Verified status was not persisted');

const copy = duplicateProject(first.project.id);
assert(copy && copy.workspace.project.id !== first.project.id, 'Duplicate did not receive a new id');
assert(listProjects().length === 3, 'Duplicate was not added to the library');

const snapshot = createSnapshot(first, 'manual', 'Baseline');
createSnapshot(first, 'manual', 'Duplicate snapshot should be ignored');
assert(listSnapshots(first.project.id).length === 1, 'Identical snapshots were not deduplicated');
const changed = { ...first, sourceDraft: `${first.sourceDraft}\n// changed` };
createSnapshot(changed, 'before-parse', 'Changed source');
assert(listSnapshots(first.project.id).length === 2, 'Changed snapshot was not created');
assert(diffWorkspaces(changed, snapshot.workspace).linesAdded >= 1, 'Workspace diff did not detect added line');

const zipSummary = await exportLibraryZip(listProjects());
assert(zipSummary.projects === 3 && zipSummary.blocks === 3 && zipSummary.rejected === 0, `Unexpected ZIP summary: ${JSON.stringify(zipSummary)}`);
const download = downloads.find((item) => item.name === zipSummary.fileName);
assert(download, 'ZIP Blob was not created');
const zip = await JSZip.loadAsync(await download!.blob.arrayBuffer());
const blockPaths = Object.keys(zip.files).filter((name) => name.startsWith('blocks/') && name.endsWith('.ubi'));
const projectPaths = Object.keys(zip.files).filter((name) => name.startsWith('projects/') && name.endsWith('.json'));
assert(blockPaths.length === 3 && projectPaths.length === 3, 'ZIP does not contain all projects and blocks');
const ubiBytes = await zip.file(blockPaths[0])!.async('uint8array');
assert(ubiBytes[0] === 0xff && ubiBytes[1] === 0xfe, 'UBI in ZIP has no UTF-16LE BOM');
const manifest = JSON.parse(await zip.file('manifest.json')!.async('string'));
assert(manifest.projects.every((item: { exported: boolean }) => item.exported), 'ZIP manifest contains unexpected export errors');

const imported = await importLibraryZip(new File([await download!.blob.arrayBuffer()], zipSummary.fileName));
assert(imported === 3, 'ZIP import did not import all projects');
assert(listProjects().length === 6, 'ZIP import did not create independent copies');
const originalIds = [first.project.id, second.project.id, copy!.workspace.project.id];
const importedCopies = listProjects().filter((item) => !originalIds.includes(item.workspace.project.id));
assert(importedCopies.length === 3, `ZIP import copy count mismatch: ${importedCopies.length}; originals=${originalIds.join(',')}; all=${listProjects().map((item) => item.workspace.project.id).join(',')}`);
const duplicateNameZip = await exportLibraryZip(listProjects());
assert(duplicateNameZip.blocks === 6, 'Blocks with duplicate project names were overwritten in ZIP');
const latestZipDownload = downloads[downloads.length - 1];
const duplicateNameArchive = await JSZip.loadAsync(await latestZipDownload.blob.arrayBuffer());
const uniqueBlockPaths = Object.keys(duplicateNameArchive.files).filter((name) => name.startsWith('blocks/') && name.endsWith('.ubi'));
assert(uniqueBlockPaths.length === 6 && new Set(uniqueBlockPaths).size === 6, 'ZIP block paths are not unique after importing copies');

removeProject(copy!.workspace.project.id);
assert(listProjects().length === 5, 'Project deletion failed');
assert(memory.has(PROJECTS_STORAGE_KEY), 'Project storage key is missing');
assert(memory.has(HISTORY_STORAGE_KEY), 'History storage key is missing');
console.log('PASS project-store: persistence, statuses, duplication, snapshots, diff, ZIP, UTF-16LE, import copies, deletion');
console.log(`SUMMARY: ${zipSummary.blocks} blocks in ZIP, ${imported} independent imports, ${listSnapshots(first.project.id).length} snapshots`);
if (process.argv.includes('--report')) {
  const directory = path.join(process.cwd(), 'release');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'project-store-results.json'), JSON.stringify({
    application: 'UBI Forge 1.2 Project Store',
    runAt: new Date().toISOString(),
    passed: true,
    scenarios: ['persistence', 'statuses', 'duplication', 'snapshot deduplication', 'diff', 'ZIP UTF-16LE', 'independent imports', 'duplicate file names', 'deletion'],
    blocksInFirstArchive: zipSummary.blocks,
    independentImports: imported,
    uniqueBlocksAfterReimport: uniqueBlockPaths.length,
    snapshots: listSnapshots(first.project.id).length,
  }, null, 2), 'utf8');
  console.log('Report: release/project-store-results.json');
}
