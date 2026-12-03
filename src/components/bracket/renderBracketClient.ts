// src/components/bracket/renderBracketClient.ts
//
// Renderização CLIENT-SIDE do chaveamento de UMA categoria.
//
// ## Por que este módulo existe
//
// O site é Astro `output: "static"` (ver astro.config.mjs). A página pública
// `campeonatos/[id].astro` é pré-renderada em build a partir de
// tabela `campeonatos` do Supabase (consultada no build). Os dados do chaveamento, porém, vivem no
// Supabase e NÃO estão disponíveis em build — eles precisam ser lidos no
// NAVEGADOR, em tempo de execução, via `Bracket_Store` (leitura, RLS).
//
// Os componentes `BracketView.astro`/`GroupTable.astro`/`EliminationTree.astro`/
// `MatchCard.astro` são renderizados em BUILD (Astro) e não dá para instanciá-
// los dinamicamente no browser. Então, seguindo a opção (a) da tarefa 17.1,
// este módulo é um helper TS PURO que recebe um `Bracket` + `duplasPorId` e
// monta o DOM EQUIVALENTE, reaproveitando as MESMAS regras e semântica
// (estados de slot, pendente/bye/a definir, grupos, upper/lower/grande final,
// destaque da campeã) e as MESMAS classes CSS daqueles componentes — o CSS
// correspondente é injetado uma vez na página pública (`[id].astro`).
//
// A classificação de grupo usa `classificarGrupo` de
// `../../domain/bracket/standings` — funções puras e determinísticas, idênticas
// às usadas por `GroupTable.astro`, garantindo a mesma saída em build e no
// cliente.
//
// Este módulo é PURO em relação a I/O: não busca nada da rede nem lê o relógio.
// Apenas transforma um `Bracket` já carregado em nós do DOM.

import type {
  Bracket,
  BracketSide,
  Match,
  Pair,
  Participant,
} from "../../domain/bracket/types";
import { rotuloDupla } from "../../domain/pairs/nome";
import { ehTerceiroLugar } from "../../domain/bracket/terceiro";
import { rankingFinal, type LinhaRanking } from "../../domain/bracket/ranking";
import { classificarGrupo } from "../../domain/bracket/standings";
import { numerarJogos } from "../../domain/bracket/ordenacao";
import {
  chaveSlot,
  origemDosSlots,
  rotuloOrigem,
  origemEfetiva,
  type OrigemSlot,
} from "../../domain/bracket/origem";

/** Mapa pairId -> Pair. */
type DuplasPorId = Record<string, Pair>;

/**
 * Opções de interação da renderização. São OPCIONAIS: a página pública chama
 * `renderBracketClient` sem elas (visualização inerte, somente leitura — R9.2),
 * enquanto a página de organização passa `aoAbrirPlacar` para habilitar, em
 * cada jogo, o botão que abre a tela de placar.
 *
 * IMPORTANTE (fronteira R9.1/R9.2): este módulo permanece PURO em relação a I/O.
 * Ele apenas chama o callback recebido ao abrir o placar; não conhece store,
 * Supabase nem qualquer operação de escrita. Quem valida e persiste é a página
 * de organização, dona do callback.
 */
export interface RenderOpcoes {
  /**
   * Quando fornecido, cada jogo PRONTO (ambas as duplas definidas, sem bye)
   * ganha um botão ("Marcar placar" / "Placar ao vivo" / "Editar placar") que
   * chama este callback com o id do jogo. A tela de placar, a validação e a
   * persistência são da página de organização.
   */
  aoAbrirPlacar?: (matchId: string) => void;
  /**
   * Quando fornecido (página pública), cada jogo PRONTO ganha o botão
   * "Acompanhar jogo", que chama este callback para abrir a tela cheia do jogo.
   */
  aoAbrirJogo?: (matchId: string) => void;
  /**
   * Quando fornecido, cada linha do ranking final ganha o botão "Compartilhar"
   * (story do Instagram). Recebe os dados da linha e o botão, que recebe o foco
   * de volta quando o diálogo fecha. O módulo segue sem I/O: quem gera a imagem
   * é a página.
   */
  aoCompartilhar?: (item: ItemRankingCompartilhar, origem: HTMLElement) => void;
}

/** Linha do ranking que a pessoa quer compartilhar. */
export interface ItemRankingCompartilhar {
  linha: LinhaRanking;
  atletaA: string;
  atletaB: string;
  /** Quantas duplas há no ranking. */
  total: number;
}

/**
 * Comparador de jogos pela ORDEM DE DISPUTA (número do jogo). Jogos numerados
 * vêm primeiro, em ordem crescente do número; jogos ainda sem número (null)
 * vão ao fim, mantendo uma ordem estável por (rodada, ordem, id).
 */
function compararPorOrdemDisputa(a: Match, b: Match): number {
  const na = a.ordemDisputa;
  const nb = b.ordemDisputa;
  if (na !== null && nb !== null) return na - nb;
  if (na !== null) return -1; // numerado antes de não-numerado
  if (nb !== null) return 1;
  if (a.rodada !== b.rodada) return a.rodada - b.rodada;
  if (a.ordem !== b.ordem) return a.ordem - b.ordem;
  return a.id.localeCompare(b.id);
}

// ---------------------------------------------------------------------------
// Utilitários de DOM
// ---------------------------------------------------------------------------

/**
 * Cria um elemento com classes, atributos e filhos. Espelha o uso declarativo
 * dos templates `.astro`, mas em DOM nativo. Textos são inseridos via
 * `textContent`/`createTextNode`, de modo que nomes de duplas vindos do banco
 * NUNCA são interpretados como HTML (sem risco de injeção).
 */
function el(
  tag: string,
  opcoes: {
    classes?: Array<string | false | null | undefined>;
    attrs?: Record<string, string>;
    texto?: string;
    filhos?: Node[];
  } = {},
): HTMLElement {
  const node = document.createElement(tag);
  const classes = (opcoes.classes ?? []).filter(
    (c): c is string => typeof c === "string" && c.length > 0,
  );
  if (classes.length > 0) node.className = classes.join(" ");
  if (opcoes.attrs) {
    for (const [k, v] of Object.entries(opcoes.attrs)) node.setAttribute(k, v);
  }
  if (opcoes.texto !== undefined) node.textContent = opcoes.texto;
  if (opcoes.filhos) {
    for (const filho of opcoes.filhos) node.appendChild(filho);
  }
  return node;
}

// ---------------------------------------------------------------------------
// MatchCard (equivalente a MatchCard.astro)
// ---------------------------------------------------------------------------

type SlotEstado = "bye" | "indefinido" | "definido";

interface SlotInfo {
  estado: SlotEstado;
  rotulo: string;
  pairId: string | null;
  vencedora: boolean;
}

function resolverSlot(
  p: Participant,
  match: Match,
  duplasPorId: DuplasPorId,
  origem?: OrigemSlot,
): SlotInfo {
  if (p.bye) {
    return { estado: "bye", rotulo: "BYE", pairId: null, vencedora: false };
  }
  if (p.pairId === null) {
    return {
      estado: "indefinido",
      // Vaga alimentada por outro jogo: diz de qual ("Vencedor do jogo 4").
      rotulo: origem ? rotuloOrigem(origem) : "A definir",
      pairId: null,
      vencedora: false,
    };
  }
  const dupla = duplasPorId[p.pairId];
  return {
    estado: "definido",
    // Fallback defensivo: se a dupla não estiver no mapa, mostra o id em vez de
    // quebrar a renderização. Não inventa dados.
    // Dupla que saiu por desistência/W.O. continua visível, marcada.
    rotulo: dupla ? rotuloDupla(dupla) + (dupla.woEm ? " (W.O.)" : "") : p.pairId,
    pairId: p.pairId,
    vencedora: match.vencedorId !== null && match.vencedorId === p.pairId,
  };
}

/** Origem a exibir numa vaga, pulando jogos de BYE (ocultos e sem número). */
function origemDoSlot(
  matchId: string,
  lado: "a" | "b",
  origens?: Map<string, OrigemSlot>,
): OrigemSlot | undefined {
  const bruta = origens?.get(chaveSlot(matchId, lado));
  if (!bruta || !origens) return bruta;
  return origemEfetiva(bruta, origens) ?? undefined;
}
function renderMatchCard(
  match: Match,
  duplasPorId: DuplasPorId,
  opcoes?: RenderOpcoes,
  origens?: Map<string, OrigemSlot>,
): HTMLElement {
  const slotA = resolverSlot(match.a, match, duplasPorId, origemDoSlot(match.id, "a", origens));
  const slotB = resolverSlot(match.b, match, duplasPorId, origemDoSlot(match.id, "b", origens));

  const ambasDefinidas = slotA.pairId !== null && slotB.pairId !== null;
  const temVencedor = match.vencedorId !== null;
  // Ao vivo: já tem placar mas ainda não foi encerrado (sem vencedor).
  const aoVivo = !temVencedor && ambasDefinidas && match.placarA !== null;
  const pendente = !temVencedor && ambasDefinidas && !aoVivo;

  // Editável apenas quando há callback E ambas as duplas estão definidas (jogo
  // pronto). Vale também para jogos já decididos: editar o placar corrige o
  // resultado (a cascata é tratada pela progressão).
  // Jogo decidido por W.O. não tem placar para editar.
  const editavel =
    typeof opcoes?.aoAbrirPlacar === "function" && ambasDefinidas && match.wo !== true;

  const ariaConfronto = (() => {
    const base = `Confronto: ${slotA.rotulo} contra ${slotB.rotulo}`;
    if (temVencedor) {
      const vencedora = slotA.vencedora ? slotA.rotulo : slotB.rotulo;
      const placar =
        match.placarA !== null && match.placarB !== null
          ? ` (${match.placarA} a ${match.placarB})`
          : "";
      const porWo = match.wo === true ? " por W.O." : "";
      return `${base}. Vencedora${porWo}: ${vencedora}${placar}`;
    }
    if (aoVivo) return `${base}. Ao vivo: ${match.placarA} a ${match.placarB}`;
    if (pendente) return `${base}. Resultado pendente`;
    return base;
  })();

  const slotLi = (slot: SlotInfo, lado: "a" | "b"): HTMLElement => {
    const filhos: Node[] = [
      el("span", { classes: ["match-card__dupla"], texto: slot.rotulo }),
    ];
    if (slot.vencedora) {
      filhos.push(
        el("span", {
          classes: ["match-card__marca"],
          attrs: { "aria-label": "vencedora", title: "vencedora" },
          texto: "✓",
        }),
      );
    }

    // Placar (ao vivo ou final), somente leitura no card.
    const placar = lado === "a" ? match.placarA : match.placarB;
    if (placar !== null) {
      filhos.push(
        el("span", {
          classes: ["match-card__placar"],
          attrs: { "aria-label": `Placar: ${placar}` },
          texto: String(placar),
        }),
      );
    }

    return el("li", {
      classes: [
        "match-card__slot",
        `match-card__slot--${slot.estado}`,
        slot.vencedora && "match-card__slot--vencedora",
      ],
      filhos,
    });
  };

  const filhos: Node[] = [];

  // Disputa de terceiro lugar: rótulo próprio, para não ser confundida com a final.
  if (ehTerceiroLugar(match)) {
    filhos.push(
      el("p", { classes: ["match-card__rotulo"], texto: "Disputa de 3º lugar" }),
    );
  }

  // Número do jogo (ordem de disputa), quando já atribuído. Fica no topo do
  // card, como "Jogo N", para facilitar a chamada dos participantes.
  if (match.ordemDisputa !== null) {
    filhos.push(
      el("p", {
        classes: ["match-card__numero"],
        texto: `Jogo ${match.ordemDisputa}`,
      }),
    );
  }

  // Confronto clicável: tocar no card (em qualquer dupla) abre a tela do jogo.
  const abreJogo =
    typeof opcoes?.aoAbrirJogo === "function" && ambasDefinidas;
  const slots = el("ul", {
    classes: ["match-card__slots", abreJogo && "match-card__slots--clicavel"],
    attrs: abreJogo
      ? {
          role: "button",
          tabindex: "0",
          "aria-label": `${aoVivo ? "Acompanhar ao vivo" : "Ver jogo"}: ${slotA.rotulo} contra ${slotB.rotulo}`,
        }
      : undefined,
    filhos: [slotLi(slotA, "a"), slotLi(slotB, "b")],
  });
  if (abreJogo) {
    const abrir = (): void => opcoes!.aoAbrirJogo!(match.id);
    slots.addEventListener("click", abrir);
    slots.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        abrir();
      }
    });
  }
  filhos.push(slots);

  if (editavel) {
    const rotulo = temVencedor
      ? "Editar placar"
      : aoVivo
        ? "Placar ao vivo"
        : "Marcar placar";
    const botao = el("button", {
      classes: ["match-card__salvar"],
      attrs: { type: "button" },
      texto: rotulo,
    });
    botao.addEventListener("click", () => opcoes!.aoAbrirPlacar!(match.id));
    filhos.push(botao);
  }


  if (match.wo === true && temVencedor) {
    filhos.push(
      el("p", {
        classes: ["match-card__estado", "match-card__estado--wo"],
        texto: "W.O.",
      }),
    );
  } else if (aoVivo) {
    filhos.push(
      el("p", {
        classes: ["match-card__estado", "match-card__estado--aovivo"],
        texto: "Ao vivo",
      }),
    );
  } else if (pendente) {
    filhos.push(
      el("p", {
        classes: ["match-card__estado", "match-card__estado--pendente"],
        texto: "Pendente",
      }),
    );
  }

  const ariaBase = ehTerceiroLugar(match) ? `Disputa de terceiro lugar. ${ariaConfronto}` : ariaConfronto;
  const ariaCompleta =
    match.ordemDisputa !== null
      ? `Jogo ${match.ordemDisputa}. ${ariaBase}`
      : ariaBase;

  return el("div", {
    classes: ["match-card"],
    attrs: { role: "group", "aria-label": ariaCompleta },
    filhos,
  });
}

// ---------------------------------------------------------------------------
// GroupTable (equivalente a GroupTable.astro)
// ---------------------------------------------------------------------------

function renderGroupTable(
  grupo: Bracket["grupos"][number],
  matches: Match[],
  duplasPorId: DuplasPorId,
  opcoes?: RenderOpcoes,
): HTMLElement {
  const nomeDupla = (pairId: string): string => {
    const d = duplasPorId[pairId];
    return d ? rotuloDupla(d) : pairId;
  };

  const porId = new Map<string, Match>();
  for (const m of matches) porId.set(m.id, m);
  const jogosDoGrupo: Match[] = [];
  for (const matchId of grupo.jogos) {
    const jogo = porId.get(matchId);
    if (jogo) jogosDoGrupo.push(jogo);
  }

  // Classificação PARCIAL: calculada com as partidas já decididas (R5.3).
  const classificacao = classificarGrupo(grupo, jogosDoGrupo);
  const grupoCompleto = jogosDoGrupo.every((j) => j.vencedorId !== null);
  const algumJogo = classificacao.some((s) => s.jogos > 0);

  interface Linha {
    pairId: string;
    nome: string;
    posicao: number | null;
    jogos: number;
    vitorias: number;
    pontos: number;
    saldo: number;
  }

  const porPair = new Map(classificacao.map((s) => [s.pairId, s]));
  // Antes do 1º jogo ninguém tem posição: mantém a ordem original do grupo e
  // mostra "—" no lugar do ranking.
  const ordemExibicao = algumJogo
    ? classificacao.map((s) => s.pairId)
    : [...grupo.duplas];

  const linhas: Linha[] = ordemExibicao.map((pairId) => {
    const st = porPair.get(pairId)!;
    return {
      pairId,
      nome: nomeDupla(pairId),
      posicao: algumJogo ? st.posicao : null,
      jogos: st.jogos,
      vitorias: st.vitorias,
      pontos: st.pontos,
      saldo: st.saldo,
    };
  });

  const formatarSaldo = (n: number): string => (n > 0 ? `+${n}` : String(n));

  const tituloGrupo = `Grupo ${grupo.indice + 1}`;

  // <caption>
  const caption = el("caption", { classes: ["group-table__caption"] });
  caption.appendChild(document.createTextNode(`Classificação do ${tituloGrupo}`));
  if (!grupoCompleto) {
    caption.appendChild(
      el("span", {
        classes: ["group-table__pendente"],
        texto: " — parcial",
      }),
    );
  }

  const cabecalho = (classe: string, texto: string, titulo?: string) =>
    el("th", {
      classes: [classe],
      attrs: { scope: "col", ...(titulo ? { title: titulo } : {}) },
      texto,
    });

  // <thead>
  const thead = el("thead", {
    filhos: [
      el("tr", {
        filhos: [
          cabecalho("group-table__col-pos", "#"),
          cabecalho("group-table__col-dupla", "Dupla"),
          cabecalho("group-table__col-num", "Pts", "Pontos (3 por vitória)"),
          cabecalho("group-table__col-num", "V", "Vitórias"),
          cabecalho("group-table__col-num", "Saldo", "Saldo de pontos"),
        ],
      }),
    ],
  });

  // <tbody>
  const tbody = el("tbody", {
    filhos: linhas.map((linha) =>
      el("tr", {
        classes: [
          "group-table__linha",
          linha.posicao === 1 && linha.jogos > 0 && "group-table__linha--lider",
        ],
        filhos: [
          el("td", {
            classes: ["group-table__col-pos"],
            texto: linha.posicao !== null ? String(linha.posicao) : "—",
          }),
          el("td", { classes: ["group-table__col-dupla"], texto: linha.nome }),
          el("td", { classes: ["group-table__col-num"], texto: String(linha.pontos) }),
          el("td", { classes: ["group-table__col-num"], texto: String(linha.vitorias) }),
          el("td", { classes: ["group-table__col-num"], texto: formatarSaldo(linha.saldo) }),
        ],
      }),
    ),
  });

  const tabela = el("table", {
    classes: ["group-table__tabela"],
    filhos: [caption, thead, tbody],
  });

  const filhos: Node[] = [
    el("h4", { classes: ["group-table__titulo"], texto: tituloGrupo }),
    tabela,
  ];

  if (jogosDoGrupo.length > 0) {
    filhos.push(
      el("div", {
        classes: ["group-table__jogos"],
        filhos: [
          el("h5", { classes: ["group-table__subtitulo"], texto: "Jogos" }),
          el("ul", {
            classes: ["group-table__lista"],
            filhos: [...jogosDoGrupo]
              .sort(compararPorOrdemDisputa)
              .map((match) =>
              el("li", {
                classes: ["group-table__item"],
                filhos: [renderMatchCard(match, duplasPorId, opcoes)],
              }),
            ),
          }),
        ],
      }),
    );
  }

  return el("section", {
    classes: ["group-table"],
    attrs: { "aria-label": `Classificação e jogos do ${tituloGrupo}` },
    filhos,
  });
}

// ---------------------------------------------------------------------------
// EliminationTree (equivalente a EliminationTree.astro)
// ---------------------------------------------------------------------------

interface Rodada {
  numero: number;
  jogos: Match[];
}

function rodadasDoSide(matches: Match[], side: BracketSide): Rodada[] {
  const porRodada = new Map<number, Match[]>();
  for (const m of matches) {
    if (m.side !== side) continue;
    const lista = porRodada.get(m.rodada) ?? [];
    lista.push(m);
    porRodada.set(m.rodada, lista);
  }
  return [...porRodada.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([numero, jogos]) => ({
      numero,
      // Posição na árvore (não a ordem de disputa): é o que alinha cada jogo
      // com o seguinte e permite ligar as caixas por linhas. O número do jogo
      // continua visível em cada card ("Jogo N").
      jogos: [...jogos].sort((a, b) => a.ordem - b.ordem || a.id.localeCompare(b.id)),
    }));
}

// ---------------------------------------------------------------------------
// Linhas de ligação entre os jogos do mata-mata
// ---------------------------------------------------------------------------

const SVG_NS = "http://www.w3.org/2000/svg";

/** Pares (origem → destino) em que o VENCEDOR avança, dentro de uma seção. */
function ligacoesDaSecao(jogos: Match[]): Array<{ de: string; para: string }> {
  const ids = new Set(jogos.map((m) => m.id));
  const ligacoes: Array<{ de: string; para: string }> = [];
  for (const m of jogos) {
    const alvo = m.avancaVencedorPara?.matchId;
    if (alvo && ids.has(alvo)) ligacoes.push({ de: m.id, para: alvo });
  }
  return ligacoes;
}

/** Todos os jogos da mesma ramificação: antecessores e sucessores de `id`. */
function ramoDoJogo(
  id: string,
  ligacoes: Array<{ de: string; para: string }>,
): Set<string> {
  const ramo = new Set<string>([id]);
  const varrer = (inicio: string, sentido: "frente" | "tras"): void => {
    const fila = [inicio];
    while (fila.length > 0) {
      const atual = fila.pop() as string;
      for (const l of ligacoes) {
        const vizinho =
          sentido === "frente" ? (l.de === atual ? l.para : null) : l.para === atual ? l.de : null;
        if (vizinho !== null && !ramo.has(vizinho)) {
          ramo.add(vizinho);
          fila.push(vizinho);
        }
      }
    }
  };
  varrer(id, "frente");
  varrer(id, "tras");
  return ramo;
}

/**
 * Liga as caixas do mata-mata com linhas em "cotovelo" (SVG sobreposto) e
 * destaca a ramificação do jogo sob o mouse/foco. As posições são medidas no
 * layout real, então o desenho é refeito quando o contêiner muda de tamanho.
 */
function ligarJogos(
  container: HTMLElement,
  jogos: Match[],
): void {
  const ligacoes = ligacoesDaSecao(jogos);
  if (ligacoes.length === 0) return;

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "elim-tree__linhas");
  svg.setAttribute("aria-hidden", "true");
  container.append(svg);

  const itens = (): Map<string, HTMLElement> => {
    const mapa = new Map<string, HTMLElement>();
    container
      .querySelectorAll<HTMLElement>(".elim-tree__item[data-match-id]")
      .forEach((li) => mapa.set(li.getAttribute("data-match-id") as string, li));
    return mapa;
  };

  const desenhar = (): void => {
    const mapa = itens();
    const base = container.getBoundingClientRect();
    svg.setAttribute("width", String(container.scrollWidth));
    svg.setAttribute("height", String(container.scrollHeight));
    svg.replaceChildren();
    for (const l of ligacoes) {
      const origem = mapa.get(l.de)?.firstElementChild as HTMLElement | undefined;
      const destino = mapa.get(l.para)?.firstElementChild as HTMLElement | undefined;
      if (!origem || !destino) continue;
      if (mapa.get(l.de)?.classList.contains("elim-tree__item--bye")) continue;
      const a = origem.getBoundingClientRect();
      const b = destino.getBoundingClientRect();
      const x1 = a.right - base.left + container.scrollLeft;
      const y1 = a.top + a.height / 2 - base.top + container.scrollTop;
      const x2 = b.left - base.left + container.scrollLeft;
      const y2 = b.top + b.height / 2 - base.top + container.scrollTop;
      const xm = x1 + (x2 - x1) / 2;
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", `M ${x1} ${y1} H ${xm} V ${y2} H ${x2}`);
      path.setAttribute("class", "elim-tree__linha");
      path.setAttribute("data-de", l.de);
      path.setAttribute("data-para", l.para);
      svg.append(path);
    }
  };

  const destacar = (id: string | null): void => {
    const ramo = id === null ? new Set<string>() : ramoDoJogo(id, ligacoes);
    const mapa = itens();
    mapa.forEach((li, mid) =>
      li.classList.toggle("elim-tree__item--ramo", ramo.has(mid)),
    );
    svg.querySelectorAll<SVGPathElement>(".elim-tree__linha").forEach((p) =>
      p.classList.toggle(
        "elim-tree__linha--ramo",
        ramo.has(p.getAttribute("data-de") as string) &&
          ramo.has(p.getAttribute("data-para") as string),
      ),
    );
  };

  container.addEventListener("mouseover", (e) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>(".elim-tree__item");
    destacar(li ? li.getAttribute("data-match-id") : null);
  });
  container.addEventListener("mouseleave", () => destacar(null));
  container.addEventListener("focusin", (e) => {
    const li = (e.target as HTMLElement).closest<HTMLElement>(".elim-tree__item");
    destacar(li ? li.getAttribute("data-match-id") : null);
  });
  container.addEventListener("focusout", () => destacar(null));

  desenhar();
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(() => desenhar()).observe(container);
  }
}

function rotuloRodada(
  side: BracketSide,
  numero: number,
  totalRodadas: number,
): string {
  if (side !== "grande-final") return `Rodada ${numero}`;
  // Com semifinais cruzadas o lado tem 2 rodadas: semifinais e final.
  if (totalRodadas <= 1) return "Jogo decisivo";
  return numero < totalRodadas ? "Semifinais" : "Grande final";
}

function renderEliminationTree(
  matches: Match[],
  duplasPorId: DuplasPorId,
  opcoes?: RenderOpcoes,
): HTMLElement {
  const origens = origemDosSlots(matches);
  const secoes: Array<{
    side: BracketSide;
    titulo: string;
    rodadas: Rodada[];
  }> = (
    [
      { side: "upper", titulo: "Chave de vencedores" },
      { side: "lower", titulo: "Chave de perdedores" },
      { side: "grande-final", titulo: "Grande final" },
    ] as const
  )
    .map((s) => ({
      side: s.side as BracketSide,
      titulo: s.titulo,
      rodadas: rodadasDoSide(matches, s.side as BracketSide),
    }))
    .filter((s) => s.rodadas.length > 0);

  // Eliminação simples: há apenas jogos de side "upper" (chave única, sem
  // chave de perdedores nem grande final). Nesse caso, rotulamos a seção como
  // "Mata-mata" em vez de "Chave de vencedores", que só faz sentido quando
  // existe a contraparte de perdedores (dupla eliminação).
  // Com semifinais cruzadas, o lado "grande-final" tem semifinais e final.
  for (const sec of secoes) {
    if (sec.side === "grande-final" && sec.rodadas.length > 1) {
      sec.titulo = "Semifinais e final";
    }
  }

  const chaveUnica =
    secoes.length === 1 && secoes[0]?.side === "upper";
  if (chaveUnica) {
    secoes[0].titulo = "Mata-mata";
  }

  return el("div", {
    classes: ["elim-tree"],
    filhos: secoes.map((secao) =>
      el("section", {
        classes: ["elim-tree__secao"],
        attrs: { "aria-label": secao.titulo },
        filhos: [
          el("h4", { classes: ["elim-tree__titulo"], texto: secao.titulo }),
          comLinhas(el("div", {
            classes: ["elim-tree__rodadas"],
            filhos: secao.rodadas.map((rodada) =>
              el("div", {
                classes: ["elim-tree__rodada"],
                attrs: {
                  "aria-label": rotuloRodada(secao.side, rodada.numero, secao.rodadas.length),
                },
                filhos: [
                  el("h5", {
                    classes: ["elim-tree__rodada-titulo"],
                    texto: rotuloRodada(secao.side, rodada.numero, secao.rodadas.length),
                  }),
                  el("ul", {
                    classes: ["elim-tree__lista"],
                    filhos: rodada.jogos.map((match) =>
                      el("li", {
                        classes: [
                          "elim-tree__item",
                          // Jogo de BYE: não é disputado; a dupla que avança já
                          // aparece na rodada seguinte. Fica oculto (CSS).
                          (match.a.bye || match.b.bye) && "elim-tree__item--bye",
                        ],
                        attrs: { "data-match-id": match.id },
                        filhos: [renderMatchCard(match, duplasPorId, opcoes, origens)],
                      }),
                    ),
                  }),
                ],
              }),
            ),
          }), secao.rodadas.flatMap((r) => r.jogos)),
        ],
      }),
    ),
  });
}

/** Adiciona as linhas de ligação ao contêiner de rodadas e o devolve. */
function comLinhas(container: HTMLElement, jogos: Match[]): HTMLElement {
  ligarJogos(container, jogos);
  return container;
}

// ---------------------------------------------------------------------------
// BracketView (equivalente a BracketView.astro)
// ---------------------------------------------------------------------------

/**
 * Monta o DOM do chaveamento de UMA categoria, escolhendo o layout pelo SEU
 * próprio formato (R8.1, R8.2, R8.3) — grupos + mata-mata para "fase de
 * grupos", ou só o mata-mata para "dupla eliminação". Destaca a campeã quando
 * definida (R8.6).
 *
 * Retorna um único elemento pronto para substituir o placeholder da categoria.
 */
// ---------------------------------------------------------------------------
// Ranking final (aparece embaixo do chaveamento quando o campeonato termina)
// ---------------------------------------------------------------------------

function renderRanking(
  linhas: LinhaRanking[],
  duplasPorId: DuplasPorId,
  opcoes?: RenderOpcoes,
): HTMLElement {
  const nome = (pairId: string): string => {
    const d = duplasPorId[pairId];
    return d ? rotuloDupla(d) : pairId;
  };
  const cab = (classe: string, texto: string, titulo?: string): HTMLElement =>
    el("th", {
      classes: [classe],
      attrs: { scope: "col", ...(titulo ? { title: titulo } : {}) },
      texto,
    });
  const compartilhavel = typeof opcoes?.aoCompartilhar === "function";

  /** Botão "Compartilhar" de uma linha (story do Instagram). */
  const botaoCompartilhar = (l: LinhaRanking): HTMLElement => {
    const dupla = duplasPorId[l.pairId];
    const botao = el("button", {
      classes: ["ranking-final__compartilhar"],
      attrs: {
        type: "button",
        "aria-label": `Compartilhar no Instagram a posição de ${nome(l.pairId)} (${l.posicao}º lugar)`,
        title: "Compartilhar no Instagram",
      },
      filhos: [
        el("span", { classes: ["ranking-final__compartilhar-icone"], attrs: { "aria-hidden": "true" }, texto: "↗" }),
        el("span", { classes: ["ranking-final__compartilhar-texto"], texto: "Compartilhar" }),
      ],
    });
    botao.addEventListener("click", () => {
      opcoes?.aoCompartilhar?.(
        {
          linha: l,
          atletaA: dupla ? dupla.atletaA : nome(l.pairId),
          atletaB: dupla ? dupla.atletaB : "",
          total: linhas.length,
        },
        botao,
      );
    });
    return botao;
  };

  return el("section", {
    classes: ["bracket-view__fase", "ranking-final"],
    attrs: { "aria-label": "Ranking final" },
    filhos: [
      el("h3", { classes: ["bracket-view__fase-titulo"], texto: "Ranking final" }),
      el("table", {
        classes: ["ranking-final__tabela"],
        filhos: [
          el("caption", {
            classes: ["ranking-final__legenda"],
            texto:
              "Ordem: quem foi mais longe no chaveamento; depois vitórias e pontos feitos.",
          }),
          el("thead", {
            filhos: [
              el("tr", {
                filhos: [
                  cab("ranking-final__pos", "#", "Posição"),
                  cab("ranking-final__dupla", "Dupla"),
                  cab("ranking-final__etapa", "Resultado"),
                  cab("ranking-final__num", "V", "Vitórias"),
                  cab("ranking-final__num", "Pontos", "Pontos feitos"),
                  ...(compartilhavel
                    ? [
                        el("th", {
                          classes: ["ranking-final__acao"],
                          attrs: { scope: "col" },
                          filhos: [
                            el("span", { classes: ["ranking-final__so-leitor"], texto: "Compartilhar" }),
                          ],
                        }),
                      ]
                    : []),
                ],
              }),
            ],
          }),
          el("tbody", {
            filhos: linhas.map((l) =>
              el("tr", {
                classes: [
                  "ranking-final__linha",
                  l.posicao <= 3 && `ranking-final__linha--p${l.posicao}`,
                ],
                filhos: [
                  el("td", { classes: ["ranking-final__pos"], texto: `${l.posicao}º` }),
                  el("td", { classes: ["ranking-final__dupla"], texto: nome(l.pairId) }),
                  el("td", { classes: ["ranking-final__etapa"], texto: l.etapa }),
                  el("td", {
                    classes: ["ranking-final__num"],
                    attrs: { "data-rotulo": "Vitórias" },
                    texto: String(l.vitorias),
                  }),
                  el("td", {
                    classes: ["ranking-final__num"],
                    attrs: { "data-rotulo": "Pontos" },
                    texto: String(l.pontosPro),
                  }),
                  ...(compartilhavel
                    ? [el("td", { classes: ["ranking-final__acao"], filhos: [botaoCompartilhar(l)] })]
                    : []),
                ],
              }),
            ),
          }),
        ],
      }),
    ],
  });
}

export function renderBracketClient(
  bracketOriginal: Bracket,
  opcoes?: RenderOpcoes,
): HTMLElement {
  // Chaveamentos gerados antes da numeração fixa têm jogos futuros sem número.
  // Numerar aqui (função pura, em memória) mostra "Vencedor do jogo N" em vez do
  // texto longo. É o mesmo resultado que será gravado no próximo placar, pois a
  // numeração depende só da estrutura e dos números já existentes.
  const bracket = numerarJogos(bracketOriginal);
  const duplasPorId: DuplasPorId = Object.fromEntries(
    bracket.duplas.map((d) => [d.id, d]),
  );

  const ehFaseDeGrupos = bracket.formato === "fase de grupos";

  const sidesMataMata = new Set<BracketSide>([
    "upper",
    "lower",
    "grande-final",
  ]);
  const matchesMataMata = bracket.matches.filter((m) =>
    sidesMataMata.has(m.side),
  );
  const temMataMata = matchesMataMata.length > 0;

  const temCampea = bracket.campeaId !== null;
  const nomeCampea = temCampea
    ? (() => {
        const d = duplasPorId[bracket.campeaId!];
        return d ? rotuloDupla(d) : bracket.campeaId!;
      })()
    : "";

  const filhos: Node[] = [];

  if (temCampea) {
    filhos.push(
      el("div", {
        classes: ["bracket-view__campea"],
        attrs: { role: "status" },
        filhos: [
          el("span", {
            classes: ["bracket-view__campea-rotulo"],
            texto: "Campeã",
          }),
          el("span", {
            classes: ["bracket-view__campea-nome"],
            texto: nomeCampea,
          }),
        ],
      }),
    );
  }

  if (ehFaseDeGrupos) {
    const conteudoFilhos: Node[] = [
      el("section", {
        classes: ["bracket-view__fase"],
        attrs: { "aria-label": "Fase de grupos" },
        filhos: [
          el("h3", {
            classes: ["bracket-view__fase-titulo"],
            texto: "Fase de grupos",
          }),
          el("div", {
            classes: ["bracket-view__grupos"],
            filhos: bracket.grupos.map((grupo) =>
              renderGroupTable(grupo, bracket.matches, duplasPorId, opcoes),
            ),
          }),
        ],
      }),
    ];

    if (temMataMata) {
      conteudoFilhos.push(
        el("section", {
          classes: ["bracket-view__fase"],
          attrs: { "aria-label": "Mata-mata" },
          filhos: [
            el("h3", {
              classes: ["bracket-view__fase-titulo"],
              texto: "Mata-mata",
            }),
            renderEliminationTree(matchesMataMata, duplasPorId, opcoes),
          ],
        }),
      );
    }

    filhos.push(
      el("div", { classes: ["bracket-view__conteudo"], filhos: conteudoFilhos }),
    );
  } else {
    filhos.push(
      el("div", {
        classes: ["bracket-view__conteudo"],
        filhos: [
          el("section", {
            classes: ["bracket-view__fase"],
            attrs: { "aria-label": "Mata-mata" },
            filhos: [renderEliminationTree(matchesMataMata, duplasPorId, opcoes)],
          }),
        ],
      }),
    );
  }

  // Ranking final: só quando o campeonato terminou (a final foi decidida).
  const ranking = rankingFinal(bracket);
  if (ranking) filhos.push(renderRanking(ranking, duplasPorId, opcoes));

  return el("div", { classes: ["bracket-view"], filhos });
}
