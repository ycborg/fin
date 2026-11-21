/** Formatação monetária e de datas (pt-BR), conversões de datas locais e utilitários de texto/centavos. */

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

const num = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const formatBRL = (value: number): string => brl.format(value);
/** Valor sem o "R$", para linhas do livro-caixa: 1079 → "1.079,00". */
export const formatNumber = (value: number): string => num.format(value);
/** Partes do valor para o número de destaque: 1102.5 → { int: "1.102", cents: "50" }. */
export function amountParts(value: number): { int: string; cents: string } {
  const [int, cents] = num.format(Math.abs(value)).split(',');
  return { int, cents };
}
/** Primeiro nome do mês, minúsculo: "2026-11" → "novembro". */
export const monthName = (key: string): string => MONTHS_LONG[Number(key.slice(5, 7)) - 1].toLowerCase();
/** Formato ultracompacto para células estreitas: 980 → "980", 1150 → "1,2k", 2000000 → "2M". */
export function formatNumberCompact(value: number): string {
  const abs = Math.abs(value);
  if (abs < 999.5) return String(Math.round(value));
  const sign = value < 0 ? '-' : '';
  // Arredonda em décimos ANTES de escolher a faixa (999,6 → "1k", 999.999 → "1M");
  // toPrecision tira o ruído de ponto flutuante (1150/100 não pode virar 11,499…).
  const tenths = (n: number) => Math.round(Number(n.toPrecision(12)));
  const short = (t: number, suffix: string) => `${sign}${Math.floor(t / 10)}${t % 10 ? `,${t % 10}` : ''}${suffix}`;
  const k = tenths(abs / 100);
  if (k < 10_000) return short(k, 'k');
  return short(tenths(abs / 100_000), 'M');
}

/** Arredonda para centavos, sem o erro de ponto flutuante (1.005 → 1.01) e simétrico para negativos. */
export function roundCents(n: number): number {
  if (!Number.isFinite(n)) return n;
  return (Math.sign(n) * Math.round(Number((Math.abs(n) * 100).toPrecision(15)))) / 100 || 0;
}

/** Texto sem acento e em minúsculas, para buscas e comparações. */
export const normalizeText = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Valor com sinal explícito, usado em cards e saldos. */
export function formatSigned(value: number): string {
  if (value === 0) return brl.format(0);
  // Espaço não-quebrável: o sinal nunca fica sozinho em outra linha.
  return `${value > 0 ? '+' : '−'}\u00a0${brl.format(Math.abs(value))}`;
}

export const formatPercent = (ratio: number): string =>
  `${(ratio * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;

export const pad = (n: number): string => String(n).padStart(2, '0');

const MONTHS_LONG = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];
const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const WEEKDAYS_LONG = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

/** Converte um Date para o formato local `YYYY-MM-DDTHH:mm`. */
export function toLocalISO(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Data `YYYY-MM-DD` que existe de verdade (rejeita 2026-02-31, 2026-13-45, "ontem", 20261010). */
export function isValidISODate(s: unknown): s is string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? ''));
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Interpreta `YYYY-MM-DD[THH:mm]` como data local (sem conversão de fuso). */
export function parseLocal(s: string): Date {
  const [datePart, timePart = '00:00'] = s.split('T');
  const [y, m, d] = datePart.split('-').map(Number);
  const [hh, mm] = timePart.split(':').map(Number);
  return new Date(y, m - 1, d, hh || 0, mm || 0);
}

export const dayKey = (iso: string): string => iso.slice(0, 10);
export const monthKey = (iso: string): string => iso.slice(0, 7);
export const yearKey = (iso: string): string => iso.slice(0, 4);
export const monthKeyOf = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
export const dayKeyOf = (d: Date): string => `${monthKeyOf(d)}-${pad(d.getDate())}`;

/** Soma `delta` meses a uma chave `YYYY-MM`. */
export function addMonths(key: string, delta: number): string {
  const [y, m] = key.split('-').map(Number);
  return monthKeyOf(new Date(y, m - 1 + delta, 1));
}

/** `2026-09` → "set/26" (short) ou "Setembro de 2026" (long). */
export function monthLabel(key: string, style: 'short' | 'long' = 'short'): string {
  const [y, m] = key.split('-').map(Number);
  return style === 'short' ? `${MONTHS_SHORT[m - 1]}/${String(y).slice(2)}` : `${MONTHS_LONG[m - 1]} de ${y}`;
}

export function formatDate(iso: string): string {
  const d = parseLocal(iso);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** "quarta-feira, 1 de outubro" — usado em cabeçalhos de agrupamento por dia. */
export function formatDayHeading(iso: string): string {
  const d = parseLocal(iso);
  return `${WEEKDAYS_LONG[d.getDay()]}, ${d.getDate()} de ${MONTHS_LONG[d.getMonth()].toLowerCase()} de ${d.getFullYear()}`;
}

/** Grupos de milhar: o primeiro com 1–3 dígitos (sem zero à esquerda), os demais com exatamente 3. */
function joinThousands(groups: string[]): string | null {
  if (!groups.every((g) => /^\d+$/.test(g))) return null;
  if (groups.length === 1) return groups[0];
  if (groups[0].length > 3 || (groups[0].length > 1 && groups[0][0] === '0') || groups[0] === '0') return null;
  if (!groups.slice(1).every((g) => g.length === 3)) return null;
  return groups.join('');
}

/**
 * Converte texto digitado pelo usuário em número (reais, até 2 casas).
 * Só aceita dígitos, "." e ",", com "R$" opcional no início. Padrão brasileiro
 * ("," decimal, "." milhar); se houver os dois separadores, o último é o decimal
 * ("1.234,56" e "1,234.56" → 1234.56). Ambíguo ou fora do formato → null,
 * para nunca gravar um valor diferente do que a pessoa quis digitar.
 * Trabalha com strings/inteiros para não ter erro de ponto flutuante.
 */
export function parseAmountInput(raw: string): number | null {
  const s = raw.trim().replace(/^R\$\s*/, '');
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return null;

  let int: string | null;
  let dec = '';
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot >= 0 && lastComma >= 0) {
    // os dois separadores: o último é o decimal, o outro só pode ser milhar
    const decSep = lastDot > lastComma ? '.' : ',';
    const thSep = decSep === '.' ? ',' : '.';
    const at = Math.max(lastDot, lastComma);
    dec = s.slice(at + 1);
    int = joinThousands(s.slice(0, at).split(thSep));
    if (int === null || !/^\d{1,2}$/.test(dec)) return null;
  } else if (lastComma >= 0) {
    const parts = s.split(',');
    if (parts.length === 2) {
      // "," sozinha é decimal (padrão brasileiro)
      [int, dec] = parts;
      if (!/^\d+$/.test(int) || !/^\d{1,2}$/.test(dec)) return null;
    } else {
      int = joinThousands(parts); // "1,234,567" (milhar americano, repetido)
      if (int === null) return null;
    }
  } else if (lastDot >= 0) {
    const parts = s.split('.');
    if (parts.length === 2) {
      const [a, b] = parts;
      if (!/^\d+$/.test(a) || !/^\d+$/.test(b)) return null;
      if (b.length <= 2) {
        int = a;
        dec = b;
      } else {
        // "1.234" é milhar (padrão BR); "0.500" e "1.2345" são ambíguos
        int = joinThousands(parts);
        if (int === null) return null;
      }
    } else {
      int = joinThousands(parts);
      if (int === null) return null;
    }
  } else {
    int = s;
  }

  if (int.length > 13) return null; // além disso perde precisão
  return Number(int + dec.padEnd(2, '0')) / 100;
}

/** Número → texto editável no padrão brasileiro ("1234,5" → "1234,50"). */
export const amountToInput = (n: number): string => n.toFixed(2).replace('.', ',');
