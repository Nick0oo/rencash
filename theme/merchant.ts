import { useDeviceSettings } from './device';

export const brand = { forest: '#123B33', lime: '#D6FA72', jade: '#197256', white: '#FFFFFF' };
const light = {
  bg: '#F8F9F5',
  surface: '#FFFFFF',
  ink: '#122F29',
  muted: '#586D67',
  line: '#D9E2DB',
  subtle: '#EBF0EA',
  action: brand.forest,
  onAction: brand.white,
  active: '#116548',
  good: '#136243',
  goodBg: '#DBF4E4',
  alert: '#8D460C',
  alertBg: '#FFF0CE',
  danger: '#A7352C',
  dangerBg: '#FDEBE7',
};
const dark = {
  bg: '#101D1A',
  surface: '#1B2B27',
  ink: '#F7FAF2',
  muted: '#B1C3BA',
  line: '#344942',
  subtle: '#243833',
  action: brand.lime,
  onAction: brand.forest,
  active: brand.lime,
  good: '#A1E6B8',
  goodBg: '#1B402F',
  alert: '#FFDC98',
  alertBg: '#473418',
  danger: '#FFADA5',
  dangerBg: '#492626',
};
export const usePalette = () => (useDeviceSettings().mode === 'dark' ? dark : light);
export const font = { normal: 'Manrope_500Medium', bold: 'Manrope_700Bold', heavy: 'Manrope_800ExtraBold' };
export const sizes = { caption: 13, body: 15, button: 16, section: 20, title: 31, amount: 48 };
