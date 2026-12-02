// src/store/campeonatoStore.ts
//
// Campeonato_Store: a fronteira de I/O do gerenciamento de campeonatos
// (eventos), no mesmo padrão do `jogadorStore`: contrato (interface),
// implementação de navegador sobre o cliente público do Supabase (depende das
// políticas de RLS: escrita só com eh_admin()) e cliente INJETÁVEL para testes.
//
// A validação e a normalização vivem em `domain/campeonatos` (puras). Esta store:
//   - valida antes de qualquer escrita,
//   - gera o id (slug + ano, único) e os carimbos de tempo NA BORDA,
//   - traduz linhas <-> domínio,
//   - mapeia falhas de escrita -> FALHA_PERSISTENCIA e de leitura -> FALHA_LEITURA.
//
// Exclusão: `categorias.campeonato_id` tem `on delete cascade` (apagaria
// duplas, chaveamentos e jogos junto). Por isso `excluir` só apaga o campeonato
// quando ele NÃO tem categorias; com categorias, ARQUIVA.
//
// Organizadores: a escrita de um organizador só vale nos campeonatos em que ele
// é dono (RLS + triggers no banco, ver bloco ORGANIZADORES do schema.sql). A
// leitura pública mostra TODOS os ativos, então a lista do organizador vem de
// `listarMeus` (join com os donos). `podeGerenciar` pergunta ao banco; as telas
// só espelham a decisão.
//
// Não mexe em `foto`, `local`, `fonte` e `id_origem` ao editar. A foto não é
// gerenciada aqui (a coluna usa o padrão do banco nas linhas novas).
//
// Segurança: só importa o cliente PÚBLICO (nunca `supabase.server.ts`).

import type { SupabaseClient } from "@supabase/supabase-js";

import type {
  CampeonatoDetalhe,
  CampeonatoDono,
  CampeonatoId,
  CampeonatoInput,
  CampeonatoRegistro,
  ResultadoCampeonato,
} from "../domain/campeonatos/types";
import { criarProgressoStoreBrowser } from "./progressoStore";
import { validarEmail } from "../domain/auth/validation";
import {
  avaliarFinalizacao,
  avaliarInicio,
  avaliarVoltaParaRascunho,
  normalizarStatus,
  type DadosTransicao,
  type ResultadoTransicao,
  type StatusCampeonato,
} from "../domain/campeonatos/status";
import {
  FONTE_MANUAL,
  baseDoId,
  gerarIdCampeonato,
  ordenarCampeonatos,
  validarCampeonato,
} from "../domain/campeonatos/validation";

// ---------------------------------------------------------------------------
// Linha do banco e mapeamento
// ---------------------------------------------------------------------------

/** Linha da tabela `campeonatos` (snake_case, como no banco), só as colunas usadas aqui. */
export interface CampeonatoRow {
  id: string;
  nome: string;
  data: string;
  data_fim: string | null;
  cidade: string | null;
  uf: string | null;
  endereco: string | null;
  preco: number | string | null;
  preco_texto: string | null;
  inscricao: string | null;
  instagram: string | null;
  descricao: string | null;
  listado: boolean | null;
  ativo: boolean | null;
  /** Ausente ou inválido vira "rascunho" (ver `normalizarStatus`). */
  status?: string | null;
  fonte: string | null;
  criado_em: string;
  atualizado_em: string;
}

/** Linha de leitura de um campeonato, com as categorias embutidas pelo PostgREST. */
export interface CampeonatoDetalheRow extends CampeonatoRow {
  categorias?: { nome: string }[] | { nome: string } | null;
}

const COLUNAS =
  "id, nome, data, data_fim, cidade, uf, endereco, preco, preco_texto, inscricao, instagram, descricao, listado, ativo, status, fonte, criado_em, atualizado_em";

/** Teto de linhas por listagem (limite padrão do PostgREST). */
export const LIMITE_LISTAGEM = 1000;

/** Quantas vezes `criar` tenta de novo quando o id é tomado entre a consulta e a escrita. */
const TENTATIVAS_CRIAR = 3;

/** Códigos do Postgres. */
const PG_UNIQUE_VIOLATION = "23505";
const PG_FK_VIOLATION = "23503";
/** Violação de RLS/privilégio (a policy ou um trigger recusou a escrita). */
const PG_INSUFFICIENT_PRIVILEGE = "42501";

export function campeonatoRowParaRegistro(row: CampeonatoRow): CampeonatoRegistro {
  const preco = typeof row.preco === "string" ? Number(row.preco) : row.preco;
  return {
    id: row.id,
    nome: row.nome,
    data: row.data,
    dataFim: row.data_fim,
    cidade: row.cidade,
    uf: row.uf ? row.uf.trim() : null,
    endereco: row.endereco,
    preco: preco !== null && preco !== undefined && Number.isFinite(preco) ? preco : null,
    precoTexto: row.preco_texto,
    inscricao: row.inscricao,
    instagram: row.instagram,
    descricao: row.descricao,
    listado: row.listado !== false,
    ativo: row.ativo !== false,
    status: normalizarStatus(row.status),
    fonte: row.fonte,
    criadoEm: row.criado_em,
    atualizadoEm: row.atualizado_em,
  };
}

/** Nomes das categorias embutidas (objeto, array ou ausente), sem vazios, em ordem alfabética. */
function nomesDeCategorias(embutido: CampeonatoDetalheRow["categorias"]): string[] {
  const lista = Array.isArray(embutido) ? embutido : embutido ? [embutido] : [];
  return lista
    .map((c) => (c?.nome ?? "").trim())
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, "pt-BR"));
}

export function campeonatoRowParaDetalhe(row: CampeonatoDetalheRow): CampeonatoDetalhe {
  return { ...campeonatoRowParaRegistro(row), categorias: nomesDeCategorias(row.categorias) };
}

// ---------------------------------------------------------------------------
// Contrato
// ---------------------------------------------------------------------------

export type DestinoExclusaoCampeonato = "excluido" | "arquivado";

/** Estado do ciclo de vida e o que as regras de transição precisam saber do andamento. */
export interface CicloDeVida extends DadosTransicao {
  status: StatusCampeonato;
}

export interface CampeonatoStore {
  /** Lista ordenada (data desc, nome, id). Por padrão só os ativos. */
  listar(opcoes?: { incluirArquivados?: boolean }): Promise<ResultadoCampeonato<CampeonatoRegistro[]>>;
  /**
   * Só os campeonatos que a conta gerencia como DONA (uso do organizador): join
   * interno com `campeonato_organizadores`, cuja leitura o banco limita aos
   * eventos da conta. Mesma ordem e filtro de arquivados de `listar`.
   */
  listarMeus(opcoes?: { incluirArquivados?: boolean }): Promise<ResultadoCampeonato<CampeonatoRegistro[]>>;
  /** Donos (organizadores) do campeonato; o banco só mostra a quem gerencia o evento. */
  listarDonos(id: CampeonatoId): Promise<ResultadoCampeonato<CampeonatoDono[]>>;
  /**
   * Adiciona um dono pelo e-mail. A pessoa precisa já ser organizadora
   * (NAO_ORGANIZADOR). Idempotente: quem já é dono recebe sucesso.
   */
  adicionarDono(id: CampeonatoId, email: string): Promise<ResultadoCampeonato<CampeonatoDono>>;
  /**
   * Remove um dono. O organizador não remove o último dono (ULTIMO_DONO);
   * o administrador pode.
   */
  removerDono(id: CampeonatoId, email: string): Promise<ResultadoCampeonato<void>>;
  /** A conta é administradora ou dona deste campeonato? (pergunta ao banco) */
  podeGerenciar(id: CampeonatoId): Promise<ResultadoCampeonato<boolean>>;
  /** Um campeonato com os nomes das categorias. */
  obter(id: CampeonatoId): Promise<ResultadoCampeonato<CampeonatoDetalhe>>;
  /** Cria um campeonato manual (`fonte = "manual"`, ativo) com id único gerado. */
  criar(entrada: CampeonatoInput): Promise<ResultadoCampeonato<CampeonatoRegistro>>;
  /** Atualiza os dados editáveis. Nunca altera `id`, `fonte` nem `id_origem`. */
  atualizar(id: CampeonatoId, entrada: CampeonatoInput): Promise<ResultadoCampeonato<CampeonatoRegistro>>;
  /** Arquiva (ativo = false) ou reativa um campeonato. */
  definirAtivo(id: CampeonatoId, ativo: boolean): Promise<ResultadoCampeonato<CampeonatoRegistro>>;
  /** Estado atual (rascunho/em andamento/finalizado) e as contagens que decidem as transições. */
  obterCicloDeVida(id: CampeonatoId): Promise<ResultadoCampeonato<CicloDeVida>>;
  /**
   * Rascunho -> Em andamento (libera o chaveamento ao público). Recusa sem
   * chaveamento (SEM_CHAVEAMENTO) e fora do rascunho (STATUS_INCOMPATIVEL).
   */
  iniciar(id: CampeonatoId): Promise<ResultadoCampeonato<CampeonatoRegistro>>;
  /**
   * Em andamento -> Rascunho. Recusa se algum placar já foi lançado
   * (COM_PLACARES) e fora de "em andamento" (STATUS_INCOMPATIVEL).
   */
  voltarParaRascunho(id: CampeonatoId): Promise<ResultadoCampeonato<CampeonatoRegistro>>;
  /** Em andamento -> Finalizado (manual). Recusa fora de "em andamento". */
  finalizar(id: CampeonatoId): Promise<ResultadoCampeonato<CampeonatoRegistro>>;
  /** Quantas categorias o campeonato tem. */
  contarCategorias(id: CampeonatoId): Promise<ResultadoCampeonato<number>>;
  /**
   * Exclui de vez se o campeonato não tem categorias; caso contrário ARQUIVA
   * (o histórico é preservado). Informa o que ocorreu.
   */
  excluir(id: CampeonatoId): Promise<ResultadoCampeonato<DestinoExclusaoCampeonato>>;
}

// ---------------------------------------------------------------------------
// Helpers (bordas de I/O)
// ---------------------------------------------------------------------------

/** Id utilizável na consulta: texto não vazio e de tamanho razoável. */
function idValido(id: string): boolean {
  return typeof id === "string" && id.length >= 1 && id.length <= 200;
}

function erroPersistencia(): ResultadoCampeonato<never> {
  return { ok: false, erro: { code: "FALHA_PERSISTENCIA" } };
}

function erroLeitura(): ResultadoCampeonato<never> {
  return { ok: false, erro: { code: "FALHA_LEITURA" } };
}

function semPermissao(): ResultadoCampeonato<never> {
  return { ok: false, erro: { code: "SEM_PERMISSAO" } };
}

/** Erro de escrita: RLS/trigger recusando vira SEM_PERMISSAO; o resto, falha de persistência. */
function erroDeEscrita(erro: unknown): ResultadoCampeonato<never> {
  return codigoDe(erro) === PG_INSUFFICIENT_PRIVILEGE ? semPermissao() : erroPersistencia();
}

function naoEncontrado(): ResultadoCampeonato<never> {
  return { ok: false, erro: { code: "CAMPEONATO_NAO_ENCONTRADO" } };
}

function agoraISO(): string {
  return new Date().toISOString();
}

function codigoDe(erro: unknown): string | undefined {
  return (erro as { code?: string } | null)?.code;
}

/**
 * Resolve o cliente público SOB DEMANDA. O import é dinâmico porque
 * `src/lib/supabase.ts` lança se as variáveis de ambiente estiverem ausentes;
 * assim, consumidores e testes com cliente injetado nunca o carregam.
 */
async function clientePublicoPadrao(): Promise<SupabaseClient> {
  const mod = await import("../lib/supabase");
  return mod.supabase;
}

// ---------------------------------------------------------------------------
// Implementação de navegador
// ---------------------------------------------------------------------------

export function criarCampeonatoStoreBrowser(client?: SupabaseClient): CampeonatoStore {
  let cache: SupabaseClient | null = client ?? null;
  async function obterClient(): Promise<SupabaseClient> {
    if (cache === null) cache = await clientePublicoPadrao();
    return cache;
  }

  /** Atualiza colunas de um campeonato e devolve a linha resultante. */
  async function atualizarColunas(
    id: CampeonatoId,
    campos: Record<string, unknown>
  ): Promise<ResultadoCampeonato<CampeonatoRegistro>> {
    try {
      const c = await obterClient();
      const { data, error } = await c
        .from("campeonatos")
        .update({ ...campos, atualizado_em: agoraISO() })
        .eq("id", id)
        .select(COLUNAS);
      if (error) return erroDeEscrita(error);
      const linha = (data as CampeonatoRow[] | null)?.[0];
      if (!linha) return naoEncontrado(); // id inexistente (ou sem permissão)
      return { ok: true, valor: campeonatoRowParaRegistro(linha) };
    } catch {
      return erroPersistencia();
    }
  }

  /** Lê o estado atual e as contagens de chaveamentos e jogos concluídos do campeonato. */
  async function lerCicloDeVida(id: CampeonatoId): Promise<ResultadoCampeonato<CicloDeVida>> {
    try {
      const c = await obterClient();
      const { data, error } = await c.from("campeonatos").select("id, status").eq("id", id).maybeSingle();
      if (error) return erroLeitura();
      if (!data) return naoEncontrado();
      const progresso = await criarProgressoStoreBrowser(c).carregar([id]);
      if (!progresso.ok) return progresso;
      const p = progresso.valor[id];
      return {
        ok: true,
        valor: {
          status: normalizarStatus((data as { status?: string | null }).status),
          chaveamentos: p?.chaveamentos ?? 0,
          concluidos: p?.concluidos ?? 0,
        },
      };
    } catch {
      return erroLeitura();
    }
  }

  /**
   * Muda o estado se a regra permitir. O update é condicional ao estado lido
   * (`status = atual`): se outra aba mudou o estado no meio, nada é gravado.
   */
  async function mudarStatus(
    id: CampeonatoId,
    destino: StatusCampeonato,
    avaliar: (atual: CicloDeVida) => ResultadoTransicao
  ): Promise<ResultadoCampeonato<CampeonatoRegistro>> {
    if (!idValido(id)) return naoEncontrado();
    const atual = await lerCicloDeVida(id);
    if (!atual.ok) return atual;
    const decisao = avaliar(atual.valor);
    if (!decisao.ok) return { ok: false, erro: { code: decisao.motivo } };
    try {
      const c = await obterClient();
      const { data, error } = await c
        .from("campeonatos")
        .update({ status: destino, atualizado_em: agoraISO() })
        .eq("id", id)
        .eq("status", atual.valor.status)
        .select(COLUNAS);
      if (error) return erroDeEscrita(error);
      const linha = (data as CampeonatoRow[] | null)?.[0];
      // Nenhuma linha: o estado mudou desde a leitura (ou a conta não pode alterar).
      if (!linha) return { ok: false, erro: { code: "STATUS_INCOMPATIVEL" } };
      return { ok: true, valor: campeonatoRowParaRegistro(linha) };
    } catch {
      return erroPersistencia();
    }
  }

  /** Ids já usados que começam com a base (inclui arquivados, para o admin). */
  async function idsComBase(base: string): Promise<ResultadoCampeonato<string[]>> {
    try {
      const c = await obterClient();
      // `base` só tem [a-z0-9-] (slug): sem curingas de LIKE.
      const { data, error } = await c
        .from("campeonatos")
        .select("id")
        .like("id", `${base}%`)
        .range(0, LIMITE_LISTAGEM - 1);
      if (error) return erroLeitura();
      return { ok: true, valor: ((data ?? []) as { id: string }[]).map((r) => r.id) };
    } catch {
      return erroLeitura();
    }
  }

  const store: CampeonatoStore = {
    async listar(opcoes) {
      try {
        const c = await obterClient();
        let consulta = c.from("campeonatos").select(COLUNAS);
        if (!opcoes?.incluirArquivados) consulta = consulta.eq("ativo", true);
        const { data, error } = await consulta
          .order("data", { ascending: false })
          .range(0, LIMITE_LISTAGEM - 1);
        if (error) return erroLeitura();
        const lista = ((data ?? []) as CampeonatoRow[]).map(campeonatoRowParaRegistro);
        // A ordem do banco depende da collation; a final é a do domínio.
        return { ok: true, valor: ordenarCampeonatos(lista) };
      } catch {
        return erroLeitura();
      }
    },

    async listarMeus(opcoes) {
      try {
        const c = await obterClient();
        let consulta = c
          .from("campeonatos")
          .select(`${COLUNAS}, campeonato_organizadores!inner(email)`);
        if (!opcoes?.incluirArquivados) consulta = consulta.eq("ativo", true);
        const { data, error } = await consulta
          .order("data", { ascending: false })
          .range(0, LIMITE_LISTAGEM - 1);
        if (error) return erroLeitura();
        const lista = ((data ?? []) as unknown as CampeonatoRow[]).map(campeonatoRowParaRegistro);
        return { ok: true, valor: ordenarCampeonatos(lista) };
      } catch {
        return erroLeitura();
      }
    },

    async listarDonos(id) {
      if (!idValido(id)) return naoEncontrado();
      try {
        const c = await obterClient();
        const { data, error } = await c
          .from("campeonato_organizadores")
          .select("email, criado_em")
          .eq("campeonato_id", id)
          .order("criado_em", { ascending: true })
          .order("email", { ascending: true });
        if (error) return erroLeitura();
        const donos = ((data ?? []) as { email: string; criado_em: string }[]).map((d) => ({
          email: d.email,
          criadoEm: d.criado_em,
        }));
        return { ok: true, valor: donos };
      } catch {
        return erroLeitura();
      }
    },

    async adicionarDono(id, email) {
      if (!idValido(id)) return naoEncontrado();
      const valido = validarEmail(email);
      if (valido === null) return { ok: false, erro: { code: "EMAIL_INVALIDO" } };
      const dono: CampeonatoDono = { email: valido, criadoEm: agoraISO() };
      try {
        const c = await obterClient();
        const { error } = await c
          .from("campeonato_organizadores")
          .insert({ campeonato_id: id, email: valido, criado_em: dono.criadoEm });
        if (!error) return { ok: true, valor: dono };
        const codigo = codigoDe(error);
        if (codigo === PG_UNIQUE_VIOLATION) return { ok: true, valor: dono }; // já era dono
        // A FK em `organizadores` recusa e-mail de quem ainda não é organizador.
        if (codigo === PG_FK_VIOLATION) return { ok: false, erro: { code: "NAO_ORGANIZADOR" } };
        return erroDeEscrita(error);
      } catch {
        return erroPersistencia();
      }
    },

    async removerDono(id, email) {
      if (!idValido(id)) return naoEncontrado();
      const valido = validarEmail(email);
      if (valido === null) return { ok: false, erro: { code: "EMAIL_INVALIDO" } };
      try {
        const c = await obterClient();
        const { error } = await c
          .from("campeonato_organizadores")
          .delete()
          .eq("campeonato_id", id)
          .eq("email", valido)
          .select("email");
        if (error) {
          // O trigger do banco recusa remover o último dono (para não-admin).
          if (String((error as { message?: string }).message ?? "").includes("ULTIMO_DONO")) {
            return { ok: false, erro: { code: "ULTIMO_DONO" } };
          }
          return erroDeEscrita(error);
        }
        return { ok: true, valor: undefined };
      } catch {
        return erroPersistencia();
      }
    },

    async podeGerenciar(id) {
      if (!idValido(id)) return { ok: true, valor: false };
      try {
        const c = await obterClient();
        const { data, error } = await c.rpc("pode_gerenciar_campeonato", { p_id: id });
        if (error) return erroLeitura();
        return { ok: true, valor: data === true };
      } catch {
        return erroLeitura();
      }
    },

    async obter(id) {
      if (!idValido(id)) return naoEncontrado();
      try {
        const c = await obterClient();
        const { data, error } = await c
          .from("campeonatos")
          .select(`${COLUNAS}, categorias(nome)`)
          .eq("id", id)
          .maybeSingle();
        if (error) return erroLeitura();
        if (!data) return naoEncontrado();
        return { ok: true, valor: campeonatoRowParaDetalhe(data as unknown as CampeonatoDetalheRow) };
      } catch {
        return erroLeitura();
      }
    },

    async criar(entrada) {
      const validado = validarCampeonato(entrada);
      if (!validado.ok) return validado;
      const d = validado.valor;

      const base = baseDoId(d.nome, d.data);
      const tomados = new Set<string>();

      for (let tentativa = 0; tentativa < TENTATIVAS_CRIAR; tentativa++) {
        const existentes = await idsComBase(base);
        if (!existentes.ok) return existentes;
        const id = gerarIdCampeonato(d.nome, d.data, [...existentes.valor, ...tomados]);

        const agora = agoraISO();
        const row: CampeonatoRow = {
          id,
          nome: d.nome,
          data: d.data,
          data_fim: d.dataFim,
          cidade: d.cidade,
          uf: d.uf,
          endereco: d.endereco,
          preco: d.preco,
          preco_texto: d.precoTexto,
          inscricao: d.inscricao,
          instagram: d.instagram,
          descricao: d.descricao,
          listado: d.listado,
          ativo: true,
          fonte: FONTE_MANUAL,
          criado_em: agora,
          atualizado_em: agora,
        };

        try {
          const c = await obterClient();
          const { error } = await c.from("campeonatos").insert(row);
          if (!error) return { ok: true, valor: campeonatoRowParaRegistro(row) };
          // Id tomado entre a consulta e a escrita: tenta o próximo.
          if (codigoDe(error) === PG_UNIQUE_VIOLATION) {
            tomados.add(id);
            continue;
          }
          return erroDeEscrita(error);
        } catch {
          return erroPersistencia();
        }
      }
      return erroPersistencia();
    },

    async atualizar(id, entrada) {
      if (!idValido(id)) return naoEncontrado();
      const validado = validarCampeonato(entrada);
      if (!validado.ok) return validado;
      const d = validado.valor;
      // Colunas editáveis, uma a uma: `id`, `fonte`, `id_origem` e `foto` ficam fora.
      return atualizarColunas(id, {
        nome: d.nome,
        data: d.data,
        data_fim: d.dataFim,
        cidade: d.cidade,
        uf: d.uf,
        endereco: d.endereco,
        preco: d.preco,
        preco_texto: d.precoTexto,
        inscricao: d.inscricao,
        instagram: d.instagram,
        descricao: d.descricao,
        listado: d.listado,
      });
    },

    async definirAtivo(id, ativo) {
      if (!idValido(id)) return naoEncontrado();
      return atualizarColunas(id, { ativo });
    },

    obterCicloDeVida(id) {
      return idValido(id) ? lerCicloDeVida(id) : Promise.resolve(naoEncontrado());
    },

    iniciar(id) {
      return mudarStatus(id, "em_andamento", (a) => avaliarInicio(a.status, a));
    },

    voltarParaRascunho(id) {
      return mudarStatus(id, "rascunho", (a) => avaliarVoltaParaRascunho(a.status, a));
    },

    finalizar(id) {
      return mudarStatus(id, "finalizado", (a) => avaliarFinalizacao(a.status));
    },

    async contarCategorias(id) {
      if (!idValido(id)) return naoEncontrado();
      try {
        const c = await obterClient();
        const { count, error } = await c
          .from("categorias")
          .select("id", { count: "exact", head: true })
          .eq("campeonato_id", id);
        if (error) return erroLeitura();
        return { ok: true, valor: count ?? 0 };
      } catch {
        return erroLeitura();
      }
    },

    async excluir(id) {
      if (!idValido(id)) return naoEncontrado();

      const categorias = await store.contarCategorias(id);
      if (!categorias.ok) return categorias;

      const arquivar = async (): Promise<ResultadoCampeonato<DestinoExclusaoCampeonato>> => {
        const r = await store.definirAtivo(id, false);
        return r.ok ? { ok: true, valor: "arquivado" } : r;
      };

      // Com categorias: arquiva em vez de apagar (o delete levaria duplas,
      // chaveamentos e jogos junto, por cascata).
      if (categorias.valor > 0) return arquivar();

      try {
        const c = await obterClient();
        const { data, error } = await c.from("campeonatos").delete().eq("id", id).select("id");
        if (error) {
          // Se o banco barrar por vínculo, preserva o histórico arquivando.
          if (codigoDe(error) === PG_FK_VIOLATION) return arquivar();
          return erroDeEscrita(error);
        }
        // Nenhuma linha removida: id inexistente (ou sem permissão).
        if (!Array.isArray(data) || data.length === 0) return naoEncontrado();
      } catch {
        return erroPersistencia();
      }
      return { ok: true, valor: "excluido" };
    },
  };

  return store;
}
