import { useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Search,
  WrapText,
  X,
} from 'lucide-react';

interface CodeEditorProps {
  value: string;
  onChange?: (value: string) => void;
  onSave?: () => void;
  readOnly?: boolean;
  minHeight?: number;
  maxHeight?: number;
  label: string;
  placeholder?: string;
  showToolbar?: boolean;
}

export default function CodeEditor({
  value,
  onChange,
  onSave,
  readOnly = false,
  minHeight = 480,
  maxHeight,
  label,
  placeholder,
  showToolbar = true,
}: CodeEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const linesRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  const [wrap, setWrap] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [matchIndex, setMatchIndex] = useState(0);
  const [activeLine, setActiveLine] = useState(1);
  const lines = useMemo(() => value.split('\n'), [value]);
  const matches = useMemo(() => {
    if (!query) return [];
    const result: number[] = [];
    const haystack = value.toLocaleLowerCase();
    const needle = query.toLocaleLowerCase();
    let index = haystack.indexOf(needle);
    while (index >= 0 && result.length < 2000) {
      result.push(index);
      index = haystack.indexOf(needle, index + Math.max(1, needle.length));
    }
    return result;
  }, [query, value]);

  const updateActiveLine = () => {
    const start = textareaRef.current?.selectionStart ?? 0;
    setActiveLine(value.slice(0, start).split('\n').length);
  };

  const goToMatch = (nextIndex: number) => {
    if (!matches.length || !textareaRef.current) return;
    const normalized = (nextIndex + matches.length) % matches.length;
    const start = matches[normalized];
    setMatchIndex(normalized);
    const textarea = textareaRef.current;
    textarea.focus();
    textarea.setSelectionRange(start, start + query.length);
    const line = value.slice(0, start).split('\n').length;
    const lineHeight = 22;
    textarea.scrollTop = Math.max(0, (line - 5) * lineHeight);
    if (linesRef.current) linesRef.current.scrollTop = textarea.scrollTop;
    setActiveLine(line);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      textareaRef.current?.select();
      document.execCommand('copy');
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      onSave?.();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      setSearchOpen(true);
      return;
    }
    if (event.key === 'Escape' && searchOpen) {
      setSearchOpen(false);
      return;
    }
    if (event.key === 'F3' || (event.key === 'Enter' && searchOpen && event.ctrlKey)) {
      event.preventDefault();
      goToMatch(matchIndex + (event.shiftKey ? -1 : 1));
      return;
    }
    if (event.key === 'Tab' && !readOnly) {
      event.preventDefault();
      const target = event.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const next = `${value.slice(0, start)}  ${value.slice(end)}`;
      onChange?.(next);
      requestAnimationFrame(() => target.setSelectionRange(start + 2, start + 2));
    }
  };

  return (
    <div className="code-editor" style={{ '--editor-min-height': `${minHeight}px`, '--editor-max-height': maxHeight ? `${maxHeight}px` : undefined } as React.CSSProperties}>
      {showToolbar && (
        <div className="code-toolbar">
          <div className="code-toolbar__meta">
            <span className="code-dot" />
            <span>{label}</span>
            <span className="code-toolbar__position">Стр. {activeLine} · {lines.length} строк</span>
          </div>
          <div className="code-toolbar__actions">
            <button className={wrap ? 'icon-button is-active' : 'icon-button'} onClick={() => setWrap((current) => !current)} title="Перенос длинных строк" aria-label="Перенос длинных строк">
              <WrapText size={15} />
            </button>
            <button className={searchOpen ? 'icon-button is-active' : 'icon-button'} onClick={() => setSearchOpen((current) => !current)} title="Поиск (Ctrl+F)" aria-label="Поиск">
              <Search size={15} />
            </button>
            <button className="icon-button" onClick={copy} title="Копировать код" aria-label="Копировать код">
              {copied ? <Check size={15} className="text-mint" /> : <Copy size={15} />}
            </button>
          </div>
        </div>
      )}
      {searchOpen && (
        <div className="code-search">
          <Search size={14} />
          <input
            autoFocus
            value={query}
            onChange={(event) => { setQuery(event.target.value); setMatchIndex(0); }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') { event.preventDefault(); goToMatch(matchIndex + (event.shiftKey ? -1 : 1)); }
              if (event.key === 'Escape') setSearchOpen(false);
            }}
            placeholder="Найти в коде…"
            aria-label="Строка поиска"
          />
          <span className="code-search__count">{query ? `${matches.length ? matchIndex + 1 : 0} / ${matches.length}` : 'Введите текст'}</span>
          <button className="icon-button" onClick={() => goToMatch(matchIndex - 1)} disabled={!matches.length} aria-label="Предыдущее совпадение"><ChevronUp size={14} /></button>
          <button className="icon-button" onClick={() => goToMatch(matchIndex + 1)} disabled={!matches.length} aria-label="Следующее совпадение"><ChevronDown size={14} /></button>
          <button className="icon-button" onClick={() => setSearchOpen(false)} aria-label="Закрыть поиск"><X size={14} /></button>
        </div>
      )}
      <div className={`code-editor__body ${wrap ? 'is-wrapped' : ''}`}>
        <div className="code-editor__lines" ref={linesRef} aria-hidden="true">
          {lines.map((_, index) => <span key={index} className={activeLine === index + 1 ? 'is-current' : ''}>{index + 1}</span>)}
        </div>
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(event) => onChange?.(event.target.value)}
          onKeyDown={handleKeyDown}
          onScroll={(event) => { if (linesRef.current) linesRef.current.scrollTop = event.currentTarget.scrollTop; }}
          onClick={updateActiveLine}
          onKeyUp={updateActiveLine}
          onSelect={updateActiveLine}
          readOnly={readOnly}
          wrap={wrap ? 'soft' : 'off'}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          placeholder={placeholder}
          aria-label={label}
        />
      </div>
    </div>
  );
}
