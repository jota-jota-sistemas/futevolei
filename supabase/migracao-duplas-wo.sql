-- =============================================================================
-- MIGRAÇÃO: duplas em W.O. / desistência (issue #62)
-- -----------------------------------------------------------------------------
-- Depois que o chaveamento é gerado, o organizador pode marcar uma dupla como
-- W.O. (desistência). A dupla continua no chaveamento, só marcada; os jogos que
-- ela ainda não disputou viram vitória do adversário. Duas colunas novas:
--   * duplas.wo_em  quando a dupla saiu (null = segue na disputa);
--   * jogos.wo      true quando o jogo foi decidido por W.O. (não conta como
--                   vitória disputada no ranking).
--
-- Aditiva: só cria colunas (anulável / com default). Não mexe nos dados atuais.
-- Idempotente: pode ser executada mais de uma vez.
-- Aplicar: SQL Editor do Supabase -> colar tudo -> Run.
--
-- ATENÇÃO: o site grava `jogos.wo` ao salvar o chaveamento. Aplique esta
-- migração ANTES do deploy desta versão.
--
-- Não há policy nova: as de update do organizador e do administrador em
-- `duplas` e `jogos` já cobrem as colunas.
--
-- Este conteúdo é o mesmo bloco "DUPLAS EM W.O." do final de schema.sql; em um
-- banco novo basta rodar o schema.sql inteiro.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- DUPLAS EM W.O.
-- -----------------------------------------------------------------------------
alter table duplas
  add column if not exists wo_em timestamptz;

alter table jogos
  add column if not exists wo boolean not null default false;
