// tests/wo-store.unit.test.ts
//
// bracketStore.marcarDuplaWO (issue #62) com cliente Supabase simulado: lê o
// status do campeonato e o chaveamento, grava `duplas.wo_em` e só os jogos que
// mudaram. Nenhum banco real.

import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { criarBracketStoreBrowser, type CategoryRef } from "../src/store/bracketStore";
import { gerarChaveamento } from "../src/domain/bracket/generator";
import { numerarJogos } from "../src/domain/bracket/ordenacao";
import type { Bracket, Pair } from "../src/domain/bracket/types";
import { bracketParaLinhas, pairParaDuplaRow } from "../src/store/mappers";

type Op = "select" | "update" | "upsert";
interface Resposta {
  data?: unknown;
  error?: unknown;
}
interface Chamada {
  table: string;
  op: Op;
  args: unknown[];
  eq: [string, unknown][];
}

class Mock {
  private respostas = new Map<string, Resposta>();
  readonly chamadas: Chamada[] = [];
  responder(table: string, op: Op, r: Resposta): this {
    this.respostas.set(`${table}:${op}`, r);
    return this;
  }
  de(table: string, op: Op): Chamada[] {
    return this.chamadas.filter((c) => c.table === table && c.op === op);
  }
  cliente(): SupabaseClient {
    const self = this;
    return {
      from(table: string) {
        const c: Chamada = { table, op: "select", args: [], eq: [] };
        let mutou = false;
        const resolver = (): Resposta => self.respostas.get(`${table}:${c.op}`) ?? { data: [] };
        const terminal = () => {
          self.chamadas.push(c);
          const r = resolver();
          return Promise.resolve({ data: r.data ?? null, error: r.error ?? null });
        };
        const b: Record<string, unknown> = {
          select: vi.fn((cols?: unknown) => {
            if (!mutou) {
              c.op = "select";
              c.args = [cols];
            }
            return b;
          }),
          update: vi.fn((patch: unknown) => ((c.op = "update"), (c.args = [patch]), (mutou = true), b)),
          upsert: vi.fn((rows: unknown) => ((c.op = "upsert"), (c.args = [rows]), (mutou = true), b)),
          eq: vi.fn((col: string, val: unknown) => (c.eq.push([col, val]), b)),
          in: vi.fn(() => b),
          maybeSingle: vi.fn(() => {
            self.chamadas.push(c);
            const r = resolver();
            const data = Array.isArray(r.data) ? (r.data[0] ?? null) : (r.data ?? null);
            return Promise.resolve({ data, error: r.error ?? null });
          }),
          then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => terminal().then(res, rej),
        };
        return b;
      },
    } as unknown as SupabaseClient;
  }
}

const REF: CategoryRef = { campeonatoId: "camp-1", categoriaId: "cat-1" };
const AGORA = "2026-01-01T00:00:00.000Z";

function duplas(n: number): Pair[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `d${i + 1}`,
    nomeDupla: `Dupla ${i + 1}`,
    atletaA: `A${i + 1}`,
    atletaB: `B${i + 1}`,
    seed: i + 1,
    criadoEm: `2025-01-01T00:00:${String(i + 1).padStart(2, "0")}.000Z`,
  }));
}

function chaveamento(n = 4): Bracket {
  const r = gerarChaveamento({ duplas: duplas(n), config: { formato: "eliminação simples" } });
  if (!r.ok) throw new Error(r.erro.code);
  return numerarJogos({ ...r.bracket, campeonatoId: REF.campeonatoId, categoriaId: REF.categoriaId });
}

/** Mock já populado com o chaveamento no banco. */
function bancoCom(b: Bracket, status = "em_andamento"): Mock {
  const linhas = bracketParaLinhas(b, "chav-1");
  return new Mock()
    .responder("campeonatos", "select", { data: { status } })
    .responder("chaveamentos", "select", {
      data: { ...linhas.chaveamento, id: "chav-1", categoria_id: REF.categoriaId, atualizado_em: AGORA },
    })
    .responder("duplas", "select", { data: b.duplas.map((d) => pairParaDuplaRow(d, REF.categoriaId)) })
    .responder("grupos", "select", { data: linhas.grupos })
    .responder("jogos", "select", { data: linhas.jogos })
    .responder("duplas", "update", { data: [{ id: "x" }] })
    .responder("jogos", "upsert", { data: null })
    .responder("chaveamentos", "update", { data: null });
}

describe("marcarDuplaWO", () => {
  it("grava a marca na dupla e só os jogos que mudaram, e devolve o chaveamento atualizado", async () => {
    const b = chaveamento();
    const m = bancoCom(b);
    const r = await criarBracketStoreBrowser(m.cliente()).marcarDuplaWO(REF, "d1");
    if (!r.ok) throw new Error(r.erro.code);

    expect(r.valor.duplas.find((d) => d.id === "d1")?.woEm).toBeTruthy();
    const j = r.valor.matches.find((x) => x.wo === true)!;
    expect(j.vencedorId).toBe("d4");

    const dupla = m.de("duplas", "update");
    expect(dupla).toHaveLength(1);
    expect(dupla[0].args[0]).toMatchObject({ wo_em: expect.any(String) });
    expect(dupla[0].eq).toEqual([["id", "d1"], ["categoria_id", "cat-1"]]);

    const jogos = m.de("jogos", "upsert");
    expect(jogos).toHaveLength(1);
    const linhas = jogos[0].args[0] as { id: string; wo: boolean }[];
    // o jogo da d1, a final que recebeu a d4 e a disputa de 3º que recebeu a d1
    expect(linhas.length).toBe(3);
    expect(linhas.some((l) => l.wo === true)).toBe(true);
    expect(m.de("jogos", "upsert")[0].args).toHaveLength(1);
  });

  it("não apaga nada (sem delete de jogos/grupos)", async () => {
    const m = bancoCom(chaveamento());
    await criarBracketStoreBrowser(m.cliente()).marcarDuplaWO(REF, "d1");
    expect(m.chamadas.every((c) => ["select", "update", "upsert"].includes(c.op))).toBe(true);
  });

  it("campeonato finalizado: WO_BLOQUEADO e nada é gravado", async () => {
    const m = bancoCom(chaveamento(), "finalizado");
    const r = await criarBracketStoreBrowser(m.cliente()).marcarDuplaWO(REF, "d1");
    expect(r).toEqual({ ok: false, erro: { code: "WO_BLOQUEADO" } });
    expect(m.de("duplas", "update")).toHaveLength(0);
    expect(m.de("jogos", "upsert")).toHaveLength(0);
  });

  it("campeonato em rascunho com chaveamento gerado também aceita", async () => {
    const m = bancoCom(chaveamento(), "rascunho");
    const r = await criarBracketStoreBrowser(m.cliente()).marcarDuplaWO(REF, "d1");
    expect(r.ok).toBe(true);
  });

  it("sem chaveamento: WO_BLOQUEADO", async () => {
    const m = new Mock()
      .responder("campeonatos", "select", { data: { status: "em_andamento" } })
      .responder("chaveamentos", "select", { data: null });
    const r = await criarBracketStoreBrowser(m.cliente()).marcarDuplaWO(REF, "d1");
    expect(r).toEqual({ ok: false, erro: { code: "WO_BLOQUEADO" } });
    expect(m.de("duplas", "update")).toHaveLength(0);
  });

  it("dupla que não está no chaveamento: DUPLA_NAO_ENCONTRADA", async () => {
    const m = bancoCom(chaveamento());
    const r = await criarBracketStoreBrowser(m.cliente()).marcarDuplaWO(REF, "zzz");
    expect(r).toEqual({ ok: false, erro: { code: "DUPLA_NAO_ENCONTRADA" } });
    expect(m.de("duplas", "update")).toHaveLength(0);
  });

  it("dupla já em W.O. e sem nada a completar: DUPLA_JA_EM_WO", async () => {
    const primeiro = bancoCom(chaveamento());
    const r1 = await criarBracketStoreBrowser(primeiro.cliente()).marcarDuplaWO(REF, "d1");
    if (!r1.ok) throw new Error(r1.erro.code);
    const m = bancoCom(r1.valor);
    const r = await criarBracketStoreBrowser(m.cliente()).marcarDuplaWO(REF, "d1");
    expect(r).toEqual({ ok: false, erro: { code: "DUPLA_JA_EM_WO" } });
    expect(m.de("duplas", "update")).toHaveLength(0);
    expect(m.de("jogos", "upsert")).toHaveLength(0);
  });

  it("dupla já marcada mas com jogo sem resolver (tentativa que caiu no meio): completa sem remarcar", async () => {
    const b = chaveamento();
    // só a marca foi gravada; os jogos continuam pendentes
    const marcada: Bracket = {
      ...b,
      duplas: b.duplas.map((d) => (d.id === "d1" ? { ...d, woEm: AGORA } : d)),
    };
    const m = bancoCom(marcada);
    const r = await criarBracketStoreBrowser(m.cliente()).marcarDuplaWO(REF, "d1");
    if (!r.ok) throw new Error(r.erro.code);
    expect(m.de("duplas", "update")).toHaveLength(0);
    expect(m.de("jogos", "upsert")).toHaveLength(1);
    expect(r.valor.matches.some((x) => x.wo === true)).toBe(true);
  });

  it("falha ao ler o status ou o chaveamento: FALHA_LEITURA", async () => {
    const semStatus = bancoCom(chaveamento()).responder("campeonatos", "select", {
      data: null,
      error: { message: "boom" },
    });
    expect(await criarBracketStoreBrowser(semStatus.cliente()).marcarDuplaWO(REF, "d1")).toEqual({
      ok: false,
      erro: { code: "FALHA_LEITURA" },
    });
    const semChav = bancoCom(chaveamento()).responder("chaveamentos", "select", {
      data: null,
      error: { message: "boom" },
    });
    expect(await criarBracketStoreBrowser(semChav.cliente()).marcarDuplaWO(REF, "d1")).toEqual({
      ok: false,
      erro: { code: "FALHA_LEITURA" },
    });
  });

  it("falha ao gravar a dupla: FALHA_PERSISTENCIA e nenhum jogo é gravado", async () => {
    const m = bancoCom(chaveamento()).responder("duplas", "update", { data: null, error: { message: "boom" } });
    const r = await criarBracketStoreBrowser(m.cliente()).marcarDuplaWO(REF, "d1");
    expect(r).toEqual({ ok: false, erro: { code: "FALHA_PERSISTENCIA" } });
    expect(m.de("jogos", "upsert")).toHaveLength(0);
  });

  it("update que não alcança nenhuma linha (RLS) é tratado como falha", async () => {
    const m = bancoCom(chaveamento()).responder("duplas", "update", { data: [] });
    const r = await criarBracketStoreBrowser(m.cliente()).marcarDuplaWO(REF, "d1");
    expect(r).toEqual({ ok: false, erro: { code: "FALHA_PERSISTENCIA" } });
    expect(m.de("jogos", "upsert")).toHaveLength(0);
  });

  it("falha ao gravar os jogos: FALHA_PERSISTENCIA", async () => {
    const m = bancoCom(chaveamento()).responder("jogos", "upsert", { data: null, error: { message: "boom" } });
    const r = await criarBracketStoreBrowser(m.cliente()).marcarDuplaWO(REF, "d1");
    expect(r).toEqual({ ok: false, erro: { code: "FALHA_PERSISTENCIA" } });
  });
});
