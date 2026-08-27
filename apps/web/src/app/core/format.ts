const CURRENCY = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const DATE = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const DATE_TIME = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export function money(value: number | null | undefined): string {
  return CURRENCY.format(Number(value ?? 0));
}

export function date(value: string | null | undefined): string {
  if (!value) return '-';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '-' : DATE.format(parsed);
}

export function dateTime(value: string | null | undefined): string {
  if (!value) return '-';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '-' : DATE_TIME.format(parsed);
}

export function isOverdue(dueDate: string, status: string): boolean {
  return status === 'open' && new Date(dueDate).getTime() < Date.now();
}

/** Cores dos objetos de status do Fundamental (1 vermelho, 2 laranja, 3 verde, ...). */
export function statusColor(status: string): number {
  switch (status) {
    case 'active':
    case 'paid':
    case 'settled':
    case 'ok':
      return 8;
    case 'trial':
    case 'open':
      return 6;
    case 'past_due':
    case 'overdue':
      return 2;
    case 'suspended':
    case 'canceled':
    case 'inactive':
    case 'error':
      return 1;
    default:
      return 10;
  }
}

export const STATUS_LABEL: Record<string, string> = {
  active: 'Ativo',
  inactive: 'Inativo',
  archived: 'Arquivado',
  trial: 'Avaliacao',
  past_due: 'Em atraso',
  suspended: 'Suspenso',
  canceled: 'Cancelado',
  open: 'Em aberto',
  settled: 'Baixado',
  paid: 'Paga',
  overdue: 'Vencida',
  void: 'Cancelada',
};

export function statusLabel(status: string): string {
  return STATUS_LABEL[status] ?? status;
}
