import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock3,
  FileCode2,
  FlaskConical,
  Layers3,
  LoaderCircle,
  Play,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { BlockProject } from '../types';
import { analyzeMultipleInstances } from '../lib/multiInstance';
import { REGRESSION_CASES, runRegressionCase, type RegressionCase, type RegressionResult } from '../lib/regressionSuite';

const STORAGE_KEY = 'ubi-forge.regression-results.v1';

type Filter = 'all' | 'passed' | 'failed' | 'untested';

function readResults(): Record<string, RegressionResult> {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch { return {}; }
}

export default function ReliabilityCenter({ project, onLoadCase }: { project: BlockProject; onLoadCase: (testCase: RegressionCase) => void }) {
  const [results, setResults] = useState<Record<string, RegressionResult>>(readResults);
  const [running, setRunning] = useState(false);
  const [currentId, setCurrentId] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [category, setCategory] = useState('all');
  const runningRef = useRef(false);
  const multiDiagnostics = useMemo(() => analyzeMultipleInstances(project), [project]);
  const categories = ['all', ...new Set(REGRESSION_CASES.map((item) => item.category))];
  const values = REGRESSION_CASES.map((item) => results[item.id]).filter(Boolean);
  const passed = values.filter((item) => item.status === 'passed').length;
  const failed = values.filter((item) => item.status === 'failed').length;
  const assertions = values.reduce((sum, item) => sum + item.assertions.length, 0);
  const totalDuration = values.reduce((sum, item) => sum + item.durationMs, 0);
  const visibleCases = REGRESSION_CASES.filter((testCase) => {
    const result = results[testCase.id];
    const filterMatches = filter === 'all' || (filter === 'untested' ? !result : result?.status === filter);
    return filterMatches && (category === 'all' || testCase.category === category);
  });

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(results)); } catch { /* Test execution is still available without persistence. */ }
  }, [results]);

  const runOne = async (testCase: RegressionCase) => {
    setCurrentId(testCase.id);
    await new Promise((resolve) => window.setTimeout(resolve, 20));
    let result: RegressionResult;
    try {
      result = runRegressionCase(testCase);
    } catch (error) {
      result = {
        caseId: testCase.id,
        status: 'failed',
        assertions: [{ label: 'Сценарий выполнен без исключения', ok: false, actual: error instanceof Error ? error.message : 'Неизвестное исключение' }],
        diagnostics: [],
        durationMs: 0,
        xmlBytes: 0,
        runAt: Date.now(),
      };
    }
    setResults((current) => ({ ...current, [testCase.id]: result }));
    setExpandedId(testCase.id);
    setCurrentId('');
    return result;
  };

  const runAll = async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    for (const testCase of REGRESSION_CASES) {
      await runOne(testCase);
    }
    setRunning(false);
    runningRef.current = false;
  };

  return (
    <div className="reliability-center page-enter">
      <div className="reliability-hero">
        <div className="reliability-hero__icon"><FlaskConical size={26} /></div>
        <div><span className="eyebrow">UBI FORGE 1.1 · НАДЁЖНОСТЬ</span><h2>Регрессионный центр</h2><p>Каждый сценарий заново проходит через настоящий парсер и SIXX‑генератор. Это не записанные демонстрационные результаты.</p></div>
        <button className="button button--primary" onClick={runAll} disabled={running}>{running ? <LoaderCircle size={16} className="spin" /> : <Play size={16} />}{running ? 'Выполняется…' : values.length ? 'Запустить все снова' : 'Запустить все тесты'}</button>
      </div>

      <div className="reliability-metrics">
        <div><CheckCircle2 size={18} /><span><strong>{passed}</strong><small>пройдено</small></span></div>
        <div><XCircle size={18} /><span><strong>{failed}</strong><small>ошибок</small></span></div>
        <div><ShieldCheck size={18} /><span><strong>{assertions}</strong><small>проверок</small></span></div>
        <div><Clock3 size={18} /><span><strong>{totalDuration} мс</strong><small>время разбора</small></span></div>
        <div><Circle size={18} /><span><strong>{REGRESSION_CASES.length - values.length}</strong><small>не запущено</small></span></div>
      </div>
      {running && <div className="reliability-progress"><i style={{ width: `${Math.max(4, values.length / REGRESSION_CASES.length * 100)}%` }} /><span>{currentId ? REGRESSION_CASES.find((item) => item.id === currentId)?.title : 'Подготовка…'}</span></div>}

      <div className="reliability-layout">
        <section className="regression-suite">
          <div className="regression-suite__filters">
            <div className="filter-tabs">{(['all', 'passed', 'failed', 'untested'] as Filter[]).map((item) => <button className={filter === item ? 'is-active' : ''} key={item} onClick={() => setFilter(item)}>{item === 'all' ? 'Все' : item === 'passed' ? 'Пройденные' : item === 'failed' ? 'Ошибки' : 'Не запущенные'}</button>)}</div>
            <select value={category} onChange={(event) => setCategory(event.target.value)} aria-label="Категория тестов">{categories.map((item) => <option key={item} value={item}>{item === 'all' ? 'Все категории' : item}</option>)}</select>
          </div>
          <div className="regression-list">
            {visibleCases.map((testCase) => {
              const result = results[testCase.id];
              const expanded = expandedId === testCase.id;
              const isRunning = currentId === testCase.id;
              return <article className={`regression-case ${result ? `regression-case--${result.status}` : ''}`} key={testCase.id}>
                <div className="regression-case__main">
                  <button className="regression-case__expand" onClick={() => setExpandedId(expanded ? null : testCase.id)} aria-label="Подробности">{expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</button>
                  <span className="regression-case__status">{isRunning ? <LoaderCircle size={17} className="spin" /> : result?.status === 'passed' ? <CheckCircle2 size={17} /> : result?.status === 'failed' ? <XCircle size={17} /> : <Circle size={17} />}</span>
                  <div className="regression-case__copy"><span className="regression-case__category">{testCase.category}</span><h3>{testCase.title}</h3><p>{testCase.purpose}</p></div>
                  <div className="regression-case__result">{result ? <><strong>{result.assertions.filter((item) => item.ok).length}/{result.assertions.length}</strong><span>{result.durationMs} мс · {(result.xmlBytes / 1024).toFixed(0)} КБ</span></> : <span>Не запущен</span>}</div>
                  <div className="regression-case__actions"><button className="icon-button" title="Запустить тест" onClick={() => void runOne(testCase)} disabled={running}>{isRunning ? <LoaderCircle size={15} className="spin" /> : <Play size={15} />}</button><button className="button button--ghost button--small" onClick={() => onLoadCase(testCase)}><FileCode2 size={14} /> В редактор</button></div>
                </div>
                {expanded && <div className="regression-case__details">
                  {result ? <>
                    <div className="assertion-list">{result.assertions.map((assertion, index) => <div className={assertion.ok ? 'assertion is-ok' : 'assertion is-failed'} key={`${assertion.label}_${index}`}>{assertion.ok ? <Check size={13} /> : <XCircle size={13} />}<span><strong>{assertion.label}</strong><small>{assertion.actual}</small></span></div>)}</div>
                    {result.diagnostics.length > 0 && <div className="regression-diagnostics"><strong>Диагностика сценария</strong>{result.diagnostics.map((item) => <div key={item.id} className={`regression-diagnostic regression-diagnostic--${item.level}`}>{item.level === 'error' ? <AlertCircle size={13} /> : item.level === 'warning' ? <AlertTriangle size={13} /> : <ShieldCheck size={13} />}<span>{item.title}<small>{item.detail}</small></span></div>)}</div>}
                    <button className="text-button" onClick={() => void runOne(testCase)} disabled={running}><RotateCcw size={13} /> Повторить сценарий</button>
                  </> : <div className="regression-case__not-run">Запустите сценарий, чтобы увидеть утверждения, фактический размер UBI и диагностику.</div>}
                </div>}
              </article>;
            })}
            {!visibleCases.length && <div className="regression-empty">По выбранному фильтру сценариев нет.</div>}
          </div>
        </section>

        <aside className="instance-analyzer">
          <div className="panel-heading"><div><span className="eyebrow">ТЕКУЩИЙ ПРОЕКТ</span><h3>Несколько экземпляров</h3></div><Layers3 size={18} /></div>
          <div className="instance-analyzer__project"><strong>{project.label}</strong><span>{project.settings.allowMultipleInstances ? 'Повторное использование разрешено' : 'Ограничен одним экземпляром'}</span></div>
          <div className="instance-analyzer__settings"><span className={project.settings.isolateLoop ? 'is-ok' : 'is-warning'}>{project.settings.isolateLoop ? <Check size={12} /> : <AlertTriangle size={12} />} Изоляция Setup/Loop</span><span className={project.settings.allowMultipleInstances ? 'is-ok' : ''}>{project.settings.allowMultipleInstances ? <Check size={12} /> : <Circle size={12} />} notCanManyUse = {project.settings.allowMultipleInstances ? 'False' : 'True'}</span></div>
          <div className="instance-analyzer__list">{multiDiagnostics.map((item) => <div className={`instance-finding instance-finding--${item.level}`} key={item.id}>{item.level === 'error' ? <AlertCircle size={14} /> : item.level === 'warning' ? <AlertTriangle size={14} /> : <ShieldCheck size={14} />}<span><strong>{item.title}</strong><small>{item.detail}</small>{item.section && <em>{item.section}</em>}</span></div>)}</div>
          <div className="instance-analyzer__note"><strong>Граница анализа</strong><p>Проверяются код и настройки блока. Конфликты с другими блоками проекта FLProg можно подтвердить только компиляцией всей схемы.</p></div>
        </aside>
      </div>
    </div>
  );
}
