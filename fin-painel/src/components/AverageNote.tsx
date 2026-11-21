import type { VersusAverage } from '../lib/finance';
import { formatBRL } from '../lib/format';

const times = (r: number) => `${r.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}×`;

/**
 * Comparação com o histórico da categoria (12 meses fechados):
 * - regular: "média R$ 300,00 · 12% abaixo" / "· 35% acima" / "· 2,4× a média"
 * - ocasional: "ocasional · costuma R$ 70,00 · 43% acima"
 * "Acima" vai em argila para chamar atenção; "abaixo" fica neutro.
 */
export function AverageNote({ vs, months }: { vs: VersusAverage | null; months: number }) {
  if (!vs) return null;
  const regular = vs.basis === 'regular';
  const title = regular
    ? `Média por mês nos últimos ${months} meses`
    : `Gasto ocasional: valor médio nos meses em que apareceu (últimos ${months} meses)`;
  const ref = regular ? 'a média' : 'o normal';
  let diff;
  if (vs.kind === 'even') diff = <span>{regular ? 'na média' : 'no normal'}</span>;
  else if (vs.kind === 'below') diff = <span>{Math.round(vs.pct * 100)}% abaixo</span>;
  else diff = <b className="is-negative">{vs.ratio >= 2 ? `${times(vs.ratio)} ${ref}` : `${Math.round(vs.pct * 100)}% acima`}</b>;
  return (
    <span className="avg-note" title={title}>
      {regular ? 'média' : 'ocasional · costuma'} {formatBRL(vs.average)} · {diff}
    </span>
  );
}
