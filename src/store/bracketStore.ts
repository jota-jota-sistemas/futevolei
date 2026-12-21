// src/store/bracketStore.ts
//
// Bracket_Store — a ÚNICA fronteira de I/O da feature de chaveamento.
//
// Este módulo define a interface `BracketStore` (contrato "Bracket_Store" da
// seção Components do design.md) e uma implementação de navegador
// (`criarBracketStoreBrowser`) sobre o cliente público `supabase`
// (`src/lib/supabase.ts`), que depende das políticas de RLS do banco.
//
// Toda a lógica de domínio (validação de duplas/seeding, geração, progressão,
// serialização) é pura e vive em `src/domain`. Esta store apenas:
//   - valida duplas candidatas (R1.1–R1.4) reutilizando `pairs/validation.ts`,
//   - gera id e `criadoEm` na BORDA (a store é a borda de I/O; aqui o relógio
//     e `crypto.randomUUID()` são permitidos),
//   - traduz linhas ↔ domínio com os mappers de `mappers.ts`,
//   - mapeia erros de escrita → FALHA_PERSISTENCIA (R7.2) e de leitura →
//     FALHA_LEITURA (R7.6).
//
// Segurança para o browser: só importa `supabase` (cliente público) e código de
// domínio puro. Nada de `supabase.server.ts` (admin) aqui — a implementação de
// servidor da Fase 2a é um módulo separado que satisfaz a MESMA interface.

import type { SupabaseClient } from "@supabase/supabase-js";

import type {
  Bracket,
  BracketConfig,
  Match,
  Pair,
  PairId,
} from "../domain/bracket/types";
import type { Result } from "../domain/result";
import type { SeedAssignment } from "../domain/bracket/seeding";

import {
  listarDuplasOrdenadas,
  validarDuplaCandidata,
  validarNomeNaoDuplicado,
  validarNomesAtletas,
} from "../domain/pairs/validation";
import { gerarNomeDupla } from "../domain/pairs/nome";
import { numerarJogos } from "../domain/bracket/ordenacao";
import { jogosAlterados } from "../domain/bracket/diff";
import {
  planejarDuplasTardias,
  type OpcoesTardia,
  type ResultadoPerdido,
} from "../domain/bracket/tardia";
import { aplicarWOsPendentes, marcarWO } from "../domain/bracket/wo";
import { normalizarStatus } from "../domain/campeonatos/status";

import {
  bracketParaLinhas,
  duplaRowParaPair,
  linhasParaBracket,
  matchParaJogoRow,
  type ChaveamentoLinhas,
  type ChaveamentoRow,
  type DuplaRow,
  type GrupoDuplaRow,
  type GrupoRow,
  type JogoRow,
} from "./mappers";

// ---------------------------------------------------------------------------
// Tipos do contrato
// ---------------------------------------------------------------------------

/** Referência a uma categoria (unidade de chaveamento). */
export interface CategoryRef {
  campeonatoId: string;
  categoriaId: string;
}

/** Dados de entrada para criar uma dupla (R1.1). */
export interface NovaDupla {
  nomeDupla: string;
  atletaA: string;
  atletaB: string;
  /**
   * Vínculos OPCIONAIS com jogadores cadastrados (ids de `jogadores`). Ausente
   * ou inválido = dupla só com texto, como antes. Alimenta o histórico de
   * duplas do perfil do jogador.
   */
  jogadorAId?: string | null;
  jogadorBId?: string | null;
}

/** Vínculos de uma dupla com jogadores cadastrados (ids de `jogadores`). */
export interface VinculosDuplaIds {
  jogadorAId: string | null;
  jogadorBId: string | null;
}

/**
 * Dados editáveis de uma dupla. `jogadorAId`/`jogadorBId`: ausente (undefined) =
 * não mexe no vínculo atual; `null` = desfaz o vínculo; um id = vincula.
 */
export interface EdicaoDupla {
  atletaA: string;
  atletaB: string;
  jogadorAId?: string | null;
  jogadorBId?: string | null;
}

/**
 * Contrato de persistência do chaveamento. A UI e o domínio dependem apenas
 * desta interface; a implementação concreta (browser hoje, servidor na Fase 2a)
 * é intercambiável.
 */
export interface BracketStore {
  // Duplas (R1)
  adicionarDupla(ref: CategoryRef, dados: NovaDupla): Promise<Result<Pair>>;
  removerDupla(duplaId: PairId): Promise<Result<void>>; // bloqueia se há bracket (R1.6)
  /**
   * Remove a dupla mesmo com o chaveamento já gerado, DESCARTANDO o chaveamento
   * da categoria (o organizador gera de novo). Só vale enquanto nenhum placar foi
   * lançado: com placar ou vencedor devolve REMOCAO_COM_RESULTADOS (jogos decididos
   * por W.O. não contam),
   * e com o campeonato finalizado, REMOCAO_BLOQUEADA. Sem chaveamento, age como
   * `removerDupla`.
   */
  removerDuplaDescartandoChave(ref: CategoryRef, duplaId: PairId): Promise<Result<void>>;
  listarDuplas(ref: CategoryRef): Promise<Result<Pair[]>>; // ordenação R1.7; vazio R1.8
  /**
   * Inscreve várias duplas de uma vez (UMA escrita: se algo falhar, nada entra).
   * Valida cada uma e a unicidade de nomes (inclusive dentro do próprio lote).
   */
  adicionarDuplas(ref: CategoryRef, lote: ReadonlyArray<NovaDupla>): Promise<Result<Pair[]>>;
  /**
   * Corrige os atletas (e, opcionalmente, os vínculos) de uma dupla. Vale também
   * com o chaveamento gerado: ele não guarda os nomes, só o id da dupla.
   * O nome interno da dupla é regenerado; o seed e a data de cadastro continuam.
   */
  editarDupla(ref: CategoryRef, duplaId: PairId, dados: EdicaoDupla): Promise<Result<Pair>>;
  /** Vínculos com jogadores cadastrados de cada dupla da categoria (por id da dupla). */
  listarVinculos(ref: CategoryRef): Promise<Result<Record<PairId, VinculosDuplaIds>>>;

  // Formato/seeding (R2/R3)
  salvarConfig(ref: CategoryRef, config: BracketConfig): Promise<Result<void>>;
  salvarSeeding(ref: CategoryRef, seeds: SeedAssignment[]): Promise<Result<void>>;

  // Chaveamento (R7)
  salvarChaveamento(ref: CategoryRef, bracket: Bracket): Promise<Result<void>>; // upsert/sobrescreve (R7.1)
  carregarChaveamento(ref: CategoryRef): Promise<Result<Bracket | null>>; // null => estado vazio (R7.4)
  /**
   * Grava SÓ os jogos informados (upsert em lote, sem apagar nada) e a campeã.
   * Caminho rápido para registrar placar: uma ida ao banco para os jogos, em
   * paralelo com a atualização do chaveamento. O chaveamento já deve existir.
   */
  salvarJogos(
    ref: CategoryRef,
    jogos: ReadonlyArray<Match>,
    campeaId: PairId | null,
  ): Promise<Result<void>>;
  /**
   * Assina, via Supabase Realtime, as mudanças do chaveamento da categoria
   * (jogos e linha do chaveamento). `aoMudar` é chamado a cada evento; quem
   * chama decide como recarregar. Devolve a função que cancela a assinatura.
   * Falhas de conexão não lançam: a tela segue funcionando sem tempo real.
   */
  assinarMudancas(ref: CategoryRef, aoMudar: () => void): Promise<() => void>;
  /**
   * Grava a colocação final de cada dupla (`duplas.colocacao`; null = não
   * terminou). Usado quando a final é decidida ou desfeita. Agrupa por valor:
   * uma ida ao banco por colocação distinta.
   */
  salvarColocacoes(
    ref: CategoryRef,
    colocacoes: Readonly<Record<PairId, number | null>>,
  ): Promise<Result<void>>;
  /**
   * Tira a dupla da disputa por desistência/W.O. depois do chaveamento gerado
   * (issue #62). Devolve o chaveamento já atualizado: a dupla fica marcada
   * (`woEm`), os jogos pendentes dela viram vitória do adversário e o
   * adversário avança. Bloqueada (WO_BLOQUEADO) sem chaveamento ou com o
   * campeonato finalizado; DUPLA_JA_EM_WO se não havia nada a resolver.
   * Grava só o que mudou (`duplas.wo_em` e os jogos alterados), sem apagar nada.
   */
  marcarDuplaWO(ref: CategoryRef, duplaId: PairId): Promise<Result<Bracket>>;
  /**
   * Inclui no chaveamento já gerado duplas inscritas depois do sorteio (issue
   * #53). Cria as duplas de `novas` (pode ser vazio: inclui só as que já estão
   * no cadastro e fora da chave), encaixa todas no bye livre e reaplica os
   * resultados já lançados (ver `planejarDuplasTardias`). Recusa, sem deixar
   * dupla nova para trás, quando o campeonato está finalizado, não há chave, a
   * chave está cheia ou algum resultado se perderia (salvo `opcoes`).
   * Com a mesma estrutura grava só os jogos alterados; se a chave mudou de
   * tamanho, regrava o chaveamento.
   */
  incluirDuplasTardias(
    ref: CategoryRef,
    novas: ReadonlyArray<NovaDupla>,
    opcoes?: OpcoesIncluirTardia,
  ): Promise<Result<InclusaoTardia>>;
}

/** Opções de `incluirDuplasTardias`. */
export interface OpcoesIncluirTardia extends OpcoesTardia {
  /**
   * Quantos resultados a pessoa viu e aceitou perder na prévia. Se, ao gravar,
   * houver mais que isso (alguém lançou um placar no meio), recusa.
   */
  maxPerdas?: number;
}

/** O que `incluirDuplasTardias` devolve quando dá certo. */
export interface InclusaoTardia {
  bracket: Bracket;
  /** Duplas que entraram na chave agora (com o seed definitivo). */
  incluidas: Pair[];
  perdidos: ResultadoPerdido[];
  estruturaMudou: boolean;
}

// ---------------------------------------------------------------------------
// Helpers internos de erro (bordas de I/O)
// ---------------------------------------------------------------------------

/** Falha de escrita (insert/update/delete/upsert) → FALHA_PERSISTENCIA (R7.2). */
function erroPersistencia(): Result<never> {
  return { ok: false, erro: { code: "FALHA_PERSISTENCIA" } };
}

/** Falha de leitura (select) → FALHA_LEITURA (R7.6). */
function erroLeitura(): Result<never> {
  return { ok: false, erro: { code: "FALHA_LEITURA" } };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Id de jogador utilizável: UUID válido ou null (qualquer outra coisa é ignorada). */
function idDeJogador(valor: string | null | undefined): string | null {
  return typeof valor === "string" && UUID.test(valor) ? valor : null;
}

/** Gera um identificador único na borda de I/O. */
function novoId(): string {
  return crypto.randomUUID();
}

/** Carimbo de criação/atualização na borda de I/O (ISO). */
function agoraISO(): string {
  return new Date().toISOString();
}

/**
 * Resolve o cliente público `supabase` SOB DEMANDA. O import é dinâmico de
 * propósito: `src/lib/supabase.ts` lança se as variáveis de ambiente do
 * Supabase estiverem ausentes, então importá-lo no topo deste módulo quebraria
 * qualquer consumidor (e os testes com cliente mockado) mesmo sem usar o
 * cliente real. Só quem chama `criarBracketStoreBrowser()` sem injetar um
 * `client` paga o custo de carregar o cliente real.
 */
async function clientePublicoPadrao(): Promise<SupabaseClient> {
  const mod = await import("../lib/supabase");
  return mod.supabase;
}

// ---------------------------------------------------------------------------
// Implementação browser (RLS)
// ---------------------------------------------------------------------------

/**
 * Cria a implementação de navegador do `BracketStore` sobre `supabase`.
 *
 * O `client` é injetável para permitir testes com um cliente mockado
 * (tarefa 14.3); em produção usa o cliente público real de `src/lib/supabase.ts`.
 *
 * ## Estratégia de sobrescrita de `salvarChaveamento` (R7.1)
 *
 * Um chaveamento é identificado unicamente pela categoria
 * (`chaveamentos.categoria_id UNIQUE`). Para sobrescrever de forma coerente:
 *   1. Faz-se `upsert` da linha `chaveamentos` com `onConflict: "categoria_id"`,
 *      obtendo o `id` da linha (novo ou existente).
 *   2. Apagam-se TODAS as linhas subordinadas desse chaveamento
 *      (`grupos` e `jogos` por `chaveamento_id`). Como `grupo_duplas` referencia
 *      `grupos` com `on delete cascade`, ela é limpa junto. Apaga-se `jogos`
 *      antes de `grupos` para respeitar a FK `jogos.grupo_id`.
 *   3. Reinsere-se o conteúdo novo (`grupos`, `grupo_duplas`, `jogos`) a partir
 *      de `bracketParaLinhas`.
 * Esse delete+insert garante que o estado final seja exatamente o novo bracket
 * (nenhum resíduo da versão anterior), que é a semântica de "sobrescreve" de R7.1.
 * As duplas (R1) são gerenciadas à parte e não são tocadas aqui.
 */
export function criarBracketStoreBrowser(
  client?: SupabaseClient,
): BracketStore {
  // Cliente injetado tem prioridade (testes/Fase 2a). Sem injeção, resolve o
  // cliente público real sob demanda (cacheado) — ver `clientePublicoPadrao`.
  let clienteCache: SupabaseClient | null = client ?? null;
  async function obterClient(): Promise<SupabaseClient> {
    if (clienteCache === null) {
      clienteCache = await clientePublicoPadrao();
    }
    return clienteCache;
  }

  // id da linha `chaveamentos` por categoria, aprendido ao salvar/carregar.
  const chaveamentoIdPorCategoria = new Map<string, string>();

  /**
   * Dupla tardia na fase de grupos: grava a entrada no grupo e os jogos novos
   * (nunca apaga nada). `grupo_duplas` vem antes dos jogos: se os jogos falham,
   * apagar a dupla recém-criada leva a linha do grupo junto (cascata).
   */
  async function gravarEntradaEmGrupos(
    ref: CategoryRef,
    antes: Bracket,
    depois: Bracket,
    incluidas: ReadonlySet<PairId>,
  ): Promise<Result<void>> {
    const client = await obterClient();
    const chaveamentoId = chaveamentoIdPorCategoria.get(ref.categoriaId);
    if (chaveamentoId === undefined) return erroPersistencia();
    try {
      const entradas = bracketParaLinhas(depois, chaveamentoId).grupoDuplas.filter((r) =>
        incluidas.has(r.dupla_id),
      );
      if (entradas.length > 0) {
        const { error } = await client.from("grupo_duplas").insert(entradas);
        if (error) return erroPersistencia();
      }
    } catch {
      return erroPersistencia();
    }
    return store.salvarJogos(ref, jogosAlterados(antes, depois), depois.campeaId);
  }

  const store: BracketStore = {
    // -----------------------------------------------------------------------
    // R1.1–R1.4: adicionar dupla
    // -----------------------------------------------------------------------
    async adicionarDupla(
      ref: CategoryRef,
      dados: NovaDupla,
    ): Promise<Result<Pair>> {
      const client = await obterClient();
      // Lê os nomes já existentes na categoria para checar unicidade (R1.4).
      let existentes: { nome_dupla: string }[];
      try {
        const { data, error } = await client
          .from("duplas")
          .select("nome_dupla")
          .eq("categoria_id", ref.categoriaId);
        if (error) return erroLeitura();
        existentes = data ?? [];
      } catch {
        return erroLeitura();
      }

      // Validação de domínio (R1.2, R1.3, R1.4) antes de qualquer escrita.
      const validada = validarDuplaCandidata(
        dados,
        existentes.map((d) => d.nome_dupla),
      );
      if (!validada.ok) return validada;

      // Vínculos opcionais com jogadores cadastrados. O mesmo jogador não pode
      // ocupar os dois lugares (o banco também barra, com um check).
      const jogadorAId = idDeJogador(dados.jogadorAId);
      const jogadorBId = idDeJogador(dados.jogadorBId);
      if (jogadorAId !== null && jogadorAId === jogadorBId) {
        return { ok: false, erro: { code: "NOME_ATLETA_INVALIDO", qual: "B" } };
      }

      // Gera id e criadoEm na borda; seed indefinido (0 => null na coluna) até
      // o seeding ser definido (R3).
      const pair: Pair = {
        id: novoId(),
        nomeDupla: dados.nomeDupla,
        atletaA: dados.atletaA,
        atletaB: dados.atletaB,
        seed: 0,
        criadoEm: agoraISO(),
      };

      const row: DuplaRow = {
        id: pair.id,
        categoria_id: ref.categoriaId,
        nome_dupla: pair.nomeDupla,
        atleta_a: pair.atletaA,
        atleta_b: pair.atletaB,
        seed: null, // null até seeding definido
        criado_em: pair.criadoEm,
        // Só inclui as chaves quando há vínculo: sem jogador, o payload é o mesmo de sempre.
        ...(jogadorAId !== null ? { jogador_a_id: jogadorAId } : {}),
        ...(jogadorBId !== null ? { jogador_b_id: jogadorBId } : {}),
      };

      try {
        const { error } = await client.from("duplas").insert(row);
        if (error) return erroPersistencia();
      } catch {
        return erroPersistencia();
      }

      return { ok: true, valor: pair };
    },

    // -----------------------------------------------------------------------
    // R1.5 / R1.6: remover dupla (bloqueia se a categoria já tem chaveamento)
    // -----------------------------------------------------------------------
    async removerDupla(duplaId: PairId): Promise<Result<void>> {
      const client = await obterClient();
      // Descobre a categoria da dupla para checar se há chaveamento.
      let categoriaId: string | null;
      try {
        const { data, error } = await client
          .from("duplas")
          .select("categoria_id")
          .eq("id", duplaId)
          .maybeSingle();
        if (error) return erroLeitura();
        categoriaId = data?.categoria_id ?? null;
      } catch {
        return erroLeitura();
      }

      // Dupla inexistente: nada a remover; trata como confirmação (idempotente).
      if (categoriaId === null) {
        return { ok: true, valor: undefined };
      }

      // Se já existe chaveamento para a categoria, a remoção é bloqueada (R1.6).
      try {
        const { data, error } = await client
          .from("chaveamentos")
          .select("id")
          .eq("categoria_id", categoriaId)
          .maybeSingle();
        if (error) return erroLeitura();
        if (data) {
          return { ok: false, erro: { code: "REMOCAO_BLOQUEADA" } };
        }
      } catch {
        return erroLeitura();
      }

      // Sem chaveamento: exclui a dupla (R1.5).
      try {
        const { error } = await client.from("duplas").delete().eq("id", duplaId);
        if (error) return erroPersistencia();
      } catch {
        return erroPersistencia();
      }

      return { ok: true, valor: undefined };
    },

    // -----------------------------------------------------------------------
    // Remover dupla com a chave gerada (sem resultados): descarta a chave
    // -----------------------------------------------------------------------
    async removerDuplaDescartandoChave(
      ref: CategoryRef,
      duplaId: PairId,
    ): Promise<Result<void>> {
      const client = await obterClient();
      let chaveamentoId: string | null;
      try {
        // 1) Campeonato finalizado não aceita mais mudanças.
        const camp = await client
          .from("campeonatos")
          .select("status")
          .eq("id", ref.campeonatoId)
          .maybeSingle();
        if (camp.error || !camp.data) return erroLeitura();
        if (normalizarStatus((camp.data as { status?: unknown }).status) === "finalizado") {
          return { ok: false, erro: { code: "REMOCAO_BLOQUEADA" } };
        }
        // A dupla precisa ser desta categoria (a chave descartada é a dela).
        const dup = await client
          .from("duplas")
          .select("categoria_id")
          .eq("id", duplaId)
          .maybeSingle();
        if (dup.error) return erroLeitura();
        if (!dup.data) return { ok: true, valor: undefined }; // já não existe: idempotente
        if ((dup.data as { categoria_id?: string }).categoria_id !== ref.categoriaId) {
          return { ok: false, erro: { code: "DUPLA_NAO_ENCONTRADA" } };
        }
        // 2) Existe chave nesta categoria?
        const chav = await client
          .from("chaveamentos")
          .select("id")
          .eq("categoria_id", ref.categoriaId)
          .maybeSingle();
        if (chav.error) return erroLeitura();
        chaveamentoId = (chav.data as { id?: string } | null)?.id ?? null;
        if (chaveamentoId !== null) {
          // 3) Nenhum jogo disputado pode ter placar ou vencedor. Jogo decidido
          //    por W.O. não conta: a dupla em W.O. segue fora ao gerar de novo. Jogo com
          //    bye também não: o gerador já grava a dupla que passou como vencedora.
          const jogos = await client
            .from("jogos")
            .select("vencedor_id, placar_a, placar_b, wo, a_bye, b_bye")
            .eq("chaveamento_id", chaveamentoId);
          if (jogos.error) return erroLeitura();
          const linhas = (jogos.data ?? []) as {
            vencedor_id: string | null;
            placar_a: number | null;
            placar_b: number | null;
            wo?: boolean | null;
            a_bye?: boolean | null;
            b_bye?: boolean | null;
          }[];
          if (
            linhas.some(
              (j) =>
                j.wo !== true &&
                j.a_bye !== true &&
                j.b_bye !== true &&
                (j.vencedor_id !== null || j.placar_a !== null || j.placar_b !== null),
            )
          ) {
            return { ok: false, erro: { code: "REMOCAO_COM_RESULTADOS" } };
          }
        }
      } catch {
        return erroLeitura();
      }
      if (chaveamentoId === null) return store.removerDupla(duplaId);
      try {
        // 4) Descarta a chave (jogos, grupos e grupo_duplas caem em cascata)...
        const delChave = await client.from("chaveamentos").delete().eq("id", chaveamentoId);
        if (delChave.error) return erroPersistencia();
        chaveamentoIdPorCategoria.delete(ref.categoriaId);
        // 5) ...e só então apaga a dupla (os jogos referenciavam a dupla).
        const delDupla = await client.from("duplas").delete().eq("id", duplaId);
        if (delDupla.error) return erroPersistencia();
      } catch {
        return erroPersistencia();
      }
      return { ok: true, valor: undefined };
    },
    // -----------------------------------------------------------------------
    // R1.7 / R1.8: listar duplas (ordenadas; vazio quando não há duplas)
    // -----------------------------------------------------------------------
    async listarDuplas(ref: CategoryRef): Promise<Result<Pair[]>> {
      const client = await obterClient();
      let rows: DuplaRow[];
      try {
        const { data, error } = await client
          .from("duplas")
          .select("*")
          .eq("categoria_id", ref.categoriaId);
        if (error) return erroLeitura();
        rows = (data ?? []) as DuplaRow[];
      } catch {
        return erroLeitura();
      }

      const pares = rows.map(duplaRowParaPair);
      // Ordenação determinística por (nome em caixa baixa, criadoEm) (R1.7).
      // Lista vazia permanece vazia (R1.8).
      return { ok: true, valor: listarDuplasOrdenadas(pares) };
    },

    // -----------------------------------------------------------------------
    // Inscrição em lote (colar lista): uma escrita só
    // -----------------------------------------------------------------------
    async adicionarDuplas(
      ref: CategoryRef,
      lote: ReadonlyArray<NovaDupla>,
    ): Promise<Result<Pair[]>> {
      if (lote.length === 0) return { ok: true, valor: [] };
      const client = await obterClient();
      let existentes: string[];
      try {
        const { data, error } = await client
          .from("duplas")
          .select("nome_dupla")
          .eq("categoria_id", ref.categoriaId);
        if (error) return erroLeitura();
        existentes = ((data ?? []) as { nome_dupla: string }[]).map((d) => d.nome_dupla);
      } catch {
        return erroLeitura();
      }

      // Cada dupla do lote precisa passar na validação e ter nome único também
      // dentro do lote; qualquer erro cancela o lote inteiro (nada é gravado).
      const base = Date.now();
      const nomes = [...existentes];
      const pares: Pair[] = [];
      const rows: DuplaRow[] = [];
      for (let i = 0; i < lote.length; i++) {
        const dados = lote[i];
        const validada = validarDuplaCandidata(dados, nomes);
        if (!validada.ok) return validada;
        const jogadorAId = idDeJogador(dados.jogadorAId);
        const jogadorBId = idDeJogador(dados.jogadorBId);
        if (jogadorAId !== null && jogadorAId === jogadorBId) {
          return { ok: false, erro: { code: "NOME_ATLETA_INVALIDO", qual: "B" } };
        }
        // Horários distintos (1 ms de diferença) mantêm a ordem de cadastro estável.
        const criadoEm = new Date(base + i).toISOString();
        const pair: Pair = {
          id: novoId(),
          nomeDupla: dados.nomeDupla,
          atletaA: dados.atletaA,
          atletaB: dados.atletaB,
          seed: 0,
          criadoEm,
        };
        nomes.push(pair.nomeDupla);
        pares.push(pair);
        rows.push({
          id: pair.id,
          categoria_id: ref.categoriaId,
          nome_dupla: pair.nomeDupla,
          atleta_a: pair.atletaA,
          atleta_b: pair.atletaB,
          seed: null,
          criado_em: criadoEm,
          ...(jogadorAId !== null ? { jogador_a_id: jogadorAId } : {}),
          ...(jogadorBId !== null ? { jogador_b_id: jogadorBId } : {}),
        });
      }

      try {
        const { error } = await client.from("duplas").insert(rows);
        if (error) return erroPersistencia();
      } catch {
        return erroPersistencia();
      }
      return { ok: true, valor: pares };
    },

    // -----------------------------------------------------------------------
    // Editar dupla (com ou sem chaveamento gerado)
    // -----------------------------------------------------------------------
    // O chaveamento não guarda os nomes: `carregarChaveamento` monta `duplas` a
    // partir da tabela `duplas` e os jogos apontam só para o id. Corrigir os
    // atletas depois do sorteio muda o que é exibido sem mexer na chave (issue #53).
    async editarDupla(
      ref: CategoryRef,
      duplaId: PairId,
      dados: EdicaoDupla,
    ): Promise<Result<Pair>> {
      const atletas = validarNomesAtletas(dados.atletaA, dados.atletaB);
      if (!atletas.ok) return atletas;

      const client = await obterClient();

      let outros: string[];
      try {
        const { data, error } = await client
          .from("duplas")
          .select("id, nome_dupla")
          .eq("categoria_id", ref.categoriaId);
        if (error) return erroLeitura();
        outros = ((data ?? []) as { id: string; nome_dupla: string }[])
          .filter((d) => d.id !== duplaId)
          .map((d) => d.nome_dupla);
      } catch {
        return erroLeitura();
      }

      // O nome interno é regenerado a partir dos novos atletas (único por horário).
      const nomeDupla = gerarNomeDupla(dados.atletaA, dados.atletaB, agoraISO());
      const unico = validarNomeNaoDuplicado(nomeDupla, outros);
      if (!unico.ok) return unico;

      const patch: Record<string, unknown> = {
        nome_dupla: nomeDupla,
        atleta_a: dados.atletaA,
        atleta_b: dados.atletaB,
      };
      if (dados.jogadorAId !== undefined) patch.jogador_a_id = idDeJogador(dados.jogadorAId);
      if (dados.jogadorBId !== undefined) patch.jogador_b_id = idDeJogador(dados.jogadorBId);
      if (
        patch.jogador_a_id &&
        patch.jogador_a_id === patch.jogador_b_id
      ) {
        return { ok: false, erro: { code: "NOME_ATLETA_INVALIDO", qual: "B" } };
      }

      try {
        const { data, error } = await client
          .from("duplas")
          .update(patch)
          .eq("id", duplaId)
          .eq("categoria_id", ref.categoriaId)
          .select("*");
        if (error) return erroPersistencia();
        const linha = ((data ?? []) as DuplaRow[])[0];
        if (!linha) return erroPersistencia(); // inexistente ou sem permissão
        return { ok: true, valor: duplaRowParaPair(linha) };
      } catch {
        return erroPersistencia();
      }
    },

    // -----------------------------------------------------------------------
    // Vínculos com jogadores (para editar e para desfazer uma remoção)
    // -----------------------------------------------------------------------
    async listarVinculos(
      ref: CategoryRef,
    ): Promise<Result<Record<PairId, VinculosDuplaIds>>> {
      const client = await obterClient();
      try {
        const { data, error } = await client
          .from("duplas")
          .select("id, jogador_a_id, jogador_b_id")
          .eq("categoria_id", ref.categoriaId);
        if (error) return erroLeitura();
        const saida: Record<PairId, VinculosDuplaIds> = {};
        for (const r of (data ?? []) as {
          id: string;
          jogador_a_id: string | null;
          jogador_b_id: string | null;
        }[]) {
          saida[r.id] = {
            jogadorAId: r.jogador_a_id ?? null,
            jogadorBId: r.jogador_b_id ?? null,
          };
        }
        return { ok: true, valor: saida };
      } catch {
        return erroLeitura();
      }
    },

    // -----------------------------------------------------------------------
    // R2: salvar configuração (formato + parâmetros) na categoria
    // -----------------------------------------------------------------------
    async salvarConfig(
      ref: CategoryRef,
      config: BracketConfig,
    ): Promise<Result<void>> {
      const client = await obterClient();
      try {
        const { error } = await client
          .from("categorias")
          .update({
            formato: config.formato,
            numero_grupos: config.numeroDeGrupos ?? null,
            classificados_por_grupo: config.classificadosPorGrupo ?? null,
          })
          .eq("id", ref.categoriaId);
        if (error) return erroPersistencia();
      } catch {
        return erroPersistencia();
      }
      return { ok: true, valor: undefined };
    },

    // -----------------------------------------------------------------------
    // R3: salvar seeding (posição por dupla) na coluna `duplas.seed`
    // -----------------------------------------------------------------------
    async salvarSeeding(
      _ref: CategoryRef,
      seeds: SeedAssignment[],
    ): Promise<Result<void>> {
      const client = await obterClient();
      // Grava a posição de cada dupla individualmente (um update por dupla).
      // Qualquer falha em qualquer update é reportada como FALHA_PERSISTENCIA.
      try {
        for (const s of seeds) {
          const { error } = await client
            .from("duplas")
            .update({ seed: s.posicao })
            .eq("id", s.pairId);
          if (error) return erroPersistencia();
        }
      } catch {
        return erroPersistencia();
      }
      return { ok: true, valor: undefined };
    },

    // -----------------------------------------------------------------------
    // R7.1: salvar chaveamento (upsert/sobrescreve por categoria)
    // -----------------------------------------------------------------------
    async salvarChaveamento(
      ref: CategoryRef,
      bracket: Bracket,
    ): Promise<Result<void>> {
      const client = await obterClient();
      try {
        // 1) Upsert da linha `chaveamentos` por categoria (unique categoria_id).
        const { data: chavData, error: chavErr } = await client
          .from("chaveamentos")
          .upsert(
            {
              categoria_id: ref.categoriaId,
              formato: bracket.formato,
              config_json: bracket.config,
              campea_id: bracket.campeaId,
              atualizado_em: agoraISO(),
            },
            { onConflict: "categoria_id" },
          )
          .select("id")
          .single();
        if (chavErr || !chavData) return erroPersistencia();

        const chaveamentoId: string = chavData.id;
        chaveamentoIdPorCategoria.set(ref.categoriaId, chaveamentoId);

        // 2) Limpa o conteúdo anterior deste chaveamento (sobrescrita, R7.1).
        //    `jogos` antes de `grupos` (FK jogos.grupo_id); `grupo_duplas` cai
        //    em cascata ao apagar `grupos`.
        const delJogos = await client
          .from("jogos")
          .delete()
          .eq("chaveamento_id", chaveamentoId);
        if (delJogos.error) return erroPersistencia();

        const delGrupos = await client
          .from("grupos")
          .delete()
          .eq("chaveamento_id", chaveamentoId);
        if (delGrupos.error) return erroPersistencia();

        // 3) Reinsere grupos, grupo_duplas e jogos a partir do novo bracket.
        const linhas = bracketParaLinhas(bracket, chaveamentoId);

        if (linhas.grupos.length > 0) {
          const insGrupos = await client.from("grupos").insert(linhas.grupos);
          if (insGrupos.error) return erroPersistencia();
        }

        if (linhas.grupoDuplas.length > 0) {
          const insGD = await client
            .from("grupo_duplas")
            .insert(linhas.grupoDuplas);
          if (insGD.error) return erroPersistencia();
        }

        if (linhas.jogos.length > 0) {
          const insJogos = await client.from("jogos").insert(linhas.jogos);
          if (insJogos.error) return erroPersistencia();
        }
        // Chaveamento novo: ninguém terminou ainda. Melhor esforço (banco sem a
        // coluna `colocacao` não impede salvar o chaveamento).
        if (bracket.campeaId === null) {
          try {
            await client
              .from("duplas")
              .update({ colocacao: null })
              .eq("categoria_id", ref.categoriaId)
              .not("colocacao", "is", null);
          } catch {
            // ignora: a colocação é derivada e será regravada ao decidir a final
          }
        }
      } catch {
        return erroPersistencia();
      }

      return { ok: true, valor: undefined };
    },
    async salvarColocacoes(_ref, colocacoes) {
      const client = await obterClient();
      const porValor = new Map<number | null, string[]>();
      for (const [id, v] of Object.entries(colocacoes)) {
        const lista = porValor.get(v) ?? [];
        lista.push(id);
        porValor.set(v, lista);
      }
      try {
        const resultados = await Promise.all(
          [...porValor].map(([v, ids]) =>
            client.from("duplas").update({ colocacao: v }).in("id", ids),
          ),
        );
        if (resultados.some((r) => r.error)) return erroPersistencia();
      } catch {
        return erroPersistencia();
      }
      return { ok: true, valor: undefined };
    },

    // -----------------------------------------------------------------------
    // Caminho rápido: grava só os jogos alterados + campeã
    // -----------------------------------------------------------------------
    async salvarJogos(
      ref: CategoryRef,
      jogos: ReadonlyArray<Match>,
      campeaId: PairId | null,
    ): Promise<Result<void>> {
      const client = await obterClient();
      try {
        let chaveamentoId = chaveamentoIdPorCategoria.get(ref.categoriaId);
        if (chaveamentoId === undefined) {
          const { data, error } = await client
            .from("chaveamentos")
            .select("id")
            .eq("categoria_id", ref.categoriaId)
            .maybeSingle();
          if (error || !data) return erroPersistencia();
          chaveamentoId = (data as { id: string }).id;
          chaveamentoIdPorCategoria.set(ref.categoriaId, chaveamentoId);
        }

        const linhas = jogos.map((m) => matchParaJogoRow(m, chaveamentoId as string));
        const [resJogos, resChav] = await Promise.all([
          linhas.length > 0
            ? client.from("jogos").upsert(linhas, { onConflict: "id" })
            : Promise.resolve({ error: null }),
          client
            .from("chaveamentos")
            .update({ campea_id: campeaId, atualizado_em: agoraISO() })
            .eq("id", chaveamentoId),
        ]);
        if (resJogos.error || resChav.error) return erroPersistencia();
      } catch {
        return erroPersistencia();
      }
      return { ok: true, valor: undefined };
    },

    // -----------------------------------------------------------------------
    // Tempo real: avisa quando jogos/chaveamento da categoria mudam
    // -----------------------------------------------------------------------
    async assinarMudancas(
      ref: CategoryRef,
      aoMudar: () => void,
    ): Promise<() => void> {
      try {
        const client = await obterClient();

        let chaveamentoId = chaveamentoIdPorCategoria.get(ref.categoriaId);
        if (chaveamentoId === undefined) {
          const { data } = await client
            .from("chaveamentos")
            .select("id")
            .eq("categoria_id", ref.categoriaId)
            .maybeSingle();
          if (data) {
            chaveamentoId = (data as { id: string }).id;
            chaveamentoIdPorCategoria.set(ref.categoriaId, chaveamentoId);
          }
        }

        let canal = client
          .channel(`chaveamento-${ref.categoriaId}-${novoId()}`)
          .on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "chaveamentos",
              filter: `categoria_id=eq.${ref.categoriaId}`,
            },
            () => aoMudar(),
          );
        // Os jogos só podem ser filtrados quando o chaveamento já existe; se
        // ele for criado depois, o evento em `chaveamentos` avisa a tela.
        if (chaveamentoId !== undefined) {
          canal = canal.on(
            "postgres_changes",
            {
              event: "*",
              schema: "public",
              table: "jogos",
              filter: `chaveamento_id=eq.${chaveamentoId}`,
            },
            () => aoMudar(),
          );
        }
        // Só avisa no console: a tela segue funcionando e o polling de reserva
        // das telas cheias cobre a queda do tempo real.
        canal.subscribe((status: string) => {
          if (
            status === "CHANNEL_ERROR" ||
            status === "TIMED_OUT" ||
            status === "CLOSED"
          ) {
            console.warn(`[tempo real] canal do chaveamento: ${status}`);
          }
        });

        return () => {
          void client.removeChannel(canal);
        };
      } catch {
        return () => {};
      }
    },

    // -----------------------------------------------------------------------
    // R7.3 / R7.4 / R7.6: carregar chaveamento (null quando não existe)
    // -----------------------------------------------------------------------
    async carregarChaveamento(
      ref: CategoryRef,
    ): Promise<Result<Bracket | null>> {
      const client = await obterClient();
      try {
        // 1) Chaveamento da categoria. Ausência => estado vazio (R7.4).
        const { data: chav, error: chavErr } = await client
          .from("chaveamentos")
          .select("*")
          .eq("categoria_id", ref.categoriaId)
          .maybeSingle();
        if (chavErr) return erroLeitura();
        if (!chav) return { ok: true, valor: null };

        const chaveamento = chav as ChaveamentoRow;
        const chaveamentoId: string = chaveamento.id;

        chaveamentoIdPorCategoria.set(ref.categoriaId, chaveamentoId);

        // 2) Duplas, grupos e jogos são independentes entre si: busca em paralelo.
        const [duplasResp, gruposResp, jogosResp] = await Promise.all([
          client.from("duplas").select("*").eq("categoria_id", ref.categoriaId),
          client.from("grupos").select("*").eq("chaveamento_id", chaveamentoId),
          client.from("jogos").select("*").eq("chaveamento_id", chaveamentoId),
        ]);
        if (duplasResp.error || gruposResp.error || jogosResp.error) {
          return erroLeitura();
        }
        const grupos = (gruposResp.data ?? []) as GrupoRow[];

        // 3) Associações grupo ↔ dupla (dependem dos grupos acima).
        let grupoDuplas: GrupoDuplaRow[] = [];
        if (grupos.length > 0) {
          const gdResp = await client
            .from("grupo_duplas")
            .select("*")
            .in(
              "grupo_id",
              grupos.map((g) => g.id),
            );
          if (gdResp.error) return erroLeitura();
          grupoDuplas = (gdResp.data ?? []) as GrupoDuplaRow[];
        }

        const linhas: ChaveamentoLinhas = {
          chaveamento,
          duplas: (duplasResp.data ?? []) as DuplaRow[],
          grupos,
          grupoDuplas,
          jogos: (jogosResp.data ?? []) as JogoRow[],
        };

        const bracket = linhasParaBracket(linhas);
        // `linhasParaBracket` deixa campeonatoId vazio; a store preenche a
        // partir do CategoryRef.
        bracket.campeonatoId = ref.campeonatoId;

        return { ok: true, valor: bracket };
      } catch {
        return erroLeitura();
      }
    },

    // -----------------------------------------------------------------------
    // Issue #62: dupla em W.O. / desistência depois do chaveamento gerado
    // -----------------------------------------------------------------------
    async marcarDuplaWO(
      ref: CategoryRef,
      duplaId: PairId,
    ): Promise<Result<Bracket>> {
      const client = await obterClient();

      // 1) Campeonato finalizado não aceita mais mudanças no chaveamento.
      try {
        const { data, error } = await client
          .from("campeonatos")
          .select("status")
          .eq("id", ref.campeonatoId)
          .maybeSingle();
        if (error || !data) return erroLeitura();
        if (normalizarStatus((data as { status?: unknown }).status) === "finalizado") {
          return { ok: false, erro: { code: "WO_BLOQUEADO" } };
        }
      } catch {
        return erroLeitura();
      }

      // 2) Sem chaveamento gerado vale a remoção normal da dupla.
      const carregado = await store.carregarChaveamento(ref);
      if (!carregado.ok) return carregado;
      const atual = carregado.valor;
      if (atual === null) return { ok: false, erro: { code: "WO_BLOQUEADO" } };

      // 3) Domínio. Se a dupla já estava marcada mas ficou jogo sem resolver (uma
      //    tentativa anterior caiu no meio), reaplica a resolução para completar.
      const agora = agoraISO();
      let proximo: Bracket;
      let gravarDupla = true;
      const marcou = marcarWO(atual, duplaId, agora);
      if (marcou.ok) {
        // Numera os jogos que passaram a ter as duas duplas definidas (os já
        // numerados não mudam), como a tela faz depois de cada placar.
        proximo = numerarJogos(marcou.bracket);
      } else if (marcou.erro.code === "DUPLA_JA_EM_WO") {
        const resolvido = aplicarWOsPendentes(atual, agora);
        if (JSON.stringify(resolvido.matches) === JSON.stringify(atual.matches)) {
          return marcou; // nada a completar
        }
        proximo = numerarJogos(resolvido);
        gravarDupla = false;
      } else {
        return marcou;
      }

      // 4) Grava: primeiro a marca na dupla, depois só os jogos que mudaram.
      try {
        if (gravarDupla) {
          const { data, error } = await client
            .from("duplas")
            .update({ wo_em: agora })
            .eq("id", duplaId)
            .eq("categoria_id", ref.categoriaId)
            .select("id");
          if (error) return erroPersistencia();
          // Nenhuma linha: dupla de outra categoria ou sem permissão (RLS).
          if (((data ?? []) as unknown[]).length === 0) return erroPersistencia();
        }
      } catch {
        return erroPersistencia();
      }

      const antes = new Map(atual.matches.map((m) => [m.id, JSON.stringify(m)]));
      const mudados = proximo.matches.filter((m) => antes.get(m.id) !== JSON.stringify(m));
      const salvo = await store.salvarJogos(ref, mudados, proximo.campeaId);
      if (!salvo.ok) return salvo;

      return { ok: true, valor: proximo };
    },

    // -----------------------------------------------------------------------
    // Issue #53: dupla inscrita depois do sorteio entra na chave já gerada
    // -----------------------------------------------------------------------
    async incluirDuplasTardias(
      ref: CategoryRef,
      novas: ReadonlyArray<NovaDupla>,
      opcoes: OpcoesIncluirTardia = {},
    ): Promise<Result<InclusaoTardia>> {
      const client = await obterClient();
      const bloqueada: Result<never> = { ok: false, erro: { code: "TARDIA_BLOQUEADA" } };

      // 1) Campeonato finalizado não aceita mais mudanças na chave.
      try {
        const { data, error } = await client
          .from("campeonatos")
          .select("status")
          .eq("id", ref.campeonatoId)
          .maybeSingle();
        if (error || !data) return erroLeitura();
        if (normalizarStatus((data as { status?: unknown }).status) === "finalizado") return bloqueada;
      } catch {
        return erroLeitura();
      }

      // 2) Precisa existir chaveamento.
      const carregado = await store.carregarChaveamento(ref);
      if (!carregado.ok) return carregado;
      const atual = carregado.valor;
      if (atual === null) return bloqueada;

      // 3) Cria as duplas novas (valida nomes; tudo ou nada).
      let criadas: Pair[] = [];
      if (novas.length > 0) {
        const res = await store.adicionarDuplas(ref, novas);
        if (!res.ok) return res;
        criadas = res.valor;
      }
      const desfazer = async (): Promise<void> => {
        if (criadas.length === 0) return;
        try {
          await client.from("duplas").delete().in("id", criadas.map((d) => d.id));
        } catch {
          // melhor esforço: sobra uma dupla fora da chave, que pode ser incluída depois
        }
      };

      // 4) Planeja (puro). Recusou: não deixa dupla nova para trás.
      const plano = planejarDuplasTardias(atual, criadas, opcoes);
      if (!plano.ok) {
        await desfazer();
        return { ok: false, erro: plano.erro };
      }
      if (opcoes.maxPerdas !== undefined && plano.perdidos.length > opcoes.maxPerdas) {
        await desfazer();
        return { ok: false, erro: { code: "TARDIA_PERDERIA_RESULTADOS" } };
      }

      // 5) Grava o seed definitivo das duplas que entraram (o sorteio aleatório
      //    não grava seeds; daqui em diante elas ficam com o seu).
      const incluidas = plano.incluidas.map(
        (id) => plano.bracket.duplas.find((d) => d.id === id) as Pair,
      );
      try {
        for (const d of incluidas) {
          const { error } = await client.from("duplas").update({ seed: d.seed }).eq("id", d.id);
          if (error) {
            await desfazer();
            return erroPersistencia();
          }
        }
      } catch {
        await desfazer();
        return erroPersistencia();
      }

      // 6) Grava a chave.
      //    - fase de grupos: entra no grupo (grupo_duplas) e só os jogos novos;
      //    - mesma estrutura de mata-mata: só os jogos que mudaram;
      //    - a chave mudou de tamanho: regrava o chaveamento inteiro (a anterior
      //      volta se a gravação cair no meio, já que apagar e reinserir não é atômico).
      const idsAntes = new Set(atual.matches.map((m) => m.id));
      const mesmosIds =
        plano.bracket.matches.length === idsAntes.size &&
        plano.bracket.matches.every((m) => idsAntes.has(m.id));
      let salvo: Result<void>;
      if (atual.formato === "fase de grupos") {
        salvo = await gravarEntradaEmGrupos(ref, atual, plano.bracket, new Set(plano.incluidas));
      } else if (mesmosIds) {
        salvo = await store.salvarJogos(ref, jogosAlterados(atual, plano.bracket), plano.bracket.campeaId);
      } else {
        salvo = await store.salvarChaveamento(ref, plano.bracket);
        if (!salvo.ok) await store.salvarChaveamento(ref, atual); // melhor esforço
      }
      if (!salvo.ok) {
        await desfazer();
        return salvo;
      }

      return {
        ok: true,
        valor: {
          bracket: plano.bracket,
          incluidas,
          perdidos: plano.perdidos,
          estruturaMudou: plano.estruturaMudou,
        },
      };
    },
  };

  return store;
}
