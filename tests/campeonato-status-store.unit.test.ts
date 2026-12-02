// tests/campeonato-status-store.unit.test.ts
//
// Iniciar, voltar para rascunho e finalizar no `campeonatoStore`, com um cliente
// Supabase SIMULADO (nenhum banco real é tocado).

import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { criarCampeonatoStoreBrowser, type CampeonatoRow } from "../src/store/campeonatoStore";

type Resposta = { data?: unknown; error?: unknown };

interface Chamada {
  tabela: string;
  op: "select" | "update";
  patch?: Record<string, unknown>;
  eq: [string, unknown][];
}

/** Estado do banco falso: o que `campeonatos`, `categorias` e `jogos` devolvem. */
interface Banco {
  status?: string | null; // null/undefined = sem a linha
  chaveamentos: number;
  jogos: { vencedor_id: string | null; a_bye?: boolean; b_bye?: boolean }[];
  erroUpdate?: unknown;
  /** O update não casa nenhuma linha (alguém mudou o estado no meio). */
  updateSemLinha?: boolean;
  erroLeitura?: boolean;
}

function linhaCampeonato(status: string): CampeonatoRow {
  return {
    id: "copa-2026",
    nome: "Copa",
    data: "2026-12-05",
    data_fim: null,
    cidade: null,
    uf: null,
    endereco: null,
    preco: null,
    preco_texto: null,
    inscricao: null,
    instagram: null,
    descricao: null,
    listado: true,
    ativo: true,
    status,
    fonte: "manual",
    criado_em: "2026-01-01T00:00:00Z",
    atualizado_em: "2026-01-01T00:00:00Z",
  };
}

function criar(banco: Banco) {
  const chamadas: Chamada[] = [];
  const client = {
    from(tabela: string) {
      const c: Chamada = { tabela, op: "select", eq: [] };
      const resolver = (): Resposta => {
        if (banco.erroLeitura) return { error: { message: "boom" } };
        if (tabela === "campeonatos" && c.op === "select") {
          return { data: banco.status == null ? null : { id: "copa-2026", status: banco.status } };
        }
        if (tabela === "campeonatos" && c.op === "update") {
          if (banco.erroUpdate) return { error: banco.erroUpdate };
          if (banco.updateSemLinha) return { data: [] };
          return { data: [linhaCampeonato(String(c.patch?.status))] };
        }
        if (tabela === "categorias") {
          const cats = Array.from({ length: banco.chaveamentos }, (_, i) => ({
            id: `cat-${i}`,
            campeonato_id: "copa-2026",
            nome: `Cat ${i}`,
            duplas: [{ count: 4 }],
            chaveamentos: { id: `ch-${i}` },
          }));
          return { data: cats };
        }
        if (tabela === "jogos") {
          return {
            data: banco.jogos.map((j) => ({
              chaveamento_id: "ch-0",
              vencedor_id: j.vencedor_id,
              a_bye: j.a_bye ?? false,
              b_bye: j.b_bye ?? false,
            })),
          };
        }
        return { data: [] };
      };
      const b: Record<string, unknown> = {
        select: vi.fn(() => b),
        update: vi.fn((patch: Record<string, unknown>) => {
          c.op = "update";
          c.patch = patch;
          return b;
        }),
        eq: vi.fn((col: string, val: unknown) => (c.eq.push([col, val]), b)),
        in: vi.fn(() => b),
        order: vi.fn(() => b),
        range: vi.fn(() => b),
        maybeSingle: vi.fn(() => {
          chamadas.push(c);
          const r = resolver();
          return Promise.resolve({ data: r.data ?? null, error: r.error ?? null });
        }),
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
          chamadas.push(c);
          const r = resolver();
          return Promise.resolve({ data: r.data ?? null, error: r.error ?? null }).then(res, rej);
        },
      };
      return b;
    },
  } as unknown as SupabaseClient;
  return { store: criarCampeonatoStoreBrowser(client), chamadas };
}

const atualizacoes = (chamadas: Chamada[]) => chamadas.filter((c) => c.tabela === "campeonatos" && c.op === "update");

describe("obterCicloDeVida", () => {
  it("devolve estado, chaveamentos e jogos concluídos (byes não contam)", async () => {
    const { store } = criar({
      status: "em_andamento",
      chaveamentos: 1,
      jogos: [{ vencedor_id: "d1" }, { vencedor_id: null }, { vencedor_id: "d2", a_bye: true }],
    });
    expect(await store.obterCicloDeVida("copa-2026")).toEqual({
      ok: true,
      valor: { status: "em_andamento", chaveamentos: 1, concluidos: 1 },
    });
  });

  it("campeonato inexistente", async () => {
    const { store } = criar({ status: null, chaveamentos: 0, jogos: [] });
    expect(await store.obterCicloDeVida("copa-2026")).toEqual({
      ok: false,
      erro: { code: "CAMPEONATO_NAO_ENCONTRADO" },
    });
  });

  it("falha de leitura", async () => {
    const { store } = criar({ status: "rascunho", chaveamentos: 0, jogos: [], erroLeitura: true });
    expect(await store.obterCicloDeVida("copa-2026")).toEqual({ ok: false, erro: { code: "FALHA_LEITURA" } });
  });
});

describe("iniciar", () => {
  it("rascunho com chaveamento -> em andamento, com update condicional ao estado lido", async () => {
    const { store, chamadas } = criar({ status: "rascunho", chaveamentos: 1, jogos: [] });
    const r = await store.iniciar("copa-2026");
    expect(r.ok && r.valor.status).toBe("em_andamento");
    const [u] = atualizacoes(chamadas);
    expect(u.patch?.status).toBe("em_andamento");
    expect(u.eq).toEqual([
      ["id", "copa-2026"],
      ["status", "rascunho"],
    ]);
  });

  it("sem chaveamento: recusa e não grava", async () => {
    const { store, chamadas } = criar({ status: "rascunho", chaveamentos: 0, jogos: [] });
    expect(await store.iniciar("copa-2026")).toEqual({ ok: false, erro: { code: "SEM_CHAVEAMENTO" } });
    expect(atualizacoes(chamadas)).toHaveLength(0);
  });

  it("já iniciado: recusa", async () => {
    const { store, chamadas } = criar({ status: "em_andamento", chaveamentos: 1, jogos: [] });
    expect(await store.iniciar("copa-2026")).toEqual({ ok: false, erro: { code: "STATUS_INCOMPATIVEL" } });
    expect(atualizacoes(chamadas)).toHaveLength(0);
  });

  it("estado mudou entre a leitura e a escrita: STATUS_INCOMPATIVEL", async () => {
    const { store } = criar({ status: "rascunho", chaveamentos: 1, jogos: [], updateSemLinha: true });
    expect(await store.iniciar("copa-2026")).toEqual({ ok: false, erro: { code: "STATUS_INCOMPATIVEL" } });
  });

  it("RLS recusando a escrita vira SEM_PERMISSAO; outro erro, FALHA_PERSISTENCIA", async () => {
    const a = criar({ status: "rascunho", chaveamentos: 1, jogos: [], erroUpdate: { code: "42501" } });
    expect(await a.store.iniciar("copa-2026")).toEqual({ ok: false, erro: { code: "SEM_PERMISSAO" } });
    const b = criar({ status: "rascunho", chaveamentos: 1, jogos: [], erroUpdate: { code: "XX000" } });
    expect(await b.store.iniciar("copa-2026")).toEqual({ ok: false, erro: { code: "FALHA_PERSISTENCIA" } });
  });
});

describe("voltarParaRascunho", () => {
  it("sem placares lançados", async () => {
    const { store, chamadas } = criar({
      status: "em_andamento",
      chaveamentos: 1,
      jogos: [{ vencedor_id: null }, { vencedor_id: null }],
    });
    const r = await store.voltarParaRascunho("copa-2026");
    expect(r.ok && r.valor.status).toBe("rascunho");
    expect(atualizacoes(chamadas)[0].eq).toContainEqual(["status", "em_andamento"]);
  });

  it("com placar lançado: recusa e não grava", async () => {
    const { store, chamadas } = criar({
      status: "em_andamento",
      chaveamentos: 1,
      jogos: [{ vencedor_id: "d1" }, { vencedor_id: null }],
    });
    expect(await store.voltarParaRascunho("copa-2026")).toEqual({ ok: false, erro: { code: "COM_PLACARES" } });
    expect(atualizacoes(chamadas)).toHaveLength(0);
  });

  it.each(["rascunho", "finalizado"])("de %s: recusa", async (status) => {
    const { store } = criar({ status, chaveamentos: 1, jogos: [] });
    expect(await store.voltarParaRascunho("copa-2026")).toEqual({
      ok: false,
      erro: { code: "STATUS_INCOMPATIVEL" },
    });
  });
});

describe("finalizar", () => {
  it("em andamento -> finalizado, mesmo com jogos pendentes", async () => {
    const { store } = criar({
      status: "em_andamento",
      chaveamentos: 1,
      jogos: [{ vencedor_id: "d1" }, { vencedor_id: null }],
    });
    const r = await store.finalizar("copa-2026");
    expect(r.ok && r.valor.status).toBe("finalizado");
  });

  it.each(["rascunho", "finalizado"])("de %s: recusa", async (status) => {
    const { store } = criar({ status, chaveamentos: 1, jogos: [] });
    expect(await store.finalizar("copa-2026")).toEqual({ ok: false, erro: { code: "STATUS_INCOMPATIVEL" } });
  });

  it("id vazio: não encontrado", async () => {
    const { store } = criar({ status: "em_andamento", chaveamentos: 1, jogos: [] });
    expect(await store.finalizar("")).toEqual({ ok: false, erro: { code: "CAMPEONATO_NAO_ENCONTRADO" } });
  });
});
