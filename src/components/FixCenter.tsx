import { useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronRight,
  Clipboard,
  Code2,
  FileWarning,
  Info,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type { BlockProject, SectionKey } from '../types';
import { buildFixPatch, detectFixes, patchErrorCount, type FixDescriptor, type ProjectPatch } from '../lib/fixEngine';
import { generateUbi } from '../lib/ubiGenerator';
import FixDiff from './FixDiff';

interface FixCenterProps {
  project: BlockProject;
  sourceDraft: string;
  sourceDirty: boolean;
  onApply: (patch: ProjectPatch, fix: FixDescriptor) => void;
  onOpenSection: (section?: SectionKey) => void;
}

export default function FixCenter({ project, sourceDraft, sourceDirty, onApply, onOpenSection }: FixCenterProps) {
  const fixes = useMemo(() => detectFixes(project, sourceDraft), [project, sourceDraft]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'automatic' | 'guidance'>('all');
  const [copied, setCopied] = useState(false);
  const selected = fixes.find((fix) => fix.id === selectedId) ?? fixes.find((fix) => fix.automatic) ?? fixes[0] ?? null;
  const patch = useMemo(() => selected?.automatic ? buildFixPatch(project, sourceDraft, selected) : null, [project, selected, sourceDraft]);
  const beforeErrors = useMemo(() => generateUbi(project).diagnostics.filter((item) => item.level === 'error').length, [project]);
  const afterErrors = patch ? patchErrorCount(patch) : beforeErrors;
  const automaticCount = fixes.filter((fix) => fix.automatic).length;
  const guidanceCount = fixes.length - automaticCount;
  const visible = fixes.filter((fix) => filter === 'all' || (filter === 'automatic' ? fix.automatic : !fix.automatic));

  const copyGuidance = async () => {
    if (!selected) return;
    await navigator.clipboard.writeText(`${selected.title}\n${selected.reason}\n${selected.guidance ?? selected.summary}`);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="fix-center page-enter">
      <div className="fix-center__summary">
        <div className="fix-center__summary-icon"><Wrench size={23} /></div>
        <div><span className="eyebrow">МАСТЕР ИСПРАВЛЕНИЙ · 1.4</span><h2>{fixes.length ? `${automaticCount} автоматических · ${guidanceCount} рекомендаций` : 'Проблем не обнаружено'}</h2><p>Изменения создаются только после предварительного просмотра. Перед применением сохраняется точка отката.</p></div>
        <div className={beforeErrors ? 'fix-error-count has-errors' : 'fix-error-count'}><strong>{beforeErrors}</strong><span>ошибок сейчас</span></div>
      </div>

      {!fixes.length && <div className="fix-center__clean"><CheckCircle2 size={30} /><h3>Подходящих исправлений не найдено</h3><p>Мастер не обнаружил typedef, конфликтов параметров или настроек, которые можно улучшить автоматически. Это не заменяет компиляцию.</p><button className="button button--secondary" onClick={() => onOpenSection('loop')}>Открыть код <ChevronRight size={15} /></button></div>}

      {fixes.length > 0 && <div className="fix-center__layout">
        <aside className="fix-list">
          <div className="filter-tabs"><button className={filter === 'all' ? 'is-active' : ''} onClick={() => setFilter('all')}>Все <span>{fixes.length}</span></button><button className={filter === 'automatic' ? 'is-active' : ''} onClick={() => setFilter('automatic')}>Авто <span>{automaticCount}</span></button><button className={filter === 'guidance' ? 'is-active' : ''} onClick={() => setFilter('guidance')}>Вручную <span>{guidanceCount}</span></button></div>
          <div className="fix-list__items">{visible.map((fix) => <button className={selected?.id === fix.id ? 'fix-list__item is-selected' : 'fix-list__item'} key={fix.id} onClick={() => setSelectedId(fix.id)}>
            <span className={fix.automatic ? 'fix-list__icon is-auto' : 'fix-list__icon'}>{fix.automatic ? <Wrench size={15} /> : <BookOpen size={15} />}</span>
            <span><strong>{fix.title}</strong><small>{fix.summary}</small><em>{fix.section ?? 'Проект'} · {fix.automatic ? 'с предпросмотром' : 'рекомендация'}</em></span><ChevronRight size={14} />
          </button>)}</div>
        </aside>

        <section className="fix-detail">
          {selected && <>
            <div className="fix-detail__header"><div><span className="eyebrow">{selected.automatic ? 'БЕЗОПАСНОЕ ИСПРАВЛЕНИЕ' : 'РУЧНАЯ ДОРАБОТКА'}</span><h3>{selected.title}</h3></div><button className="icon-button" title="Копировать рекомендацию" onClick={copyGuidance}>{copied ? <Check size={15} /> : <Clipboard size={15} />}</button></div>
            <p className="fix-detail__summary">{selected.summary}</p>
            <div className="fix-detail__reason"><Info size={15} /><span>{selected.reason}</span></div>
            {selected.guidance && <div className="fix-detail__guidance"><BookOpen size={15} /><div><strong>Что сделать</strong><p>{selected.guidance}</p></div></div>}
            {selected.section && <button className="text-button" onClick={() => onOpenSection(selected.section)}><Code2 size={14} /> Открыть секцию {selected.section} <ChevronRight size={13} /></button>}

            {selected.automatic && patch && <>
              <div className="fix-detail__outcome">
                <div><span>До</span><strong className={beforeErrors ? 'text-error' : 'text-mint'}>{beforeErrors} ошибок</strong></div><ChevronRight size={16} /><div><span>После</span><strong className={afterErrors ? 'text-amber' : 'text-mint'}>{afterErrors} ошибок</strong></div>
                <span className="fix-detail__changes">{patch.changes.length} изменённых фрагментов</span>
              </div>
              {patch.changes.length > 0 ? <div className="fix-detail__diffs">{patch.changes.map((change, index) => <article key={`${change.label}_${index}`}><h4><Code2 size={13} />{change.label}</h4><FixDiff before={change.before} after={change.after} /></article>)}</div> : <div className="fix-detail__no-diff"><ShieldCheck size={18} /><span>Текстовые секции не изменятся; изменится только настройка генерации.</span></div>}
              <div className="fix-detail__apply"><div><ShieldCheck size={16} /><span>Перед применением будет создан снимок «До исправления».</span></div><button className="button button--primary" onClick={() => onApply(patch, selected)} disabled={sourceDirty} title={sourceDirty ? 'Сначала повторно разберите изменённый исходник' : undefined}><Wrench size={16} /> {sourceDirty ? 'Сначала разберите скетч' : 'Применить исправление'}</button></div>
            </>}
            {!selected.automatic && <div className="fix-detail__manual"><FileWarning size={18} /><span>Автоматическая кнопка отсутствует намеренно: это действие требует понимания логики скетча или настроек библиотеки.</span></div>}
          </>}
        </section>
      </div>}
      {beforeErrors > 0 && <div className="fix-center__footnote"><AlertCircle size={13} /><span>Количество ошибок после вычисляется новым запуском диагностики и SIXX‑генератора. Это не сообщение об успешной компиляции Arduino.</span></div>}
    </div>
  );
}
