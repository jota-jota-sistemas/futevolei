// Dupla tardia no domínio (issue #53): recuperar seeds, encaixar a dupla nova
// no bye livre, reaplicar os resultados já lançados e avisar o que se perde.
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import type { Bracket, Format, Match, Pair } from "../src/domain/bracket/types";
import { gerarChaveamento } from "../src/domain/bracket/generator";
import { numerarJogos } from "../src/domain/bracket/ordenacao";
import { registrarPlacar } from "../src/domain/bracket/progression";
import { marcarWO } from "../src/domain/bracket/wo";
import {
  duplasForaDaChave,
  planejarDuplasTardias,
  reconstruirSeeds,
} from "../src/domain/bracket/tardia";

const AGORA = "2026-01-01T00:00:00.000Z";
const t = (n: number) => `2026-03-01T10:${String(n).padStart(2, "0")}:00.000Z`;

function par(i: number, seed: number): Pair {
  return {
    id: `d${i}`,
    nomeDupla: `Dupla ${i}`,
    atletaA: `A${i}`,
    atletaB: `B${i}`,
    seed,
    criadoEm: `2025-01-01T00:00:${String(i).padStart(2, "0")}.000Z`,
  };
}

/** n duplas com seeds embaralhados de forma fixa (d1 recebe o último seed). */
function duplas(n: number): Pair[] {
  return Array.from({ length: n }, (_, k) => par(k + 1, n - k));
}

/** Como o banco devolve depois de um sorteio aleatório: sem seed gravado. */
function semSeeds(b: Bracket): Bracket {
  return { ...b, duplas: b.duplas.map((d) => ({ ...d, seed: 0 })) };
}

function sortear(n: number, formato: Format = "eliminação simples"): Bracket {
  const r = gerarChaveamento({ duplas: duplas(n), config: { formato } });
  if (!r.ok) throw new Error(r.erro.code);
  return semSeeds(numerarJogos({ ...r.bracket, campeonatoId: "c", categoriaId: "k" }));
}

const novaDupla = (i: number): Pair => ({ ...par(i, 0), criadoEm: `2026-02-01T00:00:${String(i).padStart(2, "0")}.000Z` });

function jogo(b: Bracket, id: string): Match {
  const m = b.matches.find((x) => x.id === id);
  if (!m) throw new Error(`jogo ${id} não existe`);
  return m;
}

/** Joga `k` jogos prontos (o lado A vence 15 x 10), com carimbos crescentes. */
function jogar(inicio: Bracket, k: number): Bracket {
  let b = inicio;
  for (let i = 0; i < k; i++) {
    const m = b.matches.find(
      (x) => x.vencedorId === null && x.a.pairId && x.b.pairId && !x.a.bye && !x.b.bye,
    );
    if (!m) break;
    const r = registrarPlacar(b, m.id, 15, 10, t(i));
    if (!r.ok) throw new Error(r.erro.code);
    b = numerarJogos(r.bracket);
  }
  return b;
}

function incluir(b: Bracket, novas: Pair[], opcoes = {}) {
  const r = planejarDuplasTardias(b, novas, opcoes);
  if (!r.ok) throw new Error(`falhou: ${r.erro.code}`);
  return r;
}

/** Resultado de verdade de cada jogo, por id. */
function resultados(b: Bracket) {
  return new Map(
    b.matches
      .filter((m) => m.vencedorId !== null && m.registradoEm !== null && !m.wo)
      .map((m) => [m.id, { v: m.vencedorId, a: m.placarA, b: m.placarB, r: m.registradoEm }]),
  );
}

describe("reconstruirSeeds", () => {
  it.each([2, 3, 4, 5, 6, 7, 8, 9, 13, 16, 17, 32])(
    "devolve o seed do sorteio com %i duplas (eliminação simples e dupla)",
    (n) => {
      for (const formato of ["eliminação simples", "dupla eliminação"] as Format[]) {
        const seeds = reconstruirSeeds(sortear(n, formato));
        expect(seeds).not.toBeNull();
        for (const d of duplas(n)) expect(seeds!.get(d.id)).toBe(d.seed);
      }
    },
  );

  it("não vale para fase de grupos", () => {
    const r = gerarChaveamento({
      duplas: duplas(8),
      config: { formato: "fase de grupos", numeroDeGrupos: 2, classificadosPorGrupo: 2 },
    });
    if (!r.ok) throw new Error("falha");
    expect(reconstruirSeeds(r.bracket)).toBeNull();
  });
});

describe("planejarDuplasTardias: dupla no bye livre", () => {
  it("6 duplas numa chave de 8: a nova toma o bye do melhor seed, sem mudar a estrutura", () => {
    const b = sortear(6);
    const r = incluir(b, [novaDupla(7)]);
    expect(r.estruturaMudou).toBe(false);
    expect(r.perdidos).toEqual([]);
    expect(r.bracket.matches.map((m) => m.id)).toEqual(b.matches.map((m) => m.id));
    // seed 7 enfrenta o seed 2 (S+1-7 = 2); d5 é o seed 2 (d_i tem seed 7-i)
    const e = r.encaixes[0];
    expect(e.pairId).toBe("d7");
    expect(e.adversarioId).toBe("d5");
    const m = jogo(r.bracket, e.matchId);
    expect([m.a.pairId, m.b.pairId].sort()).toEqual(["d5", "d7"]);
    expect(m.vencedorId).toBeNull(); // agora é um jogo de verdade
    expect(m.a.bye ?? false).toBe(false);
    expect(m.b.bye ?? false).toBe(false);
  });

  it("o outro bye (seed 1) continua e a dupla com ele segue avançada", () => {
    const b = sortear(6);
    const r = incluir(b, [novaDupla(7)]);
    const antes = b.matches.filter((m) => m.rodada === 1 && (m.a.bye || m.b.bye));
    const depois = r.bracket.matches.filter((m) => m.rodada === 1 && (m.a.bye || m.b.bye));
    expect(antes).toHaveLength(2);
    expect(depois).toHaveLength(1);
    expect(depois[0].vencedorId).not.toBeNull(); // walkover do seed 1 permanece
  });

  it("é igual a sortear de novo com a dupla nova no último seed", () => {
    const b = sortear(6);
    const r = incluir(b, [novaDupla(7)]);
    const ref = gerarChaveamento({
      duplas: [...duplas(6), { ...novaDupla(7), seed: 7 }],
      config: { formato: "eliminação simples" },
    });
    if (!ref.ok) throw new Error("falha");
    const forma = (x: Bracket) =>
      x.matches.map((m) => [m.id, m.a.pairId, m.a.bye ?? false, m.b.pairId, m.b.bye ?? false, m.vencedorId]);
    expect(forma(r.bracket)).toEqual(forma(ref.bracket));
  });

  it("dupla eliminação: mesma estrutura, byes da lower recalculados", () => {
    const b = sortear(6, "dupla eliminação");
    const r = incluir(b, [novaDupla(7)]);
    expect(r.estruturaMudou).toBe(false);
    expect(r.bracket.matches.map((m) => m.id)).toEqual(b.matches.map((m) => m.id));
    const ref = gerarChaveamento({
      duplas: [...duplas(6), { ...novaDupla(7), seed: 7 }],
      config: { formato: "dupla eliminação" },
    });
    if (!ref.ok) throw new Error("falha");
    const bye = (x: Bracket) => x.matches.map((m) => [m.id, m.a.bye ?? false, m.b.bye ?? false]);
    expect(bye(r.bracket)).toEqual(bye(ref.bracket));
  });

  it("duas duplas tardias de uma vez ocupam os dois byes, na ordem de inscrição", () => {
    const b = sortear(6);
    const a = { ...novaDupla(7), criadoEm: "2026-02-01T00:00:02.000Z" };
    const c = { ...novaDupla(8), criadoEm: "2026-02-01T00:00:01.000Z" }; // chegou antes
    const r = incluir(b, [a, c]);
    expect(r.incluidas).toEqual(["d8", "d7"]);
    expect(r.estruturaMudou).toBe(false);
    expect(r.bracket.matches.some((m) => m.rodada === 1 && (m.a.bye || m.b.bye))).toBe(false);
    expect(r.encaixes.map((e) => e.adversarioId)).toEqual(["d5", "d6"]); // seeds 2 e 1
  });

  it("não altera o chaveamento de entrada", () => {
    const b = jogar(sortear(6), 2);
    const copia = JSON.stringify(b);
    incluir(b, [novaDupla(7)]);
    expect(JSON.stringify(b)).toBe(copia);
  });
});

describe("planejarDuplasTardias: resultados já lançados", () => {
  it("reaplica todos os resultados de jogos que não envolvem o bye, com carimbo, placar e orientação", () => {
    // 6 duplas: seeds 1 e 2 têm bye; os jogos 3x6 e 4x5 da 1ª rodada são reais.
    let b = sortear(6);
    b = jogar(b, 2); // joga 3x6 e 4x5
    const antes = resultados(b);
    expect(antes.size).toBe(2);
    const r = incluir(b, [novaDupla(7)]);
    expect(r.perdidos).toEqual([]);
    const depois = resultados(r.bracket);
    for (const [id, v] of antes) expect(depois.get(id)).toEqual(v);
  });

  it("mantém os números de jogo já dados e numera os novos depois", () => {
    let b = sortear(6);
    b = jogar(b, 2);
    const numeros = new Map(b.matches.filter((m) => m.ordemDisputa !== null).map((m) => [m.id, m.ordemDisputa]));
    const r = incluir(b, [novaDupla(7)]);
    for (const [id, n] of numeros) expect(jogo(r.bracket, id).ordemDisputa).toBe(n);
    const novoJogo = jogo(r.bracket, r.encaixes[0].matchId);
    expect(novoJogo.ordemDisputa).not.toBeNull();
    expect(novoJogo.ordemDisputa).toBeGreaterThan(Math.max(...numeros.values()) as number);
  });

  it("a dupla que estava com o bye já jogou: o resultado dela se perderia (recusa por padrão)", () => {
    // joga tudo da 1ª e 2ª rodada: o seed 2 (d5) já enfrentou alguém na 2ª rodada
    let b = sortear(6);
    b = jogar(b, 4);
    const r = planejarDuplasTardias(b, [novaDupla(7)]);
    expect(r).toMatchObject({ ok: false, erro: { code: "TARDIA_PERDERIA_RESULTADOS" } });
    expect(!r.ok && r.perdidos!.length).toBeGreaterThan(0);
    const perdido = !r.ok ? r.perdidos![0] : null;
    expect([perdido!.a, perdido!.b]).toContain("d5");
  });

  it("com permitirPerdas inclui a dupla, mantém o que cabe e lista o que se perdeu", () => {
    let b = sortear(6);
    b = jogar(b, 4);
    const ok = resultados(b);
    const r = incluir(b, [novaDupla(7)], { permitirPerdas: true });
    expect(r.perdidos.length).toBeGreaterThan(0);
    const perdidosIds = new Set(r.perdidos.map((p) => p.matchId));
    const depois = resultados(r.bracket);
    for (const [id, v] of ok) {
      if (perdidosIds.has(id)) expect(depois.has(id)).toBe(false);
      else expect(depois.get(id)).toEqual(v);
    }
    // o jogo novo da 1ª rodada está pendente
    expect(jogo(r.bracket, r.encaixes[0].matchId).vencedorId).toBeNull();
  });
});

describe("planejarDuplasTardias: chave cheia", () => {
  it("8 duplas numa chave de 8: recusa por padrão (TARDIA_SEM_VAGA)", () => {
    const b = sortear(8);
    expect(planejarDuplasTardias(b, [novaDupla(9)])).toEqual({
      ok: false,
      erro: { code: "TARDIA_SEM_VAGA" },
    });
  });

  it("com permitirMudarEstrutura gera a chave de 16 com a dupla no último seed", () => {
    const b = sortear(8);
    const r = incluir(b, [novaDupla(9)], { permitirMudarEstrutura: true });
    expect(r.estruturaMudou).toBe(true);
    const ref = gerarChaveamento({
      duplas: [...duplas(8), { ...novaDupla(9), seed: 9 }],
      config: { formato: "eliminação simples" },
    });
    if (!ref.ok) throw new Error("falha");
    expect(r.bracket.matches.map((m) => m.id)).toEqual(ref.bracket.matches.map((m) => m.id));
  });

  it("resultados da chave antiga que não se repetem na nova são listados como perdidos", () => {
    let b = sortear(8);
    b = jogar(b, 4); // joga toda a 1ª rodada
    const r = incluir(b, [novaDupla(9)], { permitirMudarEstrutura: true, permitirPerdas: true });
    expect(r.estruturaMudou).toBe(true);
    expect(r.perdidos.length + resultados(r.bracket).size).toBeGreaterThanOrEqual(4 - 0);
    // cada resultado ou foi reaplicado ou está na lista, nunca some em silêncio
    const perdidosIds = r.perdidos.map((p) => `${p.a}|${p.b}`);
    for (const m of b.matches.filter((x) => x.registradoEm !== null)) {
      const nome = `${m.a.pairId}|${m.b.pairId}`;
      const achou = r.bracket.matches.some(
        (x) =>
          x.vencedorId === m.vencedorId &&
          !x.wo &&
          ((x.a.pairId === m.a.pairId && x.b.pairId === m.b.pairId) ||
            (x.a.pairId === m.b.pairId && x.b.pairId === m.a.pairId)),
      );
      expect(achou || perdidosIds.includes(nome)).toBe(true);
    }
  });

  it("sem resultados lançados, mudar a estrutura não perde nada", () => {
    const r = incluir(sortear(8), [novaDupla(9)], { permitirMudarEstrutura: true });
    expect(r.perdidos).toEqual([]);
  });
});

describe("planejarDuplasTardias: W.O., fora da chave e erros", () => {
  it("dupla em W.O. continua fora e o jogo dela segue decidido", () => {
    let b = sortear(6);
    const w = marcarWO(b, "d3", "2026-02-10T00:00:00.000Z");
    if (!w.ok) throw new Error("falha");
    b = w.bracket;
    const r = incluir(b, [novaDupla(7)]);
    expect(r.bracket.duplas.find((d) => d.id === "d3")?.woEm).toBe("2026-02-10T00:00:00.000Z");
    const jogosDaD3 = r.bracket.matches.filter((m) => m.a.pairId === "d3" || m.b.pairId === "d3");
    expect(jogosDaD3.length).toBeGreaterThan(0);
    for (const m of jogosDaD3) {
      if (m.a.pairId && m.b.pairId && !m.a.bye && !m.b.bye) {
        expect(m.wo).toBe(true);
        expect(m.vencedorId).not.toBe("d3");
        expect(m.registradoEm).toBe("2026-02-10T00:00:00.000Z");
      }
    }
  });

  it("dupla cadastrada depois do sorteio e nunca incluída aparece como fora da chave e entra junto", () => {
    const b = sortear(6);
    const orfa = novaDupla(7);
    const comOrfa: Bracket = { ...b, duplas: [...b.duplas, orfa] }; // como o banco devolve
    expect(duplasForaDaChave(comOrfa).map((d) => d.id)).toEqual(["d7"]);
    expect(duplasForaDaChave(b)).toEqual([]);

    const r = incluir(comOrfa, [novaDupla(8)]);
    expect(r.incluidas).toEqual(["d7", "d8"]); // ordem de inscrição
    expect(r.bracket.duplas).toHaveLength(8);
    expect(duplasForaDaChave(r.bracket)).toEqual([]);
  });

  it("incluir só a dupla que estava fora da chave (lista de novas vazia)", () => {
    const b = sortear(6);
    const comOrfa: Bracket = { ...b, duplas: [...b.duplas, novaDupla(7)] };
    const r = incluir(comOrfa, []);
    expect(r.incluidas).toEqual(["d7"]);
  });

  it("recusa: nada a incluir, fase de grupos, sem jogos, dupla repetida, limite", () => {
    const b = sortear(6);
    expect(planejarDuplasTardias(b, [])).toEqual({ ok: false, erro: { code: "TARDIA_BLOQUEADA" } });
    expect(planejarDuplasTardias(b, [par(1, 0)])).toEqual({ ok: false, erro: { code: "TARDIA_BLOQUEADA" } });
    expect(planejarDuplasTardias({ ...b, matches: [] }, [novaDupla(7)])).toEqual({
      ok: false,
      erro: { code: "TARDIA_BLOQUEADA" },
    });
    const g = gerarChaveamento({
      duplas: duplas(8),
      config: { formato: "fase de grupos", numeroDeGrupos: 2, classificadosPorGrupo: 2 },
    });
    if (!g.ok) throw new Error("falha");
    expect(planejarDuplasTardias(g.bracket, [novaDupla(9)])).toEqual({
      ok: false,
      erro: { code: "TARDIA_BLOQUEADA" },
    });
    const grande = sortear(128);
    expect(planejarDuplasTardias(grande, [novaDupla(129)], { permitirMudarEstrutura: true })).toEqual({
      ok: false,
      erro: { code: "DUPLAS_EXCEDEM_LIMITE" },
    });
  });
});

describe("propriedade: nenhum resultado muda de lugar nem some em silêncio", () => {
  it("em qualquer ponto do torneio, ou recusa ou reaplica tudo igual", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 3, max: 15 }),
        fc.constantFrom<Format>("eliminação simples", "dupla eliminação"),
        fc.integer({ min: 0, max: 14 }),
        (n, formato, jogos) => {
          const b = jogar(sortear(n, formato), jogos);
          const antes = resultados(b);
          const r = planejarDuplasTardias(b, [novaDupla(n + 1)]);
          if (!r.ok) {
            expect(["TARDIA_SEM_VAGA", "TARDIA_PERDERIA_RESULTADOS"]).toContain(r.erro.code);
            return;
          }
          // aceitou: nada perdido e tudo igual no mesmo jogo
          expect(r.perdidos).toEqual([]);
          const depois = resultados(r.bracket);
          for (const [id, v] of antes) expect(depois.get(id)).toEqual(v);
          expect(r.bracket.matches.map((m) => m.id)).toEqual(b.matches.map((m) => m.id));
          // nada travado: jogo pronto sem vencedor tem as duas duplas reais
          for (const m of r.bracket.matches) {
            if (m.vencedorId !== null && !m.wo) {
              expect([m.a.pairId, m.b.pairId]).toContain(m.vencedorId);
            }
          }
          // dá para terminar o torneio
          let f = r.bracket;
          for (let g = 0; g < 200; g++) {
            const m = f.matches.find(
              (x) => x.vencedorId === null && x.a.pairId && x.b.pairId && !x.a.bye && !x.b.bye,
            );
            if (!m) break;
            const rr = registrarPlacar(f, m.id, 15, 10, AGORA);
            if (!rr.ok) throw new Error(rr.erro.code);
            f = rr.bracket;
          }
          expect(f.campeaId).not.toBeNull();
        },
      ),
      { numRuns: 150 },
    );
  });
});
