import type { BlockProject, SectionKey } from '../types';
import {
  countIdentifier,
  extractFunctions,
  makeId,
  maskNonCode,
  renameIdentifier,
  updateDeclareSection,
  validateProject,
} from './arduinoParser';
import { generateUbi, getPreparedCode } from './ubiGenerator';

export type FixKind = 'typedef' | 'isolation' | 'string-snapshot' | 'rename-parameter' | 'guidance';
export interface ProjectPatch {
  project: BlockProject;
  sourceDraft: string;
  changes: Array<{ label: string; section?: SectionKey; before: string; after: string }>;
}
export interface FixDescriptor {
  id: string;
  kind: FixKind;
  title: string;
  summary: string;
  reason: string;
  section?: SectionKey;
  portId?: string;
  automatic: boolean;
  guidance?: string;
  parameterName?: string;
  newParameterName?: string;
}

export interface TypedefTransformation {
  code: string;
  count: number;
  skipped: string[];
}

function matchingBrace(masked: string, open: number): number {
  let depth = 0;
  for (let index = open; index < masked.length; index += 1) {
    if (masked[index] === '{') depth += 1;
    else if (masked[index] === '}') {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

/** Converts only the unambiguous typedef forms accepted by this transformer. */
export function transformTypedefDeclarations(code: string): TypedefTransformation {
  const masked = maskNonCode(code);
  const pattern = /\btypedef\s+(struct|enum)(?:\s+([A-Za-z_][A-Za-z0-9_]*))?\s*\{/g;
  const replacements: Array<{ start: number; end: number; text: string }> = [];
  const skipped: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(masked)) !== null) {
    const open = masked.indexOf('{', match.index);
    const close = matchingBrace(masked, open);
    if (close < 0) { skipped.push(`незакрытый ${match[1]} в позиции ${match.index}`); continue; }
    const tail = masked.slice(close + 1);
    const aliasMatch = tail.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*;/);
    if (!aliasMatch) { skipped.push(`${match[1]}: несколько или нестандартные псевдонимы`); continue; }
    const alias = aliasMatch[1];
    const tag = match[2];
    if (tag && tag !== alias) { skipped.push(`${match[1]} ${tag}: тег и псевдоним ${alias} различаются`); continue; }
    const end = close + 1 + aliasMatch[0].length;
    const body = code.slice(open, close + 1);
    replacements.push({ start: match.index, end, text: `${match[1]} ${alias}${body};` });
    pattern.lastIndex = end;
  }
  let transformed = code;
  replacements.sort((a, b) => b.start - a.start).forEach((replacement) => {
    transformed = `${transformed.slice(0, replacement.start)}${replacement.text}${transformed.slice(replacement.end)}`;
  });
  return { code: transformed, count: replacements.length, skipped };
}

const LOCAL_TYPE = '(?:const\\s+|static\\s+)?(?:bool|boolean|byte|char|short|int|long|float|double|size_t|u?int(?:8|16|32|64)_t|unsigned\\s+(?:int|long|char|short)|String)';

function enclosingBlockEnd(masked: string, declarationPosition: number): number {
  const stack: number[] = [];
  for (let index = 0; index < declarationPosition; index += 1) {
    if (masked[index] === '{') stack.push(index);
    else if (masked[index] === '}') stack.pop();
  }
  const open = stack.at(-1);
  if (open === undefined) return masked.length;
  const close = matchingBrace(masked, open);
  return close < 0 ? masked.length : close;
}

/** Renames local declarations only inside the block where they are visible. */
function renameLocalDeclarations(code: string, oldName: string, newName: string): string {
  let result = code;
  let searchOffset = 0;
  const declaration = new RegExp(`\\b${LOCAL_TYPE}\\s+${oldName}\\s*(?=[=;\\[])`, 'g');
  while (searchOffset < result.length) {
    const masked = maskNonCode(result);
    declaration.lastIndex = searchOffset;
    const match = declaration.exec(masked);
    if (!match) break;
    const namePosition = match.index + match[0].lastIndexOf(oldName);
    // For-loop scopes need a dedicated parser; do not over-rename the outer block.
    const prefix = masked.slice(Math.max(0, match.index - 100), match.index);
    if (/for\s*\([^)]*$/.test(prefix)) { searchOffset = namePosition + oldName.length; continue; }
    const blockEnd = enclosingBlockEnd(masked, namePosition);
    result = `${result.slice(0, namePosition)}${renameIdentifier(result.slice(namePosition, blockEnd), oldName, newName)}${result.slice(blockEnd)}`;
    searchOffset = namePosition + newName.length;
  }
  return result;
}

/** Handles setup/loop bodies plus formal parameters of custom functions. */
function renameShadowsInSource(code: string, oldName: string, newName: string): string {
  const functions = extractFunctions(code);
  const replacements: Array<{ start: number; end: number; text: string }> = [];
  functions.forEach((fn) => {
    const formalShadow = countIdentifier(fn.params, oldName) > 0;
    const nextParams = formalShadow ? renameIdentifier(fn.params, oldName, newName) : fn.params;
    const nextBody = formalShadow ? renameIdentifier(fn.body, oldName, newName) : renameLocalDeclarations(fn.body, oldName, newName);
    if (nextParams === fn.params && nextBody === fn.body) return;
    const original = code.slice(fn.start, fn.end);
    const relativeBodyStart = fn.bodyStart - fn.start;
    const header = original.slice(0, relativeBodyStart).replace(`(${fn.params})`, `(${nextParams})`);
    replacements.push({ start: fn.start, end: fn.end, text: `${header}${nextBody}}` });
  });
  let result = code;
  replacements.sort((a, b) => b.start - a.start).forEach((replacement) => {
    result = `${result.slice(0, replacement.start)}${replacement.text}${result.slice(replacement.end)}`;
  });
  return result;
}

function noChanges(label: string, before: string, after: string): ProjectPatch['changes'][number] | null {
  return before === after ? null : { label, before, after };
}

export function detectFixes(project: BlockProject, sourceDraft: string): FixDescriptor[] {
  const fixes: FixDescriptor[] = [];
  const typedef = transformTypedefDeclarations(project.sections.declare);
  if (typedef.count > 0) {
    fixes.push({
      id: 'typedef-declarations', kind: 'typedef', title: `Преобразовать typedef: ${typedef.count}`,
      summary: 'Заменить однозначные typedef struct/enum на прямое объявление типа, поддерживаемое Code Basic.',
      reason: 'FLProg Code Basic не принимает typedef struct { … } Name;. Тег и псевдоним должны совпадать либо отсутствовать.',
      section: 'declare', automatic: true,
    });
  }
  typedef.skipped.forEach((item) => fixes.push({
    id: makeId('guide'), kind: 'guidance', title: 'Нужна ручная правка typedef',
    summary: item, reason: 'Автоматическая замена могла бы изменить смысл типа и поэтому не предлагается.',
    section: 'declare', automatic: false, guidance: 'Оставьте struct с именем тега и отдельно проверьте все использования псевдонима.',
  }));

  if (project.settings.allowMultipleInstances && !project.settings.isolateLoop) {
    fixes.push({
      id: 'enable-isolation', kind: 'isolation', title: 'Изолировать Setup и Loop',
      summary: 'Добавить отдельные области { … } для локальных переменных каждого экземпляра.',
      reason: 'Без области видимости второй экземпляр может повторно объявить те же переменные в общих функциях Arduino.',
      automatic: true, section: 'loop',
    });
  }

  const stringParameters = project.ports.filter((port) => port.enabled && port.role === 'parameter' && port.type === 'String');
  const usesStringMethods = stringParameters.some((port) => {
    const expression = new RegExp(`\\b${port.name}\\s*\\.\\s*(?:c_str|length|substring|indexOf|toInt|toFloat)\\s*\\(`);
    return expression.test(maskNonCode(`${project.sections.setup}\n${project.sections.loop}\n${project.sections.functions}`));
  });
  if (!project.settings.parameterSnapshots && stringParameters.length > 0 && usesStringMethods) {
    fixes.push({
      id: 'string-snapshots', kind: 'string-snapshot', title: 'Защитить методы String-параметров',
      summary: 'Создать локальный String перед вызовом c_str(), length() и других методов.',
      reason: 'FLProg подставляет параметр текстом. Метод нельзя вызвать непосредственно у строкового литерала.',
      automatic: true, section: 'loop',
    });
  }

  const diagnostics = validateProject(project);
  const shadowedNames = new Set(diagnostics.filter((item) => item.title.startsWith('Параметр ') && (item.title.includes('затенён') || item.title.includes('совпадает с аргументом'))).map((item) => item.title.match(/^Параметр\s+([A-Za-z_][A-Za-z0-9_]*)/)?.[1]).filter((name): name is string => Boolean(name)));
  shadowedNames.forEach((name) => {
    const port = project.ports.find((item) => item.name === name && item.role === 'parameter');
    if (!port) return;
    let candidate = `${name}Local`;
    let index = 2;
    const allCode = `${sourceDraft}\n${project.sections.declare}\n${project.sections.setup}\n${project.sections.loop}\n${project.sections.functions}`;
    while (countIdentifier(allCode, candidate) > 0 || project.ports.some((item) => item.name === candidate)) candidate = `${name}Local${index++}`;
    fixes.push({
      id: `rename-${port.id}`, kind: 'rename-parameter', title: `Устранить конфликт с параметром ${name}`,
      summary: `Локальный ${name} → ${candidate} только в области видимости. Параметр блока и его интерфейс не изменятся.`,
      reason: 'Локальная переменная или аргумент функции имеет то же имя. Текстовая подстановка FLProg может повредить объявление.',
      automatic: true, section: 'loop', portId: port.id, parameterName: name, newParameterName: candidate,
    });
  });

  const allCode = maskNonCode(`${project.sections.setup}\n${project.sections.loop}\n${project.sections.functions}`);
  if (/\b(?:delay|delayMicroseconds)\s*\(/.test(maskNonCode(project.sections.loop))) {
    fixes.push({
      id: 'guidance-delay', kind: 'guidance', title: 'Блокирующая задержка в Loop',
      summary: 'delay() останавливает остальные блоки проекта. Автоматическая замена меняет последовательность программы и не выполняется.',
      reason: 'Для периодических действий нужен конечный автомат с millis() и сохранённой меткой времени.', automatic: false, section: 'loop',
      guidance: 'Вынесите время последнего запуска в Declare и проверяйте if (millis() - previous >= period) previous = millis().',
    });
  }
  if (/\breturn\b/.test(maskNonCode(project.sections.loop))) {
    fixes.push({
      id: 'guidance-return', kind: 'guidance', title: 'return завершает общий loop()',
      summary: 'Удалять return автоматически нельзя: это изменит ветвление и состояние программы.',
      reason: 'В Code Basic код вставляется в общий loop(), а не в отдельную функцию.', automatic: false, section: 'loop',
      guidance: 'Перепишите ранний выход как if/else или вынесите вычисление в отдельную функцию и вызывайте её из Loop.',
    });
  }
  if (/\bextern\s+/.test(maskNonCode(project.sections.declare))) {
    fixes.push({
      id: 'guidance-extern', kind: 'guidance', title: 'extern в Declare',
      summary: 'Внешнее объявление требует отдельной библиотеки или переноса определения в блок.',
      reason: 'Code Basic не поддерживает extern в Declare.', automatic: false, section: 'declare',
      guidance: 'Подключите библиотеку с определением символа или перенесите реализацию в поддерживаемую секцию.',
    });
  }
  if (project.declarations.some((item) => /#error[\s\S]*LOAD_GFXFF/i.test(item.raw))) {
    fixes.push({
      id: 'guidance-gfxff', kind: 'guidance', title: 'Включить LOAD_GFXFF в TFT_eSPI',
      summary: 'Настройка принадлежит библиотеке, а не пользовательскому блоку.',
      reason: 'Изменять библиотеку автоматически небезопасно: активный setup-файл зависит от User_Setup_Select.h.', automatic: false, section: 'declare',
      guidance: 'В активном User_Setup.h раскомментируйте #define LOAD_GFXFF и перезапустите компиляцию.',
    });
  }
  if (/\btypedef\s+struct/.test(allCode) && typedef.count === 0 && typedef.skipped.length === 0) {
    fixes.push({
      id: 'guidance-typedef', kind: 'guidance', title: 'Проверьте typedef struct',
      summary: 'Обнаружена потенциально неподдерживаемая конструкция.',
      reason: 'Автоматический мастер не смог доказать безопасность преобразования.', automatic: false, section: 'declare',
      guidance: 'Используйте struct Name { … }; и проверьте все ссылки на тип.',
    });
  }
  return fixes;
}

export function buildFixPatch(project: BlockProject, sourceDraft: string, fix: FixDescriptor): ProjectPatch {
  const changes: ProjectPatch['changes'] = [];
  if (fix.kind === 'typedef') {
    const transformed = transformTypedefDeclarations(project.sections.declare);
    const nextDeclare = updateDeclareSection(project, transformed.code);
    const nextSource = transformTypedefDeclarations(sourceDraft);
    changes.push(noChanges('Declare: прямое объявление типа', project.sections.declare, transformed.code)!);
    return { project: { ...nextDeclare, source: nextSource.code, updatedAt: Date.now() }, sourceDraft: nextSource.code, changes };
  }
  if (fix.kind === 'isolation') {
    const nextProject: BlockProject = { ...project, settings: { ...project.settings, isolateLoop: true }, updatedAt: Date.now() };
    const before = getPreparedCode(project);
    const after = getPreparedCode(nextProject);
    const setupChange = noChanges('Setup: область видимости', before.setup, after.setup);
    const loopChange = noChanges('Loop: область видимости', before.loop, after.loop);
    if (setupChange) changes.push({ ...setupChange, section: 'setup' });
    if (loopChange) changes.push({ ...loopChange, section: 'loop' });
    return { project: nextProject, sourceDraft, changes };
  }
  if (fix.kind === 'string-snapshot') {
    const nextProject: BlockProject = { ...project, settings: { ...project.settings, parameterSnapshots: true }, updatedAt: Date.now() };
    const before = getPreparedCode(project);
    const after = getPreparedCode(nextProject);
    (['setup', 'loop', 'functions'] as const).forEach((section) => {
      const change = noChanges(`${section}: String-снимок`, before[section], after[section]);
      if (change) changes.push({ ...change, section });
    });
    return { project: nextProject, sourceDraft, changes };
  }
  if (fix.kind === 'rename-parameter' && fix.portId && fix.parameterName && fix.newParameterName) {
    const nextProject: BlockProject = {
      ...project,
      sections: {
        ...project.sections,
        setup: renameLocalDeclarations(project.sections.setup, fix.parameterName, fix.newParameterName),
        loop: renameLocalDeclarations(project.sections.loop, fix.parameterName, fix.newParameterName),
        functions: renameShadowsInSource(project.sections.functions, fix.parameterName, fix.newParameterName),
      },
      source: renameShadowsInSource(project.source, fix.parameterName, fix.newParameterName),
      updatedAt: Date.now(),
    };
    (['declare', 'setup', 'loop', 'functions'] as SectionKey[]).forEach((section) => {
      const change = noChanges(`${section}: локальный ${fix.parameterName} → ${fix.newParameterName}`, project.sections[section], nextProject.sections[section]);
      if (change) changes.push({ ...change, section });
    });
    return { project: nextProject, sourceDraft: nextProject.source, changes };
  }
  return { project, sourceDraft, changes };
}

export function patchErrorCount(patch: ProjectPatch): number {
  return generateUbi(patch.project).diagnostics.filter((item) => item.level === 'error').length;
}
