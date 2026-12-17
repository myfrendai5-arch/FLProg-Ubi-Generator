import type {
  BlockPort,
  BlockProject,
  Declaration,
  ExportResult,
} from '../types';
import { analyzeMultipleInstances } from './multiInstance';
import {
  countIdentifier,
  extractFunctions,
  makeId,
  maskNonCode,
  renameIdentifier,
  splitTopLevel,
  validateProject,
} from './arduinoParser';

export const TYPE_CLASS: Record<string, string> = {
  int: 'IntegerDataType',
  'unsigned int': 'IntegerDataType',
  long: 'LongDataType',
  'unsigned long': 'LongDataType',
  bool: 'BooleanDataType',
  boolean: 'BooleanDataType',
  float: 'FloatDataType',
  double: 'FloatDataType',
  byte: 'ByteDataType',
  char: 'CharDataType',
  String: 'StringDataType',
  uint8_t: 'ByteDataType',
  int8_t: 'ByteDataType',
  int16_t: 'IntegerDataType',
  uint16_t: 'IntegerDataType',
  int32_t: 'LongDataType',
  uint32_t: 'LongDataType',
  size_t: 'LongDataType',
};

function xmlEscape(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function codeEscape(value: string): string {
  return xmlEscape(value)
    .replace(/\(/g, '&#40;')
    .replace(/\)/g, '&#41;')
    .replace(/,/g, '&#44;')
    .replace(/%/g, '&#37;');
}

function descriptionEscape(value: string): string {
  return xmlEscape(value).replace(/,/g, '&#44;');
}

function uuid(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    const value = char === 'x' ? random : ((random & 0x3) | 0x8);
    return value.toString(16);
  });
}

function cleanCppNumber(port: BlockPort): { value: string; kind: 'Float' | 'SmallInteger'; valid: boolean } {
  let value = port.defaultValue.trim();
  if (port.type === 'bool' || port.type === 'boolean') {
    return { value: /^(true|1)$/i.test(value) ? '1' : '0', kind: 'SmallInteger', valid: true };
  }
  if (port.type === 'char') {
    const char = value.match(/^'(\\?.)'$/);
    if (char) {
      const escapes: Record<string, number> = { '\\n': 10, '\\r': 13, '\\t': 9, '\\0': 0, '\\\\': 92, "\\'": 39 };
      return { value: String(escapes[char[1]] ?? char[1].charCodeAt(char[1].startsWith('\\') ? 1 : 0)), kind: 'SmallInteger', valid: true };
    }
  }
  if (!value) return { value: ['float', 'double'].includes(port.type) ? '0.0' : '0', kind: ['float', 'double'].includes(port.type) ? 'Float' : 'SmallInteger', valid: true };
  if (['float', 'double'].includes(port.type)) {
    value = value.replace(/[fF]$/, '');
    return { value, kind: 'Float', valid: /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value) };
  }
  const suffixless = value.replace(/[uUlL]+$/, '');
  if (/^[+-]?0x[0-9a-f]+$/i.test(suffixless)) {
    const negative = suffixless.startsWith('-');
    const digits = suffixless.replace(/^[+-]?0x/i, '');
    const parsed = Number.parseInt(digits, 16);
    return { value: String(negative ? -parsed : parsed), kind: 'SmallInteger', valid: Number.isFinite(parsed) };
  }
  return { value: suffixless, kind: 'SmallInteger', valid: /^[+-]?\d+$/.test(suffixless) };
}

function unquote(value: string): string {
  const clean = value.trim();
  if ((clean.startsWith('"') && clean.endsWith('"')) || (clean.startsWith("'") && clean.endsWith("'"))) {
    return clean.slice(1, -1);
  }
  return clean;
}

function snapshotName(port: BlockPort): string {
  return `__ubi_${port.type === 'String' ? 'string' : 'param'}_${port.name}`;
}

function parameterSnapshots(code: string, parameters: BlockPort[], enabled: boolean): string {
  const usedParameters = parameters.filter((port) => countIdentifier(code, port.name) > 0);
  if (!enabled || !usedParameters.length || !code.trim()) return code;
  let body = code;
  const snapshots: string[] = [];
  usedParameters.forEach((port) => {
    const alias = snapshotName(port);
    const declaration = port.type === 'String'
      ? `String ${alias} = String(${port.name});`
      : `auto ${alias} = (${port.name});`;
    snapshots.push(declaration);
    body = renameIdentifier(body, port.name, alias);
  });
  return `${snapshots.join('\n')}${body.trim() ? `\n${body}` : ''}`;
}

export interface PreparedCode {
  setup: string;
  loop: string;
  functions: string;
}

function prepareCode(project: BlockProject): PreparedCode {
  const parameters = project.ports.filter((port) => port.enabled && port.role === 'parameter');
  let loop = parameterSnapshots(project.sections.loop, parameters, project.settings.parameterSnapshots);
  let setup = parameterSnapshots(project.sections.setup, parameters, project.settings.parameterSnapshots);
  const snapshotsNeedScope = project.settings.parameterSnapshots && parameters.length > 0;
  if (project.settings.isolateLoop || snapshotsNeedScope) loop = `{\n${loop}\n}`;
  if ((project.settings.isolateLoop || snapshotsNeedScope) && setup.trim()) setup = `{\n${setup}\n}`;
  if (project.settings.enableInput) loop = `if (En)\n{\n${loop}\n}`;
  const functions = extractFunctions(project.sections.functions).map((fn) => {
    const usable = parameters.filter((port) => countIdentifier(fn.params, port.name) === 0);
    const body = parameterSnapshots(fn.body, usable, project.settings.parameterSnapshots);
    return `${fn.returnType} ${fn.name}(${fn.params})\n{\n${body}\n}`;
  }).join('\n\n');
  return {
    setup,
    loop,
    functions,
  };
}

export function getPreparedCode(project: BlockProject): PreparedCode {
  return prepareCode(project);
}

/** C++ model of Declare before FLProg adds instance suffixes to anchors. */
export function generateDeclarationPreview(project: BlockProject): string {
  const activePorts = project.ports.filter((port) => port.enabled);
  const linkedDeclarations = new Set(activePorts.map((port) => port.declarationId).filter(Boolean));
  const lines: string[] = [];
  project.declarations.forEach((declaration) => {
    const linkedPort = activePorts.find((port) => port.declarationId === declaration.id);
    if (declaration.kind === 'comment') return;
    if (declaration.kind === 'include') { lines.push(declaration.raw.trim()); return; }
    if (declaration.kind === 'define') {
      if (linkedPort && linkedPort.role !== 'variable') return;
      lines.push(`#define ${linkedPort?.name ?? declaration.name ?? ''} ${linkedPort?.defaultValue ?? declaration.value ?? ''}`.trim());
      return;
    }
    if (/^#/.test(declaration.raw.trim())) {
      lines.push(declaration.raw.trim());
      lines.push(`static const unsigned char __ubi_preprocessor_anchor_${declaration.position} = 0;`);
      return;
    }
    if (linkedDeclarations.has(declaration.id)) return;
    if (isStandaloneTypeDeclaration(declaration)) {
      lines.push(declaration.raw.trim());
      lines.push(`static const unsigned char __ubi_type_anchor_${declaration.position} = 0;`);
      return;
    }
    const parts = declarationParts(declaration);
    const prefix = parts.first && parts.name ? `${parts.first} ` : parts.first;
    const separator = parts.last.startsWith('=') ? ' ' : '';
    lines.push(`${prefix}${parts.name}${separator}${parts.last}`.trim());
  });
  activePorts.filter((port) => port.role === 'variable' && port.source !== 'define').sort((a, b) => a.position - b.position).forEach((port) => {
    lines.push(`${port.declarationType || port.type} ${port.name}${port.defaultValue.trim() ? ` = ${port.defaultValue.trim()}` : ''};`);
  });
  return lines.join('\n');
}

function declarationParts(declaration: Declaration): { first: string; name: string; last: string } {
  // Comments are not declarations in the FLProg editor. A trailing comment
  // must not hide the semicolon of an object constructor or variable.
  const raw = declaration.raw.trim().replace(/(;)\s*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*$/, '$1');
  if (declaration.kind === 'comment' || /^#/.test(raw)) return { first: '', name: '', last: raw };
  if (!raw.endsWith(';')) return { first: '', name: '', last: raw };

  const statement = raw.slice(0, -1).trim();
  const arrayMatch = statement.match(/^([A-Za-z_][A-Za-z0-9_:<>,\s\*&]*?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(\[[\s\S]*)$/);
  if (arrayMatch) return { first: arrayMatch[1].trim(), name: arrayMatch[2], last: `${arrayMatch[3]};` };

  const ctorMatch = statement.match(/^\s*([A-Za-z_][A-Za-z0-9_:<>,\s\*&]*?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(\([\s\S]*)$/);
  if (ctorMatch) return { first: ctorMatch[1].trim(), name: ctorMatch[2], last: `${ctorMatch[3]};` };

  let round = 0;
  let square = 0;
  let curly = 0;
  let equals = -1;
  const masked = maskNonCode(statement);
  for (let i = 0; i < masked.length; i += 1) {
    const ch = masked[i];
    if (ch === '(') round += 1;
    else if (ch === ')') round -= 1;
    else if (ch === '[') square += 1;
    else if (ch === ']') square -= 1;
    else if (ch === '{') curly += 1;
    else if (ch === '}') curly -= 1;
    else if (ch === '=' && round === 0 && square === 0 && curly === 0 && !/[=!<>]/.test(masked[i - 1] ?? '') && masked[i + 1] !== '=') {
      equals = i;
      break;
    }
  }
  const left = equals >= 0 ? statement.slice(0, equals).trim() : statement;
  const nameMatch = left.match(/\b([A-Za-z_][A-Za-z0-9_]*)\s*$/);
  if (nameMatch && nameMatch.index !== undefined) {
    return {
      first: left.slice(0, nameMatch.index).trim(),
      name: nameMatch[1],
      last: `${equals >= 0 ? `= ${statement.slice(equals + 1).trim()}` : ''};`,
    };
  }
  return { first: '', name: '', last: raw };
}

function isStandaloneTypeDeclaration(declaration: Declaration): boolean {
  const raw = declaration.raw.trim();
  if (/^typedef\b/.test(raw) || /^using\s+[A-Za-z_][A-Za-z0-9_]*\s*=/.test(raw)) return true;
  if (/^(?:struct|class|enum|union)\s+[A-Za-z_][A-Za-z0-9_]*\s*;$/.test(raw)) return true;
  return /^(?:template\s*<[^;{}]+>\s*)?(?:struct|class|enum(?:\s+class)?|union)\s+[A-Za-z_][A-Za-z0-9_]*[^;{]*\{/.test(raw);
}

function functionParameter(raw: string): { declare: string; name: string } {
  const clean = raw.trim();
  const match = clean.match(/\b([A-Za-z_][A-Za-z0-9_]*)(\s*(?:\[[^\]]*\])*)\s*(?:=\s*[\s\S]+)?$/);
  if (!match || match.index === undefined) return { declare: '', name: clean };
  return {
    declare: clean.slice(0, match.index).trim(),
    name: `${match[1]}${match[2].replace(/\s+/g, '')}`,
  };
}

function stableNumericBase(text: string): number {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
  return 150000000 + (Math.abs(hash) % 1000000);
}

export function generateUbi(project: BlockProject): ExportResult {
  const diagnostics = [...validateProject(project), ...analyzeMultipleInstances(project)];
  const prepared = prepareCode(project);
  const activePorts = project.ports.filter((port) => port.enabled);
  const inputs = activePorts.filter((port) => port.role === 'input').sort((a, b) => a.position - b.position);
  const outputs = activePorts.filter((port) => port.role === 'output').sort((a, b) => a.position - b.position);
  const parameters = activePorts.filter((port) => port.role === 'parameter').sort((a, b) => a.position - b.position);
  const variables = activePorts.filter((port) => port.role === 'variable' && port.source !== 'define').sort((a, b) => a.position - b.position);
  const linkedDeclarations = new Set(activePorts.map((port) => port.declarationId).filter(Boolean));
  let currentId = 0;
  const nextId = () => {
    currentId += 1;
    return currentId;
  };
  const rootId = 0;
  const codeBlockId = nextId();
  const mainUuidId = nextId();
  const blocksCollId = nextId();
  const labelId = nextId();
  const inputsCollId = nextId();

  const dataType = (port: BlockPort, id: number, indent = '\t\t\t\t\t') => (
    `${indent}<sixx.object sixx.id="${id}" sixx.name="type" sixx.type="${TYPE_CLASS[port.type] ?? 'IntegerDataType'}" sixx.env="Arduino" >\n${indent}</sixx.object>\n`
  );

  const portComment = (port: BlockPort) => {
    const label = port.label.trim();
    const comment = port.comment.trim();
    if (label && label !== port.name && comment && comment !== label) return `${label}: ${comment}`;
    return comment || (label !== port.name ? label : '');
  };

  let inputsXml = '';
  const makeInput = (port: BlockPort, systemEnable = false) => {
    const adaptorId = nextId();
    const objectId = nextId();
    const typeId = nextId();
    const nameId = nextId();
    const idInObjectId = nextId();
    const commentId = nextId();
    const adaptorUuidId = nextId();
    const name = systemEnable ? 'En' : port.name;
    const typePort = systemEnable ? { ...port, type: 'bool' } : port;
    inputsXml += `\t\t\t<sixx.object sixx.id="${adaptorId}" sixx.type="InputsOutputsAdaptorForUserBlock" sixx.env="Arduino" >\n`;
    inputsXml += `\t\t\t\t<sixx.object sixx.id="${objectId}" sixx.name="object" sixx.type="UniversalBlockInputOutput" sixx.env="Arduino" >\n`;
    inputsXml += `\t\t\t\t\t<sixx.object sixx.name="block" sixx.idref="${codeBlockId}" />\n`;
    inputsXml += dataType(typePort, typeId);
    inputsXml += `\t\t\t\t\t<sixx.object sixx.name="isInput" sixx.type="True" sixx.env="Core" />\n`;
    inputsXml += `\t\t\t\t\t<sixx.object sixx.id="${nameId}" sixx.name="name" sixx.type="String" sixx.env="Core" >${xmlEscape(name)}</sixx.object>\n`;
    inputsXml += `\t\t\t\t\t<sixx.object sixx.name="isNot" sixx.type="False" sixx.env="Core" />\n`;
    inputsXml += `\t\t\t\t\t<sixx.object sixx.id="${idInObjectId}" sixx.name="id" sixx.type="String" sixx.env="Core" >${uuid()}</sixx.object>\n`;
    inputsXml += `\t\t\t\t</sixx.object>\n`;
    inputsXml += `\t\t\t\t<sixx.object sixx.id="${commentId}" sixx.name="comment" sixx.type="String" sixx.env="Core" >${xmlEscape(systemEnable ? 'Разрешение выполнения блока' : portComment(port))}</sixx.object>\n`;
    inputsXml += `\t\t\t\t<sixx.object sixx.id="${adaptorUuidId}" sixx.name="id" sixx.type="String" sixx.env="Core" >${uuid()}</sixx.object>\n`;
    inputsXml += `\t\t\t</sixx.object>\n`;
  };
  if (project.settings.enableInput) makeInput({ ...activePorts[0], name: 'En', type: 'bool', label: 'En', comment: '' } as BlockPort, true);
  inputs.forEach((port) => makeInput(port));

  const outputsCollId = nextId();
  let outputsXml = '';
  const numericBase = stableNumericBase(project.id || project.name);
  outputs.forEach((port, index) => {
    const adaptorId = nextId();
    const objectId = nextId();
    const sourceId = nextId();
    const typeId = nextId();
    const nameId = nextId();
    const commentId = nextId();
    const outputUuidId = nextId();
    outputsXml += `\t\t\t<sixx.object sixx.id="${adaptorId}" sixx.type="InputsOutputsAdaptorForUserBlock" sixx.env="Arduino" >\n`;
    outputsXml += `\t\t\t\t<sixx.object sixx.id="${objectId}" sixx.name="object" sixx.type="UniversalBlockInputOutput" sixx.env="Arduino" >\n`;
    outputsXml += `\t\t\t\t\t<sixx.object sixx.id="${sourceId}" sixx.name="id" sixx.type="SmallInteger" sixx.env="Core" >${numericBase + index * 1000}</sixx.object>\n`;
    outputsXml += `\t\t\t\t\t<sixx.object sixx.name="block" sixx.idref="${codeBlockId}" />\n`;
    outputsXml += dataType(port, typeId);
    outputsXml += `\t\t\t\t\t<sixx.object sixx.name="isInput" sixx.type="False" sixx.env="Core" />\n`;
    outputsXml += `\t\t\t\t\t<sixx.object sixx.id="${nameId}" sixx.name="name" sixx.type="String" sixx.env="Core" >${xmlEscape(port.name)}</sixx.object>\n`;
    outputsXml += `\t\t\t\t\t<sixx.object sixx.name="isNot" sixx.type="False" sixx.env="Core" />\n`;
    outputsXml += `\t\t\t\t\t<sixx.object sixx.name="nameCash" sixx.idref="${nameId}" />\n`;
    outputsXml += `\t\t\t\t</sixx.object>\n`;
    outputsXml += `\t\t\t\t<sixx.object sixx.id="${commentId}" sixx.name="comment" sixx.type="String" sixx.env="Core" >${xmlEscape(portComment(port))}</sixx.object>\n`;
    outputsXml += `\t\t\t\t<sixx.object sixx.id="${outputUuidId}" sixx.name="id" sixx.type="String" sixx.env="Core" >${uuid()}</sixx.object>\n`;
    outputsXml += `\t\t\t</sixx.object>\n`;
  });

  const varsCollId = nextId();
  const nameStrId = nextId();
  const infoId = nextId();
  const infoStrId = nextId();
  const runsId = nextId();
  const runsArrayId = nextId();
  const runsValueId = nextId();
  const valuesArrayId = nextId();
  const paramsCollId = nextId();
  let paramsXml = '';
  parameters.forEach((port) => {
    const adaptorId = nextId();
    const parameterId = nextId();
    const parameterNameId = nextId();
    const parameterTypeId = nextId();
    const defaultValueId = nextId();
    const commentId = nextId();
    const parameterUuidId = nextId();
    const adaptorUuidId = nextId();
    const number = cleanCppNumber(port);
    if (!number.valid) {
      diagnostics.push({
        id: makeId('diag'), level: 'error', title: `Некорректное значение параметра ${port.name}`,
        detail: `«${port.defaultValue}» нельзя записать в числовое поле SIXX. Исправьте значение по умолчанию.`, portId: port.id,
      });
    }
    paramsXml += `\t\t\t\t<sixx.object sixx.id="${adaptorId}" sixx.type="InputsOutputsAdaptorForUserBlock" sixx.env="Arduino" >\n`;
    paramsXml += `\t\t\t\t\t<sixx.object sixx.id="${parameterId}" sixx.name="object" sixx.type="UserBlockParametr" sixx.env="Arduino" >\n`;
    paramsXml += `\t\t\t\t\t\t<sixx.object sixx.id="${parameterNameId}" sixx.name="name" sixx.type="String" sixx.env="Core" >${xmlEscape(port.name)}</sixx.object>\n`;
    paramsXml += dataType(port, parameterTypeId, '\t\t\t\t\t\t');
    paramsXml += `\t\t\t\t\t\t<sixx.object sixx.name="hasDefaultValue" sixx.type="True" sixx.env="Core" />\n`;
    if (port.type === 'String') {
      paramsXml += `\t\t\t\t\t\t<sixx.object sixx.id="${defaultValueId}" sixx.name="stringDefaultValue" sixx.type="String" sixx.env="Core" >${xmlEscape(unquote(port.defaultValue))}</sixx.object>\n`;
    } else {
      paramsXml += `\t\t\t\t\t\t<sixx.object sixx.id="${defaultValueId}" sixx.name="numberDefaultValue" sixx.type="${number.kind}" sixx.env="Core" >${number.valid ? xmlEscape(number.value) : '0'}</sixx.object>\n`;
    }
    paramsXml += `\t\t\t\t\t\t<sixx.object sixx.name="hasUpRange" sixx.type="False" sixx.env="Core" />\n`;
    paramsXml += `\t\t\t\t\t\t<sixx.object sixx.name="hasDownRange" sixx.type="False" sixx.env="Core" />\n`;
    paramsXml += `\t\t\t\t\t\t<sixx.object sixx.id="${commentId}" sixx.name="comment" sixx.type="String" sixx.env="Core" >${xmlEscape(portComment(port))}</sixx.object>\n`;
    paramsXml += `\t\t\t\t\t\t<sixx.object sixx.id="${parameterUuidId}" sixx.name="id" sixx.type="String" sixx.env="Core" >${uuid()}</sixx.object>\n`;
    paramsXml += `\t\t\t\t\t</sixx.object>\n`;
    paramsXml += `\t\t\t\t\t<sixx.object sixx.id="${adaptorUuidId}" sixx.name="id" sixx.type="String" sixx.env="Core" >${uuid()}</sixx.object>\n`;
    paramsXml += `\t\t\t\t</sixx.object>\n`;
  });

  const loopPartId = nextId();
  const loopCodeId = nextId();
  const setupPartId = nextId();
  const setupCodeId = nextId();
  const declarePartId = nextId();
  const declareCollId = nextId();
  let declareXml = '';

  const standardDeclaration = (first: string, name: string, last: string) => {
    const declarationId = nextId();
    const declarationNameId = nextId();
    const declarationLastId = nextId();
    const declarationFirstId = nextId();
    declareXml += `\t\t\t\t\t<sixx.object sixx.id="${declarationId}" sixx.type="CodeUserBlockDeclareStandartBlock" sixx.env="Arduino" >\n`;
    declareXml += `\t\t\t\t\t\t<sixx.object sixx.id="${declarationNameId}" sixx.name="name" sixx.type="String" sixx.env="Core" >${xmlEscape(name)}</sixx.object>\n`;
    declareXml += `\t\t\t\t\t\t<sixx.object sixx.id="${declarationLastId}" sixx.name="lastPart" sixx.type="String" sixx.env="Core" >${codeEscape(last)}</sixx.object>\n`;
    declareXml += `\t\t\t\t\t\t<sixx.object sixx.id="${declarationFirstId}" sixx.name="firstPart" sixx.type="String" sixx.env="Core" >${codeEscape(first)}</sixx.object>\n`;
    declareXml += `\t\t\t\t\t</sixx.object>\n`;
  };
  const defineDeclaration = (directive: string, name: string, last?: string) => {
    const declarationId = nextId();
    const defineId = nextId();
    const nameId = nextId();
    defineXmlStart();
    function defineXmlStart() {
      declareXml += `\t\t\t\t\t<sixx.object sixx.id="${declarationId}" sixx.type="CodeUserBlockDeclareDefineBlock" sixx.env="Arduino" >\n`;
      declareXml += `\t\t\t\t\t\t<sixx.object sixx.id="${defineId}" sixx.name="define" sixx.type="String" sixx.env="Core" >${codeEscape(directive)}</sixx.object>\n`;
      declareXml += `\t\t\t\t\t\t<sixx.object sixx.id="${nameId}" sixx.name="name" sixx.type="String" sixx.env="Core" >${xmlEscape(name)}</sixx.object>\n`;
      if (last !== undefined) {
        const lastId = nextId();
        declareXml += `\t\t\t\t\t\t<sixx.object sixx.id="${lastId}" sixx.name="lastPart" sixx.type="String" sixx.env="Core" >${codeEscape(last)}</sixx.object>\n`;
      }
      declareXml += `\t\t\t\t\t</sixx.object>\n`;
    }
  };

  project.declarations.forEach((declaration) => {
    const linkedPort = activePorts.find((port) => port.declarationId === declaration.id);
    // Standalone comments belong to documentation, not DeclareStandartBlock.
    // Empty first/name fields are rejected by some FLProg 9.x compilers.
    if (declaration.kind === 'comment') return;
    if (declaration.kind === 'include') {
      const include = declaration.raw.match(/#include\s*([\s\S]+)/)?.[1]?.trim() ?? '';
      defineDeclaration('#include', include);
      return;
    }
    if (declaration.kind === 'define') {
      if (linkedPort && linkedPort.role !== 'variable') return;
      const name = linkedPort?.name ?? declaration.name ?? '';
      const value = linkedPort?.defaultValue ?? declaration.value ?? '';
      defineDeclaration('#define', name, value);
      return;
    }
    if (/^#/.test(declaration.raw.trim())) {
      // #error/#warning/#if/#pragma etc. are not named FLProg declarations.
      // Passing their payload as `name` makes FLProg append an instance suffix
      // after a string literal: #error "…"_100360687_2. Preserve the complete
      // directive verbatim and use a harmless named anchor instead.
      const rawDirective = declaration.raw.trim().replace(/(;)\s*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*$/, '$1');
      standardDeclaration(`${rawDirective}\nstatic const unsigned char`, `__ubi_preprocessor_anchor_${declaration.position}`, '= 0;');
      return;
    }
    if (linkedDeclarations.has(declaration.id)) return;
    if (isStandaloneTypeDeclaration(declaration)) {
      // FLProg appends an instance suffix to DeclareStandartBlock.name. A C++
      // type tag must NOT receive that suffix independently from its usages.
      // Keep the type in firstPart and give FLProg a harmless anchor instead.
      const rawType = declaration.raw.trim().replace(/(;)\s*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)\s*$/, '$1');
      standardDeclaration(`${rawType}\nstatic const unsigned char`, `__ubi_type_anchor_${declaration.position}`, '= 0;');
      return;
    }
    const parts = declarationParts(declaration);
    standardDeclaration(parts.first, parts.name, parts.last);
  });
  variables.forEach((port) => {
    const suffix = port.defaultValue.trim() ? `= ${port.defaultValue.trim()};` : ';';
    standardDeclaration(port.declarationType || port.type, port.name, suffix);
  });

  const funcPartId = nextId();
  const funcCollId = nextId();
  let functionsXml = '';
  const customFunctions = extractFunctions(prepared.functions);
  customFunctions.forEach((fn) => {
    const functionId = nextId();
    const bodyId = nextId();
    const prototypeId = nextId();
    const returnTypeId = nextId();
    const functionNameId = nextId();
    const parametersCollId = nextId();
    functionsXml += `\t\t\t\t\t<sixx.object sixx.id="${functionId}" sixx.type="CodeUserBlockFunction" sixx.env="Arduino" >\n`;
    functionsXml += `\t\t\t\t\t<sixx.object sixx.id="${bodyId}" sixx.name="functionBody" sixx.type="String" sixx.env="Core" >${codeEscape(fn.body)}</sixx.object>\n`;
    functionsXml += `\t\t\t\t\t<sixx.object sixx.id="${prototypeId}" sixx.name="parsesFunctionName" sixx.type="CodeUserBlockFunctionName" sixx.env="Arduino" >\n`;
    functionsXml += `\t\t\t\t\t\t<sixx.object sixx.id="${returnTypeId}" sixx.name="declare" sixx.type="String" sixx.env="Core" >${xmlEscape(fn.returnType)}</sixx.object>\n`;
    functionsXml += `\t\t\t\t\t\t<sixx.object sixx.id="${functionNameId}" sixx.name="name" sixx.type="String" sixx.env="Core" >${xmlEscape(fn.name)}</sixx.object>\n`;
    functionsXml += `\t\t\t\t\t\t<sixx.object sixx.id="${parametersCollId}" sixx.name="parametrs" sixx.type="OrderedCollection" sixx.env="Core" >\n`;
    splitTopLevel(fn.params).map((item) => item.trim()).filter(Boolean).forEach((rawParameter) => {
      const parameter = functionParameter(rawParameter);
      const parameterId = nextId();
      const parameterTypeId = nextId();
      const parameterNameId = nextId();
      functionsXml += `\t\t\t\t\t\t\t<sixx.object sixx.id="${parameterId}" sixx.type="CodeUserBlockFunctionParametr" sixx.env="Arduino" >\n`;
      functionsXml += `\t\t\t\t\t\t\t\t<sixx.object sixx.id="${parameterTypeId}" sixx.name="declare" sixx.type="String" sixx.env="Core" >${xmlEscape(parameter.declare)}</sixx.object>\n`;
      functionsXml += `\t\t\t\t\t\t\t\t<sixx.object sixx.id="${parameterNameId}" sixx.name="name" sixx.type="String" sixx.env="Core" >${xmlEscape(parameter.name)}</sixx.object>\n`;
      functionsXml += `\t\t\t\t\t\t\t</sixx.object>\n`;
    });
    functionsXml += `\t\t\t\t\t\t</sixx.object>\n\t\t\t\t\t</sixx.object>\n\t\t\t\t\t</sixx.object>\n`;
  });
  if (prepared.functions.trim() && !customFunctions.length) {
    diagnostics.push({
      id: makeId('diag'), level: 'error', title: 'Не удалось разобрать Functions',
      detail: 'Проверьте сигнатуры и парность скобок. Функция должна иметь тип возврата, имя, список параметров и тело.', section: 'functions',
    });
  }

  const librariesId = nextId();
  const baseDescription = project.description.trim() || `Блок ${project.label || project.name}. Создан в UBI Forge для FLProg 9.7.1.`;
  const metadata = [
    project.version.trim() ? `Версия: ${project.version.trim()}` : '',
    project.author.trim() ? `Автор: ${project.author.trim()}` : '',
  ].filter(Boolean).join('\n');
  const description = metadata ? `${baseDescription}\n\n${metadata}` : baseDescription;
  const descriptionEncoded = descriptionEscape(description);
  let xml = `<sixx.object sixx.id="${rootId}" sixx.type="BlocksLibraryElement" sixx.env="Arduino" >\n`;
  xml += `\t<sixx.object sixx.id="${codeBlockId}" sixx.name="typeClass" sixx.type="CodeUserBlock" sixx.env="Arduino" >\n`;
  xml += `\t\t<sixx.object sixx.id="${blocksCollId}" sixx.name="blocks" sixx.type="OrderedCollection" sixx.env="Core" ></sixx.object>\n`;
  xml += `\t\t<sixx.object sixx.id="${labelId}" sixx.name="label" sixx.type="String" sixx.env="Core" >${xmlEscape(project.label || project.name)}</sixx.object>\n`;
  xml += inputsXml
    ? `\t\t<sixx.object sixx.id="${inputsCollId}" sixx.name="inputs" sixx.type="OrderedCollection" sixx.env="Core" >\n${inputsXml}\t\t</sixx.object>\n`
    : `\t\t<sixx.object sixx.id="${inputsCollId}" sixx.name="inputs" sixx.type="OrderedCollection" sixx.env="Core" ></sixx.object>\n`;
  xml += outputsXml
    ? `\t\t<sixx.object sixx.id="${outputsCollId}" sixx.name="outputs" sixx.type="OrderedCollection" sixx.env="Core" >\n${outputsXml}\t\t</sixx.object>\n`
    : `\t\t<sixx.object sixx.id="${outputsCollId}" sixx.name="outputs" sixx.type="OrderedCollection" sixx.env="Core" ></sixx.object>\n`;
  xml += `\t\t<sixx.object sixx.id="${varsCollId}" sixx.name="variables" sixx.type="OrderedCollection" sixx.env="Core" ></sixx.object>\n`;
  xml += `\t\t<sixx.object sixx.id="${mainUuidId}" sixx.name="id" sixx.type="String" sixx.env="Core" >${uuid()}</sixx.object>\n`;
  xml += `\t\t<sixx.object sixx.id="${nameStrId}" sixx.name="name" sixx.type="String" sixx.env="Core" >${xmlEscape(project.name)}</sixx.object>\n`;
  xml += `\t\t<sixx.object sixx.id="${infoId}" sixx.name="info" sixx.type="Text" sixx.env="Core" >\n`;
  xml += `\t\t\t<sixx.object sixx.id="${infoStrId}" sixx.name="string" sixx.type="String" sixx.env="Core" >${descriptionEncoded}</sixx.object>\n`;
  xml += `\t\t\t<sixx.object sixx.id="${runsId}" sixx.name="runs" sixx.type="RunArray" sixx.env="Core" >\n`;
  xml += `\t\t\t\t<sixx.object sixx.id="${runsArrayId}" sixx.name="runs" sixx.type="Array" sixx.env="Core" >\n`;
  xml += `\t\t\t\t\t<sixx.object sixx.id="${runsValueId}" sixx.type="SmallInteger" sixx.env="Core" >${descriptionEncoded.length}</sixx.object>\n`;
  xml += `\t\t\t\t</sixx.object>\n\t\t\t\t<sixx.object sixx.id="${valuesArrayId}" sixx.name="values" sixx.type="Array" sixx.env="Core" >\n`;
  xml += `\t\t\t\t\t<sixx.object sixx.type="UndefinedObject" sixx.env="Core" />\n\t\t\t\t</sixx.object>\n\t\t\t</sixx.object>\n\t\t</sixx.object>\n`;
  xml += paramsXml
    ? `\t\t<sixx.object sixx.id="${paramsCollId}" sixx.name="parametrs" sixx.type="OrderedCollection" sixx.env="Core" >\n${paramsXml}\t\t</sixx.object>\n`
    : `\t\t<sixx.object sixx.id="${paramsCollId}" sixx.name="parametrs" sixx.type="OrderedCollection" sixx.env="Core" ></sixx.object>\n`;
  xml += `\t\t<sixx.object sixx.id="${loopCodeId}" sixx.name="code" sixx.type="String" sixx.env="Core" >${codeEscape(prepared.loop)}</sixx.object>\n`;
  xml += `\t\t<sixx.object sixx.id="${setupCodeId}" sixx.name="code" sixx.type="String" sixx.env="Core" >${codeEscape(prepared.setup)}</sixx.object>\n`;
  xml += `\t\t<sixx.object sixx.id="${loopPartId}" sixx.name="loopCodePart" sixx.type="CodeUserBlockLoopCodePart" sixx.env="Arduino" >\n`;
  xml += `\t\t\t<sixx.object sixx.name="code" sixx.idref="${loopCodeId}" />\n\t\t</sixx.object>\n`;
  xml += `\t\t<sixx.object sixx.id="${setupPartId}" sixx.name="setupCodePart" sixx.type="CodeUserBlockSetupCodePart" sixx.env="Arduino" >\n`;
  xml += `\t\t\t<sixx.object sixx.name="code" sixx.idref="${setupCodeId}" />\n\t\t</sixx.object>\n`;
  xml += `\t\t<sixx.object sixx.id="${declarePartId}" sixx.name="declareCodePart" sixx.type="CodeUserBlockDeclareCodePart" sixx.env="Arduino" >\n`;
  xml += `\t\t\t<sixx.object sixx.id="${declareCollId}" sixx.name="code" sixx.type="OrderedCollection" sixx.env="Core" >\n${declareXml}\t\t\t</sixx.object>\n\t\t</sixx.object>\n`;
  xml += `\t\t<sixx.object sixx.id="${funcPartId}" sixx.name="functionCodePart" sixx.type="CodeUserBlockFunctuinCodePart" sixx.env="Arduino" >\n`;
  xml += `\t\t\t<sixx.object sixx.id="${funcCollId}" sixx.name="code" sixx.type="OrderedCollection" sixx.env="Core" >\n${functionsXml}\t\t\t</sixx.object>\n\t\t</sixx.object>\n`;
  xml += `\t\t<sixx.object sixx.id="${librariesId}" sixx.name="userLibraries" sixx.type="OrderedCollection" sixx.env="Core" ></sixx.object>\n`;
  xml += `\t\t<sixx.object sixx.name="notCanManyUse" sixx.type="${project.settings.allowMultipleInstances ? 'False' : 'True'}" sixx.env="Core" />\n`;
  xml += `\t</sixx.object>\n</sixx.object>\n`;

  const checks = inspectUbiXml(xml);
  const invalidSignatures = customFunctions.filter((fn) => /^[A-Za-z_][A-Za-z0-9_:]*\s*>\s+/.test(fn.returnType));
  checks.push({
    label: 'Сигнатуры функций',
    ok: invalidSignatures.length === 0,
    detail: invalidSignatures.length ? `Повреждены: ${invalidSignatures.map((fn) => fn.name).join(', ')}` : `${customFunctions.length} функций без фрагментов #include`,
  });
  const typeCount = project.declarations.filter(isStandaloneTypeDeclaration).length;
  checks.push({
    label: 'Совместимость типов C++',
    ok: true,
    detail: typeCount ? `${typeCount} объявлений struct/typedef/using сохранены без переименования` : 'Самостоятельных объявлений типов нет',
  });
  const preprocessorCount = project.declarations.filter((item) => /^#(?!include\b|define\b)/.test(item.raw.trim())).length;
  const preprocessorAnchors = (xml.match(/__ubi_preprocessor_anchor_/g) ?? []).length;
  checks.push({
    label: 'Директивы препроцессора',
    ok: preprocessorCount === preprocessorAnchors,
    detail: preprocessorCount === preprocessorAnchors
      ? `${preprocessorCount} директив сохранены без суффиксов экземпляра`
      : `Директив: ${preprocessorCount}, anchors: ${preprocessorAnchors}`,
  });
  checks.forEach((check) => {
    if (!check.ok) diagnostics.push({ id: makeId('diag'), level: 'error', title: check.label, detail: check.detail });
  });
  return {
    xml,
    bytes: 2 + xml.length * 2,
    diagnostics,
    checks: [
      ...checks,
      { label: 'Кодировка UTF-16LE + BOM', ok: true, detail: `${(2 + xml.length * 2).toLocaleString('ru-RU')} байт при скачивании` },
      { label: 'Целевая версия', ok: true, detail: 'Code Basic, SIXX XML для FLProg 9.7.1' },
    ],
  };
}

function inspectUbiXml(xml: string): Array<{ label: string; ok: boolean; detail: string }> {
  const ids = new Set<string>();
  const duplicates: string[] = [];
  Array.from(xml.matchAll(/sixx\.id="([^"]+)"/g)).forEach((match) => {
    if (ids.has(match[1])) duplicates.push(match[1]);
    ids.add(match[1]);
  });
  const missingRefs = Array.from(xml.matchAll(/sixx\.idref="([^"]+)"/g))
    .map((match) => match[1])
    .filter((id) => !ids.has(id));
  const emptyDeclarations = Array.from(xml.matchAll(/<sixx\.object sixx\.id="\d+" sixx\.type="CodeUserBlockDeclareStandartBlock"[\s\S]*?<sixx\.object sixx\.id="\d+" sixx\.name="name"[^>]*>([\s\S]*?)<\/sixx\.object>/g))
    .filter((match) => !match[1].trim()).length;
  let xmlOk = true;
  let xmlDetail = 'DOMParser: корректный XML, корневой BlocksLibraryElement';
  if (typeof DOMParser !== 'undefined') {
    // Native FLProg SIXX uses the sixx: prefix without declaring a namespace.
    // Add it only to this in-memory validation copy, never to the exported file.
    const validationXml = xml.replace('<sixx.object ', '<sixx.object xmlns:sixx="urn:flprog:sixx" ');
    const document = new DOMParser().parseFromString(validationXml, 'application/xml');
    const parserError = document.querySelector('parsererror');
    xmlOk = !parserError && document.documentElement.getAttribute('sixx.type') === 'BlocksLibraryElement';
    if (parserError) xmlDetail = parserError.textContent?.slice(0, 240) || 'Ошибка XML';
    else if (!xmlOk) xmlDetail = 'Не найден корневой BlocksLibraryElement';
  }
  return [
    { label: 'Структура XML', ok: xmlOk, detail: xmlDetail },
    { label: 'Уникальность SIXX ID', ok: duplicates.length === 0, detail: duplicates.length ? `Повторы: ${[...new Set(duplicates)].join(', ')}` : `${ids.size} уникальных объектов` },
    { label: 'Целостность ссылок', ok: missingRefs.length === 0, detail: missingRefs.length ? `Нет объектов: ${[...new Set(missingRefs)].join(', ')}` : 'Все sixx.idref разрешены' },
    { label: 'Declare без пустых имён', ok: emptyDeclarations === 0, detail: emptyDeclarations ? `${emptyDeclarations} нестандартных объявлений требуют ручной правки` : 'Все объекты Declare имеют идентификатор' },
  ];
}

export function stringToUtf16LeBlob(text: string): Blob {
  const buffer = new ArrayBuffer(2 + text.length * 2);
  const view = new DataView(buffer);
  view.setUint16(0, 0xfeff, true);
  for (let i = 0; i < text.length; i += 1) view.setUint16(2 + i * 2, text.charCodeAt(i), true);
  return new Blob([buffer], { type: 'application/octet-stream' });
}

export function safeFileName(name: string): string {
  return (name.trim() || 'CustomBlock').replace(/\s+/g, '_').replace(/[^A-Za-z0-9_\-]/g, '_');
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadUbi(project: BlockProject): ExportResult {
  const result = generateUbi(project);
  downloadBlob(stringToUtf16LeBlob(result.xml), `${safeFileName(project.name)}.ubi`);
  return result;
}

/** A standalone sketch for checking converted logic in Arduino IDE. */
export function generateVerificationSketch(project: BlockProject): string {
  const prepared = prepareCode(project);
  const active = project.ports.filter((port) => port.enabled);
  const globals: string[] = [];
  const emitted = new Set<string>();
  const typedDeclaration = (port: BlockPort) => {
    let value = port.defaultValue;
    if (!value) value = port.type === 'String' ? '""' : ['float', 'double'].includes(port.type) ? '0.0' : port.type === 'bool' ? 'false' : '0';
    return `${port.role === 'variable' ? (port.declarationType || port.type) : port.type} ${port.name} = ${value};`;
  };
  // Keep generated declarations at their original source positions: global
  // constructors are allowed to refer to constants declared immediately above.
  project.declarations.forEach((declaration) => {
    const port = active.find((item) => item.declarationId === declaration.id);
    if (!port) {
      globals.push(declaration.raw);
      return;
    }
    emitted.add(port.id);
    if (port.role === 'parameter') return;
    if (port.source === 'define' && port.role === 'variable') globals.push(`#define ${port.name} ${port.defaultValue}`.trim());
    else globals.push(typedDeclaration(port));
  });
  active.filter((port) => !emitted.has(port.id)).forEach((port) => {
    if (port.role === 'parameter') return;
    if (port.source === 'define' && port.role === 'variable') globals.push(`#define ${port.name} ${port.defaultValue}`.trim());
    else globals.push(typedDeclaration(port));
  });
  if (project.settings.enableInput) globals.push('bool En = true;');
  const parameters = active.filter((port) => port.role === 'parameter');
  const substituteParameters = (code: string) => parameters.reduce((text, port) => {
    let literal: string;
    if (port.type === 'String') literal = JSON.stringify(unquote(port.defaultValue));
    else {
      const number = cleanCppNumber(port);
      literal = number.valid ? number.value : (port.defaultValue.trim() || '0');
    }
    return renameIdentifier(text, port.name, literal);
  }, code);
  const globalCode = substituteParameters(globals.join('\n'));
  const setupCode = substituteParameters(prepared.setup);
  const loopCode = substituteParameters(prepared.loop);
  const functionsCode = substituteParameters(prepared.functions);
  return `/* Проверочный скетч, созданный UBI Forge.\n * Это НЕ вывод компилятора FLProg: он нужен для отдельной проверки логики в Arduino IDE.\n * Параметры текстом заменены значениями по умолчанию, как в Code Basic.\n * Блок: ${project.label || project.name}\n */\n\n${globalCode}\n\nvoid setup()\n{\n${setupCode}\n}\n\nvoid loop()\n{\n${loopCode}\n}\n\n${functionsCode}\n`;
}
