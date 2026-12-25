import { Platform } from 'react-native';

/** Brand palette: navy #2B2D42, slate #8D99AE, mist #EDF2F4. Keep in step with `global.css`. */
const tintLight = '#2B2D42';

export const Colors = {
  light: {
    text: '#2B2D42',
    textMuted: '#56607A',
    background: '#EDF2F4',
    surface: '#FFFFFF',
    surfaceMuted: '#E6ECF0',
    tint: tintLight,
    icon: '#56607A',
    tabIconDefault: '#5F6A83',
    tabIconSelected: tintLight,
    border: '#D5DDE3',
  },
};

export const Semantic = {
  cash: '#047857',
  cashSoft: '#D1FAE5',
  transfer: '#4F5D78',
  transferSoft: '#E1E7EE',
  cost: '#D97706',
  costSoft: '#FEF3C7',
  danger: '#DC2626',
  dangerSoft: '#FEE2E2',
  warning: '#F59E0B',
  warningSoft: '#FEF3C7',
  neutral: '#56607A',
  neutralSoft: '#E6ECF0',
  textDark: '#3A3D57',
  tintPressed: '#1F2032',
  tintSoft: '#DFE5EA',
  tintSoftPressed: '#CBD4DC',
  /** Toasts: navy ground, white text, light action. */
  toast: '#2B2D42',
  toastButton: '#454862',
  toastAction: '#EDF2F4',
  dangerDark: '#991B1B',
  warningDark: '#92400E',
  lowStockBg: '#FFFBFB',
};

export type ColorScheme = 'light';

/** Flattened palette: base colors + semantic tokens in one object. */
export const Palette: Record<ColorScheme, typeof Colors.light & typeof Semantic> = {
  light: { ...Colors.light, ...Semantic },
};

export const Shadows = {
  sm: '0 1px 2px rgba(43,45,66,0.05)',
  md: '0 1px 3px rgba(43,45,66,0.08), 0 1px 2px rgba(43,45,66,0.04)',
  lg: '0 8px 16px rgba(43,45,66,0.10), 0 2px 4px rgba(43,45,66,0.06)',
  hero: '0 12px 24px rgba(43,45,66,0.25), 0 4px 8px rgba(43,45,66,0.15)',
};

/** Spacing scale — multiples of 4 */
export const Spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  '2xl': 24,
  '3xl': 32,
  '4xl': 40,
} as const;

/** Border radius scale */
export const Radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  full: 999,
} as const;

/** Font size scale */
export const FontSize = {
  xs: 13,
  sm: 14,
  md: 15,
  base: 16,
  lg: 18,
  xl: 20,
  '2xl': 24,
  '3xl': 30,
  '4xl': 42,
} as const;

/** Overlay / hero-card decorative alphas */
export const Overlay = {
  subtle: 'rgba(255,255,255,0.06)',
  light: 'rgba(255,255,255,0.08)',
  medium: 'rgba(255,255,255,0.15)',
  strong: 'rgba(255,255,255,0.25)',
  text: 'rgba(255,255,255,0.75)',
  textStrong: 'rgba(255,255,255,0.85)',
} as const;

export const Fonts = Platform.select({
  ios: {
    sans: 'system-ui',
    serif: 'ui-serif',
    rounded: 'ui-rounded',
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
    serif: "Georgia, 'Times New Roman', serif",
    rounded: "'SF Pro Rounded', 'Hiragino Maru Gothic ProN', Meiryo, 'MS PGothic', sans-serif",
    mono: "SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
  },
});
