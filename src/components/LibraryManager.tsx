import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clipboard,
  Download,
  Library,
  LoaderCircle,
  PackageSearch,
  Search,
  ShieldCheck,
  TerminalSquare,
  Wrench,
} from 'lucide-react';
import type { BlockProject } from '../types';
import { Modal } from './Modals';
import { hasNeutralinoRuntime, installArduinoLibrary, runArduinoDoctor, searchArduinoLibraries, type CommandResult } from '../lib/arduinoCli';
import { libraryInstallScript, libraryReport, requiredLibraries, type LibraryRequirement } from '../lib/libraryCatalog';
import { saveArtifact } from '../lib/desktopBridge';

interface LibraryManagerProps {
  project: BlockProject;
  cliPath: string;
  onCliPathChange: (path: string) => void;
  onClose: () => void;
  onNotify: (message: string, tone?: 'success' | 'error' | 'info') => void;
}

export default function LibraryManager({ project, cliPath, onCliPathChange, onClose, onNotify }: LibraryManagerProps) {
  const native = hasNeutralinoRuntime();
  const requirements = useMemo(() => requiredLibraries(project), [project]);
  const [selectedHeader, setSelectedHeader] = useState(requirements[0]?.header ?? '');
  const selected = requirements.find((item) => item.header === selectedHeader) ?? requirements[0] ?? null;
  const [query, setQuery] = useState(selected?.packageName ?? '');
  const [searchResult, setSearchResult] = useState<CommandResult | null>(null);
  const [installedList, setInstalledList] = useState('');
  const [confirmInstall, setConfirmInstall] = useState<LibraryRequirement | null>(null);
  const [installResult, setInstallResult] = useState<CommandResult | null>(null);
  const [busy, setBusy] = useState<'search' | 'install' | 'doctor' | ''>('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const select = (requirement: LibraryRequirement) => {
    setSelectedHeader(requirement.header);
    setQuery(requirement.packageName);
    setSearchResult(null);
    setInstallResult(null);
    setConfirmInstall(null);
  };
  const search = async () => {
    setBusy('search'); setError('');
    try { setSearchResult(await searchArduinoLibraries(cliPath, query)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Ошибка поиска библиотек'); }
    finally { setBusy(''); }
  };
  const install = async () => {
    if (!confirmInstall) return;
    setBusy('install'); setError('');
    try {
      const result = await installArduinoLibrary(cliPath, confirmInstall.packageName);
      setInstallResult(result);
      if (result.exitCode === 0) onNotify(`Библиотека «${confirmInstall.packageName}» установлена`);
      setConfirmInstall(null);
      const doctor = await runArduinoDoctor(cliPath);
      setInstalledList(`${doctor.libraries.stdOut}\n${doctor.libraries.stdErr}`.trim());
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Ошибка установки'); }
    finally { setBusy(''); }
  };
  const refreshInstalled = async () => {
    setBusy('doctor'); setError('');
    try {
      const result = await runArduinoDoctor(cliPath);
      setInstalledList(`${result.libraries.stdOut}\n${result.libraries.stdErr}`.trim());
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось получить список'); }
    finally { setBusy(''); }
  };
  const downloadScript = async () => {
    const result = await saveArtifact('script', 'UBI-Forge-install-libraries.cmd', libraryInstallScript(requirements, cliPath));
    if (result.error) onNotify(result.error, 'error');
    else if (!result.canceled) onNotify('Установочный CMD создан');
  };
  const downloadReport = async () => {
    const result = await saveArtifact('report', 'UBI-Forge-dependencies.txt', libraryReport(project, requirements, installedList));
    if (result.error) onNotify(result.error, 'error');
    else if (!result.canceled) onNotify('Отчёт о зависимостях сохранён');
  };
  const copyQuery = async () => {
    await navigator.clipboard.writeText(`arduino-cli lib install "${query}"`);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Modal title="Библиотеки и зависимости" subtitle="Поиск и установка выполняются настоящим Arduino CLI. Изменения среды требуют подтверждения." onClose={onClose} wide>
      <div className="library-manager">
        <div className="library-manager__toolbar">
          <label className="field"><span>Arduino CLI</span><input value={cliPath} onChange={(event) => onCliPathChange(event.target.value)} placeholder="arduino-cli или путь к arduino-cli.exe" spellCheck={false} /></label>
          <button className="button button--secondary" onClick={downloadScript}><TerminalSquare size={15} /> Создать CMD</button>
          <button className="button button--secondary" onClick={downloadReport}><Download size={15} /> Отчёт</button>
          {native && <button className="button button--ghost" onClick={refreshInstalled} disabled={!cliPath || busy === 'doctor'}>{busy === 'doctor' ? <LoaderCircle size={15} className="spin" /> : <Library size={15} />} Установленные</button>}
        </div>

        <div className="library-manager__layout">
          <section className="library-requirements">
            <div className="panel-heading"><div><span className="eyebrow">ПО СКЕТЧУ</span><h3>Требуется: {requirements.length}</h3></div><ShieldCheck size={17} /></div>
            <div className="library-requirements__list">{requirements.map((requirement) => <button className={selected?.header === requirement.header ? 'is-selected' : ''} key={requirement.header} onClick={() => select(requirement)}>
              <span><code>{requirement.header}</code><strong>{requirement.packageName || 'Arduino core'}</strong><small>{requirement.note}</small></span><em>{requirement.kind === 'core' ? 'CORE' : 'LIB'}</em>
            </button>)}</div>
            {!requirements.length && <div className="library-manager__empty"><Library size={25} /><span>В скетче не найдено директив #include.</span></div>}
          </section>

          <section className="library-actions">
            <div className="panel-heading"><div><span className="eyebrow">ПОИСК И УСТАНОВКА</span><h3>{selected?.header ?? 'Библиотека'}</h3></div><PackageSearch size={17} /></div>
            {selected ? <>
              <label className="field"><span>Имя пакета или поисковый запрос</span><div className="field-with-button"><input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && native && cliPath) void search(); }} /><button className="icon-button" title="Копировать команду" onClick={copyQuery}>{copied ? <Check size={14} /> : <Clipboard size={14} />}</button></div></label>
              <p className="library-actions__note">{selected.note}</p>
              {native ? <div className="library-actions__buttons"><button className="button button--secondary" onClick={search} disabled={!cliPath || !query || busy === 'search'}>{busy === 'search' ? <LoaderCircle size={15} className="spin" /> : <Search size={15} />} Найти в Arduino Registry</button>{selected.kind === 'library' && <button className="button button--primary" onClick={() => setConfirmInstall({ ...selected, packageName: query.trim() })} disabled={!cliPath || !query || busy === 'install'}><Wrench size={15} /> Установить…</button>}</div> : <div className="library-actions__web"><AlertTriangle size={15} /><span>В web-режиме доступны команды и CMD. Поиск и установка запускаются только в Neutralino Desktop.</span></div>}
            </> : <div className="library-manager__empty">Выберите заголовок слева.</div>}

            {confirmInstall && <div className="install-confirmation"><AlertTriangle size={18} /><div><strong>Установить «{confirmInstall.packageName}»?</strong><p>Arduino CLI скачает пакет и его зависимости в системную библиотеку. Нужен интернет. Текущие проекты и исходники не изменяются.</p><code>arduino-cli lib install "{confirmInstall.packageName}"</code><div><button className="button button--primary button--small" onClick={install} disabled={busy === 'install'}>{busy === 'install' ? <LoaderCircle size={14} className="spin" /> : <Check size={14} />} Подтвердить установку</button><button className="button button--ghost button--small" onClick={() => setConfirmInstall(null)}>Отмена</button></div></div></div>}
            {error && <div className="library-manager__error"><AlertTriangle size={15} /><span>{error}</span></div>}
            {searchResult && <div className="library-command-result"><div><strong>Результат поиска · exit {searchResult.exitCode}</strong><button className="icon-button" onClick={() => setSearchResult(null)}><Check size={14} /></button></div><pre>{searchResult.log || 'Совпадений не найдено.'}</pre></div>}
            {installResult && <div className={installResult.exitCode === 0 ? 'library-command-result is-success' : 'library-command-result is-error'}><strong>{installResult.exitCode === 0 ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />} Установка · exit {installResult.exitCode}</strong><pre>{installResult.log}</pre></div>}
            {installedList && <div className="library-command-result"><strong>arduino-cli lib list</strong><pre>{installedList}</pre></div>}
          </section>
        </div>
        <div className="library-manager__footer"><ShieldCheck size={13} /><span>После установки библиотеки перезапустите FLProg. Для TFT_eSPI отдельно проверьте User_Setup.h и LOAD_GFXFF.</span></div>
      </div>
    </Modal>
  );
}
