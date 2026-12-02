// W.O. na fase de grupos e na passagem para o mata-mata (issue #62).
import { describe, it, expect } from "vitest";
import type { Bracket, Group, Match, Pair } from "../src/domain/bracket/types";
import { gerarChaveamento } from "../src/domain/bracket/generator";
import { numerarJogos } from "../src/domain/bracket/ordenacao";
import { registrarPlacar, registrarVencedor } from "../src/domain/bracket/progression";
import { classificarGrupo } from "../src/domain/bracket/standings";
import { jogosPendentesDosGrupos, prepararMataMata } from "../src/domain/bracket/matamata";
import { marcarWO, PLACAR_WO_PERDEDOR, PLACAR_WO_VENCEDOR } from "../src/domain/bracket/wo";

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

function gerar(n: number, grupos: number, classificados: number): Bracket {
  const r = gerarChaveamento({
    duplas: duplas(n),
    config: { formato: "fase de grupos", numeroDeGrupos: grupos, classificadosPorGrupo: classificados },
  });
  if (!r.ok) throw new Error(r.erro.code);
  return numerarJogos({ ...r.bracket, campeonatoId: "c", categoriaId: "k" });
}

const grupoDe = (b: Bracket, pairId: string): Group => {
  const g = b.grupos.find((x) => x.duplas.includes(pairId));
  if (!g) throw new Error("sem grupo");
  return g;
};

const jogosDoGrupo = (b: Bracket, g: Group): Match[] =>
  b.matches.filter((m) => m.side === "grupo" && m.grupoId === g.id);

const jogosDa = (b: Bracket, pairId: string): Match[] =>
  b.matches.filter((m) => m.side === "grupo" && (m.a.pairId === pairId || m.b.pairId === pairId));

function wo(b: Bracket, pairId: string): Bracket {
  const r = marcarWO(b, pairId, WO_EM);
  if (!r.ok) throw new Error(r.erro.code);
  return r.bracket;
}

function placar(b: Bracket, id: string, a: number, c: number): Bracket {
  const r = registrarPlacar(b, id, a, c, AGORA);
  if (!r.ok) throw new Error(r.erro.code);
  return r.bracket;
}

describe("W.O. na fase de grupos", () => {
  it("jogos pendentes da dupla viram vitória do adversário com placar convencional", () => {
    const b = wo(gerar(8, 2, 2), "d1");
    const jogos = jogosDa(b, "d1");
    expect(jogos).toHaveLength(3);
    for (const m of jogos) {
      expect(m.wo).toBe(true);
      expect(m.vencedorId).not.toBe("d1");
      expect(m.registradoEm).toBe(WO_EM);
      const venceuA = m.vencedorId === m.a.pairId;
      expect(m.placarA).toBe(venceuA ? PLACAR_WO_VENCEDOR : PLACAR_WO_PERDEDOR);
      expect(m.placarB).toBe(venceuA ? PLACAR_WO_PERDEDOR : PLACAR_WO_VENCEDOR);
    }
  });

  it("não mexe nos jogos de outros confrontos nem em outros grupos", () => {
    const b0 = gerar(8, 2, 2);
    const b = wo(b0, "d1");
    const doGrupo = grupoDe(b, "d1");
    for (const m of b.matches) {
      if (jogosDa(b, "d1").some((x) => x.id === m.id)) continue;
      expect(m.wo).toBeUndefined();
      expect(m.vencedorId).toBeNull();
    }
    expect(jogosDoGrupo(b, doGrupo).filter((m) => m.wo)).toHaveLength(3);
    expect(b.grupos).toEqual(b0.grupos); // a dupla permanece no grupo
    expect(b.duplas).toHaveLength(8);
  });

  it("jogos já decididos continuam valendo", () => {
    let b = gerar(8, 2, 2);
    const primeiro = jogosDa(b, "d1")[0];
    b = placar(b, primeiro.id, primeiro.a.pairId === "d1" ? 15 : 10, primeiro.a.pairId === "d1" ? 10 : 15);
    const antes = JSON.stringify(b.matches.find((m) => m.id === primeiro.id));
    b = wo(b, "d1");
    expect(JSON.stringify(b.matches.find((m) => m.id === primeiro.id))).toBe(antes);
    expect(jogosDa(b, "d1").filter((m) => m.wo)).toHaveLength(2);
    expect(b.matches.find((m) => m.id === primeiro.id)?.vencedorId).toBe("d1");
  });

  it("a classificação do grupo conta o W.O. como vitória do adversário", () => {
    const b = wo(gerar(8, 2, 2), "d1");
    const g = grupoDe(b, "d1");
    const tabela = classificarGrupo(g, jogosDoGrupo(b, g));
    const dele = tabela.find((s) => s.pairId === "d1")!;
    expect(dele.vitorias).toBe(0);
    expect(dele.pontos).toBe(0);
    expect(dele.jogos).toBe(3);
    expect(dele.saldo).toBe(-3 * PLACAR_WO_VENCEDOR);
    expect(tabela[tabela.length - 1].pairId).toBe("d1");
    for (const s of tabela.filter((x) => x.pairId !== "d1")) {
      expect(s.vitorias).toBe(1);
      expect(s.pontos).toBe(3);
      expect(s.pontosPro).toBe(PLACAR_WO_VENCEDOR);
    }
  });

  it("a fase de grupos fecha quando só faltavam jogos da dupla em W.O.", () => {
    let b = gerar(8, 2, 2);
    b = wo(b, "d1");
    expect(jogosPendentesDosGrupos(b).every((m) => m.a.pairId !== "d1" && m.b.pairId !== "d1")).toBe(true);
    for (const m of jogosPendentesDosGrupos(b)) b = placar(b, m.id, 15, 10);
    expect(jogosPendentesDosGrupos(b)).toHaveLength(0);
  });
});

describe("W.O. e a passagem para o mata-mata", () => {
  /** d1 ganha dois jogos, sai por W.O. e o resto do grupo é jogado (slot A vence). */
  function gruposConcluidos(): Bracket {
    let b = gerar(8, 2, 3);
    // d1 vence dois jogos com folga (classifica em 1º/2º) e sai antes do terceiro
    for (const m of jogosDa(b, "d1").slice(0, 2)) {
      b = placar(b, m.id, m.a.pairId === "d1" ? 15 : 0, m.a.pairId === "d1" ? 0 : 15);
    }
    b = wo(b, "d1");
    for (const m of jogosPendentesDosGrupos(b)) b = placar(b, m.id, 15, 10);
    return b;
  }

  it("dupla em W.O. classificada perde a estreia do mata-mata", () => {
    const b = gruposConcluidos();
    const prep = prepararMataMata(b, AGORA);
    if (prep.tipo !== "pronto") throw new Error(`mata-mata não montou: ${prep.tipo}`);
    let k = prep.bracket;
    const doMata = (): Match[] => k.matches.filter((m) => m.side !== "grupo");
    // d1 está no mata-mata (classificada)
    expect(doMata().some((m) => m.a.pairId === "d1" || m.b.pairId === "d1")).toBe(true);

    const pendentesComD1 = (): Match[] =>
      doMata().filter(
        (m) =>
          m.vencedorId === null &&
          !m.a.bye &&
          !m.b.bye &&
          m.a.pairId !== null &&
          m.b.pairId !== null &&
          (m.a.pairId === "d1" || m.b.pairId === "d1"),
      );
    expect(pendentesComD1()).toHaveLength(0); // nunca fica um jogo da d1 esperando placar

    // joga o resto do mata-mata: a d1 só aparece em jogos decididos por W.O.
    let guarda = 0;
    for (;;) {
      const pronto = doMata().find(
        (m) =>
          m.vencedorId === null && !m.a.bye && !m.b.bye && m.a.pairId !== null && m.b.pairId !== null,
      );
      if (!pronto || guarda++ > 50) break;
      const r = registrarVencedor(k, pronto.id, pronto.a.pairId as string, AGORA);
      if (!r.ok) throw new Error(r.erro.code);
      k = r.bracket;
      expect(pendentesComD1()).toHaveLength(0);
    }
    for (const m of doMata().filter((x) => x.a.pairId === "d1" || x.b.pairId === "d1")) {
      if (m.a.pairId !== null && m.b.pairId !== null && !m.a.bye && !m.b.bye) {
        expect(m.wo).toBe(true);
        expect(m.vencedorId).not.toBe("d1");
      }
    }
    expect(k.campeaId).not.toBeNull();
    expect(k.campeaId).not.toBe("d1");
  });

  it("sem `agora` o comportamento anterior é mantido (nada decidido por W.O.)", () => {
    const prep = prepararMataMata(gruposConcluidos());
    if (prep.tipo !== "pronto") throw new Error("mata-mata não montou");
    expect(prep.bracket.matches.some((m) => m.side !== "grupo" && m.wo)).toBe(false);
  });

  it("sem duplas em W.O. o resultado é o mesmo com ou sem `agora`", () => {
    let b = gerar(8, 2, 2);
    for (const m of jogosPendentesDosGrupos(b)) b = placar(b, m.id, 15, 10);
    expect(prepararMataMata(b, AGORA)).toEqual(prepararMataMata(b));
  });
});
