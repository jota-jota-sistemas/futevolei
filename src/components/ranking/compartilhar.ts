// src/components/ranking/compartilhar.ts
//
// Entrega da imagem do story (issue #72): Web Share com arquivo (no celular abre
// a folha de compartilhamento, onde o Instagram aparece com "Story") ou download
// (computador e navegadores sem Web Share). Mais o diálogo de prévia.
//
// O diálogo gera a imagem ANTES de oferecer o botão "Compartilhar": o navegador
// só aceita `navigator.share` logo depois de um toque, então a imagem já precisa
// estar pronta quando a pessoa toca.

/** O que usamos de `navigator` para compartilhar (injetável nos testes). */
export interface NavegadorCompartilhar {
  canShare?: (dados: ShareData) => boolean;
  share?: (dados: ShareData) => Promise<void>;
}

export type ResultadoCompartilhar = "compartilhado" | "cancelado" | "indisponivel";

export function podeCompartilharArquivo(
  arquivo: File,
  nav: NavegadorCompartilhar = typeof navigator === "undefined" ? {} : navigator,
): boolean {
  try {
    return typeof nav.share === "function" && typeof nav.canShare === "function" && nav.canShare({ files: [arquivo] });
  } catch {
    return false;
  }
}

/** Abre a folha de compartilhamento do aparelho com a imagem. */
export async function compartilharArquivo(
  arquivo: File,
  conteudo: { titulo: string; texto: string },
  nav: NavegadorCompartilhar = typeof navigator === "undefined" ? {} : navigator,
): Promise<ResultadoCompartilhar> {
  if (!podeCompartilharArquivo(arquivo, nav)) return "indisponivel";
  try {
    // Sem `url`: com arquivo, vários aparelhos recusam o conjunto.
    await (nav.share as (d: ShareData) => Promise<void>)({
      files: [arquivo],
      title: conteudo.titulo,
      text: conteudo.texto,
    });
    return "compartilhado";
  } catch (erro) {
    // Fechar a folha sem escolher nada não é erro.
    if ((erro as { name?: string } | null)?.name === "AbortError") return "cancelado";
    return "indisponivel";
  }
}

/** Baixa o arquivo (âncora temporária; libera a URL depois). */
export function baixarArquivo(
  blob: Blob,
  nome: string,
  doc: Document = document,
  urls: Pick<typeof URL, "createObjectURL" | "revokeObjectURL"> = URL,
): void {
  const url = urls.createObjectURL(blob);
  const a = doc.createElement("a");
  a.href = url;
  a.download = nome;
  a.rel = "noopener";
  a.style.display = "none";
  doc.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => urls.revokeObjectURL(url), 10_000);
}

// ---------------------------------------------------------------------------
// Diálogo de prévia
// ---------------------------------------------------------------------------

export interface OpcoesPrevia {
  titulo: string;
  /** Texto alternativo da imagem. */
  descricaoImagem: string;
  nomeArquivo: string;
  /** Legenda sugerida, enviada junto na folha de compartilhamento. */
  textoCompartilhar: string;
  gerar: () => Promise<Blob>;
  /** Quem abriu o diálogo: recebe o foco de volta ao fechar. */
  origem?: HTMLElement | null;
  nav?: NavegadorCompartilhar;
  doc?: Document;
  urls?: Pick<typeof URL, "createObjectURL" | "revokeObjectURL">;
}

export interface Previa {
  fechar(): void;
}

const FOCAVEIS = "button:not([disabled]):not([hidden]), [href], input, select, textarea, [tabindex]:not([tabindex='-1'])";

let contador = 0;

export function abrirPreviaStory(op: OpcoesPrevia): Previa {
  const doc = op.doc ?? document;
  const urls = op.urls ?? URL;
  const idTitulo = `story-previa-titulo-${++contador}`;
  let fechado = false;
  let urlImagem: string | null = null;
  let arquivo: File | null = null;
  let blob: Blob | null = null;
  const overflowAntes = doc.body.style.overflow;

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    classe: string,
    texto?: string,
  ): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    e.className = classe;
    if (texto !== undefined) e.textContent = texto;
    return e;
  };

  const raiz = el("div", "story-previa");
  raiz.setAttribute("role", "dialog");
  raiz.setAttribute("aria-modal", "true");
  raiz.setAttribute("aria-labelledby", idTitulo);

  const caixa = el("div", "story-previa__caixa");
  const topo = el("div", "story-previa__topo");
  const titulo = el("h2", "story-previa__titulo", op.titulo);
  titulo.id = idTitulo;
  const fecharBtn = el("button", "story-previa__fechar", "×");
  fecharBtn.type = "button";
  fecharBtn.setAttribute("aria-label", "Fechar");
  topo.append(titulo, fecharBtn);

  const status = el("p", "story-previa__status", "Gerando a imagem…");
  status.setAttribute("role", "status");

  const moldura = el("div", "story-previa__imagem");
  moldura.hidden = true;
  const img = doc.createElement("img");
  img.className = "story-previa__img";
  img.alt = op.descricaoImagem;
  moldura.append(img);

  const dica = el("p", "story-previa__dica");
  dica.hidden = true;

  const acoes = el("div", "story-previa__acoes");
  const compartilhar = el("button", "story-previa__botao story-previa__botao--primario", "Compartilhar");
  compartilhar.type = "button";
  compartilhar.hidden = true;
  const baixar = el("button", "story-previa__botao", "Baixar imagem");
  baixar.type = "button";
  baixar.hidden = true;
  acoes.append(compartilhar, baixar);

  caixa.append(topo, status, moldura, dica, acoes);
  raiz.append(caixa);

  const mensagem = (texto: string, alerta = false): void => {
    status.textContent = texto;
    status.setAttribute("role", alerta ? "alert" : "status");
  };

  function fechar(): void {
    if (fechado) return;
    fechado = true;
    doc.removeEventListener("keydown", aoTeclar, true);
    raiz.remove();
    doc.body.style.overflow = overflowAntes;
    if (urlImagem) urls.revokeObjectURL(urlImagem);
    urlImagem = null;
    op.origem?.focus?.();
  }

  function aoTeclar(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      fechar();
      return;
    }
    if (e.key !== "Tab") return;
    // Mantém o foco dentro do diálogo.
    const itens = Array.from(raiz.querySelectorAll<HTMLElement>(FOCAVEIS)).filter((i) => !i.hidden);
    if (itens.length === 0) return;
    const primeiro = itens[0];
    const ultimo = itens[itens.length - 1];
    const ativo = doc.activeElement;
    if (e.shiftKey && (ativo === primeiro || !raiz.contains(ativo))) {
      e.preventDefault();
      ultimo.focus();
    } else if (!e.shiftKey && (ativo === ultimo || !raiz.contains(ativo))) {
      e.preventDefault();
      primeiro.focus();
    }
  }

  fecharBtn.addEventListener("click", fechar);
  raiz.addEventListener("click", (e) => {
    if (e.target === raiz) fechar(); // toque fora da caixa
  });
  doc.addEventListener("keydown", aoTeclar, true);

  compartilhar.addEventListener("click", () => {
    if (!arquivo) return;
    compartilhar.disabled = true;
    void compartilharArquivo(
      arquivo,
      { titulo: op.titulo, texto: op.textoCompartilhar },
      op.nav ?? (typeof navigator === "undefined" ? {} : navigator),
    ).then((r) => {
      compartilhar.disabled = false;
      if (r === "compartilhado") mensagem("Pronto! No Instagram, escolha Story para publicar.");
      else if (r === "cancelado") mensagem("");
      else {
        mensagem(
          "Este aparelho não deixa compartilhar direto daqui. Baixe a imagem e publique pelo Instagram.",
          true,
        );
        compartilhar.hidden = true;
      }
    });
  });

  baixar.addEventListener("click", () => {
    if (!blob) return;
    baixarArquivo(blob, op.nomeArquivo, doc, urls);
    mensagem("Imagem baixada. Abra o Instagram, crie um story e escolha esta imagem na galeria.");
  });

  doc.body.append(raiz);
  doc.body.style.overflow = "hidden";
  fecharBtn.focus();

  void op
    .gerar()
    .then((b) => {
      if (fechado) return;
      blob = b;
      arquivo = new File([b], op.nomeArquivo, { type: "image/png" });
      urlImagem = urls.createObjectURL(b);
      img.src = urlImagem;
      moldura.hidden = false;
      baixar.hidden = false;
      const pode = podeCompartilharArquivo(arquivo, op.nav ?? (typeof navigator === "undefined" ? {} : navigator));
      compartilhar.hidden = !pode;
      dica.textContent = pode
        ? "Toque em Compartilhar e escolha Instagram › Story."
        : "Baixe a imagem e publique como story pelo aplicativo do Instagram.";
      dica.hidden = false;
      mensagem("");
      (pode ? compartilhar : baixar).focus();
    })
    .catch(() => {
      if (fechado) return;
      mensagem("Não foi possível gerar a imagem. Feche e tente de novo.", true);
    });

  return { fechar };
}
