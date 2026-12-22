import type { Collection, HistoryItem } from './api';
export const money = (amount: string | number) =>
  '$' + new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 }).format(Number(amount));
export function dateLabel(iso: string | null) {
  if (!iso) return 'Cobro anterior · fecha no disponible';
  return new Date(iso).toLocaleString('es-CO', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Bogota',
  });
}
export function stateOf(item: Collection | HistoryItem, now = Date.now()) {
  return item.status === 'ready' && item.expiresAt && Date.parse(item.expiresAt) <= now
    ? 'expired'
    : item.status;
}
export const captions = {
  ready: 'Por pagar',
  paid: 'Pagado',
  pending_verification: 'En revisión',
  expired: 'Vencido',
};
export function editAmount(current: string, key: string) {
  if (key === 'delete') return current.slice(0, -1);
  const next = (key === ',' && !current ? '0' : current) + key;
  if (!/^\d{1,8}(,\d{0,2})?$/.test(next)) return current;
  return next.replace(/^0(?=\d)/, '');
}
export function canonicalAmount(raw: string) {
  return /^\d{1,8}(,\d{0,2})?$/.test(raw) ? raw.replace(/,$/, '').replace(',', '.') : '';
}
