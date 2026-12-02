// Ranking final com duplas em W.O. (issue #62): W.O. não conta como vitória nem
// como ponto, e quem saiu por W.O. fica atrás de quem caiu em campo na mesma fase.
import { describe, it, expect } from "vitest";
import type { Bracket, Pair } from "../src/domain/bracket/types";
import { gerarChaveamento } from "../src/domain/bracket/generator";
import { registrarPlacar } from "../src/domain/bracket/progression";
import { rankingFinal } from "../src/domain/bracket/ranking";
import { marcarWO } from "../src/domain/bracket/wo";

const AGORA = "2026-01-01T00:00:00.000Z";

function duplas(n: number): Pair[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `d${i + 1}`,
    nomeDupla: `D${i + 1}`,
    atletaA: `A${i + 1}`,
    atletaB: `B${i + 1}`,
    seed: i + 1,
    criadoEm: `2025-01-01T00:00:${String(i).padStart(2, "0")}.000Z`,
  }));
}

function gerar(n: number, formato: "eliminação simples" | "dupla eliminação"): Bracket {
  const r = gerarChaveamento({ duplas: duplas(n), config: { formato } });
  if (!r.ok) throw new Error(r.erro.code);
  return r.bracket;
}

/** Joga os jogos prontos até acabar; o lado A vence por 15 x 10. */
function jogarTudo(inicio: Bracket): Bracket {
  let b = inicio;
  for (let guarda = 0; guarda < 500; guarda++) {
    const m = b.matches.find(
      (x) => x.vencedorId === null && x.a.pairId && x.b.pairId && !x.a.bye && !x.b.bye,
    );
    if (!m) break;
    const r = registrarPlacar(b, m.id, 15, 10, AGORA);
    if (!r.ok) throw new Error(r.erro.code);
    b = r.bracket;
  }
  return b;
}

function wo(b: Bracket, id: string): Bracket {
  const r = marcarWO(b, id, "2026-02-01T00:00:00.000Z");
  if (!r.ok) throw new Error(r.erro.code);
  return r.bracket;
}

describe("ranking final com W.O.", () => {
  it("vitória por W.O. não conta como vitória nem soma pontos", () => {
    const fim = jogarTudo(wo(gerar(4, "eliminação simples"), "d4"));
    const rk = rankingFinal(fim)!;
    // d1 venceu d4 por W.O. na semifinal e depois jogou a final
    const d1 = rk.find((l) => l.pairId === "d1")!;
    const jogosDeVerdade = fim.matches.filter(
      (m) => !m.wo && m.vencedorId === "d1" && m.a.pairId && m.b.pairId,
    ).length;
    expect(d1.vitorias).toBe(jogosDeVerdade);
    expect(d1.vitorias).toBeLessThan(
      fim.matches.filter((m) => m.vencedorId === "d1").length,
    );
  });

  it("a dupla em W.O. fica atrás de quem foi eliminada em campo na mesma fase", () => {
    // d1 sai por W.O. na 1ª rodada; d2 e d3 caem em campo na semifinal... 4 duplas:
    // semifinais d1xd4 e d2xd3. d1 sai (W.O.); d2 vence d3 em campo.
    const fim = jogarTudo(wo(gerar(4, "eliminação simples"), "d1"));
    const rk = rankingFinal(fim)!;
    const d1 = rk.find((l) => l.pairId === "d1")!;
    const eliminadaEmCampo = rk.filter(
      (l) => l.pairId !== "d1" && l.etapa === "Eliminada na semifinal",
    );
    expect(d1.etapa).toBe("Eliminada na semifinal (W.O.)");
    expect(eliminadaEmCampo.length).toBeGreaterThan(0);
    for (const outra of eliminadaEmCampo) expect(outra.posicao).toBeLessThan(d1.posicao);
  });

  it("sem W.O. o ranking é exatamente o de antes", () => {
    const fim = jogarTudo(gerar(8, "dupla eliminação"));
    const rk = rankingFinal(fim)!;
    expect(rk.some((l) => l.etapa.includes("W.O."))).toBe(false);
    expect(rk[0].etapa).toBe("Campeã");
  });

  it("dupla eliminação: dupla em W.O. fecha o ranking com etapa marcada e campeã válida", () => {
    const fim = jogarTudo(wo(gerar(8, "dupla eliminação"), "d1"));
    const rk = rankingFinal(fim)!;
    expect(rk).toHaveLength(8);
    expect(rk[0].pairId).toBe(fim.campeaId);
    expect(rk[0].pairId).not.toBe("d1");
    expect(rk.find((l) => l.pairId === "d1")!.etapa).toContain("(W.O.)");
  });
});
