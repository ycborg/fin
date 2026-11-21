import { useEffect } from 'react';
import { Sidebar } from './components/Sidebar';
import { DataProvider } from './context/DataContext';
import { navigate, ROUTES, useHashRoute } from './hooks/useHashRoute';
import { CalendarPage } from './pages/CalendarPage';
import { Categories } from './pages/Categories';
import { Fin } from './pages/Fin';
import { Overview } from './pages/Overview';
import { Transactions } from './pages/Transactions';

const PAGES: Record<string, { title: string; Component: () => React.ReactElement }> = {
  [ROUTES.overview]: { title: 'Início', Component: Overview },
  [ROUTES.transactions]: { title: 'Lançamentos', Component: Transactions },
  [ROUTES.calendar]: { title: 'Calendário', Component: CalendarPage },
  [ROUTES.categories]: { title: 'Categorias', Component: Categories },
  [ROUTES.chat]: { title: 'Fin', Component: Fin },
};

/** Roteamento por hash; rotas desconhecidas levam à Visão Geral. */
export function App() {
  const route = useHashRoute();
  const page = PAGES[route];

  useEffect(() => {
    if (!page) navigate(ROUTES.overview, true);
  }, [page]);

  useEffect(() => {
    document.title = page ? `${page.title} · fin` : 'fin';
    window.scrollTo(0, 0);
  }, [route, page]);

  if (!page) return null;

  const { Component } = page;
  return (
    <DataProvider>
      <div className="shell">
        <a className="skip-link" href="#main">Pular para o conteúdo</a>
        <Sidebar route={route} />
        <main id="main" className="main" tabIndex={-1}>
          {/* O chat ocupa toda a área de conteúdo, sem margens nem largura máxima */}
          {/* `key` remonta a página a cada troca de aba, o que dispara a animação de entrada */}
          <div key={route} className={`${route === ROUTES.chat ? 'main__inner main__inner--flush' : 'main__inner'} page-enter`}>
            <Component />
          </div>
        </main>
      </div>
    </DataProvider>
  );
}
