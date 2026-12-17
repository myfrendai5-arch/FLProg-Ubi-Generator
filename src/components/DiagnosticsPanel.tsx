import { useState } from 'react';
import { AlertCircle, AlertTriangle, ChevronRight, Info, ShieldCheck } from 'lucide-react';
import type { Diagnostic, DiagnosticLevel, SectionKey } from '../types';

interface DiagnosticsPanelProps {
  diagnostics: Diagnostic[];
  onNavigate?: (diagnostic: Diagnostic) => void;
  compact?: boolean;
}

const LEVEL_LABEL: Record<DiagnosticLevel, string> = { error: 'Ошибки', warning: 'Предупреждения', info: 'Сведения' };

export default function DiagnosticsPanel({ diagnostics, onNavigate, compact = false }: DiagnosticsPanelProps) {
  const [filter, setFilter] = useState<'all' | DiagnosticLevel>('all');
  const errors = diagnostics.filter((item) => item.level === 'error').length;
  const warnings = diagnostics.filter((item) => item.level === 'warning').length;
  const infos = diagnostics.filter((item) => item.level === 'info').length;
  const visible = diagnostics.filter((item) => filter === 'all' || item.level === filter);

  return (
    <section className={`diagnostics ${compact ? 'diagnostics--compact' : ''}`}>
      <div className="diagnostics__summary">
        <div><ShieldCheck size={18} /><span>Статическая проверка</span></div>
        <span className={errors ? 'count count--error' : 'count count--ok'}>{errors}</span>
        <span className={warnings ? 'count count--warning' : 'count'}>{warnings}</span>
        <span className="count count--info">{infos}</span>
      </div>
      <div className="diagnostics__filters">
        <button className={filter === 'all' ? 'is-active' : ''} onClick={() => setFilter('all')}>Все <span>{diagnostics.length}</span></button>
        {(['error', 'warning', 'info'] as DiagnosticLevel[]).map((level) => (
          <button key={level} className={filter === level ? 'is-active' : ''} onClick={() => setFilter(level)}>{LEVEL_LABEL[level]} <span>{diagnostics.filter((item) => item.level === level).length}</span></button>
        ))}
      </div>
      <div className="diagnostics__list">
        {visible.map((item) => (
          <button
            className={`diagnostic diagnostic--${item.level}`}
            key={item.id}
            onClick={() => onNavigate?.(item)}
            disabled={!onNavigate || (!item.section && !item.portId)}
            title={item.section ? `Перейти: ${item.section}` : undefined}
          >
            <span className="diagnostic__icon">{item.level === 'error' ? <AlertCircle size={16} /> : item.level === 'warning' ? <AlertTriangle size={16} /> : <Info size={16} />}</span>
            <span className="diagnostic__content"><strong>{item.title}</strong><span>{item.detail}</span><small>{item.section && `Секция: ${item.section}`}{item.line && ` · строка ${item.line}`}</small></span>
            {onNavigate && (item.section || item.portId) && <ChevronRight size={14} className="diagnostic__arrow" />}
          </button>
        ))}
        {!visible.length && <div className="diagnostics__empty"><ShieldCheck size={24} /><span>В этой категории замечаний нет</span></div>}
      </div>
    </section>
  );
}

export function diagnosticsForSection(diagnostics: Diagnostic[], section?: SectionKey): Diagnostic[] {
  return section ? diagnostics.filter((item) => !item.section || item.section === section) : diagnostics;
}
