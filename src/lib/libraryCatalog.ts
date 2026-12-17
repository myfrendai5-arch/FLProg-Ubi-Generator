import type { BlockProject } from '../types';

export interface LibraryRequirement {
  header: string;
  packageName: string;
  kind: 'core' | 'library';
  note: string;
}
interface CatalogEntry { packageName: string; note: string }

const CATALOG: Record<string, CatalogEntry> = {
  'DHT.h': { packageName: 'DHT sensor library', note: 'Adafruit DHT; обычно также требуется Adafruit Unified Sensor.' },
  'TFT_eSPI.h': { packageName: 'TFT_eSPI', note: 'После установки настройте User_Setup.h/User_Setup_Select.h под дисплей.' },
  'Adafruit_GFX.h': { packageName: 'Adafruit GFX Library', note: 'Графическая библиотека Adafruit; BusIO устанавливается как зависимость.' },
  'Adafruit_Sensor.h': { packageName: 'Adafruit Unified Sensor', note: 'Единый интерфейс датчиков Adafruit.' },
  'PubSubClient.h': { packageName: 'PubSubClient', note: 'MQTT-клиент Nick O’Leary.' },
  'OneWire.h': { packageName: 'OneWire', note: 'Шина 1-Wire для DS18B20 и совместимых устройств.' },
  'DallasTemperature.h': { packageName: 'DallasTemperature', note: 'Требуется также OneWire.' },
  'U8g2.h': { packageName: 'U8g2', note: 'Драйвер монохромных дисплеев; выберите корректный конструктор.' },
  'LiquidCrystal_I2C.h': { packageName: 'LiquidCrystal I2C', note: 'Проверьте адрес PCF8574 и вариант библиотеки.' },
  'RTClib.h': { packageName: 'RTClib', note: 'RTC DS1307/DS3231 от Adafruit.' },
  'WiFiManager.h': { packageName: 'WiFiManager', note: 'Портал настройки WiFi; проверьте совместимость с ESP32 core.' },
  'ArduinoJson.h': { packageName: 'ArduinoJson', note: 'Версия API 6/7 должна соответствовать исходному скетчу.' },
  'FastLED.h': { packageName: 'FastLED', note: 'Адресные светодиоды; проверьте порядок цветов и чипсет.' },
};

const CORE_HEADERS = new Set(['Arduino.h', 'Wire.h', 'SPI.h', 'EEPROM.h', 'WiFi.h', 'WiFiClient.h', 'WiFiServer.h', 'WiFiUdp.h', 'HardwareSerial.h', 'ESP32Servo.h']);

export function requiredLibraries(project: BlockProject): LibraryRequirement[] {
  const headers = new Set(project.declarations.filter((item) => item.kind === 'include').map((item) => item.raw.match(/#include\s*[<"]([^>"]+)[>"]/)?.[1]).filter((header): header is string => Boolean(header)));
  return [...headers].sort().map((header) => {
    const fileName = header.split('/').pop() ?? header;
    if (CORE_HEADERS.has(fileName)) return { header, packageName: '', kind: 'core', note: 'Поставляется с Arduino core; отдельная установка обычно не требуется.' };
    const known = CATALOG[fileName];
    if (known && known.packageName) return { header, packageName: known.packageName, kind: 'library', note: known.note };
    return { header, packageName: fileName.replace(/\.h(?:pp)?$/i, ''), kind: 'library', note: 'Имя получено из заголовка. Проверьте автора и совместимость в результатах поиска перед установкой.' };
  });
}

function batchSafe(value: string): string {
  return value.replace(/[\r\n";&|><`$%^]/g, '_');
}

export function libraryInstallScript(requirements: LibraryRequirement[], cliPath: string): string {
  const packages = [...new Set(requirements.filter((item) => item.kind === 'library' && item.packageName).map((item) => item.packageName))];
  const safeCli = batchSafe(cliPath || 'arduino-cli');
  const lines = [
    '@echo off',
    'setlocal',
    `set "ARDUINO_CLI=${safeCli}"`,
    'echo UBI Forge: установка библиотек через Arduino CLI',
    'echo Интернет и установленный Arduino CLI обязательны.',
    'pause',
    '"%ARDUINO_CLI%" core update-index',
    ...packages.map((name) => `"%ARDUINO_CLI%" lib install "${batchSafe(name)}"`),
    'echo.',
    'echo Готово. Перезапустите FLProg и повторите компиляцию.',
    'pause',
  ];
  return `${lines.join('\r\n')}\r\n`;
}

export function libraryReport(project: BlockProject, requirements: LibraryRequirement[], installedList = ''): string {
  return [
    'UBI Forge — отчёт о зависимостях',
    `Проект: ${project.label}`,
    `Дата: ${new Date().toISOString()}`,
    '',
    ...requirements.map((item) => `${item.header}\n  Тип: ${item.kind}\n  Пакет/поиск: ${item.packageName || 'Arduino core'}\n  ${item.note}`),
    '',
    '--- arduino-cli lib list ---',
    installedList || 'Список не запрашивался.',
  ].join('\n');
}
