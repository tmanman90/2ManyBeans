// Recipes store Celsius and their text is written once, so the user's unit is
// applied when text is shown. Saved recipes, source cards and hashes stay as
// they are.

const FAHRENHEIT_REGIONS = new Set(['US', 'PR', 'GU', 'VI', 'AS', 'MP', 'BS', 'BZ', 'KY', 'PW', 'FM', 'MH', 'LR']);

function regionUnit() {
  try {
    return FAHRENHEIT_REGIONS.has(new Intl.Locale(globalThis.navigator?.language).region) ? 'F' : 'C';
  } catch {
    return 'C';
  }
}

// The Settings choice, or the phone's region until one is made.
export function temperatureUnit(preferences) {
  return ['C', 'F'].includes(preferences?.temperatureUnit) ? preferences.temperatureUnit : regionUnit();
}

const toFahrenheit = (celsius) => Math.round(celsius * 9 / 5 + 32);
const toCelsius = (fahrenheit) => Math.round((fahrenheit - 32) * 5 / 9);

export function formatTemperature(celsius, unit) {
  return `${unit === 'F' ? toFahrenheit(celsius) : celsius}°${unit}`;
}

const NUMBER = String.raw`\d+(?:\.\d+)?`;
// "80°C", "86–92 °C", "96 → 95 → 94°C", "90 degrees Celsius".
const READING = String.raw`(?<![\d.:])(${NUMBER}(?:\s*(?:–|-|→|to)\s*${NUMBER})*)\s*(?:°|degrees?)\s*(C|F)(?:elsius|ahrenheit)?\b`;
const READINGS = new RegExp(READING, 'gi');
// The same temperature in both units: "93°C / 199°F" or "93°C (199°F)".
const BOTH_UNITS = new RegExp(String.raw`${READING}\s*(?:/|\()\s*${READING}\)?`, 'gi');

// No brewing water is this cold, so a smaller number is a change ("1–2°C
// hotter", "+2°F from machine default") and must not gain the 32.
const LARGEST_CHANGE = { C: 15, F: 27 };

function convertReading(match, numbers, from, unit) {
  if (from.toUpperCase() === unit) return match;
  const isChange = Math.max(...numbers.match(new RegExp(NUMBER, 'g')).map(Number)) <= LARGEST_CHANGE[from.toUpperCase()];
  const convert = unit === 'F'
    ? isChange ? (celsius) => Math.round(celsius * 9 / 5) : toFahrenheit
    // Half degrees, so a small change survives the rounding.
    : isChange ? (fahrenheit) => Math.round(fahrenheit * 10 / 9) / 2 : toCelsius;
  return `${numbers.replace(new RegExp(NUMBER, 'g'), (value) => convert(Number(value)))}°${unit}`;
}

// Rewrite every temperature in a line of recipe text into the user's unit.
export function temperatureText(text, unit) {
  if (typeof text !== 'string') return text;
  return text
    .replace(BOTH_UNITS, (match, first, firstUnit, second, secondUnit) => (
      firstUnit.toUpperCase() === secondUnit.toUpperCase() ? match
        : `${firstUnit.toUpperCase() === unit ? first : second}°${unit}`))
    .replace(READINGS, (match, numbers, from) => convertReading(match, numbers, from, unit));
}
