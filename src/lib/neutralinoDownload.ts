import { NEUTRALINO_PACKAGE } from './neutralinoPackage';
import { downloadBlob } from './ubiGenerator';

export function hasEmbeddedNeutralinoExe(): boolean {
  return NEUTRALINO_PACKAGE.base64.length > 0 && NEUTRALINO_PACKAGE.bytes > 0;
}

export function neutralinoExeSize(): string {
  return `${(NEUTRALINO_PACKAGE.bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

/** Creates the embedded Windows executable locally, without fetch or XHR. */
export function downloadEmbeddedNeutralinoExe(): number {
  if (!hasEmbeddedNeutralinoExe()) throw new Error('В эту сборку не встроен Neutralino EXE. Запустите build-neutralino.cmd.');
  const binary = window.atob(NEUTRALINO_PACKAGE.base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const blob = new Blob([bytes], { type: 'application/vnd.microsoft.portable-executable' });
  downloadBlob(blob, NEUTRALINO_PACKAGE.fileName);
  return blob.size;
}

export { NEUTRALINO_PACKAGE };
