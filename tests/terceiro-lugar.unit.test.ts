// @vitest-environment jsdom
//
// Disputa de terceiro lugar (issue #55): estrutura gerada, progressão, ranking,
// colocações, numeração, persistência e telas.
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import type { Bracket, Format, Match, Pair, PairId } from "../src/domain/bracket/types";
import { gerarChaveamento } from "../src/domain/bracket/generator";
import { numerarJogos } from "../src/domain/bracket/ordenacao";
import { registrarPlacar, registrarVencedor } from "../src/domain/bracket/progression";
import { rankingFinal } from "../src/domain/bracket/ranking";
import { ehTerceiroLugar, ID_TERCEIRO_LUGAR } from "../src/domain/bracket/terceiro";
import { origemDosSlots, rotuloOrigem } from "../src/domain/bracket/origem";
import { marcarWO } from "../src/domain/bracket/wo";
import { planejarDuplasTardias } from "../src/domain/bracket/tardia";
import { colocacoesDaCategoria, colocacoesMudaram } from "../src/domain/jogadores/colocacao";
import { bracketParaLinhas, linhasParaBracket, pairParaDuplaRow } from "../src/store/mappers";
import { ligarFila } from "../src/scripts/organizar/fila";
import { renderBracketClient } from "../src/components/bracket/renderBracketClient";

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

function gerar(n: number, formato: Format): Bracket {
  const r = gerarChaveamento({ duplas: duplas(n), config: { formato } });
  if (!r.ok) throw new Error(r.erro.code);
  return numerarJogos({ ...r.bracket, campeonatoId: "c", categoriaId: "k" });
}

const terceiro = (b: Bracket): Match | undefined => b.matches.find(ehTerceiroLugar);
const jogo = (b: Bracket, id: string): Match => {
  const m = b.matches.find((x) => x.id === id);
  if (!m) throw new Error(`sem jogo ${id}`);
  return m;
};

/** A final do campeonato (nunca o jogo de 3º, nem jogo da chave de perdedores). */
function finalDe(b: Bracket): Match {
  return b.matches.find(
    (m) =>
      !m.avancaVencedorPara &&
      !ehTerceiroLugar(m) &&
      m.side !== "lower" &&
      m.side !== "grupo" &&
      !m.encaminhaPerdedorPara,
  )!;
}

function pronto(m: Match): boolean {
  return m.vencedorId === null && !!m.a.pairId && !!m.b.pairId && !m.a.bye && !m.b.bye;
}

/** Joga os jogos prontos (lado A vence 15 x 10), opcionalmente só os que passam no filtro. */
function jogar(inicio: Bracket, filtro: (m: Match) => boolean = () => true): Bracket {
  let b = inicio;
  for (let g = 0; g < 300; g++) {
    const m = b.matches.find((x) => pronto(x) && filtro(x));
    if (!m) break;
    const r = registrarPlacar(b, m.id, 15, 10, AGORA);
    if (!r.ok) throw new Error(r.erro.code);
    b = numerarJogos(r.bracket);
  }
  return b;
}

describe("estrutura gerada", () => {
  it.each([4, 5, 6, 7, 8, 9, 13, 16, 17, 32])(
    "eliminação simples com %i duplas: um jogo de 3º, na rodada da final, alimentado pelas duas semifinais",
    (n) => {
      const b = gerar(n, "eliminação simples");
      const t = terceiro(b)!;
      expect(t).toBeDefined();
      const ultima = Math.max(...b.matches.map((m) => m.rodada));
      expect(t).toMatchObject({ id: ID_TERCEIRO_LUGAR, side: "upper", rodada: ultima, ordem: 1 });
      const semis = b.matches.filter((m) => m.encaminhaPerdedorPara?.matchId === t.id);
      expect(semis).toHaveLength(2);
      expect(semis.map((m) => m.rodada)).toEqual([ultima - 1, ultima - 1]);
      expect(semis.map((m) => m.encaminhaPerdedorPara!.slot).sort()).toEqual(["a", "b"]);
      // a final é uma só: sem avanço nem encaminhamento, e não é o jogo de 3º
      const finais = b.matches.filter((m) => !m.avancaVencedorPara && !m.encaminhaPerdedorPara);
      expect(finais.filter((m) => !ehTerceiroLugar(m))).toHaveLength(1);
    },
  );

  it("com 2 duplas não há semifinais, então não há disputa de 3º", () => {
    expect(terceiro(gerar(2, "eliminação simples"))).toBeUndefined();
  });

  it("com 3 duplas o jogo existe, mas um lado é bye: o perdedor da única semifinal real fica com o 3º", () => {
    const b = gerar(3, "eliminação simples");
    const t = terceiro(b)!;
    expect([t.a.bye, t.b.bye].filter(Boolean)).toHaveLength(1);
    const j = jogar(b);
    expect(j.campeaId).not.toBeNull();
    const rk = rankingFinal(j)!;
    expect(rk.map((l) => l.posicao)).toEqual([1, 2, 3]);
    expect(rk[2].etapa).toBe("Terceira colocada");
    expect(terceiro(j)!.ordemDisputa).toBeNull(); // não é jogado: não entra na fila
  });

  it("dupla eliminação: só com semifinais cruzadas (5+ duplas), no lado da grande final", () => {
    for (const n of [2, 3, 4]) expect(terceiro(gerar(n, "dupla eliminação"))).toBeUndefined();
    for (const n of [5, 6, 8, 9, 16]) {
      const b = gerar(n, "dupla eliminação");
      const t = terceiro(b)!;
      expect(t).toMatchObject({ side: "grande-final", rodada: 2, ordem: 1 });
      const semis = b.matches.filter((m) => m.encaminhaPerdedorPara?.matchId === t.id);
      expect(semis.map((m) => m.side)).toEqual(["grande-final", "grande-final"]);
      expect(semis.every((m) => m.rodada === 1)).toBe(true);
    }
  });

  it("o jogo de 3º tem id fixo: o helper reconhece só ele", () => {
    expect(ehTerceiroLugar({ id: ID_TERCEIRO_LUGAR })).toBe(true);
    expect(ehTerceiroLugar({ id: "upper-r2-j0" })).toBe(false);
    expect(ehTerceiroLugar(undefined)).toBe(false);
  });
});

describe("progressão", () => {
  it("o perdedor de cada semifinal vai para o jogo de 3º e o vencedor para a final", () => {
    let b = gerar(4, "eliminação simples");
    const [s0, s1] = b.matches.filter((m) => m.rodada === 1);
    let r = registrarPlacar(b, s0.id, 15, 10, AGORA);
    if (!r.ok) throw new Error(r.erro.code);
    b = r.bracket;
    expect(terceiro(b)!.a.pairId).toBe(s0.b.pairId);
    r = registrarPlacar(b, s1.id, 10, 15, AGORA);
    if (!r.ok) throw new Error(r.erro.code);
    b = r.bracket;
    expect(terceiro(b)!.b.pairId).toBe(s1.a.pairId);
    expect(jogo(b, "upper-r2-j0").a.pairId).toBe(s0.a.pairId);
    expect(jogo(b, "upper-r2-j0").b.pairId).toBe(s1.b.pairId);
  });

  it("decidir o jogo de 3º nunca define a campeã; só a final define", () => {
    for (const formato of ["eliminação simples", "dupla eliminação"] as Format[]) {
      const b0 = gerar(8, formato);
      const final = finalDe(b0);
      // joga tudo menos a final: o 3º é decidido, a campeã segue indefinida
      const semFinal = jogar(b0, (m) => m.id !== final.id);
      expect(terceiro(semFinal)!.vencedorId).not.toBeNull();
      expect(jogo(semFinal, final.id).vencedorId).toBeNull();
      expect(semFinal.campeaId).toBeNull();
      expect(rankingFinal(semFinal)).toBeNull();
      // a final define a campeã, que não é a vencedora do 3º
      const completo = jogar(semFinal);
      expect(completo.campeaId).toBe(jogo(completo, final.id).vencedorId);
      expect(completo.campeaId).not.toBe(terceiro(completo)!.vencedorId);
    }
  });

  it("a campeã é a vencedora da final, mesmo se o jogo de 3º é decidido antes ou depois", () => {
    const b0 = gerar(4, "eliminação simples");
    const semis = b0.matches.filter((m) => m.rodada === 1);
    let b = jogar(b0, (m) => semis.some((s) => s.id === m.id));
    // 3º antes da final
    b = jogar(b, (m) => ehTerceiroLugar(m));
    expect(b.campeaId).toBeNull();
    b = jogar(b);
    expect(b.campeaId).toBe(jogo(b, "upper-r2-j0").vencedorId);
  });

  it("corrigir uma semifinal depois do 3º decidido limpa o 3º e reencaminha o perdedor", () => {
    const fim = jogar(gerar(4, "eliminação simples"));
    const s0 = fim.matches.find((m) => m.rodada === 1)!;
    const antes = terceiro(fim)!;
    expect(antes.vencedorId).not.toBeNull();
    const r = registrarPlacar(fim, s0.id, 5, 15, AGORA); // inverte o vencedor da semifinal
    if (!r.ok) throw new Error(r.erro.code);
    const t = terceiro(r.bracket)!;
    expect(t.vencedorId).toBeNull();
    expect(r.bracket.campeaId).toBeNull(); // a final também depende dessa semifinal
    // o novo perdedor da semifinal ocupa o lugar no 3º
    expect(t.a.pairId).toBe(s0.a.pairId);
  });

  it("dupla eliminação (semifinais cruzadas): perdedores das semifinais vão para o 3º", () => {
    const b = jogar(gerar(8, "dupla eliminação"));
    const t = terceiro(b)!;
    const semis = b.matches.filter((m) => m.encaminhaPerdedorPara?.matchId === t.id);
    const perdedores = semis.map((s) => (s.vencedorId === s.a.pairId ? s.b.pairId : s.a.pairId));
    expect([t.a.pairId, t.b.pairId].sort()).toEqual([...perdedores].sort());
    expect(t.vencedorId).not.toBeNull();
  });

  it("registrar vencedor sem placar também encaminha o perdedor", () => {
    const b = gerar(4, "eliminação simples");
    const s0 = b.matches.find((m) => m.rodada === 1)!;
    const r = registrarVencedor(b, s0.id, s0.a.pairId as PairId, AGORA);
    if (!r.ok) throw new Error(r.erro.code);
    expect(terceiro(r.bracket)!.a.pairId).toBe(s0.b.pairId);
  });
});

describe("ranking e colocações", () => {
  it("3º e 4º são posições distintas e as colocações gravadas acompanham", () => {
    const fim = jogar(gerar(8, "eliminação simples"));
    const rk = rankingFinal(fim)!;
    expect(rk.map((l) => l.posicao).slice(0, 4)).toEqual([1, 2, 3, 4]);
    const col = colocacoesDaCategoria(fim);
    const t = terceiro(fim)!;
    expect(col[t.vencedorId as string]).toBe(3);
    const quarta = t.a.pairId === t.vencedorId ? t.b.pairId : t.a.pairId;
    expect(col[quarta as string]).toBe(4);
  });

  it("colocacoesMudaram: decidir só o jogo de 3º muda as colocações sem mudar a campeã", () => {
    const b0 = gerar(4, "eliminação simples");
    const semFinalNem3 = jogar(b0, (m) => m.rodada === 1);
    const comFinal = jogar(semFinalNem3, (m) => !ehTerceiroLugar(m));
    const comTudo = jogar(comFinal);
    expect(comFinal.campeaId).toBe(comTudo.campeaId);
    expect(colocacoesMudaram(semFinalNem3, comFinal)).toBe(true); // a final define 1º e 2º
    expect(colocacoesMudaram(comFinal, comTudo)).toBe(true); // o 3º separa 3º e 4º
    expect(colocacoesMudaram(comTudo, comTudo)).toBe(false);
    expect(colocacoesMudaram(b0, semFinalNem3)).toBe(false); // nada decidido ainda
  });

  it("a final decidida com o 3º ainda em aberto já tem ranking, com 3º empatado", () => {
    const b = jogar(gerar(4, "eliminação simples"), (m) => !ehTerceiroLugar(m));
    expect(colocacoesDaCategoria(b)).toBeDefined();
    const col = Object.values(colocacoesDaCategoria(b)).sort();
    expect(col).toEqual([1, 2, 3, 3]);
  });
});

describe("fila de jogos e origem das vagas", () => {
  it("o jogo de 3º é numerado antes da final", () => {
    for (const formato of ["eliminação simples", "dupla eliminação"] as Format[]) {
      const b = gerar(8, formato);
      const t = terceiro(b)!;
      const final = finalDe(b);
      expect(t.ordemDisputa).not.toBeNull();
      expect(t.ordemDisputa as number).toBeLessThan(final.ordemDisputa as number);
    }
  });

  it("as vagas do jogo de 3º se descrevem como perdedores das semifinais", () => {
    const b = gerar(8, "eliminação simples");
    const origens = origemDosSlots(b.matches);
    const t = terceiro(b)!;
    const a = origens.get(`${t.id}:a`)!;
    const c = origens.get(`${t.id}:b`)!;
    expect(a.tipo).toBe("perdedor");
    expect(rotuloOrigem(a)).toMatch(/^Perdedor do jogo \d+$/);
    expect(rotuloOrigem(c)).toMatch(/^Perdedor do jogo \d+$/);
  });
});

describe("W.O. e dupla tardia convivem com o jogo de 3º", () => {
  it("dupla em W.O. que perde a semifinal perde também o jogo de 3º, quando o adversário chega", () => {
    let b = gerar(4, "eliminação simples");
    const w = marcarWO(b, "d1", AGORA);
    if (!w.ok) throw new Error(w.erro.code);
    b = jogar(w.bracket);
    const t = terceiro(b)!;
    expect(t.wo).toBe(true);
    expect(t.vencedorId).not.toBe("d1");
    expect(b.campeaId).not.toBeNull();
    expect(b.campeaId).not.toBe("d1");
    // a d1 fecha o ranking como 4ª, marcada como W.O.
    const rk = rankingFinal(b)!;
    expect(rk.find((l) => l.pairId === "d1")).toMatchObject({ posicao: 4, etapa: "Quarta colocada (W.O.)" });
  });

  it("incluir dupla tardia mantém o jogo de 3º e reaplica os resultados", () => {
    const b = gerar(6, "eliminação simples");
    const semBeSeeds: Bracket = { ...b, duplas: b.duplas.map((d) => ({ ...d, seed: 0 })) };
    const nova: Pair = { ...duplas(7)[6], criadoEm: "2026-02-01T00:00:00.000Z" };
    const r = planejarDuplasTardias(semBeSeeds, [nova]);
    if (!r.ok) throw new Error(r.erro.code);
    expect(terceiro(r.bracket)).toBeDefined();
    expect(r.bracket.matches.map((m) => m.id).sort()).toEqual(b.matches.map((m) => m.id).sort());
  });
});

describe("persistência", () => {
  it("o id fixo, o lado, a rodada e a ordem sobrevivem ao ir e voltar do banco", () => {
    for (const formato of ["eliminação simples", "dupla eliminação"] as Format[]) {
      const b = jogar(gerar(8, formato), (m) => m.rodada === 1 && m.side !== "lower");
      const linhas = bracketParaLinhas(b, "chav-1");
      const volta = linhasParaBracket({
        ...linhas,
        duplas: b.duplas.map((d) => pairParaDuplaRow(d, "k")),
      });
      const t = terceiro(volta)!;
      expect(t).toMatchObject({ id: ID_TERCEIRO_LUGAR, ordem: 1 });
      const original = terceiro(b)!;
      expect({ side: t.side, rodada: t.rodada }).toEqual({ side: original.side, rodada: original.rodada });
      // a unicidade (side, rodada, ordem) do banco não colide com a final
      const chaves = linhas.jogos.map((j) => `${j.side}|${j.rodada}|${j.ordem}|${j.grupo_id}`);
      expect(new Set(chaves).size).toBe(chaves.length);
      // ligações dos perdedores das semifinais
      const semis = volta.matches.filter((m) => m.encaminhaPerdedorPara?.matchId === ID_TERCEIRO_LUGAR);
      expect(semis).toHaveLength(2);
    }
  });
});

describe("telas", () => {
  it("o card do jogo de 3º leva o rótulo, e fica na coluna da final", () => {
    const b = gerar(8, "eliminação simples");
    const view = renderBracketClient(b);
    const rotulos = Array.from(view.querySelectorAll(".match-card__rotulo")).map((e) => e.textContent);
    expect(rotulos).toEqual(["Disputa de 3º lugar"]);
    const card = view.querySelector(`[data-match-id="${ID_TERCEIRO_LUGAR}"] .match-card`)!;
    expect(card.getAttribute("aria-label")).toContain("Disputa de terceiro lugar");
    const coluna = card.closest(".elim-tree__rodada")!;
    expect(coluna.querySelectorAll(".elim-tree__item")).toHaveLength(2); // final + 3º
  });

  it("sem o jogo de 3º (chave antiga ou 2 duplas) não há rótulo", () => {
    const view = renderBracketClient(gerar(2, "eliminação simples"));
    expect(view.querySelector(".match-card__rotulo")).toBeNull();
  });

  it("o ranking na tela mostra 3ª e 4ª colocadas", () => {
    const fim = jogar(gerar(4, "eliminação simples"));
    const texto = renderBracketClient(fim).querySelector(".ranking-final")!.textContent!;
    expect(texto).toContain("Terceira colocada");
    expect(texto).toContain("Quarta colocada");
  });
});

describe("fila de próximos jogos", () => {
  it("o jogo de 3º aparece identificado, ao lado do número do jogo", () => {
    document.body.innerHTML = `<section id="s"><div data-fila><ul data-fila-lista></ul><button data-fila-ver-todos></button></div></section>`;
    const b0 = gerar(4, "eliminação simples");
    const b = jogar(b0, (m) => m.rodada === 1); // semifinais jogadas: 3º e final prontos
    ligarFila({
      secao: document.querySelector("#s") as HTMLElement,
      bracket: () => b,
      abrirPlacar: () => {},
    }).render();
    const itens = Array.from(document.querySelectorAll(".org__fila-item"));
    expect(itens).toHaveLength(2);
    const doTerceiro = document.querySelector(`[data-match-id="${ID_TERCEIRO_LUGAR}"]`)!;
    expect(doTerceiro.querySelector(".org__fila-jogo")!.textContent).toMatch(/^Jogo \d+ · 3º lugar$/);
    expect(doTerceiro.querySelector("button")!.getAttribute("aria-label")).toContain("3º lugar");
    // o 3º vem antes da final na fila
    expect((itens[0] as HTMLElement).dataset.matchId).toBe(ID_TERCEIRO_LUGAR);
    const final = itens.find((i) => (i as HTMLElement).dataset.matchId !== ID_TERCEIRO_LUGAR)!;
    expect(final.querySelector(".org__fila-jogo")!.textContent).toMatch(/^Jogo \d+$/);
  });
});

describe("propriedade: qualquer chave termina, a campeã vem da final e o ranking é completo", () => {
  it("eliminação simples e dupla eliminação, com vencedores aleatórios", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 24 }),
        fc.constantFrom<Format>("eliminação simples", "dupla eliminação"),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 60 }),
        (n, formato, escolhas) => {
          let b = gerar(n, formato);
          let i = 0;
          for (let g = 0; g < 400; g++) {
            const m = b.matches.find(pronto);
            if (!m) break;
            const venceA = escolhas[i++ % escolhas.length];
            const r = registrarPlacar(b, m.id, venceA ? 15 : 10, venceA ? 10 : 15, AGORA);
            if (!r.ok) throw new Error(r.erro.code);
            b = numerarJogos(r.bracket);
          }
          expect(b.campeaId).not.toBeNull();
          const t = terceiro(b);
          if (t) {
            // o 3º nunca é a campeã
            expect(t.vencedorId === null || t.vencedorId !== b.campeaId).toBe(true);
          }
          const rk = rankingFinal(b)!;
          expect(rk).toHaveLength(n);
          expect(new Set(rk.map((l) => l.pairId)).size).toBe(n);
          expect(rk[0].pairId).toBe(b.campeaId);
          for (let k = 1; k < rk.length; k++) expect(rk[k].posicao).toBeGreaterThanOrEqual(rk[k - 1].posicao);
          // com a disputa jogada, 3º e 4º são posições distintas
          if (t && t.vencedorId !== null && t.a.pairId && t.b.pairId && !t.a.bye && !t.b.bye) {
            expect(rk[2].posicao).toBe(3);
            expect(rk[3].posicao).toBe(4);
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});
