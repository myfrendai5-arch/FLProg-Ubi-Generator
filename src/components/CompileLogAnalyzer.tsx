import { useState } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, Clipboard, Download, FileWarning, ScanSearch, Wrench } from 'lucide-react';
import type { BlockProject, Diagnostic } from '../types';
import { analyzeCompileLog, compileReport, type CompileIssue } from '../lib/compileDiagnostics';
import { saveArtifact } from '../lib/desktopBridge';
import { Modal } from './Modals';

interface CompileLogAnalyzerProps {
  project: BlockProject;
  onChange: (project: BlockProject) => void;
  onNavigate: (diagnostic: Diagnostic) => void;
  onClose: () => void;
}

export default function CompileLogAnalyzer({ project, onChange, onNavigate, onClose }: CompileLogAnalyzerProps) {
  const [log, setLog] = useState('');
  const [issues, setIssues] = useState<CompileIssue[] | null>(null);
  const [copied, setCopied] = useState(false);

  const analyze = () => setIssues(analyzeCompileLog(log, project));
  const report = () => compileReport(log, issues ?? []);
  const copyReport = async () => {
    await navigator.clipboard.writeText(report());
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };
  const goToIssue = (item: CompileIssue) => {
    onNavigate({ id: item.id, level: 'error', title: item.title, detail: item.explanation, section: item.section, portId: item.portId });
    onClose();
  };

  return (
    <Modal title="Разбор ошибки компиляции" subtitle="Вставьте журнал Arduino IDE или FLProg. Анализ выполняется локально по правилам GCC/FLProg." onClose={onClose} wide>
      <div className="compiler-analyzer">
        <div className="compiler-input">
          <div className="compiler-input__heading"><div><FileWarning size={18} /><span><strong>Журнал компилятора</strong><small>Можно вставить весь вывод — служебные строки будут отфильтрованы.</small></span></div><button className="button button--primary" onClick={analyze} disabled={!log.trim()}><ScanSearch size={16} /> Найти причину</button></div>
          <textarea value={log} onChange={(event) => { setLog(event.target.value); setIssues(null); }} placeholder={'Например:\nsketch.ino:42:10: error: \'period\' was not declared in this scope\nили\nfatal error: DHT.h: No such file or directory'} spellCheck={false} aria-label="Журнал компиляции" />
          <div className="compiler-input__footer"><span>{log.split(/\r?\n/).filter(Boolean).length} строк журнала</span><span>Данные не отправляются на сервер</span></div>
        </div>

        {issues !== null && <div className="compiler-results page-enter">
          <div className="compiler-results__summary">
            {issues.length ? <><AlertCircle size={20} /><div><strong>Найдено: {issues.length}</strong><span>Выберите проблему, чтобы перейти к вероятной секции.</span></div></> : <><CheckCircle2 size={20} /><div><strong>Ошибки в журнале не распознаны</strong><span>Проверьте, что скопирована именно строка с error / fatal error.</span></div></>}
            {issues.length > 0 && <div className="compiler-results__actions"><button className="icon-button" title="Копировать отчёт" onClick={copyReport}>{copied ? <CheckCircle2 size={16} /> : <Clipboard size={16} />}</button><button className="icon-button" title="Скачать отчёт" onClick={() => { void saveArtifact('report', 'ubi-forge-compile-report.txt', report()); }}><Download size={16} /></button></div>}
          </div>
          <div className="compiler-issues">
            {issues.map((item, index) => <article className="compiler-issue" key={`${item.id}_${index}`}>
              <div className="compiler-issue__number">{String(index + 1).padStart(2, '0')}</div>
              <div className="compiler-issue__body"><h3>{item.title}</h3><p>{item.explanation}</p><div className="compiler-recommendation"><Wrench size={14} /><span>{item.recommendation}</span></div><code>{item.compilerLine}</code><div className="compiler-issue__buttons">
                {(item.section || item.portId) && <button className="button button--ghost button--small" onClick={() => goToIssue(item)}>Открыть {item.section ?? 'элемент'} <ArrowRight size={14} /></button>}
                {item.canDisableSnapshots && <button className="button button--secondary button--small" onClick={() => { onChange({ ...project, settings: { ...project.settings, parameterSnapshots: false }, updatedAt: Date.now() }); setIssues(analyzeCompileLog(log, { ...project, settings: { ...project.settings, parameterSnapshots: false } })); }}>Отключить снимки</button>}
                {item.canEnableIsolation && <button className="button button--secondary button--small" onClick={() => onChange({ ...project, settings: { ...project.settings, isolateLoop: true }, updatedAt: Date.now() })}>Включить изоляцию</button>}
              </div></div>
            </article>)}
          </div>
          {issues.length > 0 && <div className="compiler-next"><strong>После исправления</strong><span>Скачайте новый .ubi, удалите старую версию из библиотеки FLProg, импортируйте файл заново и повторите компиляцию копии проекта.</span></div>}
        </div>}
      </div>
    </Modal>
  );
}
