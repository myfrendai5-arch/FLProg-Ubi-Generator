import type { BlockProject, Diagnostic, SectionKey } from '../types';
import { extractFunctions, makeId, maskNonCode } from './arduinoParser';

const TYPE_DECLARATION = '(?:const\\s+)?(?:bool|boolean|byte|char|short|int|long|float|double|size_t|u?int(?:8|16|32|64)_t|unsigned\\s+(?:int|long|char|short)|String)\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*(?:=[^;]*)?;';

function finding(
  level: Diagnostic['level'],
  title: string,
  detail: string,
  section?: SectionKey,
): Diagnostic {
  return { id: makeId('diag'), level, title, detail, section };
}

function localDeclarations(code: string): Array<{ name: string; index: number }> {
  const masked = maskNonCode(code);
  const regex = new RegExp(`(?:^|[;{}]\\s*)${TYPE_DECLARATION}`, 'gm');
  return Array.from(masked.matchAll(regex)).map((match) => ({ name: match[1], index: match.index ?? 0 }));
}

/**
 * Rules that specifically matter when the same Code Basic block is placed on
 * an FLProg board more than once. They inspect the actual project, not a mock.
 */
export function analyzeMultipleInstances(project: BlockProject): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  if (!project.settings.allowMultipleInstances) return diagnostics;

  (['setup', 'loop'] as SectionKey[]).forEach((section) => {
    if (project.settings.isolateLoop) return;
    const declarations = localDeclarations(project.sections[section]);
    declarations.forEach((declaration) => {
      diagnostics.push(finding(
        'error',
        `Экземпляры: повторное объявление ${declaration.name}`,
        `В ${section === 'setup' ? 'Setup' : 'Loop'} объявлена локальная переменная ${declaration.name}, а изоляция отключена. Второй экземпляр создаст конфликт в общей функции Arduino.`,
        section,
      ));
    });
  });

  const allCode = maskNonCode(`${project.sections.setup}\n${project.sections.loop}\n${project.sections.functions}`);
  const sharedResources: Array<{ pattern: RegExp; name: string; advice: string }> = [
    { pattern: /\battachInterrupt\s*\(/, name: 'attachInterrupt()', advice: 'Назначьте разные GPIO и обработчики либо ограничьте блок одним экземпляром.' },
    { pattern: /\bdetachInterrupt\s*\(/, name: 'detachInterrupt()', advice: 'Один экземпляр может отключить прерывание другого. Согласуйте владельца ресурса.' },
    { pattern: /\bledcSetup\s*\(/, name: 'ledcSetup()', advice: 'Проверьте уникальность каналов LEDC и частоту каждого экземпляра.' },
    { pattern: /\bledcAttachPin\s*\(/, name: 'ledcAttachPin()', advice: 'Канал LEDC не должен одновременно назначаться разными экземплярами.' },
    { pattern: /\b(?:timerBegin|timerAttachInterrupt|timerAlarmEnable)\s*\(/, name: 'аппаратный таймер', advice: 'Назначьте каждому экземпляру отдельный таймер или вынесите его в общий диспетчер.' },
    { pattern: /\bSerial\s*\.\s*begin\s*\(/, name: 'Serial.begin()', advice: 'Повторная инициализация UART может изменить скорость для всего проекта. Инициализацию лучше вынести из блока.' },
    { pattern: /\bWire\s*\.\s*begin\s*\(/, name: 'Wire.begin()', advice: 'Шина I²C общая. Повторный begin допустим не для всех конфигураций; задайте общую инициализацию.' },
    { pattern: /\bSPI\s*\.\s*begin\s*\(/, name: 'SPI.begin()', advice: 'Шина SPI общая. Проверьте пины, режимы и владельца транзакций.' },
    { pattern: /\bWiFi\s*\.\s*(?:begin|softAP|disconnect)\s*\(/, name: 'WiFi', advice: 'Экземпляры не должны независимо менять глобальное состояние WiFi.' },
    { pattern: /\bEEPROM\s*\.\s*begin\s*\(/, name: 'EEPROM.begin()', advice: 'Повторная инициализация EEPROM и общие адреса требуют единого владельца.' },
  ];
  sharedResources.forEach((resource) => {
    if (resource.pattern.test(allCode)) {
      diagnostics.push(finding(
        'warning',
        `Экземпляры: общий ресурс ${resource.name}`,
        resource.advice,
        project.sections.setup.match(resource.pattern) ? 'setup' : project.sections.loop.match(resource.pattern) ? 'loop' : 'functions',
      ));
    }
  });

  const constructors = project.declarations.filter((declaration) => {
    if (declaration.kind !== 'statement') return false;
    const raw = declaration.raw.trim();
    return /^[A-Za-z_][A-Za-z0-9_:<>]*\s+[A-Za-z_][A-Za-z0-9_]*\s*\([^;]*\)\s*;/.test(raw);
  });
  constructors.forEach((declaration) => {
    const objectName = declaration.raw.match(/^[A-Za-z_][A-Za-z0-9_:<>]*\s+([A-Za-z_][A-Za-z0-9_]*)/)?.[1] ?? 'object';
    diagnostics.push(finding(
      'info',
      `Экземпляры: объект ${objectName}`,
      'Убедитесь, что каждый экземпляр получает собственные параметры конструктора. Для общего драйвера ограничьте блок одним экземпляром.',
      'declare',
    ));
  });

  const functionNames = new Set<string>();
  extractFunctions(project.sections.functions).forEach((fn) => {
    if (functionNames.has(fn.name)) {
      diagnostics.push(finding('error', `Повторная функция ${fn.name}()`, 'Одинаковые имена пользовательских функций недопустимы даже для одного блока.', 'functions'));
    }
    functionNames.add(fn.name);
  });

  if (!diagnostics.length) {
    diagnostics.push(finding(
      'info',
      'Экземпляры: явных конфликтов не найдено',
      'Локальные области изолированы, аппаратные ресурсы и повторные объявления не обнаружены. Реальную проверку всё равно нужно выполнить в FLProg с двумя экземплярами.',
    ));
  }
  return diagnostics;
}
