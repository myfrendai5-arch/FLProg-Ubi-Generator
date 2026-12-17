import { useMemo, useRef, useState } from 'react';
import { ArrowDownUp, Braces, Check, FileInput, GitCompareArrows, Search, ShieldCheck, X } from 'lucide-react';
import type { BlockProject, Diagnostic, SectionKey } from '../types';
import { generateDeclarationPreview, generateVerificationSketch, getPreparedCode } from '../lib/ubiGenerator';
import { extractFunctions } from '../lib/arduinoParser';

export interface DiffRow {
  key: string;
  left?: { text: string; number: number; kind: 'same' | 'removed' };
  right?: { text: string; number: number; kind: 'same' | 'added' };
}

export function diffLines(original: string, generated: string): DiffRow[] {
  const a = original ? original.split('\n') : [];
  const b = generated ? generated.split('\n') : [];
  // LCS is intentionally capped to keep huge display sketches responsive.
  const max = 350;
  const left = a.slice(0, max);
  const right = b.slice(0, max);
  const matrix: number[][] = Array.from({ length: left.length + 1 }, () => Array(right.length + 1).fill(0));
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      matrix[i][j] = left[i] === right[j] ? matrix[i + 1][j + 1] + 1 : Math.max(matrix[i + 1][j], matrix[i][j + 1]);
    }
  }
  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  let leftNumber = 1;
  let rightNumber = 1;
  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && left[i] === right[j]) {
      rows.push({ key: `s${i}_${j}`, left: { text: left[i], number: leftNumber++, kind: 'same' }, right: { text: right[j], number: rightNumber++, kind: 'same' } });
      i += 1; j += 1;
    } else if (j < right.length && (i >= left.length || matrix[i][j + 1] >= matrix[i + 1][j])) {
      rows.push({ key: `a${i}_${j}`, right: { text: right[j], number: rightNumber++, kind: 'added' } });
      j += 1;
    } else if (i < left.length) {
      rows.push({ key: `r${i}_${j}`, left: { text: left[i], number: leftNumber++, kind: 'removed' } });
      i += 1;
    }
  }
  if (a.length > max) rows.push({ key: 'left-cap', left: { text: `… ещё ${a.length - max} строк`, number: max + 1, kind: 'removed' } });
  if (b.length > max) rows.push({ key: 'right-cap', right: { text: `… ещё ${b.length - max} строк`, number: max + 1, kind: 'added' } });
  return rows;
}

const SECTION_LABEL: Record<SectionKey, string> = { declare: 'Declare', setup: 'Setup', loop: 'Loop', functions: 'Functions' };

export default function CodeMap({ project, diagnostics }: { project: BlockProject; diagnostics: Diagnostic[] }) {
  const [section, setSection] = useState<SectionKey>('loop');
  const [query, setQuery] = useState('');
  const [thirdView, setThirdView] = useState<'verification' | 'actual'>('verification');
  const [actualName, setActualName] = useState('');
  const [actualSketch, setActualSketch] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const prepared = useMemo(() => getPreparedCode(project), [project]);
  const declarationPreview = useMemo(() => generateDeclarationPreview(project), [project]);
  const verification = useMemo(() => generateVerificationSketch(project), [project]);
  const blockCode = section === 'declare' ? declarationPreview : prepared[section];
  const sourceCode = project.sections[section];
  const rows = useMemo(() => diffLines(sourceCode, blockCode), [sourceCode, blockCode]);
  const filteredRows = useMemo(() => query.trim()
    ? rows.filter((row) => `${row.left?.text ?? ''}\n${row.right?.text ?? ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
    : rows, [query, rows]);
  const additions = rows.filter((row) => row.right?.kind === 'added').length;
  const removals = rows.filter((row) => row.left?.kind === 'removed').length;
  const errors = diagnostics.filter((item) => item.level === 'error').length;

  const transformations = useMemo(() => {
    const parameters = project.ports.filter((port) => port.enabled && port.role === 'parameter');
    const removedDeclarations = project.ports.filter((port) => port.enabled && port.declarationId && port.role !== 'variable').length;
    const anchors = (declarationPreview.match(/__ubi_(?:type|preprocessor)_anchor_/g) ?? []).length;
    return [
      { active: project.settings.enableInput, label: 'Обертка if (En)', detail: 'Loop выполняется по разрешению входа' },
      { active: project.settings.isolateLoop, label: 'Области { … }', detail: 'Setup/Loop изолированы для экземпляров' },
      { active: project.settings.parameterSnapshots && parameters.length > 0, label: 'Снимки параметров', detail: `${parameters.length} параметров доступно для преобразования` },
      { active: removedDeclarations > 0, label: 'Исключение исходных объявлений', detail: `${removedDeclarations} объявлений создаются FLProg или параметрами` },
      { active: anchors > 0, label: 'Типы и директивы', detail: `${anchors} anchors защищают текст от суффиксов экземпляров` },
      { active: true, label: 'Функции', detail: `${extractFunctions(project.sections.functions).length} функций перенесено без include в сигнатурах` },
    ];
  }, [declarationPreview, project]);

  const openActual = async (file: File) => {
    setActualSketch(await file.text());
    setActualName(file.name);
    setThirdView('actual');
  };

  return (
    <div className="code-map page-enter">
      <div className="code-map__summary">
        <div><GitCompareArrows size={19} /><span><strong>Карта преобразования</strong><small>Исходник → C++ модель блока до суффиксов FLProg</small></span></div>
        <span className="diff-count diff-count--added">+{additions}</span>
        <span className="diff-count diff-count--removed">−{removals}</span>
        <span className={errors ? 'diff-count diff-count--removed' : 'diff-count diff-count--added'}>{errors ? `${errors} ошибок` : 'Без ошибок'}</span>
      </div>
      <div className="code-map__controls">
        <div className="section-tabs section-tabs--compact">
          {(Object.keys(SECTION_LABEL) as SectionKey[]).map((key) => <button className={section === key ? 'is-active' : ''} key={key} onClick={() => setSection(key)}>{SECTION_LABEL[key]}</button>)}
        </div>
        <label className="code-map__search"><Search size={14} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Найти идентификатор или строку" /></label>
      </div>

      <div className="code-map__transformations">
        {transformations.map((item) => <div className={item.active ? 'is-active' : ''} key={item.label}>{item.active ? <Check size={12} /> : <X size={12} />}<span><strong>{item.label}</strong><small>{item.detail}</small></span></div>)}
      </div>

      <div className="code-map__headers"><div><Braces size={14} /><strong>Исходная секция · {SECTION_LABEL[section]}</strong></div><div><ArrowDownUp size={14} /><strong>Модель кода в .ubi</strong><span>суффиксы экземпляров добавит FLProg</span></div></div>
      <div className="code-map__diff" role="table" aria-label="Сравнение исходного и преобразованного кода">
        {filteredRows.map((row) => <div className="code-map__diff-row" key={row.key} role="row">
          <div className={`diff-line ${row.left ? `diff-line--${row.left.kind}` : 'diff-line--empty'}`}><span>{row.left?.number ?? ''}</span><code>{row.left?.text || ' '}</code></div>
          <div className={`diff-line ${row.right ? `diff-line--${row.right.kind}` : 'diff-line--empty'}`}><span>{row.right?.number ?? ''}</span><code>{row.right?.text || ' '}</code></div>
        </div>)}
        {!filteredRows.length && <div className="code-map__empty">Совпадений по запросу не найдено.</div>}
      </div>

      <div className="code-map__actual">
        <div className="code-map__actual-tabs">
          <button className={thirdView === 'verification' ? 'is-active' : ''} onClick={() => setThirdView('verification')}><ShieldCheck size={14} /> Проверочный .ino</button>
          <button className={thirdView === 'actual' ? 'is-active' : ''} onClick={() => setThirdView('actual')}><FileInput size={14} /> Итоговый .ino из FLProg</button>
          <button className="button button--ghost button--small" onClick={() => fileRef.current?.click()}><FileInput size={14} /> Открыть итоговый файл</button>
        </div>
        <div className="code-map__actual-meta">{thirdView === 'verification'
          ? 'Параметры заменены значениями по умолчанию. Это модель для Arduino IDE, а не результат компилятора FLProg.'
          : actualName || 'Откройте .ino, созданный FLProg, чтобы сравнить его с моделью блока.'}</div>
        <pre>{thirdView === 'verification' ? verification : actualSketch || '// Здесь появится содержимое итогового .ino из FLProg.'}</pre>
      </div>
      <input ref={fileRef} type="file" accept=".ino,.txt" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void openActual(file); event.target.value = ''; }} />
    </div>
  );
}
