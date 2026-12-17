import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clipboard,
  Code2,
  Download,
  FileCode2,
  FileJson,
  PackageCheck,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { BlockProject, ExportResult } from '../types';
import { generateVerificationSketch, safeFileName } from '../lib/ubiGenerator';
import CodeEditor from './CodeEditor';
import NeutralinoDownload from './NeutralinoDownload';

interface ExportWorkspaceProps {
  project: BlockProject;
  result: ExportResult;
  onDownload: () => void;
  onCopyXml: () => void;
  onSaveProject: () => void;
  onDownloadVerification: () => void;
  onAnalyzeLog: () => void;
  copied: boolean;
}

export default function ExportWorkspace({ project, result, onDownload, onCopyXml, onSaveProject, onDownloadVerification, onAnalyzeLog, copied }: ExportWorkspaceProps) {
  const [view, setView] = useState<'xml' | 'install' | 'ino'>('xml');
  const errors = result.diagnostics.filter((item) => item.level === 'error').length;
  const warnings = result.diagnostics.filter((item) => item.level === 'warning').length;
  const includes = project.declarations.filter((item) => item.kind === 'include').map((item) => item.raw.match(/#include\s*[<"]([^>"]+)[>"]/)?.[1] ?? item.raw);

  const downloadVerification = onDownloadVerification;

  return (
    <div className="export-workspace">
      <div className="export-hero">
        <div className="export-hero__icon"><PackageCheck size={30} /></div>
        <div className="export-hero__copy"><span className="eyebrow">ГОТОВО К ВЫГРУЗКЕ</span><h2>{safeFileName(project.name)}.ubi</h2><p>Code Basic · SIXX XML · UTF-16LE · FLProg 9.7.1</p></div>
        <div className="export-hero__stats"><div><strong>{(result.bytes / 1024).toFixed(1)}</strong><span>КБ</span></div><div><strong>{result.xml.split('\n').length}</strong><span>строк XML</span></div><div><strong>{project.ports.filter((port) => port.enabled).length}</strong><span>элементов</span></div></div>
        <button className="button button--download" onClick={onDownload}><Download size={18} /> Скачать .ubi</button>
      </div>

      <div className="export-checks">
        {result.checks.map((check) => <div className={check.ok ? 'export-check is-ok' : 'export-check is-error'} key={check.label}>{check.ok ? <CheckCircle2 size={17} /> : <XCircle size={17} />}<div><strong>{check.label}</strong><span>{check.detail}</span></div></div>)}
      </div>

      <div className="export-note"><ShieldCheck size={19} /><p><strong>Проверено структурно, не в FLProg.</strong> Генератор проверяет XML, идентификаторы и ссылки локально. Импортируйте файл в FLProg 9.7.1 и скомпилируйте тестовый проект — только это подтверждает совместимость конкретного кода и библиотек.</p><button className="button button--secondary button--small" onClick={onAnalyzeLog}>Разобрать журнал ошибки</button></div>

      <NeutralinoDownload />

      <div className="export-view-tabs">
        <button className={view === 'xml' ? 'is-active' : ''} onClick={() => setView('xml')}><Code2 size={15} /> SIXX XML</button>
        <button className={view === 'install' ? 'is-active' : ''} onClick={() => setView('install')}><PackageCheck size={15} /> Установка и проверка</button>
        <button className={view === 'ino' ? 'is-active' : ''} onClick={() => setView('ino')}><FileCode2 size={15} /> Проверочный .ino</button>
      </div>

      {view === 'xml' && (
        <div className="export-code-panel">
          <div className="export-code-panel__actions"><span>Файл создаётся заново из текущего состояния проекта</span><button className="button button--ghost button--small" onClick={onCopyXml}>{copied ? <Check size={14} /> : <Clipboard size={14} />}{copied ? 'XML скопирован' : 'Копировать XML'}</button></div>
          <CodeEditor value={result.xml} readOnly minHeight={570} maxHeight={760} label="SIXX XML пользовательского блока" />
        </div>
      )}

      {view === 'install' && (
        <div className="install-guide">
          <div className="install-guide__steps">
            <article><span>01</span><div><h3>Импортируйте блок</h3><p>Скачайте <code>{safeFileName(project.name)}.ubi</code>. В FLProg 9.7.1 откройте дерево <strong>«Пользовательские»</strong> и используйте команду загрузки пользовательского блока. Не переименовывайте расширение и не конвертируйте файл в UTF‑8.</p></div></article>
            <article><span>02</span><div><h3>Установите зависимости</h3>{includes.length ? <><p>В Arduino IDE, которую вызывает FLProg, установите библиотеки:</p><ul>{includes.map((item) => <li key={item}><code>{item}</code></li>)}</ul></> : <p>В скетче не найдено директив <code>#include</code>. Стандартные функции Arduino дополнительных библиотек не требуют.</p>}</div></article>
            <article><span>03</span><div><h3>Соберите минимальный проект</h3><p>Разместите один экземпляр на плате, подайте <code>true</code> на En и подключите обязательные входы. Задайте параметры, затем скомпилируйте проект для целевого контроллера.</p></div></article>
            <article><span>04</span><div><h3>Проверьте итоговый код</h3><p>Откройте сгенерированный FLProg скетч в Arduino IDE. При ошибке сопоставьте её с секциями Declare, Setup, Loop и Functions на вкладке «Код». После исправления экспортируйте новую версию .ubi.</p></div></article>
          </div>
          <aside className="install-guide__side">
            <h3>Дополнительные артефакты</h3>
            <p>Сохраните редактируемый проект или отдельный скетч для проверки логики в Arduino IDE.</p>
            <button className="button button--secondary" onClick={onSaveProject}><FileJson size={16} /> Проект UBI Forge (.json)</button>
            <button className="button button--secondary" onClick={downloadVerification}><FileCode2 size={16} /> Проверочный скетч (.ino)</button>
            <div className="verification-disclaimer"><strong>Что такое проверочный .ino?</strong><p>Это самостоятельная реконструкция глобальных объявлений и секций с параметрами по умолчанию. Он не является результатом компиляции FLProg, но помогает найти ошибки C++ до импорта блока.</p></div>
          </aside>
        </div>
      )}

      {view === 'ino' && (
        <div className="export-code-panel">
          <div className="export-code-panel__actions"><span>Параметры заменены значениями по умолчанию; En = true</span><button className="button button--secondary button--small" onClick={downloadVerification}><Download size={14} /> Скачать .ino</button></div>
          <CodeEditor value={generateVerificationSketch(project)} readOnly minHeight={570} maxHeight={760} label="Проверочный Arduino скетч" />
        </div>
      )}
      {(errors > 0 || warnings > 0) && <div className={errors ? 'export-bottom-status has-errors' : 'export-bottom-status'}><span>{errors ? `${errors} ошибок: файл можно исследовать, но перед импортом исправьте код.` : `${warnings} предупреждений: проверьте их перед использованием на устройстве.`}</span></div>}
    </div>
  );
}
