export interface SketchExample {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  fileName: string;
  tags: string[];
  code: string;
}

export const SKETCH_EXAMPLES: SketchExample[] = [
  {
    id: 'analog-filter',
    title: 'Аналоговый фильтр EMA',
    subtitle: 'Без блокировок · AVR / ESP32',
    description: 'Периодический опрос АЦП, экспоненциальное сглаживание и отдельная функция расчёта. Хороший первый проект для проверки импорта.',
    fileName: 'AnalogEMA.ino',
    tags: ['АЦП', 'millis', 'Float', 'Функция'],
    code: `/*
Название блока: Analog EMA
Сглаживание аналогового сигнала экспоненциальным фильтром.
Вход En разрешает измерения. Alpha задаёт вес нового отсчёта:
0.05 — сильное сглаживание, 1.0 — без сглаживания.
Выход Raw содержит последнее значение АЦП, Filtered — результат фильтра.
*/

const byte SensorPin = 0;        // par: GPIO аналогового входа (ADC)
float Alpha = 0.15;             // par: Коэффициент сглаживания 0…1
unsigned long SamplePeriod = 50; // par: Период измерения, мс
int Raw = 0;                    // out: Сырой отсчёт АЦП
float Filtered = 0.0;            // out: Сглаженное значение
unsigned long lastSample = 0;

float emaStep(float previous, int sample, float factor)
{
  return previous + factor * (sample - previous);
}

void setup()
{
  Raw = analogRead(SensorPin);
  Filtered = Raw;
  lastSample = millis();
}

void loop()
{
  unsigned long now = millis();
  if (now - lastSample >= SamplePeriod)
  {
    lastSample = now;
    Raw = analogRead(SensorPin);
    Filtered = emaStep(Filtered, Raw, Alpha);
  }
}
`,
  },
  {
    id: 'thermostat',
    title: 'Термостат DHT22',
    subtitle: 'Датчик + гистерезис · DHT',
    description: 'Неблокирующий опрос DHT22, проверка корректности данных и управление нагревателем с гистерезисом.',
    fileName: 'DHT22Thermostat.ino',
    tags: ['DHT22', 'Гистерезис', 'Библиотека', 'GPIO'],
    code: `/*
Название блока: DHT22 Thermostat
Термостат с гистерезисом на датчике DHT22.
Требуется библиотека Adafruit DHT sensor library.
При ошибке датчика нагреватель выключается, Fault становится true.
*/

#include <DHT.h>

const byte DhtPin = 4;            // par: GPIO датчика DHT22
const byte RelayPin = 5;          // par: GPIO релейного модуля
float Setpoint = 23.0;            // par: Уставка температуры, °C
float Hysteresis = 0.5;           // par: Гистерезис, °C
float Temperature = 0.0;          // out: Температура, °C
float Humidity = 0.0;             // out: Относительная влажность, %
bool Heater = false;              // out: Состояние нагревателя
bool Fault = false;               // out: Ошибка чтения датчика
unsigned long lastRead = 0;
DHT dht(DhtPin, DHT22);

void setup()
{
  pinMode(RelayPin, OUTPUT);
  digitalWrite(RelayPin, LOW);
  dht.begin();
  lastRead = millis() - 2000UL;
}

void loop()
{
  if (millis() - lastRead < 2000UL) return;
  lastRead = millis();
  float nextTemperature = dht.readTemperature();
  float nextHumidity = dht.readHumidity();
  Fault = isnan(nextTemperature) || isnan(nextHumidity);
  if (Fault)
  {
    Heater = false;
    digitalWrite(RelayPin, LOW);
  }
  else
  {
    Temperature = nextTemperature;
    Humidity = nextHumidity;
    if (!Heater && Temperature < Setpoint - Hysteresis) Heater = true;
    if (Heater && Temperature > Setpoint + Hysteresis) Heater = false;
    digitalWrite(RelayPin, Heater ? HIGH : LOW);
  }
}
`,
  },
  {
    id: 'distance',
    title: 'Дальномер HC-SR04',
    subtitle: 'Импульс Echo · ограничение таймаута',
    description: 'Измерение расстояния с ограниченным ожиданием Echo, фильтрацией диапазона и выходом достоверности.',
    fileName: 'HCSR04.ino',
    tags: ['HC-SR04', 'pulseIn', 'Диапазон', 'GPIO'],
    code: `/*
Название блока: HC-SR04 Range
Ультразвуковой дальномер с периодом опроса и таймаутом Echo.
Distance хранит последнее корректное расстояние в сантиметрах.
Valid=false означает таймаут или значение вне рабочего диапазона.
*/

const byte TriggerPin = 9;         // par: Вывод TRIG
const byte EchoPin = 10;           // par: Вывод ECHO
unsigned long Interval = 100;      // par: Интервал между измерениями, мс
unsigned long EchoTimeout = 25000; // par: Таймаут Echo, мкс
float Distance = 0.0;              // out: Расстояние, см
bool Valid = false;                // out: Результат достоверен
unsigned long lastPing = 0;

void startPing()
{
  digitalWrite(TriggerPin, LOW);
  delayMicroseconds(2);
  digitalWrite(TriggerPin, HIGH);
  delayMicroseconds(10);
  digitalWrite(TriggerPin, LOW);
}

void setup()
{
  pinMode(TriggerPin, OUTPUT);
  pinMode(EchoPin, INPUT);
  digitalWrite(TriggerPin, LOW);
}

void loop()
{
  if (millis() - lastPing < Interval) return;
  lastPing = millis();
  startPing();
  unsigned long duration = pulseIn(EchoPin, HIGH, EchoTimeout);
  float measured = duration * 0.0343 / 2.0;
  Valid = duration > 0 && measured >= 2.0 && measured <= 400.0;
  if (Valid) Distance = measured;
}
`,
  },
  {
    id: 'stepper',
    title: 'Позиционер A4988',
    subtitle: 'STEP / DIR · конечный автомат',
    description: 'Движение к абсолютной позиции без delay: направление, ограничение частоты шагов и сигнал достижения цели.',
    fileName: 'A4988Position.ino',
    tags: ['A4988', 'Конечный автомат', 'Long', 'micros'],
    code: `/*
Название блока: A4988 Position
Позиционирование шагового двигателя через драйвер STEP/DIR.
Target задаёт абсолютную позицию в шагах. Ready=true, когда цель достигнута.
StepInterval ограничивает максимальную частоту следования шагов.
*/

const byte StepPin = 2;             // par: Вывод STEP драйвера
const byte DirPin = 3;              // par: Вывод DIR драйвера
unsigned long StepInterval = 800;   // par: Минимальный интервал шага, мкс
long Target = 0;                    // in: Целевая абсолютная позиция
long Position = 0;                  // out: Текущая позиция в шагах
bool Ready = true;                  // out: Цель достигнута
unsigned long lastStep = 0;

void makeStep(bool forward)
{
  digitalWrite(DirPin, forward ? HIGH : LOW);
  digitalWrite(StepPin, HIGH);
  delayMicroseconds(3);
  digitalWrite(StepPin, LOW);
  Position += forward ? 1 : -1;
}

void setup()
{
  pinMode(StepPin, OUTPUT);
  pinMode(DirPin, OUTPUT);
  digitalWrite(StepPin, LOW);
}

void loop()
{
  Ready = Position == Target;
  if (Ready) return;
  if (micros() - lastStep < StepInterval) return;
  lastStep = micros();
  makeStep(Target > Position);
  Ready = Position == Target;
}
`,
  },
  {
    id: 'tft-struct-regression',
    title: 'TFT: структура и экран',
    subtitle: 'TFT_eSPI · регрессионный пример',
    description: 'Проверка связки include → struct AppValues → объект → drawScreen. Предназначена для контроля типов и сигнатур функций в FLProg 9.7.1.',
    fileName: 'TftStructRegression.ino',
    tags: ['TFT_eSPI', 'struct', 'AppValues', 'Регрессия'],
    code: `/*
Название блока: TFT Struct Regression
Минимальный экран TFT_eSPI со структурой состояния.
Пример проверяет сохранение типа AppValues и сигнатуры drawScreen.
Настройте TFT_eSPI под свой дисплей перед компиляцией.
*/

#include <TFT_eSPI.h>

struct AppValues
{
  float temperature;
  unsigned long lastDraw;
};

AppValues appValues;
TFT_eSPI tft;
float TemperatureC = 0.0;       // in: Температура для отображения
unsigned long DrawPeriod = 500; // par: Период обновления экрана, мс

void drawScreen_screen_main(TFT_eSPI &display)
{
  display.fillScreen(TFT_BLACK);
  display.setTextColor(TFT_WHITE, TFT_BLACK);
  display.setTextSize(2);
  display.drawString("Temp: " + String(appValues.temperature, 1) + " C", 8, 8);
}

void setup()
{
  tft.init();
  tft.setRotation(1);
  appValues.lastDraw = millis() - DrawPeriod;
}

void loop()
{
  appValues.temperature = TemperatureC;
  if (millis() - appValues.lastDraw >= DrawPeriod)
  {
    appValues.lastDraw = millis();
    drawScreen_screen_main(tft);
  }
}
`,
  },
];

export const DEFAULT_EXAMPLE = SKETCH_EXAMPLES[0];
