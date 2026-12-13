import { useDeviceSettings } from './device';

export const brand = {
  deep: '#1826BC',
  blue: '#1568CF',
  sky: '#0580E7',
  cold: '#F7F8F9',
  black: '#131314',
  white: '#FFFFFF',
  highlight: '#ADD7FF',
};

export const balanceColors = {
  label: '#DBE8FF',
  overlay: 'rgba(255, 255, 255, 0.14)',
  divider: 'rgba(255, 255, 255, 0.25)',
  empty: 'rgba(255, 255, 255, 0.48)',
};

const light = {
  bg: brand.white,
  surface: brand.white,
  ink: brand.black,
  muted: '#586175',
  line: '#D8DEEA',
  subtle: brand.cold,
  action: brand.deep,
  onAction: brand.white,
  active: brand.deep,
  good: brand.blue,
  goodBg: '#EBF4FF',
  alert: '#8D460C',
  alertBg: '#FFF0CE',
  danger: '#A7352C',
  dangerBg: '#FDEBE7',
};
const dark = {
  bg: brand.black,
  surface: '#1F2024',
  ink: brand.cold,
  muted: '#B9C1D1',
  line: '#404450',
  subtle: '#292B32',
  action: brand.blue,
  onAction: brand.white,
  active: brand.highlight,
  good: brand.highlight,
  goodBg: '#1C314E',
  alert: '#FFDC98',
  alertBg: '#473418',
  danger: '#FFADA5',
  dangerBg: '#492626',
};
export const usePalette = () => (useDeviceSettings().mode === 'dark' ? dark : light);
export const font = { normal: 'Manrope_500Medium', bold: 'Manrope_700Bold', heavy: 'Manrope_800ExtraBold' };
export const sizes = { caption: 13, body: 15, button: 16, section: 20, title: 31, amount: 48 };
