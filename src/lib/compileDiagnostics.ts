import type { BlockProject, SectionKey } from '../types';
import { countIdentifier } from './arduinoParser';

export interface CompileIssue {
  id: string;
  severity: 'error' | 'warning';
  title: string;
  explanation: string;
  recommendation: string;
  compilerLine: string;
  identifier?: string;
  section?: SectionKey;
  portId?: string;
  canDisableSnapshots?: boolean;
  canEnableIsolation?: boolean;
}

interface RuleContext {
  line: string;
  project: BlockProject;
  identifier?: string;
}

function locate(context: RuleContext): Pick<CompileIssue, 'section' | 'portId'> {
  const { project, identifier } = context;
  if (!identifier || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(identifier)) return {};
  const port = project.ports.find((item) => item.name === identifier);
  const sections: SectionKey[] = ['declare', 'setup', 'loop', 'functions'];
  const section = sections.find((key) => countIdentifier(project.sections[key], identifier) > 0);
  return { section, portId: port?.id };
}

function issue(context: RuleContext, data: Omit<CompileIssue, 'id' | 'compilerLine' | 'severity'> & { severity?: 'error' | 'warning' }): CompileIssue {
  return {
    id: `${context.line.slice(0, 80)}_${data.title}`,
    severity: data.severity ?? 'error',
    title: data.title,
    explanation: data.explanation,
    recommendation: data.recommendation,
    compilerLine: context.line,
    identifier: context.identifier,
    ...locate(context),
    canDisableSnapshots: data.canDisableSnapshots,
    canEnableIsolation: data.canEnableIsolation,
    section: data.section ?? locate(context).section,
    portId: data.portId ?? locate(context).portId,
  };
}

function identifierFrom(line: string): string | undefined {
  const patterns = [
    /['‘`]([A-Za-z_][A-Za-z0-9_]*)['’`]\s+was not declared/i,
    /['‘`]([A-Za-z_][A-Za-z0-9_]*)['’`]\s+(?:has not been declared|is not a member)/i,
    /conflicting declaration\s+['‘`]?([A-Za-z_][A-Za-z0-9_]*)/i,
    /redefinition of\s+['‘`]?([A-Za-z_][A-Za-z0-9_]*)/i,
    /previous declaration of\s+['‘`]?([A-Za-z_][A-Za-z0-9_]*)/i,
    /['‘`]([A-Za-z_][A-Za-z0-9_]*)['’`]\s+does not name a type/i,
    /expected primary-expression before\s+['‘`]?([A-Za-z_][A-Za-z0-9_]*)/i,
  ];
  return patterns.map((pattern) => line.match(pattern)?.[1]).find(Boolean);
}

/** Rule-based diagnostics for real avr-gcc / xtensa-g++ / FLProg messages. */
export function analyzeCompileLog(log: string, project: BlockProject): CompileIssue[] {
  const lines = log.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const issues: CompileIssue[] = [];
  const seen = new Set<string>();
  const add = (value: CompileIssue) => {
    const key = `${value.title}|${value.identifier ?? ''}|${value.section ?? ''}`;
    if (!seen.has(key)) { seen.add(key); issues.push(value); }
  };

  lines.forEach((line) => {
    if (!/(?:error|fatal|message not understood|exception|ошибка)/i.test(line)) return;
    const context: RuleContext = { line, project, identifier: identifierFrom(line) };
    const include = line.match(/([A-Za-z0-9_./+-]+\.h(?:pp)?)\s*:\s*No such file or directory/i)?.[1]
      ?? line.match(/fatal error:\s*([^:\s]+)\s*:/i)?.[1];
    if (include) {
      add(issue({ ...context, identifier: include }, {
        title: `Не найдена библиотека ${include}`,
        explanation: 'Препроцессор не находит заголовочный файл в Arduino IDE, которую использует FLProg. Блок импортирован правильно, но внешняя зависимость не установлена.',
        recommendation: `Установите библиотеку, содержащую ${include}, через Менеджер библиотек Arduino IDE. После установки перезапустите FLProg и повторите компиляцию.`,
        section: 'declare',
      }));
      return;
    }
    if (/LOAD_GFXFF/i.test(line) || (/^\s*#error\b/i.test(line) && /TFT|GFXFF|fonts/i.test(line))) {
      add(issue(context, {
        title: 'TFT_eSPI: не включён LOAD_GFXFF',
        explanation: 'GFXFF-шрифты отключены в активной конфигурации TFT_eSPI. Суффикс вроде _100360687_2 после #error был дополнительным дефектом старого экспорта директив препроцессора.',
        recommendation: 'В активном User_Setup.h библиотеки TFT_eSPI раскомментируйте #define LOAD_GFXFF, сохраните файл и замените блок новой версией .ubi. Если используется User_Setup_Select.h, измените подключённый там пользовательский setup-файл.',
        section: 'declare',
      }));
      return;
    }
    if (/does not name a type/i.test(line)) {
      const name = context.identifier ?? line.match(/['‘`]([A-Za-z_][A-Za-z0-9_]*)['’`]/)?.[1];
      add(issue({ ...context, identifier: name }, {
        title: `Тип ${name ?? 'неизвестно'} не объявлен или повреждён`,
        explanation: 'Компилятор не видит struct, class, typedef или using с таким именем. В старых файлах генератора объявление типа могло быть удалено вместе с сигнатурой функции либо переименовано отдельно от его использований.',
        recommendation: 'Скачайте .ubi заново после исправления парсера. В Declare объявление типа должно остаться без суффикса экземпляра, а тип возврата функции не должен содержать фрагменты вроде «h > void».',
        section: 'declare',
      }));
      return;
    }
    if (/was not declared in this scope|has not been declared/i.test(line)) {
      const name = context.identifier ?? line.match(/['‘`]([^'’`]+)['’`]/)?.[1];
      const port = project.ports.find((item) => item.name === name);
      add(issue({ ...context, identifier: name }, {
        title: `${name ?? 'Идентификатор'} не объявлен`,
        explanation: port
          ? `Элемент «${name}» присутствует в проекте UBI Forge с ролью «${port.role}». Ошибка указывает на отсутствие его объявления в итоговом скетче или на неудачную подстановку параметра.`
          : 'В итоговом скетче используется имя, для которого компилятор не видит переменную, тип или функцию.',
        recommendation: port?.role === 'parameter'
          ? 'Откройте свойства экземпляра в FLProg и задайте параметр. Если значение задано, отключите «Снимки параметров» и экспортируйте блок заново. Также проверьте, что имя параметра не изменено вручную в .ubi.'
          : 'Проверьте роль элемента и Declare. Для входа/выхода объявление создаёт FLProg; для внутренней переменной оно должно остаться в Declare.',
        canDisableSnapshots: project.settings.parameterSnapshots,
      }));
      return;
    }
    if (/conflicting declaration|redefinition of|redeclared as different kind|duplicate symbol/i.test(line)) {
      add(issue(context, {
        title: `Повторное объявление${context.identifier ? ` ${context.identifier}` : ''}`,
        explanation: 'Одно и то же имя объявлено FLProg и кодом пользовательского блока либо несколькими экземплярами в одной области видимости.',
        recommendation: 'Не оставляйте исходное объявление входа/выхода в Declare. Для локальных переменных Setup/Loop включите изоляцию. Внутренним переменным и функциям разных блоков задайте уникальные имена.',
        canEnableIsolation: !project.settings.isolateLoop,
      }));
      return;
    }
    if (/expected primary-expression|expected unqualified-id|expected .*before numeric constant|invalid suffix/i.test(line)) {
      add(issue(context, {
        title: 'Значение параметра попало в недопустимое место',
        explanation: 'Такая ошибка часто возникает, когда текстовая подстановка FLProg заменила имя переменной в объявлении, сигнатуре функции или рядом с другим литералом.',
        recommendation: 'Проверьте, нет ли локальной переменной или аргумента с именем параметра. Отключите снимки параметров для родной подстановки либо переименуйте конфликтующий локальный идентификатор.',
        canDisableSnapshots: project.settings.parameterSnapshots,
      }));
      return;
    }
    if (/no matching function for call|cannot convert|invalid conversion|no viable conversion|narrowing conversion/i.test(line)) {
      add(issue(context, {
        title: 'Несовместимость типов в вызове или преобразовании',
        explanation: 'Компилятор видит другой тип аргумента, чем ожидает функция. Для String-параметра причиной может быть подстановка литерала вместо объекта String.',
        recommendation: 'Сверьте тип контакта с прототипом функции. Для методов String включите снимки параметров; для чисел сравните Integer, Long, Byte и Float.',
      }));
      return;
    }
    if (/message not understood|declaringString|#isInput|sixx|smalltalk/i.test(line)) {
      add(issue(context, {
        title: 'Ошибка FLProg при чтении структуры блока',
        explanation: 'Это не сообщение GCC: сбой произошёл при обработке SIXX-объектов пользовательского блока.',
        recommendation: 'Скачайте блок заново после обновления генератора. Не редактируйте .ubi в текстовом редакторе и не меняйте его кодировку. Если ошибка сохраняется, проверьте Declare на пустые и нестандартные объявления.',
      }));
      return;
    }
    if (/expected\s*[;,(){}\[\]]|expected declaration|before ['‘`]?\}/i.test(line)) {
      add(issue(context, {
        title: 'Синтаксическая ошибка в итоговом скетче',
        explanation: 'В сгенерированном C++ нарушена структура выражения, объявления или скобок.',
        recommendation: 'Откройте строку из журнала в итоговом .ino. Проверьте завершение объявлений в Declare и отсутствие обёрток void setup()/void loop() внутри редактируемых секций.',
      }));
      return;
    }
    add(issue(context, {
      title: 'Ошибка компилятора',
      explanation: 'Строка содержит ошибку, но не совпала с правилами специализированного анализатора.',
      recommendation: 'Используйте текст строки и номер строки итогового .ino для поиска соответствующей секции. Ниже сохранён исходный журнал без сокращений.',
    }));
  });
  return issues;
}

export function compileReport(log: string, issues: CompileIssue[]): string {
  const lines = [
    'UBI Forge — отчёт анализа компиляции',
    `Распознано проблем: ${issues.length}`,
    'Анализ выполнен локальными правилами; это не повторная компиляция.',
    '',
    ...issues.flatMap((item, index) => [
      `${index + 1}. ${item.title}`,
      `Причина: ${item.explanation}`,
      `Действие: ${item.recommendation}`,
      item.section ? `Вероятная секция: ${item.section}` : '',
      `Строка компилятора: ${item.compilerLine}`,
      '',
    ]),
    '--- Исходный журнал ---',
    log,
  ];
  return lines.filter((line, index) => line || lines[index - 1] !== '').join('\n');
}
