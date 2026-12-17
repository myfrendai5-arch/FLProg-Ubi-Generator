import type { BlockProject, BlockSettings, Diagnostic, ExportResult } from '../types';
import { extractFunctions, parseArduinoProject, renamePortEverywhere } from './arduinoParser';
import { generateUbi } from './ubiGenerator';

export interface RegressionCase {
  id: string;
  title: string;
  category: 'Парсер' | 'FLProg' | 'Параметры' | 'Экземпляры';
  purpose: string;
  code: string;
  settings?: Partial<BlockSettings>;
  disablePorts?: string[];
  rename?: { from: string; to: string };
}

export interface RegressionAssertion {
  label: string;
  ok: boolean;
  actual: string;
}
export interface RegressionResult {
  caseId: string;
  status: 'passed' | 'failed';
  assertions: RegressionAssertion[];
  diagnostics: Diagnostic[];
  durationMs: number;
  xmlBytes: number;
  runAt: number;
}

export const REGRESSION_CASES: RegressionCase[] = [
  {
    id: 'basic-interface', title: 'Контакты и пользовательская функция', category: 'Парсер',
    purpose: 'Маркеры in/out/par, сохранение состояния и тип возврата вспомогательной функции.',
    code: `/* Название блока: Basic Interface */
bool command = false; // in: Запуск
int result = 0; // out: Результат
int period = 100; // par: Период
unsigned long previous = 0;
int twice(int value) { return value * 2; }
void setup() { previous = millis(); }
void loop() {
  if (command && millis() - previous >= period) {
    previous = millis();
    result = twice(result + 1);
  }
}`,
  },
  {
    id: 'tft-struct-function', title: 'TFT: include, struct и drawScreen', category: 'FLProg',
    purpose: 'Регрессия ошибок h > void и AppValues does not name a type.',
    code: `#include <TFT_eSPI.h>
struct AppValues { float temperature; };
AppValues appValues;
TFT_eSPI tft;
void drawScreen_screen_main(TFT_eSPI &display) {
  display.drawString(String(appValues.temperature), 0, 0);
}
void setup() { tft.init(); }
void loop() { appValues.temperature = 21.5; drawScreen_screen_main(tft); }`,
  },
  {
    id: 'preprocessor-gfxff', title: 'GFXFF и директивы препроцессора', category: 'FLProg',
    purpose: '#ifndef/#error/#endif должны остаться дословно, без суффикса экземпляра.',
    code: `#include <TFT_eSPI.h>
#ifndef LOAD_GFXFF
#error "Enable LOAD_GFXFF in TFT_eSPI User_Setup.h to use GFXFF fonts"
#endif
TFT_eSPI tft;
void setup() { tft.init(); }
void loop() { tft.drawString("OK", 0, 0); }`,
  },
  {
    id: 'constructor-parameters', title: 'Конструктор с параметрами', category: 'FLProg',
    purpose: 'Аргументы DHT(DhtPin, DHT22) не должны потеряться при разбиении Declare.',
    code: `#include <DHT.h>
const byte DhtPin = 4; // par: GPIO
DHT dht(DhtPin, DHT22);
float temperature = 0; // out: Температура
void setup() { dht.begin(); }
void loop() { temperature = dht.readTemperature(); }`,
  },
  {
    id: 'arrays-pointers', title: 'Массивы и указатели', category: 'Парсер',
    purpose: 'Сложные глобальные объявления сохраняются и не становятся портами.',
    code: `#define SAMPLE_COUNT 16
uint16_t samples[SAMPLE_COUNT];
uint16_t *cursor = nullptr;
const float scale = 0.25;
void setup() { cursor = samples; *cursor = 42; }
void loop() { samples[1] = (uint16_t)(samples[0] * scale); }`,
  },
  {
    id: 'multiline-signature', title: 'Многострочная сигнатура', category: 'Парсер',
    purpose: 'Тип, аргументы и открывающая скобка могут находиться на разных строках.',
    code: `unsigned long started = 0;
uint32_t elapsed(
  uint32_t from
)
{
  return (uint32_t)(millis() - from);
}
void setup() { started = millis(); }
void loop() { if (elapsed(started) > 1000) started = millis(); }`,
  },
  {
    id: 'string-snapshot', title: 'String: безопасный снимок', category: 'Параметры',
    purpose: 'Снимок защищает .c_str(), не затрагивая строковые литералы и комментарии.',
    settings: { parameterSnapshots: true },
    code: `String topic = "meteo/temp"; // par: MQTT topic
int payloadSize = 0; // out: Длина
void setup() { payloadSize = String(topic).length(); }
void loop() {
  // topic в комментарии не меняется
  const char *literal = "topic";
  payloadSize = String(topic).length() + String(literal).length();
}`,
  },
  {
    id: 'native-parameters', title: 'Родная подстановка параметров', category: 'Параметры',
    purpose: 'Без опции снимков код не должен получать дополнительные __ubi_ переменные.',
    settings: { parameterSnapshots: false },
    code: `unsigned long period = 100; // par: Период
unsigned long previous = 0;
void setup() { previous = millis() - period; }
void loop() { if (millis() - previous >= period) previous = millis(); }`,
  },
  {
    id: 'shadowed-parameter', title: 'Затенение параметра', category: 'Параметры',
    purpose: 'Локальная переменная с именем параметра должна блокировать экспорт.',
    code: `int period = 100; // par: Период
void setup() {}
void loop() { int period = 50; delay(period); }`,
  },
  {
    id: 'multi-no-isolation', title: 'Два экземпляра без изоляции', category: 'Экземпляры',
    purpose: 'Повторное локальное объявление должно выдавать ошибку до компиляции.',
    settings: { allowMultipleInstances: true, isolateLoop: false },
    code: `void setup() { int marker = 1; (void)marker; }
void loop() { int counter = 0; counter++; }`,
  },
  {
    id: 'multi-shared-resources', title: 'Общие аппаратные ресурсы', category: 'Экземпляры',
    purpose: 'Wire, LEDC и прерывания должны давать предупреждения для повторных экземпляров.',
    settings: { allowMultipleInstances: true, isolateLoop: true },
    code: `#include <Wire.h>
const byte PulsePin = 4; // par: GPIO
void pulseHandler() {}
void setup() {
  Wire.begin();
  ledcSetup(0, 5000, 8);
  ledcAttachPin(PulsePin, 0);
  attachInterrupt(PulsePin, pulseHandler, CHANGE);
}
void loop() { ledcWrite(0, 128); }`,
  },
  {
    id: 'single-instance-lock', title: 'Блокировка второго экземпляра', category: 'Экземпляры',
    purpose: 'Режим одного экземпляра должен записывать notCanManyUse=True и не требовать изоляции.',
    settings: { allowMultipleInstances: false, isolateLoop: false },
    code: `void setup() { int once = 1; (void)once; }
void loop() { static int calls = 0; calls++; }`,
  },
  {
    id: 'comments-literals', title: 'Скобки и функции в литералах', category: 'Парсер',
    purpose: 'Текст комментариев и строк не должен влиять на поиск функций и скобок.',
    code: `const char *pattern = "{void fakeFunction() {}}";
int state = 0; // out: Состояние
// void anotherFake() {}
void realTask() { state++; }
void setup() {}
void loop() { if (pattern[0] == '{') realTask(); }`,
  },
  {
    id: 'disabled-output', title: 'Отключённый выход остаётся объявлением', category: 'FLProg',
    purpose: 'Отключение порта не должно удалять переменную из C++.',
    disablePorts: ['result'],
    code: `int result = 0; // out: Результат
void setup() {}
void loop() { result++; }`,
  },
  {
    id: 'identifier-rename', title: 'Лексическое переименование', category: 'Парсер',
    purpose: 'Идентификатор меняется в коде, но остаётся в строковом литерале и комментарии.',
    rename: { from: 'sensorValue', to: 'filteredValue' },
    code: `int sensorValue = 0; // out: sensorValue остаётся в описании
const char *label = "sensorValue";
void setup() {}
void loop() { sensorValue = analogRead(A0); }`,
  },
  {
    id: 'typedef-rejection', title: 'Запрет typedef struct', category: 'FLProg',
    purpose: 'Известное ограничение Code Basic должно обнаруживаться до экспорта.',
    code: `typedef struct { int value; } State;
State state;
void setup() {}
void loop() { state.value++; }`,
  },
];

function decodeXml(xml: string): string {
  return xml
    .replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_, value) => String.fromCharCode(Number(value)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function assert(target: RegressionAssertion[], label: string, ok: boolean, actual: string) {
  target.push({ label, ok, actual });
}

function specificAssertions(testCase: RegressionCase, project: BlockProject, result: ExportResult, decoded: string): RegressionAssertion[] {
  const assertions: RegressionAssertion[] = [];
  const has = (text: string) => decoded.includes(text);
  const port = (name: string) => project.ports.find((item) => item.name === name);
  const diagnostics = result.diagnostics;
  switch (testCase.id) {
    case 'basic-interface':
      assert(assertions, 'Вход command распознан', port('command')?.role === 'input', port('command')?.role ?? 'нет');
      assert(assertions, 'Выход result распознан', port('result')?.role === 'output', port('result')?.role ?? 'нет');
      assert(assertions, 'Параметр period распознан', port('period')?.role === 'parameter', port('period')?.role ?? 'нет');
      assert(assertions, 'Функция twice(): int', extractFunctions(project.sections.functions)[0]?.returnType === 'int', extractFunctions(project.sections.functions)[0]?.returnType ?? 'нет');
      break;
    case 'tft-struct-function':
      assert(assertions, 'AppValues сохранён как тип', has('struct AppValues') && has('appValues') && has('AppValues'), 'struct + объект в Declare');
      assert(assertions, 'Тип получил безопасный anchor', has('__ubi_type_anchor_'), 'anchor присутствует');
      assert(assertions, 'drawScreen имеет тип void', extractFunctions(project.sections.functions)[0]?.returnType === 'void', extractFunctions(project.sections.functions)[0]?.returnType ?? 'нет');
      assert(assertions, 'Нет h > void', !has('h > void'), 'фрагмент include не попал в сигнатуру');
      break;
    case 'preprocessor-gfxff': {
      const directive = '#error "Enable LOAD_GFXFF in TFT_eSPI User_Setup.h to use GFXFF fonts"';
      assert(assertions, '#error сохранён дословно', has(directive), directive);
      assert(assertions, 'Нет суффикса после строки #error', !new RegExp(`${directive}_\\d+`).test(decoded), 'суффикс не найден');
      const expected = project.declarations.filter((item) => /^#(?!include\b|define\b)/.test(item.raw)).length;
      const anchors = (result.xml.match(/__ubi_preprocessor_anchor_/g) ?? []).length;
      assert(assertions, 'Anchor для каждой директивы', expected === anchors, `${anchors} из ${expected}`);
      break;
    }
    case 'constructor-parameters':
      assert(assertions, 'Аргументы конструктора сохранены', has('(DhtPin, DHT22);') && has('dht') && has('DHT'), 'DHT dht(DhtPin, DHT22);');
      assert(assertions, 'DhtPin стал параметром', port('DhtPin')?.role === 'parameter', port('DhtPin')?.role ?? 'нет');
      break;
    case 'arrays-pointers':
      assert(assertions, 'Массив сохранён', has('[SAMPLE_COUNT];') && has('samples') && has('uint16_t'), 'samples[SAMPLE_COUNT]');
      assert(assertions, 'Указатель сохранён', has('cursor') && has('nullptr'), 'cursor = nullptr');
      assert(assertions, 'Квалификатор const сохранён', has('const float') && has('scale') && has('= 0.25;'), 'const float scale');
      assert(assertions, 'Сложные объявления не стали контактами', project.ports.every((item) => item.role === 'variable'), `${project.ports.length} внутренних элементов, 0 контактов`);
      break;
    case 'multiline-signature':
      assert(assertions, 'elapsed найден', extractFunctions(project.sections.functions).some((fn) => fn.name === 'elapsed'), extractFunctions(project.sections.functions).map((fn) => fn.name).join(', '));
      assert(assertions, 'Тип uint32_t сохранён', extractFunctions(project.sections.functions)[0]?.returnType === 'uint32_t', extractFunctions(project.sections.functions)[0]?.returnType ?? 'нет');
      assert(assertions, 'Тело функции сохранено', has('millis() - from'), 'millis() - from');
      break;
    case 'string-snapshot':
      assert(assertions, 'Снимок String создан', has('String __ubi_string_topic = String(topic);'), 'String snapshot');
      assert(assertions, 'Комментарий не изменён', has('// topic в комментарии не меняется'), 'комментарий сохранён');
      assert(assertions, 'Литерал topic не заменён', has('const char *literal = "topic";'), 'строка сохранена');
      break;
    case 'native-parameters':
      assert(assertions, 'Снимки отсутствуют', !has('__ubi_param_period'), 'нет __ubi_param_period');
      assert(assertions, 'Параметр используется напрямую', has('millis() - previous >= period'), 'родной идентификатор period');
      break;
    case 'shadowed-parameter':
      assert(assertions, 'Затенение обнаружено', diagnostics.some((item) => item.level === 'error' && item.title.includes('затенён')), diagnostics.filter((item) => item.level === 'error').map((item) => item.title).join('; '));
      break;
    case 'multi-no-isolation':
      assert(assertions, 'Повторные объявления обнаружены', diagnostics.filter((item) => item.level === 'error' && item.title.includes('Экземпляры')).length >= 2, `${diagnostics.filter((item) => item.title.includes('Экземпляры')).length} замечаний`);
      break;
    case 'multi-shared-resources':
      assert(assertions, 'Общие ресурсы обнаружены', ['Wire.begin()', 'ledcSetup()', 'attachInterrupt()'].every((name) => diagnostics.some((item) => item.title.includes(name))), diagnostics.filter((item) => item.title.includes('ресурс') || item.title.includes('attachInterrupt')).map((item) => item.title).join('; '));
      break;
    case 'single-instance-lock':
      assert(assertions, 'notCanManyUse=True сериализован', /sixx\.name="notCanManyUse" sixx\.type="True"/.test(result.xml), 'один экземпляр');
      assert(assertions, 'Изоляция не требуется в одиночном режиме', !diagnostics.some((item) => item.title.startsWith('Экземпляры: повторное')), 'конфликт экземпляров не применяется');
      break;
    case 'identifier-rename':
      assert(assertions, 'Новый идентификатор в коде', project.sections.loop.includes('filteredValue = analogRead'), project.sections.loop);
      assert(assertions, 'Литерал не изменён', project.sections.declare.includes('"sensorValue"'), project.sections.declare);
      assert(assertions, 'Комментарий не изменён', project.sections.declare.includes('// out: sensorValue'), project.sections.declare);
      break;
    case 'comments-literals':
      assert(assertions, 'Только realTask распознан', extractFunctions(project.sections.functions).length === 1 && extractFunctions(project.sections.functions)[0]?.name === 'realTask', extractFunctions(project.sections.functions).map((fn) => fn.name).join(', '));
      assert(assertions, 'Фигурные скобки в строке сохранены', has('{void fakeFunction() {}}'), 'литерал сохранён');
      break;
    case 'disabled-output':
      assert(assertions, 'Порт отключён', port('result')?.enabled === false, String(port('result')?.enabled));
      assert(assertions, 'Переменная осталась в Declare', has('result') && has('= 0;') && has('int'), 'int result = 0;');
      break;
    case 'typedef-rejection':
      assert(assertions, 'typedef struct обнаружен', diagnostics.some((item) => item.level === 'error' && item.title.includes('typedef struct')), diagnostics.filter((item) => item.level === 'error').map((item) => item.title).join('; '));
      break;
  }
  return assertions;
}

export function runRegressionCase(testCase: RegressionCase): RegressionResult {
  const started = performance.now();
  const parsed = parseArduinoProject(testCase.code, `${testCase.id}.ino`).project;
  const project: BlockProject = {
    ...parsed,
    settings: { ...parsed.settings, ...testCase.settings },
    ports: parsed.ports.map((port) => testCase.disablePorts?.includes(port.name) ? { ...port, enabled: false } : port),
  };
  const renamedProject = testCase.rename
    ? renamePortEverywhere(project, project.ports.find((port) => port.name === testCase.rename?.from)?.id ?? '', testCase.rename.to)
    : project;
  const result = generateUbi(renamedProject);
  const decoded = decodeXml(result.xml);
  const assertions: RegressionAssertion[] = [];
  assert(assertions, 'SIXX и внутренние проверки пройдены', result.checks.every((check) => check.ok), result.checks.filter((check) => !check.ok).map((check) => check.label).join('; ') || 'все проверки');
  assert(assertions, 'Нет повреждённой сигнатуры h >', !/[A-Za-z_]\s*>\s*(?:void|int|float|uint\d+_t)\s+[A-Za-z_]/.test(project.sections.functions), 'сигнатуры функций');
  assertions.push(...specificAssertions(testCase, renamedProject, result, decoded));
  return {
    caseId: testCase.id,
    status: assertions.every((item) => item.ok) ? 'passed' : 'failed',
    assertions,
    diagnostics: result.diagnostics,
    durationMs: Math.max(1, Math.round(performance.now() - started)),
    xmlBytes: result.bytes,
    runAt: Date.now(),
  };
}
