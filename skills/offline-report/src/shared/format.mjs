/**
 * Locale-independent value formatting, shared by the builder and the browser so
 * that a number reads identically in prose, tables, charts and tooltips.
 */
export const FORMAT_NAMES = [
  'text', 'number', 'integer', 'compact', 'percent', 'ratio', 'bytes', 'usd', 'eur', 'gbp', 'ms', 'seconds',
  'datetime', 'date', 'time',
];
export const FORMAT_PATTERN = `^(${FORMAT_NAMES.join('|')})(:[0-6])?$`;

const groupThousands = (digits) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

function fixedNumber(value, digits) {
  let text;
  if (digits === undefined) {
    // Up to three decimals, without trailing zeros.
    text = String(Number(Math.abs(value).toFixed(Math.abs(value) >= 1 ? 3 : 6)));
    if (text.includes('e')) return String(value);
  } else text = Math.abs(value).toFixed(digits);
  const [whole, fraction] = text.split('.');
  const sign = value < 0 && Number(text) !== 0 ? '-' : '';
  return `${sign}${groupThousands(whole)}${fraction ? `.${fraction}` : ''}`;
}

function scaled(value, base, units, digits) {
  let magnitude = Math.abs(value);
  let unit = 0;
  while (unit < units.length - 1 && Number(magnitude.toFixed(digits ?? 1)) >= base) {
    magnitude /= base;
    unit++;
  }
  const shown = digits === undefined ? String(Number(magnitude.toFixed(1))) : magnitude.toFixed(digits);
  return `${value < 0 ? '-' : ''}${shown}${units[unit]}`;
}

function duration(ms, digits) {
  const magnitude = Math.abs(ms);
  const sign = ms < 0 ? '-' : '';
  if (magnitude < 1000) return `${sign}${fixedNumber(magnitude, digits ?? (Number.isInteger(magnitude) ? 0 : 1))} ms`;
  if (magnitude < 60000) return `${sign}${fixedNumber(Number((magnitude / 1000).toFixed(digits ?? 1)), digits)} s`;
  const total = Math.round(magnitude / 1000);
  const parts = [
    [Math.floor(total / 86400), 'd'],
    [Math.floor((total % 86400) / 3600), 'h'],
    [Math.floor((total % 3600) / 60), 'm'],
    [total % 60, 's'],
  ].filter(([amount]) => amount > 0);
  return sign + parts.slice(0, 2).map(([amount, unit]) => `${amount}${unit}`).join(' ');
}

/** ISO 8601 to epoch milliseconds. Values without a zone are read as UTC to stay deterministic. */
export function parseTime(value) {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}(-\d{2})?([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?(Z|[+-]\d{2}:?\d{2})?$/.test(value)) {
    return NaN;
  }
  const text = value.replace(' ', 'T');
  const zoned = !text.includes('T') || /(Z|[+-]\d{2}:?\d{2})$/.test(text);
  return Date.parse(zoned ? text : `${text}Z`);
}

export function formatValue(value, format) {
  if (value === null || value === undefined || value === '') return '–';
  if (typeof value === 'object') return JSON.stringify(value);
  const [name, rawDigits] = (format || 'text').split(':');
  const digits = rawDigits === undefined ? undefined : Number(rawDigits);
  if (name === 'text') return typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value);

  if (name === 'datetime' || name === 'date' || name === 'time') {
    const time = parseTime(value);
    if (Number.isNaN(time)) return String(value);
    const iso = new Date(time).toISOString();
    if (name === 'date') return iso.slice(0, 10);
    const clock = iso.slice(11, digits ? 20 + digits : 19);
    return name === 'time' ? clock : `${iso.slice(0, 10)} ${clock}`;
  }

  const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof number !== 'number' || !Number.isFinite(number)) return String(value);
  const money = (symbol) => {
    const shown = fixedNumber(Math.abs(number), digits ?? (Number.isInteger(number) ? 0 : 2));
    return `${number < 0 ? '-' : ''}${symbol}${shown}`;
  };
  switch (name) {
    case 'number': return fixedNumber(number, digits);
    case 'integer': return fixedNumber(number, 0);
    case 'compact': return scaled(number, 1000, ['', 'K', 'M', 'B', 'T'], digits);
    case 'percent': return `${fixedNumber(digits === undefined ? Number(number.toFixed(1)) : number, digits)}%`;
    case 'ratio': return `${fixedNumber(digits === undefined ? Number((number * 100).toFixed(1)) : number * 100, digits)}%`;
    case 'bytes': return scaled(number, 1000, [' B', ' KB', ' MB', ' GB', ' TB', ' PB'], digits);
    case 'usd': return money('$');
    case 'eur': return money('€');
    case 'gbp': return money('£');
    case 'ms': return duration(number, digits);
    case 'seconds': return duration(number * 1000, digits);
    default: return String(value);
  }
}

export const isNumericFormat = (format) => !!format && !/^(text|datetime|date|time)/.test(format);
