import type { BlockProject } from '../types';

export default function ProjectSettings({ project, onChange, compact = false }: { project: BlockProject; onChange: (project: BlockProject) => void; compact?: boolean }) {
  const update = <K extends keyof BlockProject>(key: K, value: BlockProject[K]) => onChange({ ...project, [key]: value, updatedAt: Date.now() });
  return (
    <div className={`project-settings ${compact ? 'project-settings--compact' : ''}`}>
      <div className="settings-grid">
        <label className="field"><span>Имя блока / файла</span><input value={project.name} onChange={(event) => update('name', event.target.value)} spellCheck={false} /><small>Латиница и _ упрощают совместимость</small></label>
        <label className="field"><span>Название в библиотеке</span><input value={project.label} onChange={(event) => update('label', event.target.value)} placeholder="Например: Фильтр аналогового сигнала" /></label>
        <label className="field"><span>Версия</span><input value={project.version} onChange={(event) => update('version', event.target.value)} placeholder="1.0.0" /></label>
        <label className="field"><span>Автор</span><input value={project.author} onChange={(event) => update('author', event.target.value)} placeholder="Необязательно" /></label>
        <label className="field settings-grid__wide"><span>Категория проекта</span><input value={project.category} onChange={(event) => update('category', event.target.value)} placeholder="Мои блоки" /><small>Сохраняется в JSON; не изменяет дерево библиотеки FLProg</small></label>
        <label className="field settings-grid__wide"><span>Описание блока</span><textarea rows={compact ? 4 : 6} value={project.description} onChange={(event) => update('description', event.target.value)} placeholder="Назначение, подключение, ограничения и необходимые библиотеки…" /><small>Попадёт на вкладку «Описание» в редакторе FLProg</small></label>
      </div>
      <div className="settings-options">
        <label className="toggle-row"><span><strong>Несколько экземпляров</strong><small>Разрешить повторное использование; иначе notCanManyUse = True</small></span><input type="checkbox" checked={project.settings.allowMultipleInstances} onChange={(event) => onChange({ ...project, settings: { ...project.settings, allowMultipleInstances: event.target.checked }, updatedAt: Date.now() })} /><i /></label>
        <label className="toggle-row"><span><strong>Вход разрешения En</strong><small>Код Loop выполняется только при En = true</small></span><input type="checkbox" checked={project.settings.enableInput} onChange={(event) => onChange({ ...project, settings: { ...project.settings, enableInput: event.target.checked }, updatedAt: Date.now() })} /><i /></label>
        <label className="toggle-row"><span><strong>Изолировать локальные переменные</strong><small>Setup и Loop помещаются в {'{ … }'}, чтобы экземпляры не конфликтовали</small></span><input type="checkbox" checked={project.settings.isolateLoop} onChange={(event) => onChange({ ...project, settings: { ...project.settings, isolateLoop: event.target.checked }, updatedAt: Date.now() })} /><i /></label>
        <label className="toggle-row"><span><strong>Снимки параметров (опционально)</strong><small>Включайте только для сложных String/числовых выражений; по умолчанию код остаётся родным для FLProg</small></span><input type="checkbox" checked={project.settings.parameterSnapshots} onChange={(event) => onChange({ ...project, settings: { ...project.settings, parameterSnapshots: event.target.checked }, updatedAt: Date.now() })} /><i /></label>
      </div>
    </div>
  );
}
