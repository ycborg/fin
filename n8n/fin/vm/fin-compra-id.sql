-- Id da compra parcelada (2026-11-04). Aditivo e idempotente: pode rodar mais de uma vez.
-- Antes, o painel deduzia a compra pela descrição "X - parcela i/n" + n + mês da 1ª parcela,
-- e duas compras iguais no mesmo mês viravam uma só. Agora cada parcela guarda o id da compra.
begin;

alter table lancamentos add column if not exists compra_id uuid;

-- Preenche o histórico com a mesma dedução que o painel usa hoje (src/lib/api.ts, fromApi):
-- descrição base, total de parcelas e mês da 1ª parcela (mês da parcela menos i-1 meses).
-- Lançamentos gravados pelo app (origem 'app') também separam pelo criado_em: o painel grava
-- todas as parcelas de uma compra num único INSERT, então elas têm o mesmo criado_em, e duas
-- compras diferentes não. Isso desfaz as colisões que já existem entre lançamentos do app.
-- As linhas vindas do Notion não têm como ser separadas e ficam agrupadas como hoje.
with casadas as (
  select id, compra_id, data, origem, criado_em,
         regexp_match(descricao, '^(.*) - parcela (\d{1,9})/(\d{1,9})$') as m
  from lancamentos
),
parcelas as (
  select id, compra_id, m[1] as base, m[3]::int as n,
         (date_trunc('month', data::timestamp) - make_interval(months => m[2]::int - 1))::date as mes,
         case when origem = 'app' then criado_em end as lote
  from casadas
  where m is not null
),
grupos as (
  -- Reaproveita o id que o grupo já tenha (nova execução do script); senão, gera um
  select base, n, mes, lote,
         coalesce((array_agg(compra_id) filter (where compra_id is not null))[1], gen_random_uuid()) as compra_id
  from parcelas
  group by base, n, mes, lote
)
update lancamentos l set compra_id = g.compra_id
from parcelas p
join grupos g on g.base = p.base and g.n = p.n and g.mes = p.mes and g.lote is not distinct from p.lote
where l.id = p.id and l.compra_id is null;

create index if not exists lancamentos_compra_idx on lancamentos (compra_id)
  where compra_id is not null and excluido_em is null;

commit;

-- Conferência: compras que ainda parecem misturadas (mais parcelas ativas que o total, ou
-- a mesma parcela repetida). Só deve sobrar algo entre as linhas vindas do Notion.
select compra_id, min(descricao) as exemplo, count(*) as linhas,
       count(distinct descricao) as parcelas_distintas, string_agg(distinct origem, ',') as origem
from lancamentos
where compra_id is not null and excluido_em is null
group by compra_id
having count(*) > count(distinct descricao)
    or count(*) > max((regexp_match(descricao, '/(\d{1,9})$'))[1]::int);

-- Para desfazer: o painel antigo ignora a coluna. Se precisar removê-la:
--   drop index if exists lancamentos_compra_idx; alter table lancamentos drop column if exists compra_id;
