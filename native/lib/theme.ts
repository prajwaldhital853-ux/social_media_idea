// The same tokens app/globals.css paints the site with, one object per theme.
export const light = {
  paper: '#FFFFFF',
  ink: '#101114',
  muted: '#5A6470',
  line: '#E5E7EA',
  brand: '#B63740',
  brandD: '#972B33',
  brandTint: 'rgba(182,55,64,0.08)',
  tint: 'rgba(16,17,20,0.045)',
  surface: '#F6F7F8',
  canvas: '#F2F4F7',
  card: '#FFFFFF',
  calm: '#F3EFE9',
  like: '#1877F2',
  amber: '#FDA041',
  red: '#E40104',
  green: '#00A36C',
} as const;

export const dark = {
  paper: '#17191C',
  ink: '#F2F3F4',
  muted: '#8A9099',
  line: '#2A2C30',
  brand: '#C34B55',
  brandD: '#A63A44',
  brandTint: 'rgba(195,75,85,0.14)',
  tint: 'rgba(242,243,244,0.09)',
  surface: '#24272C',
  canvas: '#101114',
  card: '#181A1E',
  calm: '#0C0E11',
  like: '#5B9BFF',
  amber: '#FDA041',
  red: '#FF3B3B',
  green: '#00BA7C',
} as const;

export type Theme = Record<keyof typeof light, string>;
export type Mode = 'light' | 'dark';
