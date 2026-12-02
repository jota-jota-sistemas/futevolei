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

  it("recusa: nada a incluir, sem jogos, dupla repetida, limite", () => {
    const b = sortear(6);
    expect(planejarDuplasTardias(b, [])).toEqual({ ok: false, erro: { code: "TARDIA_BLOQUEADA" } });
    expect(planejarDuplasTardias(b, [par(1, 0)])).toEqual({ ok: false, erro: { code: "TARDIA_BLOQUEADA" } });
    expect(planejarDuplasTardias({ ...b, matches: [] }, [novaDupla(7)])).toEqual({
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


// ---------------------------------------------------------------------------
// Fase de grupos
// ---------------------------------------------------------------------------

function gruposSorteados(n: number, g: number, c = 2): Bracket {
  const r = gerarChaveamento({
    duplas: duplas(n),
    config: { formato: "fase de grupos", numeroDeGrupos: g, classificadosPorGrupo: c },
  });
  if (!r.ok) throw new Error(r.erro.code);
  return semSeeds(numerarJogos({ ...r.bracket, campeonatoId: "c", categoriaId: "k" }));
}

const jogosDe = (b: Bracket, pairId: string) =>
  b.matches.filter((m) => m.a.pairId === pairId || m.b.pairId === pairId);

describe("planejarDuplasTardias: fase de grupos", () => {
  it("a dupla nova entra no menor grupo e joga contra cada membro dele", () => {
    // 7 duplas em 2 grupos (serpentina): tamanhos 3 e 4 -> entra no grupo de 3 (índice 0)
    const b = gruposSorteados(7, 2);
    expect(b.grupos.map((g) => g.duplas.length)).toEqual([3, 4]);
    const r = incluir(b, [novaDupla(8)]);
    expect(r.estruturaMudou).toBe(false);
    expect(r.perdidos).toEqual([]);
    expect(r.bracket.grupos.map((g) => g.duplas.length)).toEqual([4, 4]);
    expect(r.bracket.grupos[0].duplas).toContain("d8");
    expect(r.encaixes[0]).toMatchObject({ pairId: "d8", grupoIndice: 0, jogosNovos: 3 });
    // 3 jogos novos, um contra cada um dos 3 do grupo; todos pendentes e do grupo certo
    const novos = jogosDe(r.bracket, "d8");
    expect(novos).toHaveLength(3);
    for (const m of novos) {
      expect(m.side).toBe("grupo");
      expect(m.grupoId).toBe("grupo-0");
      expect(m.vencedorId).toBeNull();
    }
    expect(new Set(novos.flatMap((m) => [m.a.pairId, m.b.pairId]))).toEqual(
      new Set(["d8", ...b.grupos[0].duplas]),
    );
    expect(r.bracket.grupos[0].jogos).toHaveLength(6); // round-robin de 4 = 6 jogos
    // as ordens dentro do grupo continuam sem repetição
    const ordens = r.bracket.matches.filter((m) => m.grupoId === "grupo-0").map((m) => m.ordem);
    expect(new Set(ordens).size).toBe(ordens.length);
  });

  it("empate de tamanho: vai para o grupo de menor índice", () => {
    const b = gruposSorteados(8, 2);
    const r = incluir(b, [novaDupla(9)]);
    expect(r.bracket.grupos[0].duplas).toContain("d9");
    expect(r.bracket.grupos.map((g) => g.duplas.length)).toEqual([5, 4]);
  });

  it("nada do que já foi lançado muda; os jogos antigos ficam idênticos", () => {
    let b = gruposSorteados(7, 2);
    for (let i = 0; i < 4; i++) {
      const m = b.matches.find((x) => x.vencedorId === null)!;
      const rr = registrarPlacar(b, m.id, 15, 8, t(i));
      if (!rr.ok) throw new Error(rr.erro.code);
      b = numerarJogos(rr.bracket);
    }
    const antes = new Map(b.matches.map((m) => [m.id, JSON.stringify(m)]));
    const r = incluir(b, [novaDupla(8)]);
    for (const [id, json] of antes) expect(JSON.stringify(jogo(r.bracket, id))).toBe(json);
    expect(r.bracket.matches).toHaveLength(b.matches.length + 3);
  });

  it("os jogos novos recebem número depois dos que já existiam", () => {
    const b = gruposSorteados(7, 2);
    const maior = Math.max(...b.matches.map((m) => m.ordemDisputa ?? 0));
    const r = incluir(b, [novaDupla(8)]);
    const numeros = jogosDe(r.bracket, "d8").map((m) => m.ordemDisputa as number);
    expect(numeros.every((n) => n > maior)).toBe(true);
    expect(new Set(numeros).size).toBe(3);
    expect(r.encaixes[0].ordemDisputa).toBe(Math.min(...numeros));
  });

  it("duas duplas tardias: tamanhos se equilibram e a segunda joga contra a primeira se caírem juntas", () => {
    const b = gruposSorteados(7, 2); // grupos de 3 e 4
    const r = incluir(b, [novaDupla(8), novaDupla(9)]);
    // d8 -> grupo 0 (3->4); depois 4 e 4 empatam e vai para o de menor índice
    expect(r.bracket.grupos[0].duplas).toEqual(expect.arrayContaining(["d8", "d9"]));
    expect(r.bracket.grupos.map((g) => g.duplas.length)).toEqual([5, 4]);
    expect(jogosDe(r.bracket, "d9").some((m) => m.a.pairId === "d8" || m.b.pairId === "d8")).toBe(true);
    expect(r.bracket.grupos[0].jogos).toHaveLength(10); // round-robin de 5
  });

  it("dupla cadastrada e fora dos grupos entra junto, em ordem de inscrição", () => {
    const b = gruposSorteados(7, 2);
    const orfa = novaDupla(8);
    const comOrfa: Bracket = { ...b, duplas: [...b.duplas, orfa] };
    expect(duplasForaDaChave(comOrfa).map((d) => d.id)).toEqual(["d8"]);
    const r = incluir(comOrfa, []);
    expect(r.incluidas).toEqual(["d8"]);
    expect(duplasForaDaChave(r.bracket)).toEqual([]);
  });

  it("jogo novo contra dupla que saiu por W.O. nasce decidido a favor da nova", () => {
    let b = gruposSorteados(7, 2);
    const w = marcarWO(b, "d4", "2026-02-10T00:00:00.000Z");
    if (!w.ok) throw new Error("falha");
    b = w.bracket;
    // d4 (seed 4) está no grupo 0, justamente o menor, onde a dupla nova entra
    expect(b.grupos[0].duplas).toContain("d4");
    const r = incluir(b, [novaDupla(8)]);
    const contra = jogosDe(r.bracket, "d8").find((m) => m.a.pairId === "d4" || m.b.pairId === "d4")!;
    expect(contra.wo).toBe(true);
    expect(contra.vencedorId).toBe("d8");
    expect(contra.registradoEm).toBe("2026-02-10T00:00:00.000Z");
    expect(jogosDe(r.bracket, "d8").filter((m) => !m.wo)).toHaveLength(2);
  });

  it("depois do mata-mata gerado a fase de grupos está encerrada: recusa", () => {
    const b = gruposSorteados(8, 2);
    const comMata: Bracket = {
      ...b,
      matches: [
        ...b.matches,
        { ...jogo(sortear(4), "upper-r1-j0"), id: "upper-r1-j0" } as Match,
      ],
    };
    expect(planejarDuplasTardias(comMata, [novaDupla(9)])).toEqual({
      ok: false,
      erro: { code: "TARDIA_BLOQUEADA" },
    });
  });

  it("não altera o chaveamento de entrada e respeita o limite", () => {
    const b = gruposSorteados(7, 2);
    const copia = JSON.stringify(b);
    incluir(b, [novaDupla(8)]);
    expect(JSON.stringify(b)).toBe(copia);
    expect(planejarDuplasTardias(gruposSorteados(128, 8, 2), [novaDupla(129)])).toEqual({
      ok: false,
      erro: { code: "DUPLAS_EXCEDEM_LIMITE" },
    });
  });

  it("a classificação do grupo conta a dupla nova sem mexer em quem já jogou", async () => {
    const { classificarGrupo } = await import("../src/domain/bracket/standings");
    let b = gruposSorteados(7, 2);
    const m = b.matches.find((x) => x.grupoId === "grupo-0")!;
    const rr = registrarPlacar(b, m.id, 15, 5, t(0));
    if (!rr.ok) throw new Error(rr.erro.code);
    b = numerarJogos(rr.bracket);
    const r = incluir(b, [novaDupla(8)]);
    const g = r.bracket.grupos[0];
    const tabela = classificarGrupo(g, r.bracket.matches);
    expect(tabela).toHaveLength(4);
    expect(tabela.find((x) => x.pairId === "d8")).toMatchObject({ jogos: 0, vitorias: 0 });
    expect(tabela.reduce((n, x) => n + x.vitorias, 0)).toBe(1); // só o jogo já lançado
  });
});
