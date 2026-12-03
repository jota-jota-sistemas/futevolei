// @vitest-environment happy-dom
//
// Entrega do story (issue #72): Web Share com arquivo, download e o diálogo de
// prévia (foco, Esc, limpeza). Navegador e URLs simulados.
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  abrirPreviaStory,
  baixarArquivo,
  compartilharArquivo,
  podeCompartilharArquivo,
  type NavegadorCompartilhar,
} from "../src/components/ranking/compartilhar";

const arquivo = () => new File(["png"], "ranking.png", { type: "image/png" });
const esperar = () => new Promise((r) => setTimeout(r, 0));
const q = <T extends Element>(sel: string) => document.querySelector(sel) as T;
const botao = (texto: string) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>(".story-previa button")).find((b) => b.textContent === texto)!;

function urlsFalsas() {
  const criadas: string[] = [];
  const revogadas: string[] = [];
  return {
    criadas,
    revogadas,
    createObjectURL: vi.fn(() => {
      const u = `blob:falso/${criadas.length + 1}`;
      criadas.push(u);
      return u;
    }),
    revokeObjectURL: vi.fn((u: string) => void revogadas.push(u)),
  };
}

beforeEach(() => {
  document.body.innerHTML = "";
  document.body.style.overflow = "";
});

describe("compartilharArquivo", () => {
  it("sem Web Share (ou sem suporte a arquivo): indisponível, sem chamar share", async () => {
    const share = vi.fn();
    expect(await compartilharArquivo(arquivo(), { titulo: "t", texto: "x" }, {})).toBe("indisponivel");
    const nav: NavegadorCompartilhar = { share, canShare: () => false };
    expect(podeCompartilharArquivo(arquivo(), nav)).toBe(false);
    expect(await compartilharArquivo(arquivo(), { titulo: "t", texto: "x" }, nav)).toBe("indisponivel");
    expect(share).not.toHaveBeenCalled();
  });

  it("com suporte: compartilha o arquivo, o título e a legenda", async () => {
    const share = vi.fn(async () => {});
    const nav: NavegadorCompartilhar = { share, canShare: (d) => !!d.files?.length };
    const f = arquivo();
    expect(await compartilharArquivo(f, { titulo: "Ranking", texto: "🥇 Ana & Bia" }, nav)).toBe("compartilhado");
    expect(share).toHaveBeenCalledWith({ files: [f], title: "Ranking", text: "🥇 Ana & Bia" });
  });

  it("fechar a folha sem escolher é 'cancelado', não erro", async () => {
    const nav: NavegadorCompartilhar = {
      canShare: () => true,
      share: async () => {
        throw Object.assign(new Error("x"), { name: "AbortError" });
      },
    };
    expect(await compartilharArquivo(arquivo(), { titulo: "t", texto: "x" }, nav)).toBe("cancelado");
  });

  it("outro erro do navegador cai em 'indisponível' (a pessoa pode baixar)", async () => {
    const nav: NavegadorCompartilhar = {
      canShare: () => true,
      share: async () => {
        throw Object.assign(new Error("x"), { name: "NotAllowedError" });
      },
    };
    expect(await compartilharArquivo(arquivo(), { titulo: "t", texto: "x" }, nav)).toBe("indisponivel");
  });

  it("canShare que lança não derruba", () => {
    const nav: NavegadorCompartilhar = {
      share: async () => {},
      canShare: () => {
        throw new Error("boom");
      },
    };
    expect(podeCompartilharArquivo(arquivo(), nav)).toBe(false);
  });
});

describe("baixarArquivo", () => {
  it("clica numa âncora com o nome do arquivo e libera a URL depois", () => {
    vi.useFakeTimers();
    const urls = urlsFalsas();
    let clicada: HTMLAnchorElement | null = null;
    const original = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      clicada = this;
    };
    try {
      baixarArquivo(new Blob(["x"]), "ranking-1o.png", document, urls);
      expect(clicada).not.toBeNull();
      expect((clicada as unknown as HTMLAnchorElement).download).toBe("ranking-1o.png");
      expect((clicada as unknown as HTMLAnchorElement).href).toContain("blob:falso/1");
      expect(document.querySelector("a[download]")).toBeNull(); // não deixa lixo na página
      expect(urls.revokeObjectURL).not.toHaveBeenCalled();
      vi.advanceTimersByTime(10_000);
      expect(urls.revokeObjectURL).toHaveBeenCalledWith("blob:falso/1");
    } finally {
      HTMLAnchorElement.prototype.click = original;
      vi.useRealTimers();
    }
  });
});

describe("abrirPreviaStory", () => {
  const base = () => ({
    titulo: "Compartilhar no Instagram",
    descricaoImagem: "Story: Ana & Bia, 1º lugar",
    nomeArquivo: "ranking-1o-open.png",
    textoCompartilhar: "🥇 Ana & Bia",
    gerar: async () => new Blob(["png"], { type: "image/png" }),
  });
  const comShare = (share = vi.fn(async () => {})): NavegadorCompartilhar => ({ share, canShare: () => true });

  it("abre um diálogo acessível, com a imagem sendo gerada", async () => {
    let liberar!: (b: Blob) => void;
    abrirPreviaStory({ ...base(), gerar: () => new Promise((r) => (liberar = r)), nav: comShare(), urls: urlsFalsas() });
    const d = q<HTMLElement>(".story-previa");
    expect(d.getAttribute("role")).toBe("dialog");
    expect(d.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById(d.getAttribute("aria-labelledby")!)!.textContent).toBe("Compartilhar no Instagram");
    expect(q(".story-previa__status").textContent).toBe("Gerando a imagem…");
    expect(q<HTMLElement>(".story-previa__imagem").hidden).toBe(true);
    expect(document.body.style.overflow).toBe("hidden");
    expect(document.activeElement).toBe(q(".story-previa__fechar"));
    liberar(new Blob(["png"]));
    await esperar();
    expect(q<HTMLElement>(".story-previa__imagem").hidden).toBe(false);
  });

  it("pronta, mostra a imagem com texto alternativo e oferece compartilhar e baixar", async () => {
    const urls = urlsFalsas();
    abrirPreviaStory({ ...base(), nav: comShare(), urls });
    await esperar();
    const img = q<HTMLImageElement>(".story-previa__img");
    expect(img.alt).toBe("Story: Ana & Bia, 1º lugar");
    expect(img.src).toContain("blob:falso/1");
    expect(botao("Compartilhar").hidden).toBe(false);
    expect(botao("Baixar imagem").hidden).toBe(false);
    expect(q(".story-previa__dica").textContent).toContain("Instagram › Story");
    expect(q(".story-previa__status").textContent).toBe("");
    expect(document.activeElement).toBe(botao("Compartilhar"));
  });

  it("Compartilhar chama o navegador com o arquivo PNG e a legenda", async () => {
    const share = vi.fn(async () => {});
    abrirPreviaStory({ ...base(), nav: comShare(share), urls: urlsFalsas() });
    await esperar();
    botao("Compartilhar").click();
    await esperar();
    expect(share).toHaveBeenCalledTimes(1);
    const dados = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(dados.files).toHaveLength(1);
    expect(dados.files![0].name).toBe("ranking-1o-open.png");
    expect(dados.files![0].type).toBe("image/png");
    expect(dados.text).toBe("🥇 Ana & Bia");
    expect(q(".story-previa__status").textContent).toContain("escolha Story");
  });

  it("cancelar a folha de compartilhamento não mostra erro", async () => {
    const nav: NavegadorCompartilhar = {
      canShare: () => true,
      share: async () => {
        throw Object.assign(new Error("x"), { name: "AbortError" });
      },
    };
    abrirPreviaStory({ ...base(), nav, urls: urlsFalsas() });
    await esperar();
    botao("Compartilhar").click();
    await esperar();
    expect(q(".story-previa__status").textContent).toBe("");
    expect(botao("Compartilhar").hidden).toBe(false);
  });

  it("sem Web Share (computador): só baixar, com a dica certa", async () => {
    abrirPreviaStory({ ...base(), nav: {}, urls: urlsFalsas() });
    await esperar();
    expect(botao("Compartilhar").hidden).toBe(true);
    expect(botao("Baixar imagem").hidden).toBe(false);
    expect(q(".story-previa__dica").textContent).toContain("Baixe a imagem");
    expect(document.activeElement).toBe(botao("Baixar imagem"));
  });

  it("falha do navegador ao compartilhar: avisa, esconde o botão e deixa baixar", async () => {
    const nav: NavegadorCompartilhar = {
      canShare: () => true,
      share: async () => {
        throw Object.assign(new Error("x"), { name: "NotAllowedError" });
      },
    };
    abrirPreviaStory({ ...base(), nav, urls: urlsFalsas() });
    await esperar();
    botao("Compartilhar").click();
    await esperar();
    expect(q(".story-previa__status").getAttribute("role")).toBe("alert");
    expect(q(".story-previa__status").textContent).toContain("Baixe a imagem");
    expect(botao("Compartilhar").hidden).toBe(true);
    expect(botao("Baixar imagem").hidden).toBe(false);
  });

  it("Baixar imagem baixa o PNG e orienta a publicar no Instagram", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const urls = urlsFalsas();
    const original = HTMLAnchorElement.prototype.click;
    const baixados: string[] = [];
    HTMLAnchorElement.prototype.click = function () {
      baixados.push(this.download);
    };
    try {
      abrirPreviaStory({ ...base(), nav: {}, urls });
      await vi.advanceTimersByTimeAsync(1);
      botao("Baixar imagem").click();
      expect(baixados).toEqual(["ranking-1o-open.png"]);
      expect(q(".story-previa__status").textContent).toContain("Abra o Instagram");
    } finally {
      HTMLAnchorElement.prototype.click = original;
      vi.useRealTimers();
    }
  });

  it("falha ao gerar: mensagem de erro, sem botões de ação", async () => {
    abrirPreviaStory({
      ...base(),
      gerar: async () => {
        throw new Error("sem canvas");
      },
      nav: comShare(),
      urls: urlsFalsas(),
    });
    await esperar();
    expect(q(".story-previa__status").getAttribute("role")).toBe("alert");
    expect(q(".story-previa__status").textContent).toContain("Não foi possível gerar");
    expect(botao("Compartilhar").hidden).toBe(true);
    expect(botao("Baixar imagem").hidden).toBe(true);
  });

  it("fechar pelo ×, devolve o foco, destrava a rolagem e libera a imagem", async () => {
    const origem = document.createElement("button");
    document.body.append(origem);
    document.body.style.overflow = "auto";
    const urls = urlsFalsas();
    abrirPreviaStory({ ...base(), origem, nav: comShare(), urls });
    await esperar();
    q<HTMLButtonElement>(".story-previa__fechar").click();
    expect(document.querySelector(".story-previa")).toBeNull();
    expect(document.activeElement).toBe(origem);
    expect(document.body.style.overflow).toBe("auto");
    expect(urls.revogadas).toEqual(["blob:falso/1"]);
  });

  it("Esc fecha; toque no fundo fecha; toque dentro da caixa não", async () => {
    abrirPreviaStory({ ...base(), nav: comShare(), urls: urlsFalsas() });
    await esperar();
    q<HTMLElement>(".story-previa__caixa").click();
    expect(document.querySelector(".story-previa")).not.toBeNull();
    q<HTMLElement>(".story-previa").click();
    expect(document.querySelector(".story-previa")).toBeNull();

    const previa = abrirPreviaStory({ ...base(), nav: comShare(), urls: urlsFalsas() });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".story-previa")).toBeNull();
    previa.fechar(); // fechar de novo é inofensivo
  });

  it("fechar antes de a imagem ficar pronta não cria URL nem quebra", async () => {
    let liberar!: (b: Blob) => void;
    const urls = urlsFalsas();
    const previa = abrirPreviaStory({ ...base(), gerar: () => new Promise((r) => (liberar = r)), nav: comShare(), urls });
    previa.fechar();
    liberar(new Blob(["png"]));
    await esperar();
    expect(urls.createObjectURL).not.toHaveBeenCalled();
  });

  it("o Tab fica preso dentro do diálogo", async () => {
    abrirPreviaStory({ ...base(), nav: comShare(), urls: urlsFalsas() });
    await esperar();
    const ultimo = botao("Baixar imagem");
    ultimo.focus();
    const ev = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    document.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(q(".story-previa__fechar")); // volta ao primeiro
    const volta = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
    document.dispatchEvent(volta);
    expect(document.activeElement).toBe(ultimo);
  });

  it("os textos entram como texto (sem interpretar HTML)", async () => {
    abrirPreviaStory({
      ...base(),
      titulo: "<b>x</b>",
      descricaoImagem: "<img src=x onerror=alert(1)>",
      nav: comShare(),
      urls: urlsFalsas(),
    });
    await esperar();
    expect(q(".story-previa__titulo").textContent).toBe("<b>x</b>");
    expect(document.querySelector(".story-previa b")).toBeNull();
    expect(q<HTMLImageElement>(".story-previa__img").alt).toBe("<img src=x onerror=alert(1)>");
  });
});
