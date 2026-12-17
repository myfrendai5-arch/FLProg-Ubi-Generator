const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

let mainWindow = null;
let pendingOpenPath = null;
const MAX_DOCUMENT_SIZE = 16 * 1024 * 1024;
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');
const recentFile = () => path.join(app.getPath('userData'), 'recent-documents.json');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, value) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2), 'utf8');
  } catch { /* Storage failures must not stop document conversion. */ }
}
function windowState() {
  const state = readJson(stateFile(), {});
  return {
    width: Math.max(1100, Number(state.width) || 1560),
    height: Math.max(720, Number(state.height) || 960),
    x: Number.isFinite(state.x) ? state.x : undefined,
    y: Number.isFinite(state.y) ? state.y : undefined,
    maximized: Boolean(state.maximized),
  };
}
function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const bounds = mainWindow.isMaximized() ? mainWindow.getNormalBounds() : mainWindow.getBounds();
  writeJson(stateFile(), { ...bounds, maximized: mainWindow.isMaximized() });
}
function recentDocuments() {
  const items = readJson(recentFile(), []);
  return Array.isArray(items) ? items.filter((item) => item && item.path).slice(0, 8) : [];
}
function rememberDocument(filePath, kind = 'project') {
  const items = recentDocuments().filter((item) => item.path !== filePath);
  items.unshift({ path: filePath, name: path.basename(filePath), kind, openedAt: Date.now() });
  writeJson(recentFile(), items.slice(0, 8));
  updateMenu();
}
function decodeDocument(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString('utf16le');
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return buffer.subarray(2).swap16().toString('utf16le');
  return buffer.toString('utf8').replace(/^\uFEFF/, '');
}
function readDocument(filePath) {
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size > MAX_DOCUMENT_SIZE) throw new Error('Файл слишком большой или недоступен (лимит 16 МБ).');
  return {
    name: path.basename(filePath),
    path: filePath,
    content: decodeDocument(fs.readFileSync(filePath)),
  };
}
async function openDocument(filePath) {
  try {
    const document = readDocument(filePath);
    rememberDocument(filePath, document.name.endsWith('.json') ? 'project' : 'sketch');
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('desktop:document-opened', document);
      mainWindow.show();
      mainWindow.focus();
    } else pendingOpenPath = filePath;
  } catch (error) {
    dialog.showErrorBox('UBI Forge — ошибка открытия', error.message);
  }
}

const SAVE_FORMATS = {
  ubi: { extensions: ['ubi'], label: 'Пользовательский блок FLProg', encoding: 'utf16le' },
  json: { extensions: ['json'], label: 'Проект UBI Forge', encoding: 'utf8' },
  ino: { extensions: ['ino'], label: 'Проверочный Arduino sketch', encoding: 'utf8' },
  report: { extensions: ['txt'], label: 'Отчёт диагностики', encoding: 'utf8' },
  script: { extensions: ['cmd'], label: 'Скрипт установки библиотек', encoding: 'utf8' },
};

function registerIpc() {
  ipcMain.handle('desktop:get-info', () => ({
    isDesktop: true,
    platform: process.platform,
    appVersion: app.getVersion(),
    electron: process.versions.electron,
    userData: app.getPath('userData'),
  }));
  ipcMain.handle('desktop:open-document', async (_event, kind = 'document') => {
    if (!mainWindow) return { canceled: true };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: kind === 'project' ? 'Открыть проект UBI Forge' : 'Открыть Arduino sketch или проект',
      properties: ['openFile'],
      filters: [
        { name: 'Поддерживаемые документы', extensions: ['ino', 'pde', 'txt', 'json'] },
        { name: 'Arduino sketch', extensions: ['ino', 'pde'] },
        { name: 'Проект UBI Forge', extensions: ['json'] },
        { name: 'Все файлы', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    try {
      const document = readDocument(result.filePaths[0]);
      rememberDocument(result.filePaths[0], document.name.endsWith('.json') ? 'project' : 'sketch');
      return { canceled: false, ...document };
    } catch (error) {
      return { canceled: false, error: error.message };
    }
  });
  ipcMain.handle('desktop:save-file', async (_event, payload) => {
    if (!mainWindow || !payload || !SAVE_FORMATS[payload.kind]) throw new Error('Неподдерживаемый формат сохранения.');
    const format = SAVE_FORMATS[payload.kind];
    const defaultName = path.basename(String(payload.defaultName || `UBI-Forge.${format.extensions[0]}`));
    const result = await dialog.showSaveDialog(mainWindow, {
      title: payload.kind === 'ubi' ? 'Сохранить пользовательский блок .ubi' : 'Сохранить файл',
      defaultPath: defaultName,
      filters: [{ name: format.label, extensions: format.extensions }, { name: 'Все файлы', extensions: ['*'] }],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    try {
      const content = String(payload.content ?? '');
      const data = format.encoding === 'utf16le'
        ? Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(content, 'utf16le')])
        : Buffer.from(content, 'utf8');
      fs.writeFileSync(result.filePath, data);
      const written = fs.statSync(result.filePath);
      if (written.size !== data.length) throw new Error('Размер записанного файла не совпадает с исходным.');
      rememberDocument(result.filePath, payload.kind === 'ubi' ? 'block' : payload.kind === 'json' ? 'project' : 'sketch');
      return { canceled: false, filePath: result.filePath, bytes: written.size };
    } catch (error) {
      return { canceled: false, error: error.message };
    }
  });
  ipcMain.handle('desktop:show-in-folder', async (_event, filePath) => {
    if (typeof filePath === 'string' && fs.existsSync(filePath)) shell.showItemInFolder(filePath);
  });
  ipcMain.handle('desktop:open-external', async (_event, url) => {
    const parsed = new URL(String(url));
    if (parsed.protocol === 'https:' && /(^|\.)flprog\.(ru|pro|su)$/i.test(parsed.hostname)) await shell.openExternal(parsed.toString());
  });
  ipcMain.handle('desktop:get-recent', () => recentDocuments());
}

function updateMenu() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const recent = recentDocuments();
  const template = [
    {
      label: 'Файл',
      submenu: [
        { label: 'Открыть…', accelerator: 'CmdOrCtrl+O', click: () => mainWindow.webContents.send('desktop:command', 'open') },
        {
          label: 'Недавние документы',
          submenu: recent.length ? recent.map((item) => ({ label: item.name, click: () => openDocument(item.path) })) : [{ label: 'Пусто', enabled: false }],
        },
        { type: 'separator' },
        { label: 'Сохранить проект…', accelerator: 'CmdOrCtrl+Shift+S', click: () => mainWindow.webContents.send('desktop:command', 'save-project') },
        { label: 'Экспорт .ubi…', accelerator: 'CmdOrCtrl+E', click: () => mainWindow.webContents.send('desktop:command', 'export-ubi') },
        { label: 'Проверочный .ino…', click: () => mainWindow.webContents.send('desktop:command', 'export-ino') },
        { type: 'separator' },
        process.platform === 'darwin' ? { role: 'close', label: 'Закрыть окно' } : { role: 'quit', label: 'Выход' },
      ],
    },
    {
      label: 'Правка',
      submenu: [
        { role: 'undo', label: 'Отмена' }, { role: 'redo', label: 'Повторить' }, { type: 'separator' },
        { role: 'cut', label: 'Вырезать' }, { role: 'copy', label: 'Копировать' }, { role: 'paste', label: 'Вставить' },
        { role: 'selectAll', label: 'Выделить всё' },
      ],
    },
    {
      label: 'Проект',
      submenu: [
        { label: 'Библиотека примеров', accelerator: 'CmdOrCtrl+L', click: () => mainWindow.webContents.send('desktop:command', 'examples') },
        { label: 'Разобрать скетч', accelerator: 'CmdOrCtrl+Enter', click: () => mainWindow.webContents.send('desktop:command', 'parse') },
        { label: 'Анализ журнала компиляции', click: () => mainWindow.webContents.send('desktop:command', 'compile-log') },
      ],
    },
    {
      label: 'Вид',
      submenu: [
        { role: 'reload', label: 'Обновить' }, { role: 'toggleDevTools', label: 'Инструменты разработчика' }, { type: 'separator' },
        { role: 'resetZoom', label: 'Масштаб 100%' }, { role: 'zoomIn', label: 'Увеличить' }, { role: 'zoomOut', label: 'Уменьшить' },
        { role: 'togglefullscreen', label: 'Полный экран' },
      ],
    },
    {
      label: 'Справка',
      submenu: [
        { label: 'Руководство UBI Forge', accelerator: 'F1', click: () => mainWindow.webContents.send('desktop:command', 'help') },
        { label: 'Сайт FLProg', click: () => shell.openExternal('https://flprog.ru') },
        { type: 'separator' },
        { label: `UBI Forge Desktop ${app.getVersion()}`, enabled: false },
      ],
    },
  ];
  if (process.platform === 'darwin') template.unshift({ label: app.name, submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'quit' }] });
  mainWindow.setMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  const state = windowState();
  mainWindow = new BrowserWindow({
    ...state,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    backgroundColor: '#0a0e13',
    title: 'UBI Forge — генератор блоков FLProg',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });
  mainWindow.once('ready-to-show', () => {
    if (state.maximized) mainWindow.maximize();
    mainWindow.show();
  });
  mainWindow.webContents.once('did-finish-load', () => {
    if (pendingOpenPath) {
      const target = pendingOpenPath;
      pendingOpenPath = null;
      openDocument(target);
    }
  });
  mainWindow.on('close', saveWindowState);
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://flprog.ru')) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== mainWindow.webContents.getURL()) event.preventDefault();
  });
  const developmentUrl = process.env.ELECTRON_RENDERER_URL;
  if (developmentUrl) mainWindow.loadURL(developmentUrl);
  else mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html')).catch(() => {
    dialog.showErrorBox('UBI Forge', 'Не найден dist/index.html. Сначала выполните npm run build.');
  });
  updateMenu();
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) app.quit();
else {
  app.on('second-instance', (_event, argv) => {
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); }
    const file = argv.find((item) => /\.(ino|pde|json)$/i.test(item));
    if (file) openDocument(file);
  });
  app.on('open-file', (event, filePath) => { event.preventDefault(); openDocument(filePath); });
  app.whenReady().then(() => {
    registerIpc();
    const argumentFile = process.argv.find((item) => /\.(ino|pde|json)$/i.test(item));
    if (argumentFile) pendingOpenPath = argumentFile;
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
