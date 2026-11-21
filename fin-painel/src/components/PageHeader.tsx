import type { ReactNode } from 'react';

/** Cabeçalho de página: título em serifa (o próprio título já diz o que a página faz) e ações à direita. */
export function PageHeader({ title, actions }: { title: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-top">
      <h1 className="page-top__title serif">{title}</h1>
      {actions && <div className="page-top__actions">{actions}</div>}
    </header>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <p className="empty__title">{title}</p>
      {children && <div className="empty__body">{children}</div>}
    </div>
  );
}
