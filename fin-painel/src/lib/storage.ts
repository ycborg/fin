/**
 * Preferências locais do navegador (os lançamentos vêm da API). Toda leitura/escrita é protegida por try/catch
 * porque o armazenamento pode estar indisponível (modo privado, bloqueio do navegador).
 */

export const KEYS = {
  chartMonths: 'fin:chart-months',
  chat: 'fin:chat',
  pushShowValues: 'fin:push-mostrar-valores',
} as const;

type Area = 'local' | 'session';

function area(kind: Area): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readJSON<T>(key: string, fallback: T, kind: Area = 'local'): T {
  try {
    const raw = area(kind)?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function writeJSON(key: string, value: unknown, kind: Area = 'local'): void {
  try {
    area(kind)?.setItem(key, JSON.stringify(value));
  } catch {
    /* armazenamento cheio ou bloqueado: a sessão continua apenas em memória */
  }
}
