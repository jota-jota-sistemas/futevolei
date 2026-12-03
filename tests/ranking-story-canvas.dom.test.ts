// @vitest-environment happy-dom
//
// Desenho do story (issue #72) com um contexto de canvas falso que registra as
// chamadas: confere o que é escrito e onde, sem depender de um canvas real.
import { describe, it, expect } from "vitest";
import { montarStory, type DadosStory } from "../src/domain/ranking/story";
import {
  ALTURA_STORY,
  LARGURA_STORY,
  desenharStory,
  gerarStoryBlob,
  carregarLogoStory,
} from "../src/components/ranking/storyCanvas";

interface Texto {
  texto: string;
  x: number;
  y: number;
  fonte: string;
  alinhamento: string;
}

/** Contexto falso: guarda os textos e mede 0,55 × tamanho da fonte por caractere. */
function ctxFalso() {
  const textos: Texto[] = [];
  const chamadas: string[] = [];
  const estado: Record<string, unknown> = { font: "", textAlign: "", fillStyle: "" };
  const gradiente = { addColorStop: () => {} };
  const ctx = new Proxy(estado, {
    get(alvo, prop: string) {
      if (prop in alvo) return alvo[prop];
      if (prop === "measureText") {
        return (t: string) => {
          const px = Number(/(\d+(?:\.\d+)?)px/.exec(String(alvo.font))?.[1] ?? 16);
          return { width: t.length * px * 0.55 };
        };
      }
      if (prop === "fillText") {
        return (t: string, x: number, y: number) => {
          textos.push({ texto: t, x, y, fonte: String(alvo.font), alinhamento: String(alvo.textAlign) });
        };
      }
      if (prop === "createLinearGradient") return () => gradiente;
      return (..._args: unknown[]) => {
        chamadas.push(prop);
      };
    },
    set(alvo, prop: string, valor) {
      alvo[prop] = valor;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, textos, chamadas };
}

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

const px = (t: Texto): number => Number(/(\d+(?:\.\d+)?)px/.exec(t.fonte)?.[1]);
const largura = (t: Texto): number => t.texto.length * px(t) * 0.55;

describe("desenharStory", () => {
  it("escreve tudo que o story precisa", () => {
    const { ctx, textos } = ctxFalso();
    desenharStory(ctx, montarStory(dados()), null);
    const escritos = textos.map((t) => t.texto);
    expect(escritos).toContain("Copa Verão de Futevôlei");
    expect(escritos).toContain("AMADOR B+C");
    expect(escritos).toContain("Ibitinga, SP · 13 a 15 de novembro de 2026");
    expect(escritos).toContain("1º");
    expect(escritos).toContain("de 12 duplas");
    expect(escritos).toContain("CAMPEÃ");
    expect(escritos).toContain("Ana Lima");
    expect(escritos).toContain("&");
    expect(escritos).toContain("Bia Souza");
    expect(escritos).toContain("Vitórias  4");
    expect(escritos).toContain("Pontos  62");
    expect(escritos).toContain("#futevolei");
  });

  it("sem logo escreve o nome da marca; com logo desenha a imagem", () => {
    const sem = ctxFalso();
    desenharStory(sem.ctx, montarStory(dados()), null);
    expect(sem.textos.map((t) => t.texto)).toContain("PINGO FTV");
    expect(sem.chamadas).not.toContain("drawImage");

    const com = ctxFalso();
    desenharStory(com.ctx, montarStory(dados()), { imagem: {} as CanvasImageSource, largura: 1388, altura: 413 });
    expect(com.chamadas).toContain("drawImage");
    expect(com.textos.map((t) => t.texto)).not.toContain("PINGO FTV");
  });

  it("todo texto é centralizado e cabe na largura do story", () => {
    const { ctx, textos } = ctxFalso();
    desenharStory(
      ctx,
      montarStory(dados({ evento: "Campeonato Brasileiro Open Internacional de Futevôlei de Praia 2026", categoria: "Master 40+ Misto Intermediário Avançado" })),
      null,
    );
    for (const t of textos) {
      expect(t.alinhamento).toBe("center");
      // o texto inteiro fica dentro do story, com margem
      expect(t.x - largura(t) / 2, t.texto).toBeGreaterThanOrEqual(50);
      expect(t.x + largura(t) / 2, t.texto).toBeLessThanOrEqual(LARGURA_STORY - 50);
    }
    // o bloco principal (evento, título e nomes) está no centro
    for (const alvo of ["CAMPEÃ", "Ana Lima", "Bia Souza"]) {
      expect(textos.find((t) => t.texto === alvo)!.x).toBe(LARGURA_STORY / 2);
    }
  });

  it("o conteúdo fica na zona segura do Instagram (y de 250 a 1670); só o rodapé sai", () => {
    for (const d of [dados(), dados({ posicao: 6, etapa: "Eliminada nas quartas de final" }), dados({ evento: "E".repeat(120) })]) {
      const { ctx, textos } = ctxFalso();
      desenharStory(ctx, montarStory(d), null);
      for (const t of textos) {
        if (t.texto === "#futevolei") continue;
        expect(t.y, t.texto).toBeGreaterThanOrEqual(250);
        expect(t.y, t.texto).toBeLessThanOrEqual(1670);
      }
    }
  });

  it("do 4º em diante mostra a etapa; do pódio não", () => {
    const a = ctxFalso();
    desenharStory(a.ctx, montarStory(dados({ posicao: 5, etapa: "Eliminada nas quartas de final" })), null);
    expect(a.textos.map((t) => t.texto)).toContain("Eliminada nas quartas de final");
    expect(a.textos.map((t) => t.texto)).toContain("5º LUGAR");
    const b = ctxFalso();
    desenharStory(b.ctx, montarStory(dados({ posicao: 2, etapa: "Vice-campeã" })), null);
    expect(b.textos.map((t) => t.texto)).not.toContain("Vice-campeã");
    expect(b.textos.map((t) => t.texto)).toContain("VICE-CAMPEÃ");
  });

  it("sem detalhe do evento não escreve a linha", () => {
    const { ctx, textos } = ctxFalso();
    desenharStory(ctx, montarStory(dados({ detalhe: "" })), null);
    expect(textos.some((t) => t.texto.includes("Ibitinga"))).toBe(false);
  });

  it("nomes enormes são encolhidos e cortados, nunca estouram", () => {
    const { ctx, textos } = ctxFalso();
    desenharStory(ctx, montarStory(dados({ atletaA: "A".repeat(300), atletaB: "B".repeat(300) })), null);
    const a = textos.find((t) => t.texto.startsWith("AAA"))!;
    expect(a.texto.endsWith("…")).toBe(true);
    expect(largura(a)).toBeLessThanOrEqual(900);
  });

  it("nomes com HTML são desenhados como texto, sem interpretação", () => {
    const { ctx, textos } = ctxFalso();
    desenharStory(ctx, montarStory(dados({ atletaA: "<img src=x onerror=alert(1)>" })), null);
    expect(textos.map((t) => t.texto)).toContain("<img src=x onerror=alert(1)>");
  });

  it("cada tema usa um gradiente de medalha próprio (ouro/prata/bronze/padrão desenham sem erro)", () => {
    for (const posicao of [1, 2, 3, 4]) {
      const { ctx, chamadas } = ctxFalso();
      expect(() => desenharStory(ctx, montarStory(dados({ posicao })), null)).not.toThrow();
      expect(chamadas).toContain("arc");
    }
  });
});

describe("gerarStoryBlob", () => {
  const modelo = montarStory(dados());

  function canvasFalso(opcoes: { ctx?: unknown; blob?: Blob | null } = {}) {
    const { ctx } = ctxFalso();
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ("ctx" in opcoes ? opcoes.ctx : ctx),
      toBlob: (cb: (b: Blob | null) => void, tipo?: string) => {
        expect(tipo).toBe("image/png");
        cb("blob" in opcoes ? (opcoes.blob ?? null) : new Blob(["png"], { type: "image/png" }));
      },
    };
    return canvas as unknown as HTMLCanvasElement;
  }

  it("monta o canvas 1080 x 1920 e devolve o PNG", async () => {
    const canvas = canvasFalso();
    const blob = await gerarStoryBlob(modelo, { criarCanvas: () => canvas });
    expect(canvas.width).toBe(LARGURA_STORY);
    expect(canvas.height).toBe(ALTURA_STORY);
    expect([LARGURA_STORY, ALTURA_STORY]).toEqual([1080, 1920]);
    expect(blob.type).toBe("image/png");
  });

  it("usa a logo carregada", async () => {
    let pediu = 0;
    await gerarStoryBlob(modelo, {
      criarCanvas: () => canvasFalso(),
      carregarLogo: async () => {
        pediu++;
        return null;
      },
    });
    expect(pediu).toBe(1);
  });

  it("rejeita sem canvas 2D e quando o navegador não gera o PNG", async () => {
    await expect(gerarStoryBlob(modelo, { criarCanvas: () => canvasFalso({ ctx: null }) })).rejects.toThrow(/Canvas/);
    await expect(gerarStoryBlob(modelo, { criarCanvas: () => canvasFalso({ blob: null }) })).rejects.toThrow(/gerar a imagem/);
  });
});

describe("carregarLogoStory", () => {
  it("sem resposta dentro do limite devolve null (o story usa o nome da marca)", async () => {
    expect(await carregarLogoStory("/nao-existe.png", 20)).toBeNull();
  });
});
