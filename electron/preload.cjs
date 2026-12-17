const { contextBridge, ipcRenderer } = require('electron');

const commands = new Set(['open', 'save-project', 'export-ubi', 'export-ino', 'examples', 'parse', 'compile-log', 'help']);

contextBridge.exposeInMainWorld('ubiDesktop', {
  getInfo: () => ipcRenderer.invoke('desktop:get-info'),
  openDocument: (kind = 'document') => ipcRenderer.invoke('desktop:open-document', kind),
  saveFile: (payload) => ipcRenderer.invoke('desktop:save-file', payload),
  showInFolder: (filePath) => ipcRenderer.invoke('desktop:show-in-folder', filePath),
  openExternal: (url) => ipcRenderer.invoke('desktop:open-external', url),
  getRecent: () => ipcRenderer.invoke('desktop:get-recent'),
  onCommand: (callback) => {
    const listener = (_event, command) => { if (commands.has(command)) callback(command); };
    ipcRenderer.on('desktop:command', listener);
    return () => ipcRenderer.removeListener('desktop:command', listener);
  },
  onDocumentOpened: (callback) => {
    const listener = (_event, document) => callback(document);
    ipcRenderer.on('desktop:document-opened', listener);
    return () => ipcRenderer.removeListener('desktop:document-opened', listener);
  },
});
