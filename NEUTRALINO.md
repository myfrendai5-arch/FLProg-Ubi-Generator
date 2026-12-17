# UBI Forge Compact — Neutralino

Отдельная компактная Windows-сборка поверх системного WebView2. Полноценная Electron-версия и её конфигурация остаются в проекте без изменений.

## Что собирается

- `release/UBI-Forge-Neutralino-1.5.1-Windows-x64.exe` — один автономный EXE;
- `release/index.html` — автономный HTML, в который дополнительно встроен этот EXE;
- `release/UBI-Forge-Neutralino-SHA256.txt` — контрольная сумма;
- `release/neutralino-build.json` — параметры результата.

На вкладке «Экспорт» кнопка **«Скачать .exe»** декодирует Base64 из самого `index.html` и создаёт Blob. Для неё не используются fetch, XHR, URL к `release/` или внешний HTTP-сервер. Поэтому ошибка 404 при скачивании сборки исключена.

## Сборка

В Windows с Node.js 20+ запустите:

```bat
build-neutralino.cmd
```

Или на любой поддерживаемой системе:

```bash
node scripts/build-neutralino.mjs
```

Порядок сборки важен:

1. Vite создаёт один `dist/index.html` с инлайн-CSS/JS;
2. HTML и иконка копируются в `neutralino/resources/`;
3. `neu build --embed-resources` встраивает их в Windows-бинарник;
4. готовый EXE копируется в `release/`;
5. только после этого EXE кодируется Base64 и добавляется в `dist/index.html`.

Такой порядок исключает рекурсивное встраивание EXE в собственный интерфейс.

## Среда выполнения

- Windows 10/11 x64;
- Microsoft Edge WebView2 Runtime (обычно уже установлен);
- интернет после сборки не нужен;
- Chromium/Electron в Compact-пакет не входит;
- локальный draft хранится в профиле системного WebView2.

Neutralino использует встроенный localhost static server для отображения локального HTML, но все ресурсы находятся внутри EXE. Сетевая загрузка приложения и обращения к внешним HTTP-ресурсам не требуются. Начиная с версии 1.3 включён ограниченный Native API для Arduino CLI, файловых диалогов и записи проверочных скетчей. Разрешены только перечисленные в конфигурации методы и программы `arduino-cli` / `where.exe`.

`documentRoot` обязан совпадать с `cli.resourcesPath`: в текущей конфигурации это `/neutralino/resources/`. В ASAR обязан существовать `/neutralino/resources/index.html`. Сборочный скрипт проверяет это перед упаковкой, чтобы исключить запуск с ошибкой `127.0.0.1 … не найдена`.

## Electron

Файлы `electron/`, `electron-builder.yml`, `run-desktop.cmd` и `build-desktop.cmd` сохранены. Для полноценной Electron-сборки используйте прежнюю команду:

```bat
build-desktop.cmd
```
