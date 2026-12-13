import type { Summary } from './api';

export const periods = [
  ['today', 'Hoy'],
  ['week', '7 días'],
  ['month', '30 días'],
] as const;

export function dayLabel(date: string, weekday = false) {
  return new Date(date + 'T12:00:00Z')
    .toLocaleDateString('es-CO', {
      timeZone: 'America/Bogota',
      ...(weekday ? { weekday: 'short' } : { day: 'numeric', month: 'short' }),
    })
    .replace(/\./g, '');
}

export function closingReport(summary: Summary, format: (amount: string) => string) {
  const { days, paidCount, paidAmount, openCount, openAmount, pendingCount, expiredCount } = summary;
  const dates = days.length === 1 ? days[0].date : days[0].date + ' al ' + days[days.length - 1].date;
  return [
    'Rencash · Resumen en COP',
    'Cobros creados el ' + dates + ' (Colombia)',
    'Pagados (' + paidCount + ') · ' + format(paidAmount),
    'Por pagar (' + openCount + ') · ' + format(openAmount),
    'En revisión · ' + pendingCount,
    'Vencidos · ' + expiredCount,
  ].join('\n');
}
