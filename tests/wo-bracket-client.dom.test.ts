// @vitest-environment jsdom
//
// Chaveamento desenhado no navegador com uma dupla em W.O. (issue #62): a dupla
// aparece marcada, o jogo decidido por W.O. leva o selo e não tem botão de placar.
import { describe, it, expect, vi } from "vitest";
import type { Bracket, Pair } from "../src/domain/bracket/types";
import { gerarChaveamento } from "../src/domain/bracket/generator";
import { numerarJogos } from "../src/domain/bracket/ordenacao";
import { marcarWO } from "../src/domain/bracket/wo";
import { renderBracketClient } from "../src/components/bracket/renderBracketClient";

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

function comWo(): Bracket {
  const r = gerarChaveamento({ duplas: duplas(4), config: { formato: "eliminação simples" } });
  if (!r.ok) throw new Error(r.erro.code);
  const b = numerarJogos({ ...r.bracket, campeonatoId: "c", categoriaId: "k" });
  const w = marcarWO(b, "d1", "2026-02-01T00:00:00.000Z");
  if (!w.ok) throw new Error(w.erro.code);
  return w.bracket;
}

describe("chaveamento com dupla em W.O.", () => {
  it("o nome da dupla sai marcado e o jogo decidido leva o selo W.O.", () => {
    const view = renderBracketClient(comWo());
    const nomes = Array.from(view.querySelectorAll(".match-card__dupla")).map((e) => e.textContent);
    expect(nomes.some((n) => n?.includes("(W.O.)"))).toBe(true);
    // a d1 aparece na semifinal e, como perdedora, na disputa de 3º (ainda sem adversária)
    expect(nomes.filter((n) => n?.includes("(W.O.)"))).toHaveLength(2);
    const selos = Array.from(view.querySelectorAll(".match-card__estado--wo"));
    expect(selos).toHaveLength(1);
    expect(selos[0].textContent).toBe("W.O.");
  });

  it("jogo decidido por W.O. não tem botão de placar; os demais continuam com ele", () => {
    const aoAbrirPlacar = vi.fn();
    const b = comWo();
    const view = renderBracketClient(b, { aoAbrirPlacar });
    const cartaoWo = Array.from(view.querySelectorAll(".match-card")).find((c) =>
      c.querySelector(".match-card__estado--wo"),
    )!;
    expect(cartaoWo.querySelector(".match-card__salvar")).toBeNull();
    expect(cartaoWo.getAttribute("aria-label")).toContain("por W.O.");
    // a outra semifinal (d2 x d3) continua com o botão; a final ainda não tem as 2 duplas
    const outros = Array.from(view.querySelectorAll(".match-card")).filter((c) => c !== cartaoWo);
    expect(outros.filter((c) => c.querySelector(".match-card__salvar"))).toHaveLength(1);
  });

  it("sem W.O. o desenho é o de sempre (sem selo nem marca no nome)", () => {
    const r = gerarChaveamento({ duplas: duplas(4), config: { formato: "eliminação simples" } });
    if (!r.ok) throw new Error(r.erro.code);
    const view = renderBracketClient(numerarJogos({ ...r.bracket, campeonatoId: "c", categoriaId: "k" }));
    expect(view.querySelector(".match-card__estado--wo")).toBeNull();
    expect(view.textContent).not.toContain("W.O.");
  });
});
