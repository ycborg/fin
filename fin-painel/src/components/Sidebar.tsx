import { ROUTES } from '../hooks/useHashRoute';
import { IconAssistant, IconCalendar, IconHome, IconList, IconPie } from './Icons';
import { LogoMark } from './Logo';

const NAV = [
  { path: ROUTES.overview, label: 'Início', Icon: IconHome },
  { path: ROUTES.transactions, label: 'Lançamentos', Icon: IconList },
  { path: ROUTES.calendar, label: 'Calendário', Icon: IconCalendar },
  { path: ROUTES.categories, label: 'Categorias', Icon: IconPie },
  { path: ROUTES.chat, label: 'Fin', Icon: IconAssistant },
];

/**
 * Navegação principal.
 * - Desktop (>= 1024px): trilho fino à esquerda, com a marca no topo.
 * - Mobile/tablet: barra inferior só com ícones (o nome fica para leitores de tela); a aba ativa ganha um ponto de latão.
 */
export function Sidebar({ route }: { route: string }) {
  return (
    <>
      <nav className="rail" aria-label="Navegação principal">
        <a href={`#${ROUTES.overview}`} className="rail__mark" aria-label="fin, início"><LogoMark size={34} /></a>
        <ul>
          {NAV.map(({ path, label, Icon }) => (
            <li key={path}>
              <a href={`#${path}`} className={`rail__link${route === path ? ' is-active' : ''}`} aria-current={route === path ? 'page' : undefined} title={label}>
                <Icon size={22} />
                <span className="sr-only">{label}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <nav className="bottom-nav" aria-label="Navegação principal">
        <ul>
          {NAV.map(({ path, label, Icon }) => (
            <li key={path}>
              <a href={`#${path}`} className={`bottom-nav__link${route === path ? ' is-active' : ''}`} aria-current={route === path ? 'page' : undefined} title={label}>
                <Icon size={24} />
                <span className="sr-only">{label}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}
