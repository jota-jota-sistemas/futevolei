// tests/tardia-store.unit.test.ts
//
// bracketStore.incluirDuplasTardias (issue #53) com cliente Supabase simulado:
// cria a dupla, grava o seed e só os jogos que mudaram, e desfaz a criação
// quando a inclusão é recusada ou falha. Nenhum banco real.

import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { criarBracketStoreBrowser, type CategoryRef, type NovaDupla } from "../src/store/bracketStore";
import { gerarChaveamento } from "../src/domain/bracket/generator";
import { numerarJogos } from "../src/domain/bracket/ordenacao";
import { registrarPlacar } from "../src/domain/bracket/progression";
import type { Bracket, Pair } from "../src/domain/bracket/types";
import { bracketParaLinhas, pairParaDuplaRow } from "../src/store/mappers";

type Op = "select" | "insert" | "update" | "upsert" | "delete";
interface Resposta {
  data?: unknown;
  error?: unknown;
}
interface Chamada {
  table: string;
  op: Op;
  args: unknown[];
  eq: [string, unknown][];
  in: [string, unknown][];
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
        const c: Chamada = { table, op: "select", args: [], eq: [], in: [] };
        let mutou = false;
        const resolver = (): Resposta => self.respostas.get(`${table}:${c.op}`) ?? { data: [] };
        const terminal = () => {
          self.chamadas.push(c);
          const r = resolver();
          return Promise.resolve({ data: r.data ?? null, error: r.error ?? null });
        };
        const muda = (op: Op) => (arg: unknown) => ((c.op = op), (c.args = [arg]), (mutou = true), b);
        const b: Record<string, unknown> = {
          select: vi.fn((cols?: unknown) => {
            if (!mutou) {
              c.op = "select";
              c.args = [cols];
            }
            return b;
          }),
          insert: vi.fn(muda("insert")),
          update: vi.fn(muda("update")),
          upsert: vi.fn(muda("upsert")),
          delete: vi.fn(() => ((c.op = "delete"), (mutou = true), b)),
          eq: vi.fn((col: string, val: unknown) => (c.eq.push([col, val]), b)),
          in: vi.fn((col: string, val: unknown) => (c.in.push([col, val]), b)),
          single: vi.fn(() => {
            self.chamadas.push(c);
            const r = resolver();
            const data = Array.isArray(r.data) ? (r.data[0] ?? null) : (r.data ?? null);
            return Promise.resolve({ data, error: r.error ?? null });
          }),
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
  return Array.from({ length: n }, (_, k) => ({
    id: `d${k + 1}`,
    nomeDupla: `Dupla ${k + 1}`,
    atletaA: `A${k + 1}`,
    atletaB: `B${k + 1}`,
    seed: n - k,
    criadoEm: `2025-01-01T00:00:${String(k + 1).padStart(2, "0")}.000Z`,
  }));
}

function sorteio(n: number): Bracket {
  const r = gerarChaveamento({ duplas: duplas(n), config: { formato: "eliminação simples" } });
  if (!r.ok) throw new Error(r.erro.code);
  const b = numerarJogos({ ...r.bracket, campeonatoId: REF.campeonatoId, categoriaId: REF.categoriaId });
  return { ...b, duplas: b.duplas.map((d) => ({ ...d, seed: 0 })) };
}

/** Banco com o chaveamento gravado (e, se houver, duplas fora da chave). */
function bancoCom(b: Bracket, status = "em_andamento", extras: Pair[] = []): Mock {
  const linhas = bracketParaLinhas(b, "chav-1");
  return new Mock()
    .responder("campeonatos", "select", { data: { status } })
    .responder("chaveamentos", "select", {
      data: { ...linhas.chaveamento, id: "chav-1", categoria_id: REF.categoriaId, atualizado_em: AGORA },
    })
    .responder("duplas", "select", {
      data: [...b.duplas, ...extras].map((d) => pairParaDuplaRow(d, REF.categoriaId)),
    })
    .responder("grupos", "select", { data: linhas.grupos })
    .responder("grupo_duplas", "select", { data: linhas.grupoDuplas })
    .responder("jogos", "select", { data: linhas.jogos })
    .responder("duplas", "insert", { data: null })
    .responder("duplas", "update", { data: [{ id: "x" }] })
    .responder("duplas", "delete", { data: null })
    .responder("jogos", "upsert", { data: null })
    .responder("chaveamentos", "update", { data: null })
    .responder("chaveamentos", "upsert", { data: { id: "chav-1" } })
    .responder("jogos", "delete", { data: null })
    .responder("jogos", "insert", { data: null })
    .responder("grupos", "delete", { data: null })
    .responder("grupos", "insert", { data: null })
    .responder("grupo_duplas", "insert", { data: null });
}

const nova = (a: string, b: string): NovaDupla => ({ nomeDupla: `${a} & ${b} nova`, atletaA: a, atletaB: b });
const inclui = (m: Mock, novas: NovaDupla[], opcoes = {}) =>
  criarBracketStoreBrowser(m.cliente()).incluirDuplasTardias(REF, novas, opcoes);

describe("incluirDuplasTardias", () => {
  it("cria a dupla, grava o seed e só os jogos alterados, e devolve a chave nova", async () => {
    const m = bancoCom(sorteio(6));
    const r = await inclui(m, [nova("Ana", "Bia")]);
    if (!r.ok) throw new Error(r.erro.code);

    // a dupla nova foi criada e entrou na chave com o último seed
    const inseridas = m.de("duplas", "insert");
    expect(inseridas).toHaveLength(1);
    const linhas = inseridas[0].args[0] as { id: string; atleta_a: string; categoria_id: string }[];
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ atleta_a: "Ana", categoria_id: "cat-1" });
    expect(r.valor.incluidas).toHaveLength(1);
    expect(r.valor.incluidas[0].id).toBe(linhas[0].id);
    expect(r.valor.incluidas[0].seed).toBe(7);
    expect(m.de("duplas", "update")[0].args[0]).toEqual({ seed: 7 });
    expect(m.de("duplas", "update")[0].eq).toEqual([["id", linhas[0].id]]);

    // só os jogos que mudaram, nenhum delete
    const upserts = m.de("jogos", "upsert");
    expect(upserts).toHaveLength(1);
    const jogos = upserts[0].args[0] as { id: string }[];
    expect(jogos.length).toBeGreaterThan(0);
    expect(jogos.length).toBeLessThan(r.valor.bracket.matches.length);
    expect(m.de("jogos", "delete")).toHaveLength(0);
    expect(m.de("grupos", "delete")).toHaveLength(0);
    expect(m.de("chaveamentos", "update")).toHaveLength(1);

    expect(r.valor.bracket.duplas).toHaveLength(7);
    expect(r.valor.perdidos).toEqual([]);
    expect(r.valor.estruturaMudou).toBe(false);
  });

  it("mantém um resultado já lançado exatamente como estava", async () => {
    let b = sorteio(6);
    const jogo = b.matches.find((x) => x.vencedorId === null && x.a.pairId && x.b.pairId && !x.a.bye && !x.b.bye)!;
    const reg = registrarPlacar(b, jogo.id, 15, 12, "2026-03-01T10:00:00.000Z");
    if (!reg.ok) throw new Error("falha");
    b = numerarJogos(reg.bracket);
    const m = bancoCom(b);
    const r = await inclui(m, [nova("Ana", "Bia")]);
    if (!r.ok) throw new Error(r.erro.code);
    const depois = r.valor.bracket.matches.find((x) => x.id === jogo.id)!;
    expect(depois).toMatchObject({ vencedorId: jogo.a.pairId, placarA: 15, placarB: 12, registradoEm: "2026-03-01T10:00:00.000Z" });
    // o jogo não mudou, então não é regravado
    const ids = (m.de("jogos", "upsert")[0].args[0] as { id: string }[]).map((j) => j.id);
    expect(ids.some((id) => id.endsWith(`::${jogo.id}`))).toBe(false);
  });

  it("inclui só as duplas que estavam no cadastro e fora da chave (lista vazia)", async () => {
    const orfa: Pair = { ...duplas(7)[6], id: "d7", seed: 0, criadoEm: "2026-02-01T00:00:00.000Z" };
    const m = bancoCom(sorteio(6), "em_andamento", [orfa]);
    const r = await inclui(m, []);
    if (!r.ok) throw new Error(r.erro.code);
    expect(m.de("duplas", "insert")).toHaveLength(0);
    expect(r.valor.incluidas.map((d) => d.id)).toEqual(["d7"]);
    expect(m.de("duplas", "update")[0].args[0]).toEqual({ seed: 7 });
    expect(m.de("jogos", "upsert")).toHaveLength(1);
  });

  it("campeonato finalizado: TARDIA_BLOQUEADA e nada é criado", async () => {
    const m = bancoCom(sorteio(6), "finalizado");
    expect(await inclui(m, [nova("Ana", "Bia")])).toEqual({ ok: false, erro: { code: "TARDIA_BLOQUEADA" } });
    expect(m.de("duplas", "insert")).toHaveLength(0);
    expect(m.de("jogos", "upsert")).toHaveLength(0);
  });

  it("em rascunho com chave gerada também vale", async () => {
    const r = await inclui(bancoCom(sorteio(6), "rascunho"), [nova("Ana", "Bia")]);
    expect(r.ok).toBe(true);
  });

  it("sem chaveamento: TARDIA_BLOQUEADA e nada é criado", async () => {
    const m = new Mock()
      .responder("campeonatos", "select", { data: { status: "em_andamento" } })
      .responder("chaveamentos", "select", { data: null });
    expect(await inclui(m, [nova("Ana", "Bia")])).toEqual({ ok: false, erro: { code: "TARDIA_BLOQUEADA" } });
    expect(m.de("duplas", "insert")).toHaveLength(0);
  });

  it("chave cheia: TARDIA_SEM_VAGA e a dupla criada é desfeita", async () => {
    const m = bancoCom(sorteio(8));
    const r = await inclui(m, [nova("Ana", "Bia")]);
    expect(r).toEqual({ ok: false, erro: { code: "TARDIA_SEM_VAGA" } });
    const criada = (m.de("duplas", "insert")[0].args[0] as { id: string }[])[0].id;
    const del = m.de("duplas", "delete");
    expect(del).toHaveLength(1);
    expect(del[0].in).toEqual([["id", [criada]]]);
    expect(m.de("jogos", "upsert")).toHaveLength(0);
    expect(m.de("duplas", "update")).toHaveLength(0);
  });

  it("resultado que se perderia: TARDIA_PERDERIA_RESULTADOS e a dupla criada é desfeita", async () => {
    let b = sorteio(6);
    for (let i = 0; i < 4; i++) {
      const j = b.matches.find((x) => x.vencedorId === null && x.a.pairId && x.b.pairId && !x.a.bye && !x.b.bye)!;
      const reg = registrarPlacar(b, j.id, 15, 10, `2026-03-01T10:0${i}:00.000Z`);
      if (!reg.ok) throw new Error("falha");
      b = numerarJogos(reg.bracket);
    }
    const m = bancoCom(b);
    const r = await inclui(m, [nova("Ana", "Bia")]);
    expect(r).toEqual({ ok: false, erro: { code: "TARDIA_PERDERIA_RESULTADOS" } });
    expect(m.de("duplas", "delete")).toHaveLength(1);
    expect(m.de("jogos", "upsert")).toHaveLength(0);
  });

  it("nome repetido: NOME_DUPLICADO e nada é gravado", async () => {
    const m = bancoCom(sorteio(6));
    const repetida: NovaDupla = { nomeDupla: "Dupla 1", atletaA: "X", atletaB: "Y" };
    expect(await inclui(m, [repetida])).toEqual({ ok: false, erro: { code: "NOME_DUPLICADO" } });
    expect(m.de("duplas", "insert")).toHaveLength(0);
  });

  it("falha ao gravar o seed: FALHA_PERSISTENCIA e desfaz a dupla criada", async () => {
    const m = bancoCom(sorteio(6)).responder("duplas", "update", { data: null, error: { message: "boom" } });
    expect(await inclui(m, [nova("Ana", "Bia")])).toEqual({ ok: false, erro: { code: "FALHA_PERSISTENCIA" } });
    expect(m.de("duplas", "delete")).toHaveLength(1);
    expect(m.de("jogos", "upsert")).toHaveLength(0);
  });

  it("falha ao gravar os jogos: FALHA_PERSISTENCIA e desfaz a dupla criada", async () => {
    const m = bancoCom(sorteio(6)).responder("jogos", "upsert", { data: null, error: { message: "boom" } });
    expect(await inclui(m, [nova("Ana", "Bia")])).toEqual({ ok: false, erro: { code: "FALHA_PERSISTENCIA" } });
    expect(m.de("duplas", "delete")).toHaveLength(1);
  });

  it("falha ao ler o chaveamento: FALHA_LEITURA e nada é criado", async () => {
    const m = bancoCom(sorteio(6)).responder("chaveamentos", "select", { data: null, error: { message: "boom" } });
    expect(await inclui(m, [nova("Ana", "Bia")])).toEqual({ ok: false, erro: { code: "FALHA_LEITURA" } });
    expect(m.de("duplas", "insert")).toHaveLength(0);
  });
});


// ---------------------------------------------------------------------------
// Chave que muda de tamanho / perde resultados (com confirmação)
// ---------------------------------------------------------------------------

describe("incluirDuplasTardias: gerar a chave de novo", () => {
  it("chave cheia com permitirMudarEstrutura: regrava o chaveamento inteiro", async () => {
    const m = bancoCom(sorteio(8));
    const r = await inclui(m, [nova("Ana", "Bia")], { permitirMudarEstrutura: true });
    if (!r.ok) throw new Error(r.erro.code);
    expect(r.valor.estruturaMudou).toBe(true);
    expect(r.valor.bracket.duplas).toHaveLength(9);
    // regravou: upsert do chaveamento, delete e insert dos jogos
    expect(m.de("chaveamentos", "upsert")).toHaveLength(1);
    expect(m.de("jogos", "delete")).toHaveLength(1);
    expect(m.de("jogos", "insert")).toHaveLength(1);
    expect(m.de("jogos", "upsert")).toHaveLength(0);
    const jogos = m.de("jogos", "insert")[0].args[0] as unknown[];
    expect(jogos).toHaveLength(r.valor.bracket.matches.length);
    expect(m.de("duplas", "delete")).toHaveLength(0); // nada a desfazer
  });

  it("resultado que se perde só vale com permitirPerdas, e devolve a lista", async () => {
    let b = sorteio(6);
    for (let i = 0; i < 4; i++) {
      const j = b.matches.find((x) => x.vencedorId === null && x.a.pairId && x.b.pairId && !x.a.bye && !x.b.bye)!;
      const reg = registrarPlacar(b, j.id, 15, 10, `2026-03-01T10:0${i}:00.000Z`);
      if (!reg.ok) throw new Error("falha");
      b = numerarJogos(reg.bracket);
    }
    const m = bancoCom(b);
    const r = await inclui(m, [nova("Ana", "Bia")], { permitirPerdas: true });
    if (!r.ok) throw new Error(r.erro.code);
    expect(r.valor.perdidos.length).toBeGreaterThan(0);
    expect(r.valor.estruturaMudou).toBe(false);
    // mesma estrutura: só os jogos alterados
    expect(m.de("jogos", "upsert")).toHaveLength(1);
    expect(m.de("jogos", "delete")).toHaveLength(0);
  });

  it("maxPerdas: se apareceu resultado novo depois da prévia, recusa e desfaz a dupla", async () => {
    let b = sorteio(6);
    for (let i = 0; i < 4; i++) {
      const j = b.matches.find((x) => x.vencedorId === null && x.a.pairId && x.b.pairId && !x.a.bye && !x.b.bye)!;
      const reg = registrarPlacar(b, j.id, 15, 10, `2026-03-01T10:0${i}:00.000Z`);
      if (!reg.ok) throw new Error("falha");
      b = numerarJogos(reg.bracket);
    }
    const m = bancoCom(b);
    const r = await inclui(m, [nova("Ana", "Bia")], { permitirPerdas: true, maxPerdas: 0 });
    expect(r).toEqual({ ok: false, erro: { code: "TARDIA_PERDERIA_RESULTADOS" } });
    expect(m.de("duplas", "delete")).toHaveLength(1);
    expect(m.de("jogos", "upsert")).toHaveLength(0);
    expect(m.de("jogos", "insert")).toHaveLength(0);
  });

  it("se a regeração cai no meio, tenta restaurar a chave anterior e desfaz a dupla", async () => {
    const m = bancoCom(sorteio(8)).responder("jogos", "insert", { data: null, error: { message: "boom" } });
    const r = await inclui(m, [nova("Ana", "Bia")], { permitirMudarEstrutura: true });
    expect(r).toEqual({ ok: false, erro: { code: "FALHA_PERSISTENCIA" } });
    // duas tentativas de gravar o chaveamento: a nova e a restauração da anterior
    expect(m.de("chaveamentos", "upsert")).toHaveLength(2);
    expect(m.de("duplas", "delete")).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Fase de grupos
// ---------------------------------------------------------------------------

function gruposSorteados(n: number, g: number): Bracket {
  const r = gerarChaveamento({
    duplas: duplas(n),
    config: { formato: "fase de grupos", numeroDeGrupos: g, classificadosPorGrupo: 2 },
  });
  if (!r.ok) throw new Error(r.erro.code);
  const b = numerarJogos({ ...r.bracket, campeonatoId: REF.campeonatoId, categoriaId: REF.categoriaId });
  return { ...b, duplas: b.duplas.map((d) => ({ ...d, seed: 0 })) };
}

describe("incluirDuplasTardias: fase de grupos", () => {
  it("grava a entrada no grupo e só os jogos novos, sem apagar nada", async () => {
    const m = bancoCom(gruposSorteados(7, 2));
    const r = await inclui(m, [nova("Ana", "Bia")]);
    if (!r.ok) throw new Error(r.erro.code);
    const criada = r.valor.incluidas[0].id;

    const entradas = m.de("grupo_duplas", "insert");
    expect(entradas).toHaveLength(1);
    expect(entradas[0].args[0]).toEqual([{ grupo_id: "chav-1::grupo-0", dupla_id: criada }]);

    const jogos = m.de("jogos", "upsert")[0].args[0] as { id: string }[];
    expect(jogos).toHaveLength(3); // só os 3 jogos novos
    expect(jogos.every((j) => j.id.startsWith("chav-1::grupo-0-"))).toBe(true);
    expect(m.de("jogos", "delete")).toHaveLength(0);
    expect(m.de("grupos", "delete")).toHaveLength(0);
    expect(m.de("duplas", "update")[0].args[0]).toEqual({ seed: 8 });
    expect(r.valor.bracket.grupos[0].duplas).toContain(criada);
  });

  it("falha ao gravar o grupo: desfaz a dupla e não grava jogos", async () => {
    const m = bancoCom(gruposSorteados(7, 2)).responder("grupo_duplas", "insert", {
      data: null,
      error: { message: "boom" },
    });
    expect(await inclui(m, [nova("Ana", "Bia")])).toEqual({ ok: false, erro: { code: "FALHA_PERSISTENCIA" } });
    expect(m.de("duplas", "delete")).toHaveLength(1);
    expect(m.de("jogos", "upsert")).toHaveLength(0);
  });

  it("falha ao gravar os jogos novos: desfaz a dupla (a linha do grupo cai em cascata)", async () => {
    const m = bancoCom(gruposSorteados(7, 2)).responder("jogos", "upsert", { data: null, error: { message: "boom" } });
    expect(await inclui(m, [nova("Ana", "Bia")])).toEqual({ ok: false, erro: { code: "FALHA_PERSISTENCIA" } });
    expect(m.de("duplas", "delete")).toHaveLength(1);
  });

  it("incluir só as que estavam fora do grupo: não cria dupla, grava a entrada", async () => {
    const orfa: Pair = { ...duplas(8)[7], id: "d8", seed: 0, criadoEm: "2026-02-01T00:00:00.000Z" };
    const m = bancoCom(gruposSorteados(7, 2), "em_andamento", [orfa]);
    const r = await inclui(m, []);
    if (!r.ok) throw new Error(r.erro.code);
    expect(m.de("duplas", "insert")).toHaveLength(0);
    expect(m.de("grupo_duplas", "insert")[0].args[0]).toEqual([{ grupo_id: "chav-1::grupo-0", dupla_id: "d8" }]);
  });
});
