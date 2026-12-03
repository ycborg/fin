-- Notificações no celular (Web Push), 2026-11-30. Aditivo e idempotente: pode rodar mais de uma vez.

-- Cada aparelho que ativou as notificações. O endpoint é o "endereço" do aparelho no serviço de push
-- do navegador (Google, Apple, Mozilla); p256dh e auth são as chaves para cifrar a mensagem para ele.
create table if not exists push_inscricoes (
  id              uuid primary key default gen_random_uuid(),
  usuario         text not null check (usuario ~ '^[a-z][a-z0-9]{1,30}$'),
  endpoint        text not null unique check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh          text not null check (length(p256dh) between 20 and 200),
  auth            text not null check (length(auth) between 10 and 100),
  -- false: a notificação não mostra valores (tela de bloqueio)
  mostrar_valores boolean not null default true,
  criado_em       timestamptz not null default now(),
  -- Desativada pelo usuário ou porque o serviço de push disse que o aparelho não existe mais (404/410)
  desativada_em   timestamptz
);
create index if not exists push_inscricoes_usuario_idx on push_inscricoes (usuario) where desativada_em is null;

-- O que já foi avisado, para não repetir: chave = 'vence:<conta>:<data>', 'atrasada:<conta>:<data>', 'resumo:<AAAA-MM>'
create table if not exists notificacoes_enviadas (
  usuario    text not null,
  chave      text not null,
  enviada_em timestamptz not null default now(),
  primary key (usuario, chave)
);
