// src/components/ranking/storyCanvas.ts
//
// Desenha o "story" de uma dupla (issue #72) num canvas 1080 x 1920 e o entrega
// como PNG. Tudo no navegador: nenhuma imagem sai do aparelho e não há serviço
// externo. As decisões de texto vêm prontas de `domain/ranking/story.ts`.
//
// Zona segura do Instagram: o conteúdo fica entre y = 250 e y = 1670; o topo e
// o rodapé são cobertos pela interface do aplicativo.

import { ajustarFonte, type ModeloStory, type TemaStory } from "../../domain/ranking/story";

export const LARGURA_STORY = 1080;
export const ALTURA_STORY = 1920;

const FONTE = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

// Paleta do site (Layout.astro).
const AZUL = "#102a43";
const AZUL_2 = "#1c3d5a";
const TURQUESA = "#00b8a9";
const BRANCO = "#ffffff";
const AZUL_CLARO = "#9fb3c8";

/** Cores da medalha por tema: [claro, escuro, texto do número]. */
const MEDALHAS: Record<TemaStory, { claro: string; escuro: string; aro: string; numero: string }> = {
  ouro: { claro: "#ffe9a3", escuro: "#d4a017", aro: "#fff3c4", numero: AZUL },
  prata: { claro: "#f4f7fa", escuro: "#9aa8b8", aro: "#ffffff", numero: AZUL },
  bronze: { claro: "#f6c79a", escuro: "#b0662e", aro: "#fbe0c6", numero: AZUL },
  padrao: { claro: "#5fe0d4", escuro: "#00a095", aro: "#c9f4ef", numero: AZUL },
};

/** Imagem já carregada (a logo) e seu tamanho natural. */
export interface LogoStory {
  imagem: CanvasImageSource;
  largura: number;
  altura: number;
}

type Ctx = CanvasRenderingContext2D;

function fonte(px: number, peso: 400 | 600 | 700 | 800 = 700): string {
  return `${peso} ${px}px ${FONTE}`;
}

/** Retângulo arredondado (`roundRect` ainda falta em Safari antigos). */
function retanguloArredondado(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const raio = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + raio, y);
  ctx.arcTo(x + w, y, x + w, y + h, raio);
  ctx.arcTo(x + w, y + h, x, y + h, raio);
  ctx.arcTo(x, y + h, x, y, raio);
  ctx.arcTo(x, y, x + w, y, raio);
  ctx.closePath();
}

/** Mede `texto` com a fonte `px`/`peso` (restaura a fonte anterior). */
function medirCom(ctx: Ctx, peso: 400 | 600 | 700 | 800): (px: number, texto: string) => number {
  return (px, texto) => {
    const antes = ctx.font;
    ctx.font = fonte(px, peso);
    const w = ctx.measureText(texto).width;
    ctx.font = antes;
    return w;
  };
}

function fundo(ctx: Ctx): void {
  const g = ctx.createLinearGradient(0, 0, 0, ALTURA_STORY);
  g.addColorStop(0, AZUL);
  g.addColorStop(1, AZUL_2);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, LARGURA_STORY, ALTURA_STORY);

  // Círculos de luz turquesa, só para dar profundidade.
  ctx.save();
  ctx.fillStyle = TURQUESA;
  ctx.globalAlpha = 0.1;
  ctx.beginPath();
  ctx.arc(1010, 330, 420, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 0.07;
  ctx.beginPath();
  ctx.arc(60, 1500, 520, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function logo(ctx: Ctx, l: LogoStory | null): void {
  const larguraAlvo = 520;
  if (!l) {
    ctx.fillStyle = BRANCO;
    ctx.font = fonte(84, 800);
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.fillText("PINGO FTV", LARGURA_STORY / 2, 360);
    return;
  }
  const altura = (larguraAlvo * l.altura) / l.largura;
  ctx.drawImage(l.imagem, (LARGURA_STORY - larguraAlvo) / 2, 270, larguraAlvo, altura);
}

function texto(
  ctx: Ctx,
  t: string,
  x: number,
  y: number,
  px: number,
  peso: 400 | 600 | 700 | 800,
  cor: string,
): void {
  ctx.font = fonte(px, peso);
  ctx.fillStyle = cor;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(t, x, y);
}

/** Desenha o story inteiro. `logo` nulo cai num texto com o nome da marca. */
export function desenharStory(ctx: Ctx, m: ModeloStory, logoImg: LogoStory | null): void {
  const cx = LARGURA_STORY / 2;
  const larguraUtil = 900;

  fundo(ctx);
  logo(ctx, logoImg);

  // --- Evento (até 2 linhas) ---------------------------------------------
  const evento = ajustarFonte(medirCom(ctx, 800), m.evento, larguraUtil, 2, 60, 38);
  let y = 505;
  for (const linha of evento.linhas) {
    texto(ctx, linha, cx, y, evento.px, 800, BRANCO);
    y += evento.px * 1.15;
  }

  // --- Categoria (pílula turquesa) -----------------------------------------
  const cat = ajustarFonte(medirCom(ctx, 800), m.categoria.toUpperCase(), larguraUtil - 120, 1, 44, 28);
  const textoCat = cat.linhas[0] ?? "";
  ctx.font = fonte(cat.px, 800);
  const larguraPilula = Math.min(larguraUtil, ctx.measureText(textoCat).width + 90);
  const topoPilula = y + 6;
  const alturaPilula = cat.px + 40;
  ctx.fillStyle = TURQUESA;
  retanguloArredondado(ctx, cx - larguraPilula / 2, topoPilula, larguraPilula, alturaPilula, alturaPilula / 2);
  ctx.fill();
  texto(ctx, textoCat, cx, topoPilula + alturaPilula / 2 + cat.px * 0.35, cat.px, 800, AZUL);
  y = topoPilula + alturaPilula;

  // --- Local e data ----------------------------------------------------------
  if (m.detalhe) {
    const det = ajustarFonte(medirCom(ctx, 600), m.detalhe, larguraUtil, 1, 36, 26);
    texto(ctx, det.linhas[0] ?? "", cx, y + 62, det.px, 600, AZUL_CLARO);
  }

  // --- Medalha ---------------------------------------------------------------
  const cores = MEDALHAS[m.tema];
  const centroY = 1015;
  const raio = 185;
  const g = ctx.createLinearGradient(cx - raio, centroY - raio, cx + raio, centroY + raio);
  g.addColorStop(0, cores.claro);
  g.addColorStop(1, cores.escuro);
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.35)";
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 16;
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, centroY, raio, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = cores.aro;
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(cx, centroY, raio - 22, 0, Math.PI * 2);
  ctx.stroke();
  texto(ctx, m.posicaoTexto, cx, centroY + 50, 190, 800, cores.numero);
  texto(ctx, m.deTotal, cx, centroY + 112, 34, 700, cores.numero);

  // --- Título ------------------------------------------------------------------
  const titulo = ajustarFonte(medirCom(ctx, 800), m.titulo, larguraUtil, 1, 96, 56);
  texto(ctx, titulo.linhas[0] ?? m.titulo, cx, 1295, titulo.px, 800, m.tema === "padrao" ? BRANCO : cores.claro);
  if (m.etapa) {
    const et = ajustarFonte(medirCom(ctx, 600), m.etapa, larguraUtil, 1, 38, 26);
    texto(ctx, et.linhas[0] ?? "", cx, 1340, et.px, 600, AZUL_CLARO);
  }

  // --- Atletas -------------------------------------------------------------------
  const a = ajustarFonte(medirCom(ctx, 800), m.atletaA, larguraUtil, 1, 76, 40);
  const b = ajustarFonte(medirCom(ctx, 800), m.atletaB, larguraUtil, 1, 76, 40);
  const base = m.etapa ? 1418 : 1400;
  texto(ctx, a.linhas[0] ?? "", cx, base, a.px, 800, BRANCO);
  texto(ctx, "&", cx, base + 58, 46, 800, TURQUESA);
  texto(ctx, b.linhas[0] ?? "", cx, base + 138, b.px, 800, BRANCO);

  // --- Estatísticas ----------------------------------------------------------------
  const pilulas = m.estatisticas;
  const alturaE = 70;
  const topoE = base + 178; // com ou sem etapa, termina em ~1660: dentro da zona segura
  const gap = 24;
  const medidas = pilulas.map((p) => {
    ctx.font = fonte(34, 700);
    return ctx.measureText(`${p.rotulo}  ${p.valor}`).width + 64;
  });
  const total = medidas.reduce((s, w) => s + w, 0) + gap * (pilulas.length - 1);
  let x = cx - total / 2;
  pilulas.forEach((p, i) => {
    ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
    retanguloArredondado(ctx, x, topoE, medidas[i], alturaE, alturaE / 2);
    ctx.fill();
    texto(ctx, `${p.rotulo}  ${p.valor}`, x + medidas[i] / 2, topoE + 47, 34, 700, BRANCO);
    x += medidas[i] + gap;
  });

  // --- Rodapé (fora da zona segura, é só assinatura) -----------------------------
  texto(ctx, "#futevolei", cx, 1790, 36, 600, AZUL_CLARO);
}

// ---------------------------------------------------------------------------
// Logo e PNG
// ---------------------------------------------------------------------------

/** Carrega a logo clara. Falha silenciosa: sem logo o story usa o texto da marca. */
export function carregarLogoStory(url: string, limiteMs = 4000): Promise<LogoStory | null> {
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), limiteMs);
    img.onload = () => {
      clearTimeout(timer);
      resolve({ imagem: img, largura: img.naturalWidth || 1, altura: img.naturalHeight || 1 });
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

export interface OpcoesGerarStory {
  criarCanvas?: () => HTMLCanvasElement;
  carregarLogo?: () => Promise<LogoStory | null>;
}

/** Gera o PNG do story. Rejeita se o navegador não oferece canvas. */
export async function gerarStoryBlob(m: ModeloStory, opcoes: OpcoesGerarStory = {}): Promise<Blob> {
  const canvas = opcoes.criarCanvas ? opcoes.criarCanvas() : document.createElement("canvas");
  canvas.width = LARGURA_STORY;
  canvas.height = ALTURA_STORY;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas indisponível neste navegador.");
  const logoImg = opcoes.carregarLogo ? await opcoes.carregarLogo() : null;
  desenharStory(ctx, m, logoImg);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Não foi possível gerar a imagem."))), "image/png");
  });
}
