# UBI Forge Desktop

Автономная версия генератора пользовательских блоков FLProg 9.7.1 на Electron. Рендерер использует тот же проверенный парсер и генератор SIXX, что и веб-версия. Сервер и интернет для работы приложения не нужны.

## Запуск в Windows

Требуется Node.js 20 или новее.

1. Откройте папку проекта.
2. Запустите `run-desktop.cmd`.
3. При первом запуске будут установлены зависимости и собран интерфейс.

Ручной эквивалент:

```bat
npm install
npm run build
npx electron electron/main.cjs
```

## Сборка portable .exe

Запустите `build-desktop.cmd` либо выполните:

```bat
npm run build
npx electron-builder --config electron-builder.yml --win portable --x64
```

Готовый файл будет находиться в `release/`. Portable-сборка не требует установки и прав администратора.

## Нативные возможности

- окно с сохранением размера, положения и состояния Maximized;
- меню «Файл», «Проект», «Вид» и «Справка»;
- Ctrl+O — открыть sketch/project, Ctrl+E — экспорт .ubi;
- Ctrl+Enter — разобрать скетч, F1 — руководство;
- нативные диалоги открытия и сохранения;
- список последних документов;
- открытие `.ino`, `.pde`, `.txt` и `.ubiproject.json`;
- запись .ubi в UTF-16LE с BOM основным процессом;
- сохранение .ino, .json и отчёта диагностики;
- запрет внешней навигации, изолированный preload и отключённый nodeIntegration.

Черновик по-прежнему хранится в localStorage профиля Electron. Размер окна и последние файлы находятся в стандартной папке `userData` приложения.

## Структура

- `electron/main.cjs` — окно, меню, диалоги, файловая система и IPC;
- `electron/preload.cjs` — ограниченный безопасный API для интерфейса;
- `src/lib/desktopBridge.ts` — Desktop API с веб-fallback;
- `electron-builder.yml` — конфигурация Windows portable/NSIS;
- `dist/index.html` — автономный интерфейс без внешних ресурсов.

Для live-разработки можно запустить Vite и передать адрес через переменную `ELECTRON_RENDERER_URL`. Для production-запуска всегда используется локальный `dist/index.html`.
