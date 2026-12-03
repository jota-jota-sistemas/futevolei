// src/domain/ranking/story.ts
//
// Compartilhar a posição de uma dupla no Instagram (issue #72): tudo o que o
// "story" precisa decidir ANTES de desenhar. Funções PURAS, sem DOM nem canvas;
// o desenho vive em `components/ranking/storyCanvas.ts`.
//
// O story é uma imagem 1080 x 1920 (9:16). O que importa fica entre y = 250 e
// y = 1670: o topo e o rodapé são cobertos pela interface do Instagram.

/** Dados de entrada: o que a tela sabe da linha do ranking e do evento. */
export interface DadosStory {
  evento: string;
  categoria: string;
  /** Linha de apoio já formatada (local e data), ex.: "Ibitinga/SP · 15 de dezembro de 2026". */
  detalhe?: string;
  atletaA: string;
  atletaB: string;
  /** Posição final (1 = campeã). Empates dividem a posição. */
  posicao: number;
  /** Onde a dupla parou, em texto (do ranking). */
  etapa: string;
  vitorias: number;
  pontos: number;
  /** Quantas duplas há no ranking. */
  total: number;
}

export type TemaStory = "ouro" | "prata" | "bronze" | "padrao";

/** O que o desenho usa: textos prontos, sem decisões. */
export interface ModeloStory {
  tema: TemaStory;
  /** "1º", "2º"... dentro da medalha. */
  posicaoTexto: string;
  /** Linha pequena dentro da medalha: "de 12 duplas". */
  deTotal: string;
  /** Título grande: "CAMPEÃ", "VICE-CAMPEÃ", "3º LUGAR"... */
  titulo: string;
  /** Só para quem ficou do 4º em diante e saiu em alguma fase (ex.: "Eliminada nas quartas de final"). */
  etapa: string | null;
  atletaA: string;
  atletaB: string;
  evento: string;
  categoria: string;
  detalhe: string | null;
  estatisticas: Array<{ rotulo: string; valor: string }>;
  /** Descrição da imagem, para o texto alternativo. */
  descricao: string;
}

const limpa = (s: string): string => s.replace(/\s+/g, " ").trim();

export function temaDaPosicao(posicao: number): TemaStory {
  if (posicao === 1) return "ouro";
  if (posicao === 2) return "prata";
  if (posicao === 3) return "bronze";
  return "padrao";
}

/** "CAMPEÃ", "VICE-CAMPEÃ", "3º LUGAR", "7º LUGAR". */
export function tituloDaPosicao(posicao: number): string {
  if (posicao === 1) return "CAMPEÃ";
  if (posicao === 2) return "VICE-CAMPEÃ";
  return `${posicao}º LUGAR`;
}

/** "de 1 dupla" / "de 12 duplas". */
export function textoDeTotal(total: number): string {
  return `de ${total} ${total === 1 ? "dupla" : "duplas"}`;
}

export function montarStory(dados: DadosStory): ModeloStory {
  const atletaA = limpa(dados.atletaA);
  const atletaB = limpa(dados.atletaB);
  const posicao = Math.max(1, Math.floor(dados.posicao));
  const evento = limpa(dados.evento);
  const categoria = limpa(dados.categoria);
  const detalhe = dados.detalhe ? limpa(dados.detalhe) : "";
  const titulo = tituloDaPosicao(posicao);
  // Campeã e vice já dizem tudo no título; quem ficou mais atrás mostra onde parou.
  const etapa = posicao > 3 && limpa(dados.etapa) ? limpa(dados.etapa) : null;
  return {
    tema: temaDaPosicao(posicao),
    posicaoTexto: `${posicao}º`,
    deTotal: textoDeTotal(dados.total),
    titulo,
    etapa,
    atletaA,
    atletaB,
    evento,
    categoria,
    detalhe: detalhe || null,
    estatisticas: [
      { rotulo: dados.vitorias === 1 ? "Vitória" : "Vitórias", valor: String(dados.vitorias) },
      { rotulo: "Pontos", valor: String(dados.pontos) },
    ],
    descricao:
      `Imagem para story: ${atletaA} & ${atletaB}, ${posicao}º lugar ` +
      `${textoDeTotal(dados.total)} na categoria ${categoria} de ${evento}.`,
  };
}

/** "Local · período": junta só o que existe. */
export function detalheDoEvento(local: string | undefined, periodo: string | undefined): string {
  return [local, periodo]
    .map((p) => limpa(p ?? ""))
    .filter(Boolean)
    .join(" · ");
}

/** Texto sugerido para a legenda ao compartilhar. */
export function textoDeCompartilhamento(dados: DadosStory): string {
  const posicao = Math.max(1, Math.floor(dados.posicao));
  const medalha = posicao === 1 ? "🥇" : posicao === 2 ? "🥈" : posicao === 3 ? "🥉" : "🏐";
  const como =
    posicao === 1
      ? "campeãs"
      : posicao === 2
        ? "vice-campeãs"
        : `${posicao}º lugar`;
  const dupla = `${limpa(dados.atletaA)} & ${limpa(dados.atletaB)}`;
  const frase =
    posicao <= 2
      ? `${medalha} ${dupla}, ${como} em ${limpa(dados.categoria)} no ${limpa(dados.evento)}!`
      : `${medalha} ${dupla}: ${como} em ${limpa(dados.categoria)} no ${limpa(dados.evento)}!`;
  return `${frase} #futevolei`;
}

/** "ranking-1o-open-ana-bia.png": sem acento, minúsculo, curto. */
export function nomeArquivoStory(dados: Pick<DadosStory, "posicao" | "categoria" | "atletaA" | "atletaB">): string {
  const slug = (s: string): string =>
    s
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const partes = [
    "ranking",
    `${Math.max(1, Math.floor(dados.posicao))}o`,
    slug(dados.categoria).slice(0, 30),
    slug(dados.atletaA).slice(0, 20),
    slug(dados.atletaB).slice(0, 20),
  ].filter(Boolean);
  return `${partes.join("-")}.png`;
}

// ---------------------------------------------------------------------------
// Texto em linhas (o canvas não quebra linha sozinho)
// ---------------------------------------------------------------------------

/** Mede a largura (px) de um texto. No canvas: `ctx.measureText(t).width`. */
export type Medir = (texto: string) => number;

/** Corta `texto` com reticências até caber em `largura`. */
function cortarComReticencias(medir: Medir, texto: string, largura: number): string {
  if (medir(texto) <= largura) return texto;
  let t = texto;
  while (t.length > 1 && medir(`${t}…`) > largura) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/**
 * Quebra `texto` em até `maxLinhas` linhas que cabem em `largura`. Palavras
 * maiores que a linha são partidas; o que sobrar além do limite vira "…".
 */
export function quebrarTexto(medir: Medir, texto: string, largura: number, maxLinhas: number): string[] {
  const palavras = limpa(texto).split(" ").filter(Boolean);
  if (palavras.length === 0 || maxLinhas < 1) return [];

  // Parte palavras que sozinhas não cabem.
  const pedacos: string[] = [];
  for (const p of palavras) {
    if (medir(p) <= largura) {
      pedacos.push(p);
      continue;
    }
    let resto = p;
    while (resto.length > 0) {
      let n = resto.length;
      while (n > 1 && medir(resto.slice(0, n)) > largura) n--;
      pedacos.push(resto.slice(0, n));
      resto = resto.slice(n);
    }
  }

  const linhas: string[] = [];
  let atual = "";
  for (const p of pedacos) {
    const tentativa = atual ? `${atual} ${p}` : p;
    if (!atual || medir(tentativa) <= largura) {
      atual = tentativa;
    } else {
      linhas.push(atual);
      atual = p;
    }
  }
  if (atual) linhas.push(atual);

  if (linhas.length <= maxLinhas) return linhas;
  const visiveis = linhas.slice(0, maxLinhas);
  // O que passou do limite entra na última linha visível e é cortado com "…".
  const ultima = [visiveis[maxLinhas - 1], ...linhas.slice(maxLinhas)].join(" ");
  visiveis[maxLinhas - 1] = cortarComReticencias(medir, ultima, largura);
  return visiveis;
}

/**
 * Maior tamanho de fonte (de `maxPx` a `minPx`, de `passo` em `passo`) em que o
 * texto cabe em `maxLinhas` linhas sem reticências. Se nem o menor cabe, usa o
 * menor e deixa `quebrarTexto` cortar. `medirComFonte(px, texto)` mede com a
 * fonte nesse tamanho.
 */
export function ajustarFonte(
  medirComFonte: (px: number, texto: string) => number,
  texto: string,
  largura: number,
  maxLinhas: number,
  maxPx: number,
  minPx: number,
  passo = 4,
): { px: number; linhas: string[] } {
  const original = limpa(texto);
  for (let px = maxPx; px >= minPx; px -= passo) {
    const linhas = quebrarTexto((t) => medirComFonte(px, t), original, largura, maxLinhas);
    const cabe = linhas.join(" ") === original; // nada foi cortado nem partido com reticências
    if (cabe) return { px, linhas };
  }
  return {
    px: minPx,
    linhas: quebrarTexto((t) => medirComFonte(minPx, t), original, largura, maxLinhas),
  };
}
