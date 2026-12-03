// @vitest-environment jsdom
//
// Ranking final com "Compartilhar" (issue #72): botão por linha, o que ele
// entrega, a visão em cartões no celular (CSS) e a ligação nas duas páginas.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Bracket, Pair } from "../src/domain/bracket/types";
import { gerarChaveamento } from "../src/domain/bracket/generator";
import { numerarJogos } from "../src/domain/bracket/ordenacao";
import { registrarPlacar } from "../src/domain/bracket/progression";
import { renderBracketClient, type ItemRankingCompartilhar } from "../src/components/bracket/renderBracketClient";

vi.mock("../src/components/ranking/storyCanvas", () => ({
  gerarStoryBlob: vi.fn(async () => new Blob(["png"], { type: "image/png" })),
  carregarLogoStory: vi.fn(async () => null),
}));

import { abrirStoryDaDupla } from "../src/components/ranking/abrirStory";
import { gerarStoryBlob } from "../src/components/ranking/storyCanvas";

const AGORA = "2026-01-01T00:00:00.000Z";
const ler = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");
const esperar = () => new Promise((r) => setTimeout(r, 0));

function duplas(n: number): Pair[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `d${i + 1}`,
    nomeDupla: `D${i + 1}`,
    atletaA: `Ana ${i + 1}`,
    atletaB: `Bia ${i + 1}`,
    seed: i + 1,
    criadoEm: `2025-01-01T00:00:${String(i).padStart(2, "0")}.000Z`,
  }));
}

function terminado(n = 8): Bracket {
  const r = gerarChaveamento({ duplas: duplas(n), config: { formato: "eliminação simples" } });
  if (!r.ok) throw new Error(r.erro.code);
  let b = numerarJogos({ ...r.bracket, campeonatoId: "c", categoriaId: "k" });
  for (let g = 0; g < 100; g++) {
    const m = b.matches.find((x) => x.vencedorId === null && x.a.pairId && x.b.pairId && !x.a.bye && !x.b.bye);
    if (!m) break;
    const rr = registrarPlacar(b, m.id, 15, 10, AGORA);
    if (!rr.ok) throw new Error(rr.erro.code);
    b = numerarJogos(rr.bracket);
  }
  return b;
}

beforeEach(() => {
  document.body.innerHTML = "";
  // O ambiente de teste não traz URLs de objeto; o navegador de verdade traz.
  const u = URL as unknown as { createObjectURL?: unknown; revokeObjectURL?: unknown };
  u.createObjectURL = () => "blob:teste";
  u.revokeObjectURL = () => {};
});

describe("botão Compartilhar no ranking", () => {
  it("cada linha tem o botão, com nome acessível que diz quem e que posição", () => {
    const view = renderBracketClient(terminado(), { aoCompartilhar: () => {} });
    const botoes = Array.from(view.querySelectorAll<HTMLButtonElement>(".ranking-final__compartilhar"));
    expect(botoes).toHaveLength(8);
    expect(botoes[0].getAttribute("aria-label")).toMatch(/^Compartilhar no Instagram a posição de .+ & .+ \(1º lugar\)$/);
    expect(botoes[0].type).toBe("button");
    // cabeçalho da coluna existe para o leitor de tela
    const ths = Array.from(view.querySelectorAll(".ranking-final__tabela thead th"));
    expect(ths).toHaveLength(6);
    expect(ths[5].textContent).toBe("Compartilhar");
  });

  it("sem o callback o ranking é o de sempre: sem botão e sem coluna extra", () => {
    const view = renderBracketClient(terminado());
    expect(view.querySelector(".ranking-final__compartilhar")).toBeNull();
    expect(view.querySelectorAll(".ranking-final__tabela thead th")).toHaveLength(5);
    expect(view.querySelectorAll(".ranking-final__tabela tbody tr:first-child td")).toHaveLength(5);
  });

  it("clicar entrega a linha, os atletas, o total e o próprio botão", () => {
    const aoCompartilhar = vi.fn();
    const b = terminado();
    const view = renderBracketClient(b, { aoCompartilhar });
    const linhas = Array.from(view.querySelectorAll<HTMLElement>(".ranking-final__linha"));
    const campea = b.duplas.find((d) => d.id === b.campeaId)!;
    const botao = linhas[0].querySelector<HTMLButtonElement>(".ranking-final__compartilhar")!;
    botao.click();
    expect(aoCompartilhar).toHaveBeenCalledTimes(1);
    const [item, origem] = aoCompartilhar.mock.calls[0] as [ItemRankingCompartilhar, HTMLElement];
    expect(origem).toBe(botao);
    expect(item.total).toBe(8);
    expect(item.atletaA).toBe(campea.atletaA);
    expect(item.atletaB).toBe(campea.atletaB);
    expect(item.linha).toMatchObject({ posicao: 1, pairId: b.campeaId, etapa: "Campeã" });
  });

  it("cada linha entrega a SUA posição", () => {
    const aoCompartilhar = vi.fn();
    const view = renderBracketClient(terminado(), { aoCompartilhar });
    const botoes = Array.from(view.querySelectorAll<HTMLButtonElement>(".ranking-final__compartilhar"));
    botoes[3].click();
    expect((aoCompartilhar.mock.calls[0][0] as ItemRankingCompartilhar).linha.posicao).toBe(4);
    botoes[7].click();
    expect((aoCompartilhar.mock.calls[1][0] as ItemRankingCompartilhar).linha.posicao).toBe(5);
  });

  it("vitórias e pontos levam o rótulo que o CSS mostra no celular", () => {
    const view = renderBracketClient(terminado(), { aoCompartilhar: () => {} });
    const nums = Array.from(view.querySelectorAll<HTMLElement>(".ranking-final__linha:first-child .ranking-final__num"));
    expect(nums.map((n) => n.dataset.rotulo)).toEqual(["Vitórias", "Pontos"]);
  });
});

describe("visão no celular (CSS)", () => {
  const css = ler("src/styles/ranking-final.css");

  it("em tela estreita cada linha vira um cartão com posição, dupla, resultado, V/pontos e ação", () => {
    const celular = css.slice(css.indexOf("@media (max-width: 640px)"));
    expect(celular).toContain("grid-template-areas");
    for (const area of ["pos", "dupla", "etapa", "vit", "pts", "acao"]) expect(celular).toContain(area);
    expect(celular).toContain("attr(data-rotulo)");
  });

  it("o destaque do 1º lugar continua no celular (vence a regra do cartão)", () => {
    const celular = css.slice(css.indexOf("@media (max-width: 640px)"));
    expect(celular).toMatch(/tr\.ranking-final__linha--p1\s*\{[^}]*background:\s*var\(--cor-destaque-suave\)/);
  });

  it("alvos de toque de 44px", () => {
    expect(css).toMatch(/\.ranking-final__compartilhar\s*\{[^}]*min-height:\s*44px/);
    expect(css).toMatch(/\.story-previa__fechar\s*\{[^}]*min-height:\s*44px/);
  });

  it("o cabeçalho some só da vista (continua para o leitor de tela)", () => {
    const celular = css.slice(css.indexOf("@media (max-width: 640px)"));
    expect(celular).toMatch(/thead\s*\{[^}]*clip:/);
    expect(celular).not.toMatch(/thead\s*\{[^}]*display:\s*none/);
  });

  it("as duas páginas usam o CSS compartilhado e não duplicam mais as regras", () => {
    for (const rel of [
      "src/pages/campeonatos/[id]/acompanhar.astro",
      "src/pages/campeonatos/[id]/organizar/[categoria].astro",
    ]) {
      const fonte = ler(rel);
      expect(fonte, rel).toContain("ranking-final.css");
      expect(fonte, rel).not.toContain(".ranking-final__tabela {");
    }
  });

  it("o diálogo cobre a tela e a imagem mantém a proporção 9:16", () => {
    expect(css).toMatch(/\.story-previa\s*\{[^}]*position:\s*fixed/);
    expect(css).toMatch(/\.story-previa__imagem\s*\{[^}]*aspect-ratio:\s*9\s*\/\s*16/);
  });
});

describe("ligação nas páginas", () => {
  it("acompanhar e organizar passam o evento, a categoria e a linha para o story", () => {
    for (const rel of [
      "src/pages/campeonatos/[id]/acompanhar.astro",
      "src/pages/campeonatos/[id]/organizar/[categoria].astro",
    ]) {
      const fonte = ler(rel);
      expect(fonte, rel).toContain("aoCompartilhar");
      expect(fonte, rel).toContain("abrirStoryDaDupla");
      expect(fonte, rel).toContain("data-evento-nome");
      expect(fonte, rel).toContain("data-evento-detalhe");
      expect(fonte, rel).toContain("pontos: item.linha.pontosPro");
    }
  });
});

describe("abrirStoryDaDupla", () => {
  const dados = {
    evento: "Copa Verão",
    categoria: "Open",
    detalhe: "Ibitinga, SP · 15 de dezembro de 2026",
    atletaA: "Ana",
    atletaB: "Bia",
    posicao: 1,
    etapa: "Campeã",
    vitorias: 3,
    pontos: 45,
    total: 8,
  };

  it("abre a prévia, gera o story com o modelo da dupla e devolve o foco ao botão", async () => {
    const origem = document.createElement("button");
    document.body.append(origem);
    const previa = abrirStoryDaDupla(dados, origem);
    expect(document.querySelector(".story-previa")).not.toBeNull();
    await esperar();
    expect(gerarStoryBlob).toHaveBeenCalledTimes(1);
    const modelo = (gerarStoryBlob as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(modelo).toMatchObject({ titulo: "CAMPEÃ", atletaA: "Ana", atletaB: "Bia", categoria: "Open", tema: "ouro" });
    expect(document.querySelector<HTMLImageElement>(".story-previa__img")!.alt).toContain("Ana & Bia");
    // o caminho de sucesso: a imagem aparece (não ficou na mensagem de erro)
    expect(document.querySelector<HTMLElement>(".story-previa__imagem")!.hidden).toBe(false);
    expect(document.querySelector(".story-previa__status")!.textContent).toBe("");
    previa.fechar();
    expect(document.activeElement).toBe(origem);
  });
});
