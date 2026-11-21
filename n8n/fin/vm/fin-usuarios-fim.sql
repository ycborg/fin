-- Fim da transição do fin-usuarios.sql: roda DEPOIS de publicar o fluxo "FIN Painel - API" que grava o dono.
-- Sem default, um insert que esqueça o dono falha, em vez de gravar o lançamento no usuário errado.
alter table lancamentos alter column usuario drop default;
alter table contas_fixas alter column usuario drop default;
