// Modelo do story do Instagram (issue #72): textos, tema, nome do arquivo e
// quebra de linha. Funções puras.
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  ajustarFonte,
  detalheDoEvento,
  montarStory,
  nomeArquivoStory,
  quebrarTexto,
  temaDaPosicao,
  textoDeCompartilhamento,
  textoDeTotal,
  tituloDaPosicao,
  type DadosStory,
} from "../src/domain/ranking/story";

const dados = (over: Partial<DadosStory> = {}): DadosStory => ({
  evento: "Copa Verão de Futevôlei",
  categoria: "Amador B+C",
  detalhe: "Ibitinga, SP · 13 a 15 de novembro de 2026",
  atletaA: "Ana Lima",
  atletaB: "Bia Souza",
  posicao: 1,
  etapa: "Campeã",
  vitorias: 4,
  pontos: 62,
  total: 12,
  ...over,
});

describe("tema e títulos", () => {
  it("ouro, prata e bronze no pódio; padrão do 4º em diante", () => {
    expect([1, 2, 3, 4, 9].map(temaDaPosicao)).toEqual(["ouro", "prata", "bronze", "padrao", "padrao"]);
  });
  it("títulos", () => {
    expect(tituloDaPosicao(1)).toBe("CAMPEÃ");
    expect(tituloDaPosicao(2)).toBe("VICE-CAMPEÃ");
    expect(tituloDaPosicao(3)).toBe("3º LUGAR");
    expect(tituloDaPosicao(7)).toBe("7º LUGAR");
  });
  it("total no singular e no plural", () => {
    expect(textoDeTotal(1)).toBe("de 1 dupla");
    expect(textoDeTotal(12)).toBe("de 12 duplas");
  });
});

describe("montarStory", () => {
  it("campeã: título, medalha 1º e estatísticas", () => {
    const m = montarStory(dados());
    expect(m).toMatchObject({
      tema: "ouro",
      posicaoTexto: "1º",
      deTotal: "de 12 duplas",
      titulo: "CAMPEÃ",
      etapa: null,
      atletaA: "Ana Lima",
      atletaB: "Bia Souza",
      evento: "Copa Verão de Futevôlei",
      categoria: "Amador B+C",
    });
    expect(m.estatisticas).toEqual([
      { rotulo: "Vitórias", valor: "4" },
      { rotulo: "Pontos", valor: "62" },
    ]);
    expect(m.descricao).toContain("Ana Lima & Bia Souza");
    expect(m.descricao).toContain("1º lugar");
    expect(m.descricao).toContain("Amador B+C");
  });

  it("3º colocado ainda é pódio e não mostra a etapa", () => {
    const m = montarStory(dados({ posicao: 3, etapa: "Terceira colocada" }));
    expect(m.tema).toBe("bronze");
    expect(m.etapa).toBeNull();
  });

  it("do 4º em diante mostra onde a dupla parou", () => {
    const m = montarStory(dados({ posicao: 5, etapa: "Eliminada nas quartas de final" }));
    expect(m).toMatchObject({ tema: "padrao", titulo: "5º LUGAR", etapa: "Eliminada nas quartas de final" });
  });

  it("uma vitória no singular; espaços sobrando e detalhe vazio são tratados", () => {
    const m = montarStory(dados({ vitorias: 1, atletaA: "  Ana   Lima ", detalhe: "   " }));
    expect(m.estatisticas[0]).toEqual({ rotulo: "Vitória", valor: "1" });
    expect(m.atletaA).toBe("Ana Lima");
    expect(m.detalhe).toBeNull();
  });

  it("posição inválida cai em 1º em vez de gerar '0º'", () => {
    expect(montarStory(dados({ posicao: 0 })).posicaoTexto).toBe("1º");
  });
});

describe("legenda e arquivo", () => {
  it("legenda por posição", () => {
    expect(textoDeCompartilhamento(dados())).toBe(
      "🥇 Ana Lima & Bia Souza, campeãs em Amador B+C no Copa Verão de Futevôlei! #futevolei",
    );
    expect(textoDeCompartilhamento(dados({ posicao: 2 }))).toContain("🥈 Ana Lima & Bia Souza, vice-campeãs");
    expect(textoDeCompartilhamento(dados({ posicao: 3 }))).toContain("🥉 Ana Lima & Bia Souza: 3º lugar");
    expect(textoDeCompartilhamento(dados({ posicao: 6 }))).toContain("🏐 Ana Lima & Bia Souza: 6º lugar");
  });

  it("nome do arquivo: sem acento, minúsculo e curto", () => {
    expect(nomeArquivoStory(dados({ categoria: "Amador B+C", atletaA: "José Nunes", atletaB: "Ângela" }))).toBe(
      "ranking-1o-amador-b-c-jose-nunes-angela.png",
    );
    const longo = nomeArquivoStory(
      dados({ categoria: "x".repeat(200), atletaA: "y".repeat(200), atletaB: "z".repeat(200) }),
    );
    expect(longo.length).toBeLessThan(120);
    expect(longo.endsWith(".png")).toBe(true);
    expect(longo).toMatch(/^[a-z0-9.-]+$/);
  });

  it("detalhe do evento junta só o que existe", () => {
    expect(detalheDoEvento("Ibitinga, SP", "15 de dezembro de 2026")).toBe("Ibitinga, SP · 15 de dezembro de 2026");
    expect(detalheDoEvento("", "15 de dezembro de 2026")).toBe("15 de dezembro de 2026");
    expect(detalheDoEvento(undefined, undefined)).toBe("");
  });
});

/** Mede 10 px por caractere: previsível. */
const medir = (t: string): number => t.length * 10;

describe("quebrarTexto", () => {
  it("quebra nos espaços, respeitando a largura", () => {
    // 10 px por caractere, linha de 130 px = 13 caracteres
    expect(quebrarTexto(medir, "Copa Verão de Futevôlei", 130, 3)).toEqual(["Copa Verão de", "Futevôlei"]);
    expect(quebrarTexto(medir, "Copa Verão de Futevôlei", 100, 4)).toEqual(["Copa Verão", "de", "Futevôlei"]);
  });
  it("junta palavras que cabem", () => {
    expect(quebrarTexto(medir, "a b c", 100, 2)).toEqual(["a b c"]);
  });
  it("palavra maior que a linha é partida", () => {
    // linha de 8 caracteres
    expect(quebrarTexto(medir, "Supercalifragilistico", 80, 3)).toEqual(["Supercal", "ifragili", "stico"]);
  });
  it("além do limite de linhas, corta a última com reticências", () => {
    const l = quebrarTexto(medir, "um dois tres quatro cinco seis", 70, 2);
    expect(l).toHaveLength(2);
    expect(l[1].endsWith("…")).toBe(true);
    expect(l.every((x) => medir(x) <= 70)).toBe(true);
  });
  it("texto vazio ou limite zero", () => {
    expect(quebrarTexto(medir, "   ", 100, 2)).toEqual([]);
    expect(quebrarTexto(medir, "abc", 100, 0)).toEqual([]);
  });
  it("propriedade: toda linha cabe e o limite de linhas vale", () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 0, maxLength: 120 }),
        fc.integer({ min: 20, max: 300 }),
        fc.integer({ min: 1, max: 4 }),
        (texto, largura, max) => {
          const linhas = quebrarTexto(medir, texto, largura, max);
          expect(linhas.length).toBeLessThanOrEqual(max);
          for (const l of linhas) expect(medir(l)).toBeLessThanOrEqual(Math.max(largura, 20));
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe("ajustarFonte", () => {
  const medirCom = (px: number, t: string): number => t.length * px * 0.5;

  it("usa o maior tamanho que cabe", () => {
    expect(ajustarFonte(medirCom, "Ana", 900, 1, 76, 40)).toEqual({ px: 76, linhas: ["Ana"] });
  });
  it("encolhe até caber em uma linha", () => {
    const r = ajustarFonte(medirCom, "A".repeat(30), 900, 1, 76, 40);
    expect(r.px).toBeLessThan(76);
    expect(r.px).toBeGreaterThanOrEqual(40);
    expect(r.linhas).toHaveLength(1);
    expect(medirCom(r.px, r.linhas[0])).toBeLessThanOrEqual(900);
  });
  it("não encolhe abaixo do mínimo: corta com reticências", () => {
    const r = ajustarFonte(medirCom, "A".repeat(200), 900, 1, 76, 40);
    expect(r.px).toBe(40);
    expect(r.linhas).toHaveLength(1);
    expect(r.linhas[0].endsWith("…")).toBe(true);
  });
  it("com duas linhas, prefere quebrar a encolher demais", () => {
    const um = ajustarFonte(medirCom, "Copa Verão de Futevôlei Pingo Open", 900, 1, 60, 38);
    const dois = ajustarFonte(medirCom, "Copa Verão de Futevôlei Pingo Open", 900, 2, 60, 38);
    expect(dois.px).toBeGreaterThanOrEqual(um.px);
  });
});
