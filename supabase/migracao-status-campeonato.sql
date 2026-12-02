-- =============================================================================
-- MIGRAÇÃO: ciclo de vida do campeonato (Rascunho / Em andamento / Finalizado)
-- -----------------------------------------------------------------------------
-- Para bancos que JÁ aplicaram o schema.sql anterior. Acrescenta a coluna
-- `campeonatos.status`:
--   * 'rascunho'     o organizador monta e refaz sorteios e chaves; o público NÃO
--                    vê o chaveamento em "Acompanhar partidas";
--   * 'em_andamento' o campeonato foi iniciado; o chaveamento fica visível (o
--                    organizador segue podendo regenerar e editar as chaves);
--   * 'finalizado'   encerrado pelo organizador.
--
-- Campeonatos que já existem recebem um estado inicial (backfill), SÓ na
-- primeira execução (quando a coluna é criada):
--   * há ao menos um jogo e todos (sem bye) têm vencedor -> 'finalizado';
--   * senão, há chaveamento                             -> 'em_andamento';
--   * senão                                             -> 'rascunho'.
-- Assim nada que o público já vê hoje some do "Acompanhar partidas". Campeonatos
-- novos nascem como 'rascunho' (padrão da coluna).
--
-- Idempotente: pode ser executada mais de uma vez. A partir da segunda, o
-- backfill NÃO roda de novo (não desfaz o que o organizador mudou).
-- Aplicar: SQL Editor do Supabase -> colar tudo -> Run.
--
-- ATENÇÃO: o site lê `status` a cada acesso. Aplique esta migração ANTES do
-- deploy desta versão.
--
-- Não há policy nova: as de update do organizador e do administrador em
-- `campeonatos` já cobrem a coluna (o trigger proteger_campos_do_campeonato só
-- protege id, fonte e id_origem).
--
-- Este conteúdo é o mesmo bloco "CICLO DE VIDA DO CAMPEONATO" do final de
-- schema.sql; em um banco novo basta rodar o schema.sql inteiro.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- CICLO DE VIDA DO CAMPEONATO
-- -----------------------------------------------------------------------------
do $$
declare
  coluna_nova boolean;
begin
  coluna_nova := not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'campeonatos'
      and column_name = 'status'
  );

  if coluna_nova then
    alter table campeonatos
      add column status text not null default 'rascunho';

    -- Backfill (só na criação da coluna).
    update campeonatos c
    set status = case
      when exists (
             select 1
             from jogos j
             join chaveamentos ch on ch.id = j.chaveamento_id
             join categorias ca on ca.id = ch.categoria_id
             where ca.campeonato_id = c.id
               and not j.a_bye and not j.b_bye
           )
           and not exists (
             select 1
             from jogos j
             join chaveamentos ch on ch.id = j.chaveamento_id
             join categorias ca on ca.id = ch.categoria_id
             where ca.campeonato_id = c.id
               and not j.a_bye and not j.b_bye
               and j.vencedor_id is null
           )
        then 'finalizado'
      when exists (
             select 1
             from chaveamentos ch
             join categorias ca on ca.id = ch.categoria_id
             where ca.campeonato_id = c.id
           )
        then 'em_andamento'
      else 'rascunho'
    end;
  end if;

  if not exists (select 1 from pg_constraint where conname = 'campeonatos_status_valido') then
    alter table campeonatos add constraint campeonatos_status_valido
      check (status in ('rascunho', 'em_andamento', 'finalizado'));
  end if;
end $$;
