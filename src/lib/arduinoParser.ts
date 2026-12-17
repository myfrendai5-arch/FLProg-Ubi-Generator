import type {
  BlockPort,
  BlockProject,
  BlockSections,
  Declaration,
  Diagnostic,
  ParseResult,
  PortRole,
} from '../types';

export const SUPPORTED_TYPES = [
  'int',
  'unsigned int',
  'long',
  'unsigned long',
  'bool',
  'boolean',
  'float',
  'double',
  'byte',
  'char',
  'String',
  'uint8_t',
  'int8_t',
  'int16_t',
  'uint16_t',
  'int32_t',
  'uint32_t',
  'size_t',
] as const;

const SIMPLE_TYPE_PATTERN = [...SUPPORTED_TYPES]
  .sort((a, b) => b.length - a.length)
  .map((type) => type.replace(/\s+/g, '\\s+'))
  .join('|');

const CONTROL_WORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'sizeof']);
let idCounter = 0;

export function makeId(prefix = 'id'): string {
  idCounter += 1;
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${idCounter.toString(36)}_${random}`;
}

function lineOf(text: string, index: number): number {
  return text.slice(0, Math.max(0, index)).split('\n').length;
}

/**
 * Masks comments and literals without changing offsets. This lets the parser use
 * regular expressions for structure while still matching braces and identifiers
 * only in real C++ code.
 */
export function maskNonCode(source: string): string {
  const chars = source.split('');
  let state: 'code' | 'line' | 'block' | 'string' | 'char' = 'code';
  let escaped = false;

  for (let i = 0; i < chars.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (state === 'code') {
      if (ch === '/' && next === '/') {
        chars[i] = chars[i + 1] = ' ';
        i += 1;
        state = 'line';
      } else if (ch === '/' && next === '*') {
        chars[i] = chars[i + 1] = ' ';
        i += 1;
        state = 'block';
      } else if (ch === '"' || ch === "'") {
        state = ch === '"' ? 'string' : 'char';
        chars[i] = ' ';
        escaped = false;
      }
      continue;
    }
    if (ch === '\n') {
      if (state === 'line') state = 'code';
      escaped = false;
      continue;
    }
    chars[i] = ' ';
    if (state === 'line') continue;
    if (state === 'block') {
      if (ch === '*' && next === '/') {
        chars[i + 1] = ' ';
        i += 1;
        state = 'code';
      }
      continue;
    }
    if (escaped) {
      escaped = false;
    } else if (ch === '\\') {
      escaped = true;
    } else if ((state === 'string' && ch === '"') || (state === 'char' && ch === "'")) {
      state = 'code';
    }
  }
  return chars.join('');
}

export function renameIdentifier(code: string, oldName: string, newName: string): string {
  if (!oldName || oldName === newName) return code;
  const masked = maskNonCode(code);
  const escaped = oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`\\b${escaped}\\b`, 'g');
  let result = '';
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(masked)) !== null) {
    result += code.slice(cursor, match.index) + newName;
    cursor = match.index + oldName.length;
  }
  return result + code.slice(cursor);
}

export function countIdentifier(code: string, name: string): number {
  if (!name) return 0;
  const masked = maskNonCode(code);
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return masked.match(new RegExp(`\\b${escaped}\\b`, 'g'))?.length ?? 0;
}

interface FunctionInfo {
  name: string;
  returnType: string;
  params: string;
  body: string;
  start: number;
  bodyStart: number;
  end: number;
  full: string;
}

function braceDepthAt(masked: string, position: number): number {
  let depth = 0;
  for (let i = 0; i < position; i += 1) {
    if (masked[i] === '{') depth += 1;
    else if (masked[i] === '}') depth = Math.max(0, depth - 1);
  }
  return depth;
}

function matchingBrace(masked: string, openPosition: number): number {
  let depth = 0;
  for (let i = openPosition; i < masked.length; i += 1) {
    if (masked[i] === '{') depth += 1;
    else if (masked[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function extractFunctions(source: string): FunctionInfo[] {
  const masked = maskNonCode(source);
  const functions: FunctionInfo[] = [];
  // A function declaration starts on its own line. In particular, never let
  // the return type grow backwards into `#include <driver.h>`: the old
  // expression could capture `h > void` and remove every declaration between
  // the include and the first function.
  const pattern = /^[ \t]*([A-Za-z_][A-Za-z0-9_:<>, \t\*&]*?)[ \t]+([A-Za-z_][A-Za-z0-9_]*)[ \t]*\(([^;{}]*?)\)[ \t]*(?:const[ \t]*)?(?:\r?\n[ \t]*)?\{/gm;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(masked)) !== null) {
    const name = match[2].trim();
    if (CONTROL_WORDS.has(name) || braceDepthAt(masked, match.index) !== 0) continue;
    const openPosition = match.index + match[0].length - 1;
    const closePosition = matchingBrace(masked, openPosition);
    if (closePosition < 0) continue;
    const returnType = match[1].replace(/\s+/g, ' ').trim();
    if (!returnType || returnType.includes('=')) continue;
    functions.push({
      name,
      returnType,
      params: source.slice(
        match.index + match[0].indexOf('(') + 1,
        match.index + match[0].lastIndexOf(')'),
      ).trim(),
      body: source.slice(openPosition + 1, closePosition).replace(/^\s*\n/, '').trim(),
      start: match.index,
      bodyStart: openPosition + 1,
      end: closePosition + 1,
      full: source.slice(match.index, closePosition + 1).trim(),
    });
    pattern.lastIndex = closePosition + 1;
  }
  return functions;
}

function removeRanges(source: string, ranges: Array<{ start: number; end: number }>): string {
  let result = '';
  let cursor = 0;
  [...ranges].sort((a, b) => a.start - b.start).forEach((range) => {
    result += source.slice(cursor, range.start);
    const removed = source.slice(range.start, range.end);
    result += removed.replace(/[^\n]/g, ' ');
    cursor = range.end;
  });
  return result + source.slice(cursor);
}

function compactBlankLines(text: string): string {
  return text
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n[ \t]*\n[ \t]*\n+/g, '\n\n')
    .trim();
}

function leadingComment(source: string): string {
  const match = source.match(/^\s*(?:\/\*([\s\S]*?)\*\/|((?:\/\/[^\n]*(?:\n|$))+))/);
  if (!match) return '';
  const raw = match[1] ?? match[2] ?? '';
  return raw
    .split('\n')
    .map((line) => line.replace(/^\s*\/\/\s?/, '').replace(/^\s*\*\s?/, '').trimEnd())
    .join('\n')
    .trim();
}

function commentAfterCode(raw: string): string {
  let quote = '';
  let escaped = false;
  for (let i = 0; i < raw.length - 1; i += 1) {
    const ch = raw[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '/' && raw[i + 1] === '/') return raw.slice(i + 2).trim();
  }
  return '';
}

function roleFromComment(comment: string): { role: PortRole; label: string } {
  const match = comment.match(/^(in|input|out|output|par|param|parameter|variable|var|вход|выход|параметр)(?=\s|:|\-|—|$)\s*[:\-—]?\s*([\s\S]*)$/i);
  if (!match) return { role: 'variable', label: '' };
  const marker = match[1].toLowerCase();
  let role: PortRole = 'variable';
  if (['in', 'input', 'вход'].includes(marker)) role = 'input';
  if (['out', 'output', 'выход'].includes(marker)) role = 'output';
  if (['par', 'param', 'parameter', 'параметр'].includes(marker)) role = 'parameter';
  return { role, label: match[2].trim() };
}

function stripLineComments(raw: string): string {
  return raw.replace(/\/\/[^\n]*/g, '').trim();
}

export function splitTopLevel(text: string, delimiter = ','): string[] {
  const masked = maskNonCode(text);
  const result: string[] = [];
  let start = 0;
  let round = 0;
  let square = 0;
  let curly = 0;
  let angle = 0;
  for (let i = 0; i < masked.length; i += 1) {
    const ch = masked[i];
    if (ch === '(') round += 1;
    else if (ch === ')') round -= 1;
    else if (ch === '[') square += 1;
    else if (ch === ']') square -= 1;
    else if (ch === '{') curly += 1;
    else if (ch === '}') curly -= 1;
    else if (ch === '<') angle += 1;
    else if (ch === '>') angle = Math.max(0, angle - 1);
    else if (ch === delimiter && round === 0 && square === 0 && curly === 0 && angle === 0) {
      result.push(text.slice(start, i));
      start = i + 1;
    }
  }
  result.push(text.slice(start));
  return result;
}

/** Splits global C++ into directives, comments and semicolon-terminated chunks. */
export function splitGlobalDeclarations(source: string): Declaration[] {
  const declarations: Declaration[] = [];
  const masked = maskNonCode(source);
  let cursor = 0;
  let position = 0;

  const push = (end: number, forcedKind?: Declaration['kind']) => {
    const raw = source.slice(cursor, end).trim();
    if (!raw) {
      cursor = end;
      return;
    }
    const leadingWhitespace = source.slice(cursor, end).indexOf(raw);
    const actualStart = cursor + Math.max(0, leadingWhitespace);
    let kind: Declaration['kind'] = forcedKind ?? 'statement';
    let name: string | undefined;
    let value: string | undefined;
    if (!forcedKind) {
      if (/^\s*#include\b/.test(raw)) kind = 'include';
      else if (/^\s*#define\b/.test(raw)) {
        kind = 'define';
        const defineMatch = raw.match(/^\s*#define\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+([\s\S]*))?$/);
        name = defineMatch?.[1];
        value = defineMatch?.[2] ? stripLineComments(defineMatch[2]).trim() : '';
      } else if (/^\s*(\/\/|\/\*)/.test(raw)) kind = 'comment';
      else if (/^\s*(struct|class|enum|union|namespace|typedef)\b/.test(raw)) kind = 'type';
    }
    declarations.push({
      id: makeId('decl'),
      raw,
      kind,
      name,
      value,
      position: actualStart,
    });
    cursor = end;
  };

  while (position < source.length) {
    if (/\s/.test(source[position])) {
      position += 1;
      continue;
    }
    if (source.startsWith('#', position)) {
      let end = source.indexOf('\n', position);
      if (end < 0) end = source.length;
      while (source[end - 1] === '\\' || source.slice(0, end).trimEnd().endsWith('\\')) {
        const next = source.indexOf('\n', end + 1);
        end = next < 0 ? source.length : next;
        if (end >= source.length) break;
      }
      if (/\s/.test(source.slice(cursor, position))) cursor = position;
      push(end);
      position = end + 1;
      continue;
    }
    if (source.startsWith('//', position)) {
      let end = source.indexOf('\n', position);
      if (end < 0) end = source.length;
      if (source.slice(cursor, position).trim() === '') cursor = position;
      push(end, 'comment');
      position = end + 1;
      continue;
    }
    if (source.startsWith('/*', position)) {
      const close = source.indexOf('*/', position + 2);
      const end = close < 0 ? source.length : close + 2;
      if (source.slice(cursor, position).trim() === '') cursor = position;
      push(end, 'comment');
      position = end;
      continue;
    }

    let round = 0;
    let square = 0;
    let curly = 0;
    let end = -1;
    for (let i = position; i < masked.length; i += 1) {
      const ch = masked[i];
      if (ch === '(') round += 1;
      else if (ch === ')') round -= 1;
      else if (ch === '[') square += 1;
      else if (ch === ']') square -= 1;
      else if (ch === '{') curly += 1;
      else if (ch === '}') curly -= 1;
      else if (ch === ';' && round === 0 && square === 0 && curly === 0) {
        end = i + 1;
        // A role marker normally follows the semicolon: int value; // out.
        // Keep that trailing comment in the same declaration chunk.
        const lineEndCandidate = source.indexOf('\n', end);
        const lineEnd = lineEndCandidate < 0 ? source.length : lineEndCandidate;
        if (/^\s*\/\//.test(source.slice(end, lineEnd))) end = lineEnd;
        break;
      }
    }
    if (end < 0) {
      push(source.length);
      break;
    }
    push(end);
    position = end;
  }
  return declarations;
}

interface VariableCandidate {
  declaration: Declaration;
  name: string;
  type: string;
  declarationType?: string;
  defaultValue: string;
  role: PortRole;
  label: string;
  comment: string;
}

function variableCandidate(declaration: Declaration): VariableCandidate | null {
  if (declaration.kind === 'define') {
    if (!declaration.name) return null;
    const comment = commentAfterCode(declaration.raw);
    const { role, label } = roleFromComment(comment);
    const value = stripLineComments(declaration.value ?? '').trim();
    return {
      declaration,
      name: declaration.name,
      type: inferLiteralType(value),
      defaultValue: value,
      role,
      label,
      comment: label || comment,
    };
  }
  if (declaration.kind !== 'statement') return null;
  const comment = commentAfterCode(declaration.raw);
  const { role, label } = roleFromComment(comment);
  const clean = stripLineComments(declaration.raw).replace(/;\s*$/, '').trim();
  if (!clean || /^static\s+/.test(clean) || clean.includes(',')) return null;
  const match = clean.match(new RegExp(`^(const\\s+)?(${SIMPLE_TYPE_PATTERN})\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*(?:=\\s*([\\s\\S]+))?$`, 'i'));
  if (!match) return null;
  return {
    declaration,
    name: match[3],
    type: normalizeType(match[2]),
    declarationType: `${match[1] ?? ''}${normalizeType(match[2])}`.trim(),
    defaultValue: match[4]?.trim() ?? '',
    role,
    label,
    comment: label || comment,
  };
}

function normalizeType(type: string): string {
  const normalized = type.replace(/\s+/g, ' ').trim();
  if (normalized.toLowerCase() === 'boolean') return 'bool';
  return normalized;
}

export function inferLiteralType(value: string): string {
  const clean = value.trim();
  if (/^".*"$/s.test(clean) || /^F\s*\(/.test(clean)) return 'String';
  if (/^'.*'$/s.test(clean)) return 'char';
  if (/^(true|false)$/i.test(clean)) return 'bool';
  if (/^[+-]?(?:\d+\.\d*|\d*\.\d+|\d+[eE][+-]?\d+)[fF]?$/.test(clean)) return 'float';
  if (/^[+-]?\d+[uU][lL]?$/.test(clean) || /^0x[0-9a-f]+[uU]?[lL]?$/i.test(clean)) return 'unsigned long';
  return 'int';
}

function portFromCandidate(candidate: VariableCandidate): BlockPort {
  return {
    id: makeId('port'),
    name: candidate.name,
    label: candidate.label || candidate.name,
    type: candidate.type,
    declarationType: candidate.declarationType,
    role: candidate.role,
    defaultValue: candidate.defaultValue,
    comment: candidate.comment,
    enabled: true,
    source: candidate.declaration.kind === 'define' ? 'define' : 'variable',
    declarationId: candidate.declaration.id,
    position: candidate.declaration.position,
  };
}

export function createEmptyProject(fileName = 'new_block.ino'): BlockProject {
  return {
    schemaVersion: 1,
    id: makeId('project'),
    fileName,
    source: '',
    name: 'CustomBlock',
    label: 'Пользовательский блок',
    author: '',
    version: '1.0.0',
    category: 'Мои блоки',
    description: '',
    ports: [],
    declarations: [],
    sections: { declare: '', setup: '', loop: '', functions: '' },
    settings: {
      enableInput: true,
      isolateLoop: true,
      allowMultipleInstances: true,
      parameterSnapshots: false,
    },
    updatedAt: Date.now(),
  };
}

export function parseArduinoProject(source: string, fileName = 'sketch.ino', previous?: BlockProject): ParseResult {
  const diagnostics: Diagnostic[] = [];
  const project = createEmptyProject(fileName);
  project.id = previous?.id ?? project.id;
  project.name = previous?.name ?? (fileName.replace(/\.(ino|pde|txt)$/i, '').replace(/[^A-Za-z0-9_]/g, '_') || 'CustomBlock');
  project.label = previous?.label ?? project.name;
  project.author = previous?.author ?? '';
  project.version = previous?.version ?? '1.0.0';
  project.category = previous?.category ?? 'Мои блоки';
  project.settings = { ...project.settings, ...previous?.settings };
  project.source = source;
  project.description = leadingComment(source) || previous?.description || '';

  const describedName = project.description.match(/Название\s+блока\s*:\s*([^\n]+)/i)?.[1]?.trim();
  if (describedName && !previous) {
    project.label = describedName.slice(0, 48);
    project.name = describedName.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 32) || project.name;
  }

  const masked = maskNonCode(source);
  const openBraces = (masked.match(/\{/g) ?? []).length;
  const closeBraces = (masked.match(/\}/g) ?? []).length;
  if (openBraces !== closeBraces) {
    diagnostics.push({
      id: makeId('diag'),
      level: 'error',
      title: 'Несбалансированные фигурные скобки',
      detail: `Найдено ${openBraces} открывающих и ${closeBraces} закрывающих. Проверьте структуру скетча.`,
    });
  }

  const functions = extractFunctions(source);
  const setup = functions.find((item) => item.name === 'setup');
  const loop = functions.find((item) => item.name === 'loop');
  if (!setup) {
    diagnostics.push({
      id: makeId('diag'), level: 'warning', title: 'setup() не найден',
      detail: 'Секция Setup будет пустой. Это допустимо, если инициализация не нужна.', section: 'setup',
    });
  }
  if (!loop) {
    diagnostics.push({
      id: makeId('diag'), level: 'error', title: 'loop() не найден',
      detail: 'Добавьте функцию void loop() — именно её тело станет исполняемой частью блока.', section: 'loop',
    });
  }

  const declareSource = compactBlankLines(removeRanges(source, functions));
  const customFunctions = functions.filter((item) => !['setup', 'loop'].includes(item.name));
  const sections: BlockSections = {
    declare: declareSource,
    setup: setup?.body ?? '',
    loop: loop?.body ?? '',
    functions: customFunctions.map((item) => item.full).join('\n\n'),
  };
  project.sections = sections;
  project.declarations = splitGlobalDeclarations(declareSource);
  project.ports = project.declarations
    .map(variableCandidate)
    .filter((candidate): candidate is VariableCandidate => Boolean(candidate))
    .map(portFromCandidate);

  if (previous) {
    const oldByName = new Map(previous.ports.map((port) => [`${port.source}:${port.name}`, port]));
    project.ports = project.ports.map((port) => {
      const old = oldByName.get(`${port.source}:${port.name}`);
      if (!old) return port;
      return {
        ...port,
        id: old.id,
        role: old.role,
        label: old.label,
        comment: old.comment,
        enabled: old.enabled,
      };
    });
    previous.ports.filter((port) => port.source === 'manual').forEach((port) => project.ports.push({ ...port }));
  }

  const candidates = project.declarations.map(variableCandidate).filter(Boolean).length;
  if (!project.ports.length && source.trim()) {
    diagnostics.push({
      id: makeId('diag'), level: 'info', title: 'Интерфейс пока пуст',
      detail: 'Добавьте // in, // out или // par к глобальным переменным либо создайте контакты вручную на вкладке «Интерфейс».',
    });
  }
  diagnostics.push({
    id: makeId('diag'), level: 'info', title: 'Структура скетча разобрана',
    detail: `${project.declarations.length} глобальных фрагментов, ${candidates} переменных, ${customFunctions.length} пользовательских функций.`,
  });
  diagnostics.push(...validateProject(project));
  return { project, diagnostics };
}

/** Re-reads an edited Declare section without discarding manually assigned roles. */
export function updateDeclareSection(project: BlockProject, text: string): BlockProject {
  const declarations = splitGlobalDeclarations(text);
  const oldByKey = new Map(project.ports.map((port) => [`${port.source}:${port.name}`, port]));
  const detected = declarations
    .map(variableCandidate)
    .filter((candidate): candidate is VariableCandidate => Boolean(candidate))
    .map((candidate) => {
      const fresh = portFromCandidate(candidate);
      const old = oldByKey.get(`${fresh.source}:${fresh.name}`);
      return old ? {
        ...fresh,
        id: old.id,
        role: old.role,
        label: old.label,
        comment: old.comment,
        enabled: old.enabled,
      } : fresh;
    });
  const manual = project.ports.filter((port) => port.source === 'manual');
  return {
    ...project,
    declarations,
    ports: [...detected, ...manual],
    sections: { ...project.sections, declare: text },
    updatedAt: Date.now(),
  };
}

export function renamePortEverywhere(project: BlockProject, portId: string, newName: string): BlockProject {
  const port = project.ports.find((item) => item.id === portId);
  if (!port || port.name === newName) return project;
  const oldName = port.name;
  return {
    ...project,
    source: renameIdentifier(project.source, oldName, newName),
    sections: {
      declare: renameIdentifier(project.sections.declare, oldName, newName),
      setup: renameIdentifier(project.sections.setup, oldName, newName),
      loop: renameIdentifier(project.sections.loop, oldName, newName),
      functions: renameIdentifier(project.sections.functions, oldName, newName),
    },
    declarations: project.declarations.map((declaration) => ({
      ...declaration,
      raw: renameIdentifier(declaration.raw, oldName, newName),
      name: declaration.name === oldName ? newName : declaration.name,
    })),
    ports: project.ports.map((item) => item.id === portId ? {
      ...item,
      name: newName,
      label: item.label === oldName ? newName : item.label,
    } : item),
    updatedAt: Date.now(),
  };
}

function diag(level: Diagnostic['level'], title: string, detail: string, extra: Partial<Diagnostic> = {}): Diagnostic {
  return { id: makeId('diag'), level, title, detail, ...extra };
}

export function validateProject(project: BlockProject): Diagnostic[] {
  const result: Diagnostic[] = [];
  const activePorts = project.ports.filter((port) => port.enabled);
  if (!project.name.trim()) result.push(diag('error', 'Не указано имя блока', 'Имя используется в библиотеке FLProg и в имени файла.'));
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(project.name)) {
    result.push(diag('warning', 'Имя файла будет нормализовано', 'Для совместимости лучше использовать латиницу, цифры и подчёркивание.'));
  }
  if (!project.sections.loop.trim()) result.push(diag('error', 'Пустая секция Loop', 'Блок не будет выполнять полезной работы. Разберите скетч или добавьте код вручную.', { section: 'loop' }));

  const names = new Map<string, BlockPort>();
  const customFunctions = extractFunctions(project.sections.functions);
  customFunctions.forEach((fn) => {
    if (/^[A-Za-z_][A-Za-z0-9_:]*\s*>\s+/.test(fn.returnType)) {
      result.push(diag('error', `Повреждён тип возврата ${fn.name}()`, `Получено «${fn.returnType}». Проверьте, что сигнатура функции начинается с типа на отдельной строке, а не с фрагмента #include.`, { section: 'functions' }));
    }
  });
  const executableScopes = [
    { section: 'setup' as const, label: 'Setup', code: project.sections.setup },
    { section: 'loop' as const, label: 'Loop', code: project.sections.loop },
  ];
  activePorts.forEach((port) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(port.name)) {
      result.push(diag('error', `Недопустимый идентификатор «${port.name}»`, 'Имя должно начинаться с буквы или _, содержать только латиницу, цифры и _.', { portId: port.id }));
    }
    if (port.name === 'En' && project.settings.enableInput) {
      result.push(diag('error', 'Конфликт с системным входом En', 'Переименуйте контакт: En автоматически добавляется как вход разрешения.', { portId: port.id }));
    }
    if (port.source === 'define' && (port.role === 'input' || port.role === 'output')) {
      result.push(diag('error', `Макрос ${port.name} не может быть контактом`, 'Для #define доступны только роли «Внутренняя» (сохранить макрос) и «Параметр». Для входа или выхода используйте переменную.', { portId: port.id }));
    }
    const previous = names.get(port.name);
    if (previous) result.push(diag('error', `Повторяющееся имя «${port.name}»`, `Оно используется у двух элементов: ${previous.label} и ${port.label}.`, { portId: port.id }));
    else names.set(port.name, port);
    if (!SUPPORTED_TYPES.includes(port.type as (typeof SUPPORTED_TYPES)[number])) {
      result.push(diag('error', `Тип ${port.type} нельзя вывести на контакт`, 'Для интерфейса FLProg выберите скалярный тип из списка. Пользовательские классы оставьте в Declare.', { portId: port.id }));
    }
    if (port.role === 'parameter') {
      if (['int', 'long', 'unsigned int', 'unsigned long', 'byte', 'uint8_t', 'int8_t', 'int16_t', 'uint16_t', 'int32_t', 'uint32_t', 'size_t'].includes(port.type)) {
        const value = port.defaultValue.trim();
        if (value && !/^[+-]?(?:0x[0-9a-f]+|\d+)[uUlL]*$/i.test(value)) {
          result.push(diag('warning', `Проверьте значение ${port.name}`, `«${port.defaultValue}» не похоже на целочисленный литерал. FLProg сохранит значение как число.`, { portId: port.id }));
        }
      }
      if (['float', 'double'].includes(port.type) && port.defaultValue && !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[fF]?$/.test(port.defaultValue.trim())) {
        result.push(diag('warning', `Проверьте значение ${port.name}`, 'Для Float укажите десятичное число, например 0.25.', { portId: port.id }));
      }
      const escapedName = port.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const localDeclaration = new RegExp(`\\b(?:const\\s+)?(?:${SIMPLE_TYPE_PATTERN})\\s+${escapedName}\\s*(?:=|;|\\[)`, 'i');
      executableScopes.forEach((scope) => {
        if (localDeclaration.test(maskNonCode(scope.code))) {
          result.push(diag('error', `Параметр ${port.name} затенён в ${scope.label}`, 'Локальная переменная имеет то же имя. Переименуйте её или параметр: текстовая подстановка FLProg иначе повредит объявление.', { section: scope.section, portId: port.id }));
        }
      });
      customFunctions.forEach((fn) => {
        if (new RegExp(`\\b${escapedName}\\b`).test(maskNonCode(fn.params))) {
          result.push(diag('error', `Параметр ${port.name} совпадает с аргументом ${fn.name}()`, 'Переименуйте формальный аргумент или параметр блока. Иначе подстановка значения изменит сигнатуру функции.', { section: 'functions', portId: port.id }));
        } else if (localDeclaration.test(maskNonCode(fn.body))) {
          result.push(diag('error', `Параметр ${port.name} затенён в ${fn.name}()`, 'Переименуйте локальную переменную функции или параметр блока перед экспортом.', { section: 'functions', portId: port.id }));
        }
      });
    }
    const references = countIdentifier(`${project.sections.setup}\n${project.sections.loop}\n${project.sections.functions}`, port.name);
    if (!references && port.source === 'manual') {
      result.push(diag('warning', `${port.name} не используется в коде`, 'Контакт будет создан, но на результат не повлияет. Вставьте его имя в Setup, Loop или Functions.', { portId: port.id }));
    }
  });

  const code = `${project.sections.declare}\n${project.sections.setup}\n${project.sections.loop}\n${project.sections.functions}`;
  if (/typedef\s+struct\s*\{/.test(code)) {
    result.push(diag('error', 'Неподдерживаемый typedef struct', 'FLProg Code Basic требует форму struct Name { … }; вместо typedef struct { … } Name;.', { section: 'declare' }));
  }
  if (/\bextern\s+/.test(maskNonCode(project.sections.declare))) {
    result.push(diag('error', 'extern в Declare не поддерживается', 'Перенесите определение в блок или подключите его через отдельную библиотеку.', { section: 'declare' }));
  }
  const delayMatch = /^\s*(?:delay|delayMicroseconds)\s*\(/gm.exec(maskNonCode(project.sections.loop));
  if (delayMatch) {
    result.push(diag('warning', 'Блокирующая задержка в Loop', 'delay() остановит весь проект FLProg. Для периодических действий используйте millis() и сохранённую метку времени.', { section: 'loop', line: lineOf(project.sections.loop, delayMatch.index) }));
  }
  if (/\bwhile\s*\(\s*(?:true|1)\s*\)/.test(maskNonCode(project.sections.loop))) {
    result.push(diag('warning', 'Бесконечный цикл внутри Loop', 'Управление не вернётся остальным блокам проекта. Перенесите итерацию в отдельные вызовы Loop.', { section: 'loop' }));
  }
  if (/\breturn\s*(?:;|[^=])/.test(maskNonCode(project.sections.loop))) {
    result.push(diag('warning', 'return в коде Loop', 'После вставки в loop() этот return завершит весь цикл FLProg, а не только пользовательский блок.', { section: 'loop' }));
  }
  if (/\bSerial(?:\d)?\s*\.\s*(?:print|println|write)/.test(maskNonCode(code))) {
    result.push(diag('info', 'Обнаружен отладочный вывод Serial', 'Он будет сохранён. Перед использованием в проекте проверьте скорость порта и отсутствие конфликта с другими блоками.'));
  }
  if (/\b(?:malloc|calloc|realloc|new)\b/.test(maskNonCode(code))) {
    result.push(diag('warning', 'Динамическое выделение памяти', 'На AVR это может привести к фрагментации heap. Проверьте освобождение памяти и повторные вызовы блока.'));
  }
  const gfxffGuard = project.declarations.find((item) => /#error[\s\S]*LOAD_GFXFF/i.test(item.raw));
  if (gfxffGuard) {
    result.push(diag('warning', 'TFT_eSPI: требуется LOAD_GFXFF', 'В активном User_Setup.h раскомментируйте #define LOAD_GFXFF. Директива #error будет сохранена без суффикса экземпляра FLProg.', { section: 'declare' }));
  }
  const unsupportedDirectives = project.declarations.filter((item) => /^#(?!include\b|define\b)/.test(item.raw));
  if (unsupportedDirectives.length) {
    result.push(diag('warning', 'Условная компиляция требует проверки', `${unsupportedDirectives.length} директив препроцессора будут сохранены как текст Declare. Проверьте итоговый .ino после компиляции FLProg.`, { section: 'declare' }));
  }
  const includes = project.declarations.filter((item) => item.kind === 'include');
  includes.forEach((item) => {
    const library = item.raw.match(/#include\s*[<"]([^>"]+)[>"]/)?.[1] ?? item.raw;
    result.push(diag('info', `Зависимость: ${library}`, 'Библиотека должна быть установлена в Arduino IDE, которую использует FLProg. Генератор не создаёт фиктивные файлы библиотек.', { section: 'declare' }));
  });
  if (!activePorts.some((port) => port.role === 'output')) {
    result.push(diag('info', 'У блока нет выходов', 'Это нормально для исполнительных блоков. Если нужны данные наружу, назначьте переменной роль «Выход».'));
  }
  return result;
}
