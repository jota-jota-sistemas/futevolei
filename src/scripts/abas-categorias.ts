// src/scripts/abas-categorias.ts
//
// Abas de categoria da página "Acompanhar partidas": com 2+ categorias, mostra só o
// painel da categoria escolhida (a página não vira uma rolagem enorme).
//
// Contrato de DOM, dentro de `raiz`:
//   [data-abas]            contêiner das abas (ausente quando há 1 categoria: nada a fazer)
//   [data-aba]             botão de cada aba, com `data-categoria-alvo="<nome>"`
//   [data-categoria]       painel de cada categoria (mesma ordem das abas)
//
// A escolha vem de `?categoria=<nome>` (link compartilhável) e é gravada de volta na
// URL sem criar histórico. Nome desconhecido na URL cai na primeira categoria.
// Teclado (padrão WAI-ARIA de abas): setas, Home e End.

export interface DepsAbas {
  raiz?: ParentNode;
  /** Endereço atual (injetável em testes). */
  urlAtual?: () => URL;
  /** Troca o endereço sem criar histórico (injetável em testes). */
  substituirUrl?: (url: URL) => void;
}

/** Devolve a função que seleciona uma aba pelo índice; `null` se não há abas. */
export function iniciarAbasCategorias(deps: DepsAbas = {}): ((indice: number) => void) | null {
  const raiz = deps.raiz ?? document;
  const urlAtual = deps.urlAtual ?? (() => new URL(window.location.href));
  const substituirUrl =
    deps.substituirUrl ?? ((url: URL) => window.history.replaceState(null, "", url));

  const lista = raiz.querySelector<HTMLElement>("[data-abas]");
  if (!lista) return null;
  const abas = Array.from(lista.querySelectorAll<HTMLButtonElement>("[data-aba]"));
  const paineis = Array.from(raiz.querySelectorAll<HTMLElement>("[data-categoria]"));
  if (abas.length === 0) return null;

  const selecionar = (indice: number, foco = false): void => {
    abas.forEach((aba, i) => {
      const ativa = i === indice;
      aba.setAttribute("aria-selected", String(ativa));
      aba.tabIndex = ativa ? 0 : -1;
      if (ativa && foco) aba.focus();
    });
    paineis.forEach((painel, i) => {
      painel.hidden = i !== indice;
    });
  };
  const gravarNaUrl = (indice: number): void => {
    const url = urlAtual();
    url.searchParams.set("categoria", abas[indice].dataset.categoriaAlvo ?? "");
    substituirUrl(url);
  };

  const pedida = urlAtual().searchParams.get("categoria");
  const inicial = abas.findIndex((a) => a.dataset.categoriaAlvo === pedida);
  selecionar(inicial >= 0 ? inicial : 0);

  abas.forEach((aba, i) => {
    aba.addEventListener("click", () => {
      selecionar(i);
      gravarNaUrl(i);
    });
    aba.addEventListener("keydown", (e) => {
      let destino: number;
      if (e.key === "ArrowRight") destino = (i + 1) % abas.length;
      else if (e.key === "ArrowLeft") destino = (i - 1 + abas.length) % abas.length;
      else if (e.key === "Home") destino = 0;
      else if (e.key === "End") destino = abas.length - 1;
      else return;
      e.preventDefault();
      selecionar(destino, true);
      gravarNaUrl(destino);
    });
  });
  return (indice) => selecionar(indice);
}
