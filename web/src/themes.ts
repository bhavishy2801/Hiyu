/** The palettes in themes.css. "system" follows the device: Daylight or Midnight. */
export const THEMES = [
  { id: 'midnight', name: 'Midnight', dark: true },
  { id: 'carbon', name: 'Carbon', dark: true },
  { id: 'evergreen', name: 'Evergreen', dark: true },
  { id: 'daylight', name: 'Daylight', dark: false },
  { id: 'sand', name: 'Sand', dark: false },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];
export type ThemeChoice = ThemeId | 'system';

const lightDevice = matchMedia('(prefers-color-scheme: light)');

export function loadTheme(): ThemeChoice {
  try {
    const t = localStorage.getItem('hiyu.theme');
    if (t === 'light') return 'daylight'; // names from before there were more themes
    if (t === 'dark') return 'midnight';
    return THEMES.find((x) => x.id === t)?.id ?? 'system';
  } catch {
    return 'system';
  }
}
export function saveTheme(t: ThemeChoice) {
  try {
    localStorage.setItem('hiyu.theme', t);
  } catch {
    // not remembered, still applied
  }
}
export const resolveTheme = (t: ThemeChoice): ThemeId => (t === 'system' ? (lightDevice.matches ? 'daylight' : 'midnight') : t);
export const applyTheme = (t: ThemeChoice) => void (document.documentElement.dataset.theme = resolveTheme(t));
export function onSystemTheme(run: () => void) {
  lightDevice.addEventListener('change', run);
  return () => lightDevice.removeEventListener('change', run);
}
/** One color of the theme in use, always as #rrggbb. The build shortens colors like #ffffff to #fff, which the code editor rejects. */
export function themeColor(name: string) {
  const c = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
  return /^#[0-9a-f]{3}$/i.test(c) ? c.replace(/[0-9a-f]/gi, '$&$&') : c;
}

/** The Windows app: always the newest release. */
export const DOWNLOAD = 'https://github.com/bhavishy2801/Hiyu/releases/latest/download/Hiyu-Setup.exe';
