/**
 * Themes are two flat sets of color tokens (light and dark) emitted as CSS
 * custom properties. Presets and theme files only override what differs.
 */
const BASE = {
  light: {
    bg: '#f7f8fa', surface: '#ffffff', 'surface-2': '#f2f4f7', 'surface-3': '#e8ebf0',
    ink: '#171b22', 'ink-2': '#545c6a', 'ink-3': '#727a88', line: '#e3e6ec', 'line-2': '#c6ccd6',
    accent: '#2456c4', 'accent-ink': '#ffffff',
    info: '#2456c4', success: '#157a3c', warning: '#96620a', danger: '#c02f35', inactive: '#7b8392',
    'series-1': '#257de0', 'series-2': '#f47230', 'series-3': '#00b894', 'series-4': '#f2a600',
    'series-5': '#ee7fac', 'series-6': '#008a17', 'series-7': '#6a4ce2', 'series-8': '#ec4647',
    'tk-comment': '#717a87', 'tk-string': '#1d6f42', 'tk-keyword': '#8b2fa8', 'tk-number': '#a4500f', 'tk-key': '#1f56b3',
    'tk-function': '#1f56b3', 'tk-tag': '#b02a4c', 'tk-meta': '#646d7b',
  },
  dark: {
    bg: '#101216', surface: '#171a20', 'surface-2': '#1f232b', 'surface-3': '#2a2f39',
    ink: '#e9ecf1', 'ink-2': '#a9b0bd', 'ink-3': '#868e9c', line: '#2a2f39', 'line-2': '#434a57',
    accent: '#7ea6f7', 'accent-ink': '#0f1420',
    info: '#7ea6f7', success: '#5cc98a', warning: '#e2ad4b', danger: '#f0808a', inactive: '#868e9c',
    'series-1': '#338ced', 'series-2': '#e76624', 'series-3': '#00a888', 'series-4': '#d28e05',
    'series-5': '#e24d8b', 'series-6': '#0aac23', 'series-7': '#9887ef', 'series-8': '#eb6263',
    'tk-comment': '#858d9b', 'tk-string': '#8fd0a5', 'tk-keyword': '#d39be8', 'tk-number': '#eaa66f', 'tk-key': '#8fb8f5',
    'tk-function': '#8fb8f5', 'tk-tag': '#f09ab0', 'tk-meta': '#98a0ad',
  },
};

const PRESETS = {
  slate: { light: {}, dark: {} },
  forest: {
    light: { bg: '#f6f8f6', 'surface-2': '#f0f4f1', 'surface-3': '#e4ebe6', line: '#dfe6e1', 'line-2': '#c1ccc4', accent: '#1c6b4f' },
    dark: { bg: '#0f1311', surface: '#161b18', 'surface-2': '#1d2420', 'surface-3': '#28312c', line: '#28312c', 'line-2': '#3f4b44', accent: '#6fc7a2' },
  },
  ember: {
    light: { accent: '#a63a1f' },
    dark: { bg: '#131110', surface: '#1b1817', 'surface-2': '#242020', 'surface-3': '#312c2a', line: '#312c2a', 'line-2': '#4d4542', accent: '#f0987c' },
  },
  violet: {
    light: { accent: '#5b3fc4' },
    dark: { bg: '#111017', surface: '#191821', 'surface-2': '#22202c', 'surface-3': '#2e2b3b', line: '#2e2b3b', 'line-2': '#484459', accent: '#ab9bf5' },
  },
};
export const THEME_NAMES = Object.keys(PRESETS);

const HEX = /^#[0-9a-fA-F]{6}$/;

const channel = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex) => {
  const [r, g, b] = rgb(hex).map((value) => channel(value / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};
const mix = (a, b, t) => `#${rgb(a).map((value, i) => Math.round(value + (rgb(b)[i] - value) * t).toString(16).padStart(2, '0')).join('')}`;

/** Moves a color towards black or white until it is readable on the surface. */
function readableOn(color, surface) {
  const target = luminance(surface) > 0.5 ? '#000000' : '#ffffff';
  for (let t = 0; t <= 1; t += 0.04) if (contrast(mix(color, target, t), surface) >= 4.5) return mix(color, target, t);
  return target;
}

/**
 * @param {string|{extends?: string, light?: object, dark?: object}} theme preset name or parsed theme file
 * @param {string} [accent] accent override from the front matter
 */
export function resolveTheme(theme, accent) {
  const custom = typeof theme === 'object' ? theme : { extends: theme };
  const preset = PRESETS[custom.extends ?? 'slate'];
  if (!preset) throw new Error(`unknown theme "${custom.extends}"; presets are ${THEME_NAMES.join(', ')}`);
  for (const key of Object.keys(custom)) if (!['extends', 'light', 'dark'].includes(key)) throw new Error(`unknown theme property "${key}"; use extends, light and dark`);
  const result = {};
  for (const mode of ['light', 'dark']) {
    for (const [token, value] of Object.entries(custom[mode] ?? {})) {
      if (!(token in BASE.light)) throw new Error(`unknown theme token "${token}"; tokens are ${Object.keys(BASE.light).join(', ')}`);
      if (!HEX.test(value)) throw new Error(`theme token "${token}" must be a color like "#2456c4"`);
    }
    const tokens = { ...BASE[mode], ...preset[mode], ...custom[mode] };
    if (accent) tokens.accent = readableOn(accent, tokens.surface);
    tokens['accent-ink'] = contrast('#ffffff', tokens.accent) >= contrast('#0f1420', tokens.accent) ? '#ffffff' : '#0f1420';
    result[mode] = tokens;
  }
  return result;
}

export function themeCss(theme) {
  const block = (mode) => Object.entries(theme[mode]).map(([token, value]) => `--${token}:${value}`).join(';');
  return [
    `:root{color-scheme:light;${block('light')}}`,
    `@media (prefers-color-scheme:dark){:root:not([data-mode="light"]){color-scheme:dark;${block('dark')}}}`,
    `:root[data-mode="dark"]{color-scheme:dark;${block('dark')}}`,
    `@media print{:root,:root[data-mode]{color-scheme:light;${block('light')}}}`,
  ].join('\n');
}
