import { useId } from 'react';

/** Silhueta da barbatana dorsal: borda de ataque longa, ponta dobrada para trás, borda de fuga côncava. */
const FIN_PATH =
  'M3 26 C 9.5 23.6, 17.5 15.2, 22.6 9.6 C 24.6 7.4, 26.6 6, 29.4 5.4 C 25.6 9.8, 23.4 14.6, 22.9 19.2 C 22.7 21.6, 22.9 23.9, 23.6 26 Z';

/**
 * Marca "fin": a barbatana recortada em quatro barras de gráfico, do escuro para o claro,
 * saindo de uma linha d'água dourada (que também é o eixo zero).
 */
export function LogoMark({ size = 28, tone = 'dark' }: { size?: number; tone?: 'dark' | 'light' }) {
  const clip = useId();
  const bars = tone === 'dark' ? ['#6B6963', '#A19E96', '#D8D3C8', '#ECE8DF'] : ['#8A877F', '#4E4C47', '#2A2C29', '#0F1110'];
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <defs>
        <clipPath id={clip}><path d={FIN_PATH} /></clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        <rect x="0" width="9.6" height="32" fill={bars[0]} />
        <rect x="11" width="5.2" height="32" fill={bars[1]} />
        <rect x="17.6" width="4.4" height="32" fill={bars[2]} />
        <rect x="23.4" width="9" height="32" fill={bars[3]} />
      </g>
      <path d="M2.5 28.2H29.5" stroke={tone === 'dark' ? '#CDB27A' : '#9A7E45'} strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <span className="logo" aria-label="fin">
      <LogoMark size={size} />
      <span className="logo__word" aria-hidden="true">fin</span>
    </span>
  );
}
