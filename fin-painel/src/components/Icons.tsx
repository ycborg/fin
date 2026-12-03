import type { SVGProps } from 'react';

/** Ícones de traço fino (1.6px), herdam a cor via currentColor. */
type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function make(paths: React.ReactNode) {
  return function Icon({ size = 18, ...rest }: IconProps) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
        {...rest}
      >
        {paths}
      </svg>
    );
  };
}

export const IconHome = make(<path d="M4 11.5 12 5l8 6.5V20H4z" />);
/** Chat do Fin: balão com uma faísca (IA). */
export const IconAssistant = make(<><path d="M13 4H6a2 2 0 0 0-2 2v13l3.5-3H17a2 2 0 0 0 2-2v-3" /><path d="M18.5 2.5l.8 1.9 1.9.8-1.9.8-.8 1.9-.8-1.9-1.9-.8 1.9-.8z" fill="currentColor" stroke="none" /><path d="M8 9h6M8 12h4" /></>);
export const IconList = make(<path d="M5 7h14M5 12h14M5 17h9" />);
export const IconCalendar = make(<><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M9 3v4M15 3v4" /></>);
export const IconPie = make(<><circle cx="12" cy="12" r="8" /><path d="M12 4v8l6 5" /></>);
export const IconPlus = make(<path d="M12 5v14M5 12h14" />);
export const IconSearch = make(<><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></>);
export const IconDownload = make(<><path d="M12 4v11M7 10l5 5 5-5" /><path d="M4 19h16" /></>);
export const IconEdit = make(<><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></>);
export const IconTrash = make(<><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" /></>);
export const IconClose = make(<path d="M6 6l12 12M18 6L6 18" />);
export const IconChevronLeft = make(<path d="M15 5l-7 7 7 7" />);
export const IconChevronRight = make(<path d="M9 5l7 7-7 7" />);
export const IconChevronDown = make(<path d="M6 9l6 6 6-6" />);
export const IconSend = make(<><path d="M21 3L10 14" /><path d="M21 3l-7 18-4-7-7-4z" /></>);
export const IconCheck = make(<path d="M5 12.5l4.5 4.5L19 7" />);
export const IconBell = make(<><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2H4.5z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /></>);

/* ---------- Categorias (mesmo traço fino; a cor vem da categoria) ---------- */
const dot = (cx: number, cy: number, r = 0.9) => <circle cx={cx} cy={cy} r={r} fill="currentColor" stroke="none" />;

/** Garfo e faca. */
export const IconCatFood = make(<><path d="M6 3v5.5a2.5 2.5 0 0 0 5 0V3M8.5 3v18" /><path d="M17.5 21V3c-2 1.4-3 4-3 7v3.5h3" /></>);
/** Sacola de compras. */
export const IconCatShopping = make(<><path d="M5.5 8h13l-.9 11.1a1 1 0 0 1-1 .9H7.4a1 1 0 0 1-1-.9z" /><path d="M9 10.5V7a3 3 0 0 1 6 0v3.5" /></>);
/** Carro de frente. */
export const IconCatCar = make(<><path d="M4 17v-4.5l2.2-5a1.5 1.5 0 0 1 1.4-1h8.8a1.5 1.5 0 0 1 1.4 1l2.2 5V17z" /><path d="M4 12.5h16M6.5 17v2.5M17.5 17v2.5" />{dot(7.5, 14.8)}{dot(16.5, 14.8)}</>);
/** Recibo de conta. */
export const IconCatBill = make(<><path d="M6 3h12v18l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4L6 21z" /><path d="M9 8h6M9 11.5h6M9 15h3.5" /></>);
/** Ingresso. */
export const IconCatTicket = make(<><path d="M4 6.5h16V10a2 2 0 0 0 0 4v3.5H4V14a2 2 0 0 0 0-4z" /><path d="M14.5 7v1.8M14.5 11.1v1.8M14.5 15.2V17" /></>);
/** Coração com batimento. */
export const IconCatHealth = make(<><path d="M12 20s-7.5-4.5-7.5-10.2A4.2 4.2 0 0 1 12 7.2a4.2 4.2 0 0 1 7.5 2.6C19.5 15.5 12 20 12 20z" /><path d="M7.5 12.5h2.2l1.2-2.2 2 4 1.2-1.8h2.4" /></>);
/** Livro aberto. */
export const IconCatBook = make(<><path d="M12 7c-2.2-1.6-5.2-2.1-8-1.6v12.4c2.8-.5 5.8 0 8 1.6 2.2-1.6 5.2-2.1 8-1.6V5.4c-2.8-.5-5.8 0-8 1.6z" /><path d="M12 7v12.4" /></>);
/** Chave inglesa. */
export const IconCatWrench = make(<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.1-3.1a5.5 5.5 0 0 1-7.3 7.3l-6.3 6.3a2.1 2.1 0 0 1-3-3l6.3-6.3a5.5 5.5 0 0 1 7.3-7.3z" />);
/** Setas em ciclo com um "play": cobrança que se repete (assinaturas). */
export const IconCatRepeat = make(<><path d="M19.5 11a7.5 7.5 0 0 0-13.4-4.2M4.5 13a7.5 7.5 0 0 0 13.4 4.2" /><path d="M5.5 3.5v3.6h3.6M18.5 20.5v-3.6h-3.6" /><path d="M10.5 9.6v4.8l3.8-2.4z" fill="currentColor" stroke="none" /></>);
/** Caixa de presente com laço. */
export const IconCatGift = make(<><rect x="4" y="9" width="16" height="4" rx="1" /><path d="M5.5 13v7h13v-7M12 9v11" /><path d="M12 9c-2 0-4.5-.9-4.5-2.7a1.8 1.8 0 0 1 1.8-1.8C11 4.5 12 7 12 9zM12 9c2 0 4.5-.9 4.5-2.7a1.8 1.8 0 0 0-1.8-1.8C13 4.5 12 7 12 9z" /></>);
/** Broto: dinheiro que cresce. */
export const IconCatSprout = make(<><path d="M12 20v-8.5" /><path d="M12 11.5C12 7.8 9.4 5.5 5 5.5c0 3.8 2.8 6 7 6z" /><path d="M12 14c0-3 2.4-5 6.5-5 0 3-2.5 5-6.5 5z" /><path d="M8 20h8" /></>);
/** Tigela com vapor (vale-refeição/alimentação). */
export const IconCatMeal = make(<><path d="M4 12.5h16c0 4.1-3.6 7.5-8 7.5s-8-3.4-8-7.5z" /><path d="M9.5 9.5c-.7-.8-.7-1.7 0-2.5s.7-1.7 0-2.5M14.5 9.5c-.7-.8-.7-1.7 0-2.5s.7-1.7 0-2.5" /></>);
/** Ônibus (vale-transporte). */
export const IconCatBus = make(<><rect x="5" y="3.5" width="14" height="14.5" rx="2.5" /><path d="M5 11h14M5 7h14M8 18v2.5M16 18v2.5" />{dot(8.5, 14.5)}{dot(15.5, 14.5)}</>);
/** Cédula. */
export const IconCatBanknote = make(<><rect x="3" y="6" width="18" height="12" rx="2" /><circle cx="12" cy="12" r="2.6" />{dot(6.5, 12, 0.8)}{dot(17.5, 12, 0.8)}</>);
/** Seta de volta (dinheiro que retorna). */
export const IconCatRefund = make(<><path d="M9 13.5 4.5 9 9 4.5" /><path d="M4.5 9H15a5 5 0 0 1 0 10h-4" /></>);
/** Moeda com um "+" e uma faísca: dinheiro a mais. */
export const IconCatCoins = make(<><circle cx="11" cy="13" r="7" /><path d="M11 10v6M8 13h6" /><path d="M19 2.5l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z" fill="currentColor" stroke="none" /></>);
/** Outros: três pontos. */
export const IconCatOther = make(<>{dot(6, 12, 1.4)}{dot(12, 12, 1.4)}{dot(18, 12, 1.4)}</>);
