// W.O. no domínio (issue #62): marcarWO, a cascata em chave única e dupla
// eliminação, e a consistência do chaveamento depois de qualquer sequência de
// resultados e desistências.
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import type { Bracket, Format, Match, Pair, PairId } from "../src/domain/bracket/types";
import { gerarChaveamento } from "../src/domain/bracket/generator";
import { numerarJogos } from "../src/domain/bracket/ordenacao";
import { registrarPlacar, registrarVencedor } from "../src/domain/bracket/progression";
import { aplicarWOsPendentes, duplaEmWO, marcarWO } from "../src/domain/bracket/wo";

const AGORA = "2026-01-01T00:00:00.000Z";
const WO_EM = "2026-02-01T10:00:00.000Z";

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

function gerar(n: number, formato: Format): Bracket {
  const r = gerarChaveamento({ duplas: duplas(n), config: { formato } });
  if (!r.ok) throw new Error(r.erro.code);
  return r.bracket;
}

const jogo = (b: Bracket, id: string): Match => {
  const m = b.matches.find((x) => x.id === id);
  if (!m) throw new Error(`jogo ${id} não existe`);
  return m;
};

/** Jogo de mata-mata entre as duas duplas (qualquer ordem de slot). */
function entre(b: Bracket, x: string, y: string): Match {
  const m = b.matches.find(
    (j) =>
      j.side !== "grupo" &&
      ((j.a.pairId === x && j.b.pairId === y) || (j.a.pairId === y && j.b.pairId === x)),
  );
  if (!m) throw new Error(`sem jogo entre ${x} e ${y}`);
  return m;
}

function vence(b: Bracket, id: string, vencedor: string): Bracket {
  const r = registrarVencedor(b, id, vencedor, AGORA);
  if (!r.ok) throw new Error(r.erro.code);
  return r.bracket;
}

function wo(b: Bracket, pairId: string): Bracket {
  const r = marcarWO(b, pairId, WO_EM);
  if (!r.ok) throw new Error(r.erro.code);
  return r.bracket;
}

/** Jogos prontos para disputa de verdade: duas duplas definidas, sem bye e sem vencedor. */
function prontos(b: Bracket): Match[] {
  return b.matches.filter(
    (m) =>
      m.side !== "grupo" &&
      m.vencedorId === null &&
      m.a.pairId !== null &&
      m.b.pairId !== null &&
      !m.a.bye &&
      !m.b.bye,
  );
}

/** Consistência: nada travado por W.O. e todo jogo `wo` tem vencedor entre suas duplas. */
function conferir(b: Bracket): void {
  const emWo = new Set(b.duplas.filter((d) => d.woEm).map((d) => d.id));
  for (const m of b.matches) {
    const a = m.a.pairId;
    const c = m.b.pairId;
    if (m.vencedorId === null && a !== null && c !== null && !m.a.bye && !m.b.bye) {
      expect(emWo.has(a) || emWo.has(c), `jogo ${m.id} travado com dupla em W.O.`).toBe(false);
    }
    if (m.wo === true) {
      expect(m.vencedorId, `jogo wo ${m.id} sem vencedor`).not.toBeNull();
      expect([a, c]).toContain(m.vencedorId);
    }
    if (m.vencedorId !== null && m.side !== "grupo" && !m.a.bye && !m.b.bye) {
      expect([a, c]).toContain(m.vencedorId);
    }
  }
}

describe("marcarWO: validações", () => {
  it("recusa dupla inexistente, repetida e chaveamento sem jogos", () => {
    const b = gerar(4, "eliminação simples");
    expect(marcarWO(b, "xx", WO_EM)).toEqual({ ok: false, erro: { code: "DUPLA_NAO_ENCONTRADA" } });
    const r = marcarWO(b, "d1", WO_EM);
    if (!r.ok) throw new Error("deveria marcar");
    expect(marcarWO(r.bracket, "d1", WO_EM)).toEqual({ ok: false, erro: { code: "DUPLA_JA_EM_WO" } });
    expect(marcarWO({ ...b, matches: [] }, "d1", WO_EM)).toEqual({
      ok: false,
      erro: { code: "WO_BLOQUEADO" },
    });
  });

  it("não altera o bracket de entrada", () => {
    const b = gerar(8, "dupla eliminação");
    const antes = JSON.stringify(b);
    wo(b, "d1");
    expect(JSON.stringify(b)).toBe(antes);
  });

  it("marca a dupla e ela segue no chaveamento", () => {
    const b = wo(gerar(4, "eliminação simples"), "d2");
    expect(b.duplas).toHaveLength(4);
    expect(duplaEmWO(b, "d2")).toBe(true);
    expect(duplaEmWO(b, "d1")).toBe(false);
    expect(duplaEmWO(b, null)).toBe(false);
  });
});

describe("eliminação simples", () => {
  it("W.O. na 1ª rodada: o adversário vence por W.O. e avança", () => {
    const b0 = gerar(4, "eliminação simples");
    const j = entre(b0, "d1", "d4");
    const b = wo(b0, "d1");
    const depois = jogo(b, j.id);
    expect(depois.vencedorId).toBe("d4");
    expect(depois.wo).toBe(true);
    expect(depois.registradoEm).toBe(WO_EM);
    expect(depois.placarA).toBeNull();
    const final = b.matches.find((m) => !m.avancaVencedorPara) as Match;
    expect([final.a.pairId, final.b.pairId]).toContain("d4");
    conferir(b);
  });

  it("jogos já decididos continuam valendo", () => {
    let b = gerar(4, "eliminação simples");
    const j14 = entre(b, "d1", "d4");
    b = vence(b, j14.id, "d1");
    const antes = JSON.stringify(jogo(b, j14.id));
    b = wo(b, "d1");
    expect(JSON.stringify(jogo(b, j14.id))).toBe(antes);
    expect(jogo(b, j14.id).wo).toBeUndefined();
  });

  it("W.O. na semifinal: o adversário vai à final; W.O. na final define a campeã", () => {
    let b = gerar(4, "eliminação simples");
    b = vence(b, entre(b, "d1", "d4").id, "d1");
    b = vence(b, entre(b, "d2", "d3").id, "d2");
    // d1 x d2 é a final
    b = wo(b, "d1");
    const final = entre(b, "d1", "d2");
    expect(final.vencedorId).toBe("d2");
    expect(final.wo).toBe(true);
    expect(b.campeaId).toBe("d2");
    conferir(b);
  });

  it("W.O. de uma dupla que ainda não tem adversário: espera e resolve quando ele chega", () => {
    let b = gerar(4, "eliminação simples");
    b = vence(b, entre(b, "d1", "d4").id, "d1"); // d1 espera na final
    b = wo(b, "d1");
    const final = b.matches.find((m) => !m.avancaVencedorPara) as Match;
    expect(final.vencedorId).toBeNull(); // ainda sem adversário
    b = vence(b, entre(b, "d2", "d3").id, "d3"); // d3 chega à final
    const depois = b.matches.find((m) => !m.avancaVencedorPara) as Match;
    expect(depois.vencedorId).toBe("d3");
    expect(depois.wo).toBe(true);
    expect(b.campeaId).toBe("d3");
    conferir(b);
  });

  it("com bye na 1ª rodada (5 duplas) o W.O. continua consistente", () => {
    let b = gerar(5, "eliminação simples");
    for (const id of ["d1", "d2", "d3", "d4"]) {
      b = wo(b, id);
      conferir(b);
    }
    // só a d5 segue na disputa: é a campeã
    expect(b.campeaId).toBe("d5");
  });

  it("jogo decidido por W.O. não é reeditado por resultado", () => {
    const b0 = gerar(4, "eliminação simples");
    const j = entre(b0, "d1", "d4");
    const b = wo(b0, "d1");
    expect(registrarVencedor(b, j.id, "d1", AGORA)).toEqual({ ok: false, erro: { code: "JOGO_ENCERRADO" } });
    expect(registrarPlacar(b, j.id, 6, 3, AGORA).ok).toBe(false);
  });

  it("duas duplas em W.O. no mesmo jogo: avança a de melhor seed", () => {
    let b = gerar(4, "eliminação simples");
    const j = entre(b, "d1", "d4");
    // marca d4 sem resolver o jogo: simula as duas saindo antes de a cascata rodar
    b = { ...b, duplas: b.duplas.map((d) => (d.id === "d4" ? { ...d, woEm: WO_EM } : d)) };
    const r = marcarWO(b, "d1", WO_EM);
    if (!r.ok) throw new Error(r.erro.code);
    expect(jogo(r.bracket, j.id).vencedorId).toBe("d1");
    conferir(r.bracket);
  });
});

describe("dupla eliminação", () => {
  it("W.O. na 1ª rodada da upper: o adversário avança e a dupla cai na lower", () => {
    const b0 = gerar(8, "dupla eliminação");
    const j = entre(b0, "d1", "d8");
    const b = wo(b0, "d1");
    expect(jogo(b, j.id).vencedorId).toBe("d8");
    const destino = jogo(b, j.encaminhaPerdedorPara!.matchId);
    const slot = j.encaminhaPerdedorPara!.slot === "a" ? destino.a : destino.b;
    expect(slot.pairId).toBe("d1"); // foi encaminhada à lower
    conferir(b);
  });

  it("na lower a dupla em W.O. perde de novo para quem chega", () => {
    let b = gerar(8, "dupla eliminação");
    b = wo(b, "d1"); // d1 cai na lower esperando adversário
    // o outro jogo da upper que alimenta o mesmo jogo da lower
    const j = entre(b, "d4", "d5");
    b = vence(b, j.id, "d4"); // d5 cai na lower e encontra d1
    const l = entre(b, "d1", "d5");
    expect(l.side).toBe("lower");
    expect(l.vencedorId).toBe("d5");
    expect(l.wo).toBe(true);
    conferir(b);
  });

  it("W.O. no meio do torneio mantém o chaveamento consistente até o fim", () => {
    let b = gerar(8, "dupla eliminação");
    b = vence(b, entre(b, "d1", "d8").id, "d1");
    b = vence(b, entre(b, "d4", "d5").id, "d4");
    b = wo(b, "d1");
    conferir(b);
    let guarda = 0;
    while (prontos(b).length > 0 && guarda++ < 100) {
      const m = prontos(b)[0];
      b = vence(b, m.id, m.a.pairId as string);
      conferir(b);
    }
    expect(b.campeaId).not.toBeNull();
    expect(b.campeaId).not.toBe("d1");
  });

  it("mantém o número de jogos e os ids", () => {
    const b0 = gerar(6, "dupla eliminação");
    const b = wo(b0, "d3");
    expect(b.matches.map((m) => m.id)).toEqual(b0.matches.map((m) => m.id));
  });
});

describe("numeração dos jogos", () => {
  it("jogo decidido por W.O. não consome número da fila; os demais são numerados", () => {
    const b = numerarJogos(wo(gerar(8, "eliminação simples"), "d1"));
    const decidido = entre(b, "d1", "d8");
    expect(decidido.wo).toBe(true);
    expect(decidido.ordemDisputa).toBeNull();
    const numeros = b.matches
      .filter((m) => m.ordemDisputa !== null)
      .map((m) => m.ordemDisputa as number)
      .sort((x, y) => x - y);
    // sem buracos: 1, 2, 3...
    expect(numeros).toEqual(numeros.map((_, i) => i + 1));
  });
});

describe("aplicarWOsPendentes", () => {
  it("sem duplas em W.O. devolve uma cópia idêntica", () => {
    const b = gerar(4, "dupla eliminação");
    expect(aplicarWOsPendentes(b, AGORA)).toEqual(b);
  });
});

describe("propriedade: qualquer sequência de resultados e W.O. fica consistente", () => {
  it("nunca trava e termina com campeã", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 3, max: 16 }),
        fc.constantFrom<Format>("eliminação simples", "dupla eliminação"),
        fc.array(
          fc.record({ tipo: fc.constantFrom("jogar", "wo"), n: fc.nat(), lado: fc.boolean() }),
          { minLength: 1, maxLength: 40 },
        ),
        (n, formato, ops) => {
          let b = gerar(n, formato);
          const total = b.matches.length;
          const decididosAntes = new Map<string, string>();
          for (const op of ops) {
            const snapshot = JSON.stringify(b);
            if (op.tipo === "wo") {
              const vivas = b.duplas.filter((d) => !d.woEm);
              if (vivas.length <= 1) continue;
              const alvo = vivas[op.n % vivas.length];
              const antes = new Map(
                b.matches.filter((m) => m.vencedorId !== null).map((m) => [m.id, JSON.stringify(m)]),
              );
              const r = marcarWO(b, alvo.id, WO_EM);
              expect(JSON.stringify(b)).toBe(snapshot); // entrada intacta
              if (!r.ok) throw new Error(r.erro.code);
              // o que já estava decidido não muda
              for (const m of r.bracket.matches) {
                const a = antes.get(m.id);
                if (a !== undefined) expect(JSON.stringify(m)).toBe(a);
              }
              b = r.bracket;
            } else {
              const lista = prontos(b);
              if (lista.length === 0) continue;
              const m = lista[op.n % lista.length];
              b = vence(b, m.id, (op.lado ? m.a.pairId : m.b.pairId) as PairId);
            }
            conferir(b);
            expect(b.matches).toHaveLength(total);
          }
          void decididosAntes;
          // termina o torneio com o que sobrou
          let guarda = 0;
          while (prontos(b).length > 0 && guarda++ < 200) {
            const m = prontos(b)[0];
            b = vence(b, m.id, m.a.pairId as PairId);
            conferir(b);
          }
          expect(b.campeaId).not.toBeNull();
        },
      ),
      { numRuns: 200 },
    );
  });
});
