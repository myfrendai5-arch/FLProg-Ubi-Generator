import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Braces,
  Eye,
  EyeOff,
  Hash,
  Plus,
  Trash2,
} from 'lucide-react';
import type { BlockPort, BlockProject, PortRole } from '../types';
import { makeId, SUPPORTED_TYPES } from '../lib/arduinoParser';

export const ROLE_LABEL: Record<PortRole, string> = {
  input: 'Вход',
  output: 'Выход',
  parameter: 'Параметр',
  variable: 'Внутренняя',
};

const ROLE_HINT: Record<PortRole, string> = {
  input: 'FLProg объявит переменную и создаст контакт слева. Исходное глобальное объявление будет исключено, чтобы избежать дублирования.',
  output: 'FLProg создаст контакт справа. Присваивания этой переменной в Loop и Functions станут доступны другим блокам.',
  parameter: 'Значение настраивается в свойствах экземпляра. В код подставляется идентификатор параметра; объявление из скетча исключается.',
  variable: 'Внутреннее состояние блока. Объявление остаётся в Declare, контакт в редакторе FLProg не создаётся.',
};

interface InterfaceEditorProps {
  project: BlockProject;
  onChange: (project: BlockProject) => void;
  onRename: (portId: string, name: string) => void;
  focusPortId?: string | null;
}

export default function InterfaceEditor({ project, onChange, onRename, focusPortId }: InterfaceEditorProps) {
  const [selectedId, setSelectedId] = useState<string | null>(project.ports[0]?.id ?? null);
  const [filter, setFilter] = useState<'all' | PortRole>('all');
  const [newRole, setNewRole] = useState<PortRole>('input');
  const [nameDraft, setNameDraft] = useState('');
  const [nameError, setNameError] = useState('');
  const selected = project.ports.find((port) => port.id === selectedId) ?? null;
  const filtered = useMemo(() => project.ports.filter((port) => filter === 'all' || port.role === filter), [filter, project.ports]);

  useEffect(() => {
    if (focusPortId && project.ports.some((port) => port.id === focusPortId)) setSelectedId(focusPortId);
  }, [focusPortId]);

  useEffect(() => {
    setNameDraft(selected?.name ?? '');
    setNameError('');
  }, [selected?.id, selected?.name]);

  const updatePort = (id: string, patch: Partial<BlockPort>) => {
    onChange({
      ...project,
      ports: project.ports.map((port) => {
        if (port.id !== id) return port;
        const next = { ...port, ...patch };
        if (patch.type && port.declarationType) {
          const qualifier = port.declarationType.startsWith('const ') ? 'const ' : '';
          next.declarationType = `${qualifier}${patch.type}`;
        }
        return next;
      }),
      updatedAt: Date.now(),
    });
  };

  const addPort = () => {
    const base = newRole === 'input' ? 'Input' : newRole === 'output' ? 'Output' : newRole === 'parameter' ? 'Setting' : 'State';
    let index = 1;
    let name = base;
    while (project.ports.some((port) => port.name === name)) { index += 1; name = `${base}${index}`; }
    const id = makeId('port');
    const port: BlockPort = {
      id,
      name,
      label: name,
      type: newRole === 'input' && !project.ports.some((item) => item.role === 'input') ? 'bool' : 'int',
      role: newRole,
      defaultValue: newRole === 'parameter' ? '0' : '',
      comment: '',
      enabled: true,
      source: 'manual',
      position: Math.max(0, ...project.ports.map((item) => item.position)) + 1,
    };
    onChange({ ...project, ports: [...project.ports, port], updatedAt: Date.now() });
    setSelectedId(id);
    setFilter('all');
  };

  const removeOrDisable = (port: BlockPort) => {
    if (port.source === 'manual') {
      onChange({ ...project, ports: project.ports.filter((item) => item.id !== port.id), updatedAt: Date.now() });
      setSelectedId(null);
    } else {
      updatePort(port.id, { enabled: !port.enabled });
    }
  };

  const move = (port: BlockPort, direction: -1 | 1) => {
    const siblings = project.ports.filter((item) => item.role === port.role).sort((a, b) => a.position - b.position);
    const index = siblings.findIndex((item) => item.id === port.id);
    const other = siblings[index + direction];
    if (!other) return;
    onChange({
      ...project,
      ports: project.ports.map((item) => {
        if (item.id === port.id) return { ...item, position: other.position };
        if (item.id === other.id) return { ...item, position: port.position };
        return item;
      }),
      updatedAt: Date.now(),
    });
  };

  const commitName = () => {
    if (!selected || nameDraft === selected.name) return;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(nameDraft)) {
      setNameError('Латиница, цифры и _, первый символ — буква или _');
      return;
    }
    if (project.ports.some((port) => port.id !== selected.id && port.enabled && port.name === nameDraft) || (nameDraft === 'En' && project.settings.enableInput)) {
      setNameError('Это имя уже занято или зарезервировано');
      return;
    }
    onRename(selected.id, nameDraft);
    setNameError('');
  };

  return (
    <div className="interface-editor">
      <div className="interface-editor__list">
        <div className="panel-heading">
          <div><span className="eyebrow">СТРУКТУРА БЛОКА</span><h3>Контакты и состояние</h3></div>
          <div className="add-port-control">
            <select value={newRole} onChange={(event) => setNewRole(event.target.value as PortRole)} aria-label="Тип нового элемента">
              {(Object.keys(ROLE_LABEL) as PortRole[]).map((role) => <option value={role} key={role}>{ROLE_LABEL[role]}</option>)}
            </select>
            <button className="button button--primary button--small" onClick={addPort}><Plus size={15} /> Добавить</button>
          </div>
        </div>
        <div className="filter-tabs" role="tablist" aria-label="Фильтр элементов">
          {(['all', 'input', 'output', 'parameter', 'variable'] as const).map((role) => (
            <button key={role} className={filter === role ? 'is-active' : ''} onClick={() => setFilter(role)}>
              {role === 'all' ? 'Все' : ROLE_LABEL[role]}
              <span>{role === 'all' ? project.ports.length : project.ports.filter((port) => port.role === role).length}</span>
            </button>
          ))}
        </div>
        <div className="ports-table" role="table" aria-label="Элементы блока">
          <div className="ports-table__head" role="row">
            <span>Имя в C++</span><span>Тип</span><span>Роль</span><span>Источник</span><span aria-label="Действия" />
          </div>
          {filtered.sort((a, b) => a.position - b.position).map((port) => (
            <div
              className={`ports-table__row ${selectedId === port.id ? 'is-selected' : ''} ${!port.enabled ? 'is-disabled' : ''}`}
              key={port.id}
              onClick={() => setSelectedId(port.id)}
              role="row"
              tabIndex={0}
              onKeyDown={(event) => { if (event.key === 'Enter') setSelectedId(port.id); }}
            >
              <span className="port-name"><i className={`role-marker role-marker--${port.role}`} /><code>{port.name}</code></span>
              <span><select value={port.type} onClick={(event) => event.stopPropagation()} onChange={(event) => updatePort(port.id, { type: event.target.value })} aria-label={`Тип ${port.name}`}>
                {SUPPORTED_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                {!SUPPORTED_TYPES.includes(port.type as (typeof SUPPORTED_TYPES)[number]) && <option value={port.type}>{port.type}</option>}
              </select></span>
              <span><select value={port.role} onClick={(event) => event.stopPropagation()} onChange={(event) => updatePort(port.id, { role: event.target.value as PortRole })} aria-label={`Роль ${port.name}`}>
                {(Object.keys(ROLE_LABEL) as PortRole[]).filter((role) => port.source !== 'define' || role === 'variable' || role === 'parameter').map((role) => <option key={role} value={role}>{ROLE_LABEL[role]}</option>)}
              </select></span>
              <span className="source-cell">{port.source === 'define' ? <><Hash size={13} /> define</> : port.source === 'manual' ? <><Plus size={13} /> вручную</> : <><Braces size={13} /> скетч</>}</span>
              <span className="row-actions" onClick={(event) => event.stopPropagation()}>
                <button className="icon-button" onClick={() => move(port, -1)} title="Переместить выше"><ArrowUp size={14} /></button>
                <button className="icon-button" onClick={() => move(port, 1)} title="Переместить ниже"><ArrowDown size={14} /></button>
                <button className="icon-button" onClick={() => removeOrDisable(port)} title={port.source === 'manual' ? 'Удалить' : port.enabled ? 'Отключить' : 'Включить'}>
                  {port.source === 'manual' ? <Trash2 size={14} /> : port.enabled ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </span>
            </div>
          ))}
          {!filtered.length && <div className="empty-table">В этой категории пока нет элементов. Выберите роль выше и нажмите «Добавить».</div>}
        </div>
      </div>

      <aside className={`port-inspector ${selected ? '' : 'is-empty'}`}>
        {selected ? (
          <>
            <div className="panel-heading"><div><span className="eyebrow">СВОЙСТВА</span><h3>{selected.name}</h3></div><span className={`role-badge role-badge--${selected.role}`}>{ROLE_LABEL[selected.role]}</span></div>
            <div className="form-stack">
              <label className="field"><span>Идентификатор в коде</span><input
                value={nameDraft}
                onChange={(event) => { setNameDraft(event.target.value); setNameError(''); }}
                onBlur={commitName}
                onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commitName(); } }}
                className={nameError ? 'has-error' : ''}
                spellCheck={false}
              /><small>Будет переименован лексически во всех секциях, но не внутри строк и комментариев.</small>{nameError && <em className="field-error">{nameError}</em>}</label>
              <label className="field"><span>Тип данных</span><select value={selected.type} onChange={(event) => updatePort(selected.id, { type: event.target.value })}>{SUPPORTED_TYPES.map((type) => <option key={type}>{type}</option>)}</select></label>
              <label className="field"><span>Роль в FLProg</span><select value={selected.role} onChange={(event) => updatePort(selected.id, { role: event.target.value as PortRole })}>{(Object.keys(ROLE_LABEL) as PortRole[]).filter((role) => selected.source !== 'define' || role === 'variable' || role === 'parameter').map((role) => <option key={role} value={role}>{ROLE_LABEL[role]}</option>)}</select></label>
              {(selected.role === 'parameter' || selected.role === 'variable') && <label className="field"><span>{selected.source === 'define' ? 'Значение макроса' : 'Значение по умолчанию'}</span><input value={selected.defaultValue} onChange={(event) => updatePort(selected.id, { defaultValue: event.target.value })} placeholder={selected.type === 'String' ? '"text"' : '0'} spellCheck={false} /></label>}
              <label className="field"><span>Описание</span><textarea rows={4} value={selected.comment} onChange={(event) => updatePort(selected.id, { comment: event.target.value, label: event.target.value || selected.name })} placeholder="Например: период опроса датчика, мс" /></label>
              <div className={`role-explanation role-explanation--${selected.role}`}><strong>{ROLE_LABEL[selected.role]}</strong><p>{ROLE_HINT[selected.role]}</p></div>
              {selected.source !== 'manual' && <label className="toggle-row"><span><strong>Элемент включён</strong><small>Отключённый элемент останется обычным объявлением C++</small></span><input type="checkbox" checked={selected.enabled} onChange={(event) => updatePort(selected.id, { enabled: event.target.checked })} /><i /></label>}
            </div>
          </>
        ) : (
          <div className="empty-inspector"><Braces size={28} /><h3>Выберите элемент</h3><p>Здесь можно изменить идентификатор, тип, роль и описание.</p></div>
        )}
      </aside>
    </div>
  );
}
