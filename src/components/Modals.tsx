import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRight, BookOpen, Check, FilePlus2, Library, X } from 'lucide-react';
import { SKETCH_EXAMPLES, type SketchExample } from '../lib/examples';

export function Modal({ title, subtitle, onClose, children, wide = false }: { title: string; subtitle?: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    document.body.classList.add('modal-open');
    return () => { document.removeEventListener('keydown', handler); document.body.classList.remove('modal-open'); };
  }, [onClose]);
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
      <button className="modal__backdrop" onClick={onClose} aria-label="Закрыть" />
      <div className={wide ? 'modal__window modal__window--wide' : 'modal__window'}>
        <div className="modal__header"><div><span className="eyebrow">UBI FORGE</span><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button className="icon-button" onClick={onClose} aria-label="Закрыть окно"><X size={20} /></button></div>
        <div className="modal__body">{children}</div>
      </div>
    </div>
  );
}

export function ExamplesModal({ onClose, onLoad, onNew, currentId }: { onClose: () => void; onLoad: (example: SketchExample) => void; onNew: () => void; currentId?: string }) {
  return (
    <Modal title="Примеры для конвертации" subtitle="Каждый пример содержит реальные секции, маркеры ролей и неблокирующую логику." onClose={onClose} wide>
      <div className="examples-grid">
        {SKETCH_EXAMPLES.map((example, index) => (
          <article className="example-card" key={example.id}>
            <div className="example-card__top"><span className="example-card__number">0{index + 1}</span><span className="example-card__file">{example.fileName}</span>{currentId === example.id && <span className="example-card__current"><Check size={12} /> Открыт</span>}</div>
            <h3>{example.title}</h3><span className="example-card__subtitle">{example.subtitle}</span><p>{example.description}</p>
            <div className="example-card__tags">{example.tags.map((tag) => <span key={tag}>{tag}</span>)}</div>
            <button className="button button--secondary" onClick={() => onLoad(example)}>Загрузить в редактор <ArrowRight size={15} /></button>
          </article>
        ))}
      </div>
      <div className="examples-new"><div><FilePlus2 size={22} /><span><strong>Нужен чистый лист?</strong><small>Базовый шаблон с setup(), loop() и подсказками по маркерам.</small></span></div><button className="button button--ghost" onClick={onNew}>Новый проект</button></div>
    </Modal>
  );
}

const HELP_SECTIONS = [
  { id: 'markers', label: 'Маркеры и типы' },
  { id: 'workflow', label: 'Как работает конвертер' },
  { id: 'limits', label: 'Ограничения FLProg' },
] as const;

export function HelpModal({ onClose }: { onClose: () => void }) {
  const [section, setSection] = useState<(typeof HELP_SECTIONS)[number]['id']>('markers');
  return (
    <Modal title="Руководство по .ino → .ubi" subtitle="Формат Code Basic для FLProg 9.7.1" onClose={onClose} wide>
      <div className="help-layout">
        <nav className="help-nav">{HELP_SECTIONS.map((item) => <button key={item.id} className={section === item.id ? 'is-active' : ''} onClick={() => setSection(item.id)}>{item.label}</button>)}<a href="https://flprog.ru" target="_blank" rel="noreferrer"><BookOpen size={14} /> Сайт FLProg</a></nav>
        <div className="help-content">
          {section === 'markers' && <>
            <h3>1. Разметьте глобальные переменные</h3><p>Маркер пишется в комментарии той же строки. Текст после него становится описанием элемента в .ubi.</p>
            <pre>{`bool command = false;       // in: Команда запуска\nfloat temperature = 0;      // out: Температура, °C\nunsigned long period = 100; // par: Период опроса, мс\nfloat previous = 0;         // внутренняя переменная\n#define BUFFER_SIZE 16      // par: Размер буфера`}</pre>
            <div className="help-table"><div><code>// in</code><span>Вход слева; FLProg сам объявляет переменную.</span></div><div><code>// out</code><span>Выход справа; исходное объявление исключается.</span></div><div><code>// par</code><span>Настройка экземпляра с исходным значением по умолчанию.</span></div><div><code>без маркера</code><span>Внутренняя переменная или сложное глобальное объявление.</span></div></div>
            <h3>2. Поддерживаемые типы интерфейса</h3><p><code>bool</code>, <code>int</code>, <code>long</code>, <code>unsigned long</code>, <code>float</code>, <code>double</code>, <code>byte</code>, <code>char</code>, <code>String</code>, а также целочисленные <code>uint8_t…uint32_t</code>. Объекты, массивы, указатели и структуры сохраняются в Declare, но не становятся контактами.</p>
            <h3>3. Разберите и настройте</h3><p>Нажмите «Разобрать скетч». На вкладке «Интерфейс» можно изменить роли, порядок контактов и имена. Переименование затрагивает только идентификаторы C++ — текст строк и комментариев остаётся нетронутым.</p>
          </>}
          {section === 'workflow' && <>
            <h3>Локальная обработка</h3><p>Исходный код не отправляется на сервер. Парсер маскирует строки и комментарии, находит функции по вложенности скобок и распределяет код по четырём секциям FLProg.</p>
            <div className="help-flow"><span>INO</span><i>→</i><span>AST-подобная структура</span><i>→</i><span>Контакты + секции</span><i>→</i><span>SIXX XML</span><i>→</i><span>UTF-16LE .ubi</span></div>
            <h3>Зачем нужны снимки параметров</h3><p>Code Basic подставляет значения параметров текстом. Выражение <code>String(name).c_str()</code> безопаснее, чем вызов <code>.c_str()</code> непосредственно у строкового литерала. Для чисел создаётся <code>const &lt;тип&gt;</code>, поэтому суффиксы и повторные вычисления не меняют тип выражения.</p>
            <h3>Зачем изолировать Loop</h3><p>Код экземпляра вставляется непосредственно в общий <code>loop()</code>. Дополнительные фигурные скобки создают область видимости и предотвращают повторное объявление локальных переменных при использовании нескольких экземпляров.</p>
            <h3>Сохранение</h3><p>Черновик автоматически сохраняется в localStorage браузера. Файл проекта .json содержит исходник, роли, настройки и редактируемые секции. Его можно открыть на другом компьютере через кнопку «Открыть».</p>
          </>}
          {section === 'limits' && <>
            <div className="help-warning"><Library size={20} /><p><strong>Статическая проверка не является компиляцией.</strong> Файл проверяется как XML и как набор SIXX-ссылок. Окончательную проверку выполняет импорт и компиляция проекта в установленной FLProg 9.7.1.</p></div>
            <h3>Типичные ограничения Code Basic</h3><ul><li>Замените <code>typedef struct {'{ … }'} Name;</code> на <code>struct Name {'{ … }'};</code>.</li><li>Не используйте <code>extern</code> в Declare.</li><li>Библиотеки из <code>#include</code> должны быть установлены отдельно — генератор не выдумывает их исходники.</li><li><code>return</code> в Loop завершает общий loop() проекта, а не только блок.</li><li>Условная компиляция, шаблоны и перегруженные функции требуют ручной проверки итогового скетча.</li></ul>
            <h3>Кодировка файла</h3><p>.ubi сохраняется как SIXX XML в UTF-16 Little Endian с BOM, как файлы современных версий FLProg. Просмотр в редакторе возможен, но сохранение в другой кодировке может нарушить импорт.</p>
            <h3>Что проверить на контроллере</h3><p>Корректность номеров GPIO, активный уровень реле, переполнение millis()/micros(), диапазоны датчиков и отсутствие длительных блокировок. Эти свойства невозможно подтвердить только разбором текста.</p>
          </>}
        </div>
      </div>
    </Modal>
  );
}
