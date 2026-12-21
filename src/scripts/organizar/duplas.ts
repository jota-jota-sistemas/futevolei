// src/scripts/organizar/duplas.ts
//
// Seção "Duplas" da organização: adicionar (com aviso de dupla repetida e
// autocomplete de jogador), editar no próprio lugar e remover com "Desfazer".
// Atualiza a lista em memória e a tela sem reler o banco a cada toque.
//
// Dependências injetadas (a página fornece as reais; os testes, as falsas).
// DOM seguro: só textContent. Alvos de toque de 44px (estilo em OrganizarEstilos).
//
// Contrato de DOM (dentro de `secao`):
//   [data-form-dupla] com #dupla-atleta-a/b (name atletaA/atletaB), [data-add-dupla],
//   [data-erro-dupla]; [data-aviso-repetida] com [data-repetida-forcar] e
//   [data-repetida-revisar]; [data-contagem-duplas]; [data-lista-duplas];
//   [data-aviso-chaveamento] (aviso de edição/remoção travadas);
//   [data-alternar-duplas] (abre/recolhe a lista depois do chaveamento gerado).

import type { BracketStore, CategoryRef, NovaDupla, VinculosDuplaIds } from "../../store/bracketStore";
import type { Bracket, DomainError, Pair } from "../../domain/bracket/types";
import { rotuloDupla, gerarNomeDupla } from "../../domain/pairs/nome";
import { validarDuplaCandidata, listarDuplasOrdenadas } from "../../domain/pairs/validation";
import { acharDuplaRepetida } from "../../domain/pairs/repetida";
import { duplasForaDaChave, planejarDuplasTardias, type ResultadoTardia } from "../../domain/bracket/tardia";
import { temJogoDisputado } from "../../domain/bracket/placares";
import { mensagemErro } from "./mensagens";
import { ligarRascunho, type Rascunho } from "./rascunho";
import type { OpcoesToast } from "./toast";
import {
  ligarAutocomplete,
  type OpcoesJogadores,
  type SeletorJogadores,
} from "../seletor-jogador";

/** Estado compartilhado com a página (a página guarda o mesmo objeto). */
export interface EstadoDuplas {
  duplas: Pair[];
  bracket: Bracket | null;
  vinculos: Record<string, VinculosDuplaIds>;
}

export interface DepsDuplas {
  secao: HTMLElement;
  store: BracketStore;
  ref: CategoryRef;
  estado: EstadoDuplas;
  rascunho: Rascunho;
  avisar: (opcoes: OpcoesToast) => void;
  /** Chamado depois que a lista de duplas mudou (para redesenhar formato/nivelador). */
  aoMudar: () => void;
  /** Autocomplete do formulário de adicionar (null = sem jogadores cadastrados). */
  seletor: () => SeletorJogadores | null;
  /** Opções de jogadores para o autocomplete da edição (null = indisponível). */
  opcoesJogadores: () => OpcoesJogadores | null;
  /**
   * Depois de uma dupla ser marcada como W.O.: a página grava a colocação final
   * (se a campeã mudou) e avisa que a fase de grupos fechou. `estado.bracket` já
   * está atualizado. Opcional.
   */
  aoMarcarWO?: (anterior: Bracket, atual: Bracket) => void | Promise<void>;
  /**
   * Depois de uma dupla tardia entrar na chave (issue #53): mesma ideia de
   * `aoMarcarWO`. `estado.bracket` já está atualizado. Opcional.
   */
  aoIncluirNaChave?: (anterior: Bracket, atual: Bracket) => void | Promise<void>;
  agora?: () => Date;
}

export interface ControleDuplas {
  render(): void;
}

function q<T extends HTMLElement>(raiz: ParentNode, seletor: string): T | null {
  return raiz.querySelector<T>(seletor);
}

/** "1 dupla cadastrada." / "8 duplas cadastradas." */
export function textoContagem(n: number): string {
  if (n === 0) return "Nenhuma dupla cadastrada.";
  return n === 1 ? "1 dupla cadastrada." : `${n} duplas cadastradas.`;
}

export function ligarDuplas(deps: DepsDuplas): ControleDuplas {
  const { secao, store, ref, estado, rascunho, avisar } = deps;
  const agora = deps.agora ?? (() => new Date());
  const form = q<HTMLFormElement>(secao, "[data-form-dupla]");
  const erro = q<HTMLElement>(secao, "[data-erro-dupla]");
  const aviso = q<HTMLElement>(secao, "[data-aviso-repetida]");
  const botaoAdd = q<HTMLButtonElement>(secao, "[data-add-dupla]");
  const lista = q<HTMLElement>(secao, "[data-lista-duplas]");
  const inputA = form ? q<HTMLInputElement>(form, "#dupla-atleta-a") : null;
  const inputB = form ? q<HTMLInputElement>(form, "#dupla-atleta-b") : null;

  let ocupado = false; // anti duplo toque em qualquer gravação desta seção
  let editandoId: string | null = null;
  let confirmandoWoId: string | null = null; // dupla com a confirmação de W.O. aberta
  let confirmandoRemocaoId: string | null = null; // dupla com a confirmação de remoção (chave gerada) aberta
  let confirmandoTardiaId: string | null = null; // dupla fora da chave com a confirmação aberta
  let painelTardia: HTMLElement | null = null; // confirmação aberta pelo formulário

  const mostrarErro = (texto: string): void => {
    if (erro) erro.textContent = texto;
  };
  const esconderAviso = (): void => {
    if (aviso) {
      aviso.hidden = true;
      const msg = q<HTMLElement>(aviso, "[data-repetida-msg]");
      if (msg) msg.textContent = "";
    }
  };
  const travar = (valor: boolean): void => {
    ocupado = valor;
    if (botaoAdd) botaoAdd.disabled = valor;
  };

  const ligadoRascunho = form ? ligarRascunho(form, ["atletaA", "atletaB"], rascunho) : null;

  function aplicarNovas(novas: Pair[], vinculos?: Record<string, VinculosDuplaIds>): void {
    estado.duplas = listarDuplasOrdenadas([...estado.duplas, ...novas]);
    if (vinculos) Object.assign(estado.vinculos, vinculos);
    render();
    deps.aoMudar();
  }

  // ----------------------------------------------------------------------
  // Adicionar
  // ----------------------------------------------------------------------
  async function gravarNova(
    atletaA: string,
    atletaB: string,
    vinc: { jogadorAId: string | null; jogadorBId: string | null }
  ): Promise<void> {
    // Chaveamento já gerado: a dupla precisa entrar na chave, não só na lista.
    if (estado.bracket !== null) {
      prepararInclusaoTardia(atletaA, atletaB, vinc);
      return;
    }
    const dados = {
      nomeDupla: gerarNomeDupla(atletaA, atletaB, agora().toISOString()),
      atletaA,
      atletaB,
      ...vinc,
    };
    const validada = validarDuplaCandidata(
      dados,
      estado.duplas.map((d) => d.nomeDupla)
    );
    if (!validada.ok) {
      mostrarErro(mensagemErro(validada.erro));
      return;
    }
    travar(true);
    try {
      const res = await store.adicionarDupla(ref, dados);
      if (!res.ok) {
        mostrarErro(mensagemErro(res.erro));
        return;
      }
      aplicarNovas([res.valor], { [res.valor.id]: { ...vinc } });
      form?.reset();
      deps.seletor()?.limpar();
      ligadoRascunho?.limpar();
      esconderAviso();
      avisar({ texto: `Dupla ${rotuloDupla(res.valor)} adicionada.` });
      inputA?.focus();
    } finally {
      travar(false);
    }
  }

  async function enviar(forcar: boolean): Promise<void> {
    if (ocupado || !form) return;
    mostrarErro("");
    const atletaA = inputA?.value ?? "";
    const atletaB = inputB?.value ?? "";
    const seletor = deps.seletor();
    if (seletor?.mesmoJogador()) {
      mostrarErro("Escolha jogadores diferentes para os dois atletas.");
      return;
    }
    if (!forcar) {
      const repetida = acharDuplaRepetida(estado.duplas, atletaA, atletaB);
      if (repetida && aviso) {
        const msg = q<HTMLElement>(aviso, "[data-repetida-msg]");
        if (msg) {
          msg.textContent = `${rotuloDupla(repetida)} já está inscrita. Adicionar de novo?`;
        }
        aviso.hidden = false;
        q<HTMLElement>(aviso, "[data-repetida-revisar]")?.focus();
        return;
      }
    }
    esconderAviso();
    await gravarNova(atletaA, atletaB, seletor?.lerVinculos() ?? { jogadorAId: null, jogadorBId: null });
  }

  form?.addEventListener("submit", (e) => {
    e.preventDefault();
    void enviar(false);
  });
  q<HTMLElement>(secao, "[data-repetida-forcar]")?.addEventListener("click", () => void enviar(true));
  q<HTMLElement>(secao, "[data-repetida-revisar]")?.addEventListener("click", () => {
    esconderAviso();
    inputA?.focus();
  });
  // Mudou um nome: o aviso de repetida não vale mais.
  for (const input of [inputA, inputB]) input?.addEventListener("input", esconderAviso);

  // ----------------------------------------------------------------------
  // Remover (com Desfazer)
  // ----------------------------------------------------------------------
  async function remover(dupla: Pair): Promise<void> {
    if (ocupado) return;
    mostrarErro("");
    travar(true);
    try {
      const res = await store.removerDupla(dupla.id);
      if (!res.ok) {
        mostrarErro(mensagemErro(res.erro));
        avisar({ texto: mensagemErro(res.erro), tipo: "erro" });
        return;
      }
      const vinc = estado.vinculos[dupla.id] ?? { jogadorAId: null, jogadorBId: null };
      estado.duplas = estado.duplas.filter((d) => d.id !== dupla.id);
      delete estado.vinculos[dupla.id];
      render();
      deps.aoMudar();
      avisar({
        texto: `Dupla ${rotuloDupla(dupla)} removida.`,
        desfazer: {
          aoDesfazer: async () => {
            const nova = await store.adicionarDupla(ref, {
              nomeDupla: gerarNomeDupla(dupla.atletaA, dupla.atletaB, agora().toISOString()),
              atletaA: dupla.atletaA,
              atletaB: dupla.atletaB,
              ...vinc,
            });
            if (!nova.ok) {
              avisar({ texto: mensagemErro(nova.erro), tipo: "erro" });
              return;
            }
            aplicarNovas([nova.valor], { [nova.valor.id]: { ...vinc } });
          },
        },
      });
    } finally {
      travar(false);
    }
  }

  // ----------------------------------------------------------------------
  // Editar no próprio lugar
  // ----------------------------------------------------------------------
  function abrirEdicao(dupla: Pair, li: HTMLElement): void {
    editandoId = dupla.id;
    li.replaceChildren();
    li.classList.add("org__dupla--editando");

    const formEd = document.createElement("form");
    formEd.className = "org__dupla-edicao";
    formEd.noValidate = true;
    const campos: { input: HTMLInputElement; original: string; auto: ReturnType<typeof ligarAutocomplete> | null }[] = [];
    const opcoes = deps.opcoesJogadores();

    (["A", "B"] as const).forEach((lado) => {
      const original = lado === "A" ? dupla.atletaA : dupla.atletaB;
      const rotulo = document.createElement("label");
      rotulo.className = "org__dupla-campo";
      const texto = document.createElement("span");
      texto.textContent = `Atleta ${lado}`;
      const input = document.createElement("input");
      input.type = "text";
      input.maxLength = 80;
      input.autocomplete = "off";
      input.value = original;
      rotulo.append(texto, input);
      const info = document.createElement("small");
      info.className = "org__vinculo-info";
      info.setAttribute("aria-live", "polite");
      const auto = opcoes ? ligarAutocomplete(input, opcoes, info) : null;
      formEd.append(rotulo, info);
      campos.push({ input, original, auto });
    });

    const msg = document.createElement("p");
    msg.className = "org__erro";
    msg.setAttribute("role", "alert");

    const acoes = document.createElement("div");
    acoes.className = "org__dupla-acoes";
    const salvar = document.createElement("button");
    salvar.type = "submit";
    salvar.className = "org__botao org__botao--primario";
    salvar.textContent = "Salvar";
    const cancelar = document.createElement("button");
    cancelar.type = "button";
    cancelar.className = "org__botao";
    cancelar.textContent = "Cancelar";
    cancelar.addEventListener("click", () => {
      editandoId = null;
      render();
    });
    acoes.append(salvar, cancelar);
    formEd.append(msg, acoes);

    formEd.addEventListener("submit", (e) => {
      e.preventDefault();
      if (ocupado) return;
      const [ca, cb] = campos;
      const idA = ca.auto?.id() ?? null;
      const idB = cb.auto?.id() ?? null;
      if (idA !== null && idA === idB) {
        msg.textContent = "Escolha jogadores diferentes para os dois atletas.";
        return;
      }
      // Vínculo: texto igual ao original = não mexe; mudou sem vincular = desfaz.
      const vinculo = (c: (typeof campos)[number], id: string | null): string | null | undefined =>
        id !== null ? id : c.input.value.trim() === c.original.trim() ? undefined : null;
      const dados = {
        atletaA: ca.input.value,
        atletaB: cb.input.value,
        jogadorAId: vinculo(ca, idA),
        jogadorBId: vinculo(cb, idB),
      };
      travar(true);
      salvar.disabled = true;
      void store
        .editarDupla(ref, dupla.id, dados)
        .then((res) => {
          if (!res.ok) {
            msg.textContent = mensagemErro(res.erro);
            return;
          }
          const atual = estado.vinculos[dupla.id] ?? { jogadorAId: null, jogadorBId: null };
          estado.vinculos[dupla.id] = {
            jogadorAId: dados.jogadorAId === undefined ? atual.jogadorAId : dados.jogadorAId,
            jogadorBId: dados.jogadorBId === undefined ? atual.jogadorBId : dados.jogadorBId,
          };
          estado.duplas = listarDuplasOrdenadas(
            estado.duplas.map((d) => (d.id === dupla.id ? res.valor : d))
          );
          // Chaveamento já gerado: ele guarda uma cópia das duplas em memória;
          // atualiza só os nomes (o seed e a posição na chave não mudam).
          if (estado.bracket) {
            const novo = res.valor;
            estado.bracket = {
              ...estado.bracket,
              duplas: estado.bracket.duplas.map((d) =>
                d.id === novo.id
                  ? { ...d, nomeDupla: novo.nomeDupla, atletaA: novo.atletaA, atletaB: novo.atletaB }
                  : d
              ),
            };
          }
          editandoId = null;
          render();
          deps.aoMudar();
          avisar({ texto: `Dupla ${rotuloDupla(res.valor)} atualizada.` });
        })
        .finally(() => {
          travar(false);
          salvar.disabled = false;
        });
    });

    li.append(formEd);
    campos[0].input.focus();
  }

  // ----------------------------------------------------------------------
  // Dupla tardia: entra na chave já gerada (issue #53)
  // ----------------------------------------------------------------------
  /** Chaveamento com as duplas de agora (inclui as inscritas depois do sorteio). */
  const chaveComDuplas = (): Bracket =>
    ({ ...(estado.bracket as Bracket), duplas: estado.duplas }) as Bracket;

  /** "Ana & Bia enfrenta Cris & Duda no Jogo 4" / "... entra no Grupo 2" / "... avança direto (bye)". */
  function descreverEncaixes(plano: Extract<ResultadoTardia, { ok: true }>): string[] {
    const nome = (id: string | null): string => {
      const d = plano.bracket.duplas.find((x) => x.id === id);
      return d ? rotuloDupla(d) : "?";
    };
    return plano.encaixes.map((e) => {
      if (e.grupoIndice !== undefined) {
        const n = e.jogosNovos ?? 0;
        return `${nome(e.pairId)} entra no Grupo ${e.grupoIndice + 1} e ganha ${n} ${n === 1 ? "jogo" : "jogos"}`;
      }
      return e.adversarioId === null
        ? `${nome(e.pairId)} avança direto (bye)`
        : `${nome(e.pairId)} enfrenta ${nome(e.adversarioId)}` +
            (e.ordemDisputa !== null ? ` no Jogo ${e.ordemDisputa}` : "");
    });
  }

  type PlanoOk = Extract<ResultadoTardia, { ok: true }>;
  type PlanoParaTela = { plano: PlanoOk; forte: boolean } | { erro: DomainError };

  /**
   * Primeiro tenta o modo estrito (nada se perde). Se a chave está cheia ou algum
   * resultado se perderia, calcula o que aconteceria gerando a chave de novo, para
   * a pessoa decidir com tudo à vista (`forte`).
   */
  function planejarParaTela(novas: Pair[]): PlanoParaTela {
    const chave = chaveComDuplas();
    const estrito = planejarDuplasTardias(chave, novas);
    if (estrito.ok) return { plano: estrito, forte: false };
    if (estrito.erro.code !== "TARDIA_SEM_VAGA" && estrito.erro.code !== "TARDIA_PERDERIA_RESULTADOS") {
      return { erro: estrito.erro };
    }
    const amplo = planejarDuplasTardias(chave, novas, { permitirMudarEstrutura: true, permitirPerdas: true });
    return amplo.ok ? { plano: amplo, forte: true } : { erro: amplo.erro };
  }

  /** O que a regeração faz, em linhas: chave maior e/ou resultados apagados. */
  function descreverRegeracao(plano: PlanoOk, quem: string): { texto: string; detalhes: string[] } {
    const partes: string[] = [];
    if (plano.estruturaMudou) {
      partes.push("A chave está cheia: incluir a dupla exige gerar a chave de novo, com mais vagas.");
    }
    if (plano.perdidos.length > 0) {
      partes.push(
        plano.estruturaMudou
          ? "Os resultados que não se repetem na chave nova são apagados."
          : "A dupla que está com a vaga livre já jogou: incluir " + quem + " apaga os resultados abaixo.",
      );
    } else {
      partes.push("Nenhum resultado será apagado.");
    }
    const chave = chaveComDuplas();
    const nome = (id: string): string => {
      const d = chave.duplas.find((x) => x.id === id) ?? plano.bracket.duplas.find((x) => x.id === id);
      return d ? rotuloDupla(d) : "?";
    };
    const detalhes = plano.perdidos.slice(0, 8).map((r) => {
      const antigo = chave.matches.find((m) => m.id === r.matchId);
      const jogo = antigo?.ordemDisputa != null ? `Jogo ${antigo.ordemDisputa}` : "Jogo";
      const placar = r.placarA !== null && r.placarB !== null ? ` (${r.placarA} x ${r.placarB})` : "";
      return `${jogo}: ${nome(r.a)} x ${nome(r.b)}${placar}, venceu ${nome(r.vencedorId)}`;
    });
    if (plano.perdidos.length > 8) detalhes.push(`e mais ${plano.perdidos.length - 8}`);
    return { texto: partes.join(" "), detalhes };
  }

  function fecharPainelTardia(): void {
    painelTardia?.remove();
    painelTardia = null;
  }

  /** Painel de confirmação (alertdialog): o foco cai em Cancelar, o gesto seguro. */
  function montarPainel(opts: {
    rotulo: string;
    texto: string;
    detalhes: string[];
    confirmar: string;
    /** Confirmação que apaga ou refaz algo: botão de perigo. */
    perigo?: boolean;
    aoConfirmar: (msg: HTMLElement) => Promise<void>;
    aoCancelar: () => void;
  }): HTMLElement {
    const painel = document.createElement("div");
    painel.className = "org__dupla-edicao";
    painel.setAttribute("role", "alertdialog");
    painel.setAttribute("aria-label", opts.rotulo);
    const texto = document.createElement("p");
    texto.className = "org__dupla-wo-aviso";
    texto.textContent = opts.texto;
    painel.append(texto);
    if (opts.detalhes.length > 0) {
      const lista = document.createElement("ul");
      lista.className = "org__dupla-wo-aviso";
      for (const d of opts.detalhes) {
        const li = document.createElement("li");
        li.textContent = d;
        lista.append(li);
      }
      painel.append(lista);
    }
    const msg = document.createElement("p");
    msg.className = "org__erro";
    msg.setAttribute("role", "alert");
    const acoes = document.createElement("div");
    acoes.className = "org__dupla-acoes";
    const confirmar = document.createElement("button");
    confirmar.type = "button";
    confirmar.className = opts.perigo ? "org__botao org__botao--perigo" : "org__botao org__botao--primario";
    confirmar.textContent = opts.confirmar;
    confirmar.addEventListener("click", () => {
      confirmar.disabled = true;
      void opts.aoConfirmar(msg).finally(() => {
        confirmar.disabled = false;
      });
    });
    const cancelar = document.createElement("button");
    cancelar.type = "button";
    cancelar.className = "org__botao";
    cancelar.textContent = "Cancelar";
    cancelar.addEventListener("click", opts.aoCancelar);
    acoes.append(confirmar, cancelar);
    painel.append(msg, acoes);
    return painel;
  }

  /** Dupla digitada no formulário: mostra onde ela cai e pede confirmação. */
  function prepararInclusaoTardia(
    atletaA: string,
    atletaB: string,
    vinc: { jogadorAId: string | null; jogadorBId: string | null },
  ): void {
    const dados: NovaDupla = {
      nomeDupla: gerarNomeDupla(atletaA, atletaB, agora().toISOString()),
      atletaA,
      atletaB,
      ...vinc,
    };
    const validada = validarDuplaCandidata(
      dados,
      estado.duplas.map((d) => d.nomeDupla)
    );
    if (!validada.ok) {
      mostrarErro(mensagemErro(validada.erro));
      return;
    }
    const provisoria: Pair = {
      id: "__nova__",
      nomeDupla: dados.nomeDupla,
      atletaA,
      atletaB,
      seed: 0,
      criadoEm: agora().toISOString(),
    };
    const calculo = planejarParaTela([provisoria]);
    if ("erro" in calculo) {
      mostrarErro(mensagemErro(calculo.erro));
      return;
    }
    const { plano, forte } = calculo;
    const quem = rotuloDupla(provisoria);
    const regeracao = forte ? descreverRegeracao(plano, quem) : null;
    fecharPainelTardia();
    painelTardia = montarPainel({
      rotulo: `Incluir ${quem} na chave`,
      texto: regeracao
        ? `${regeracao.texto} Incluir ${quem} mesmo assim?`
        : `Incluir ${quem} na chave? Ela ocupa uma vaga livre do sorteio; os resultados já lançados continuam valendo.`,
      detalhes: [...descreverEncaixes(plano), ...(regeracao?.detalhes ?? [])],
      confirmar: forte ? "Gerar a chave de novo e incluir" : "Incluir na chave",
      perigo: forte,
      aoConfirmar: (msg) => incluirNaChave([dados], msg, forte ? plano : null),
      aoCancelar: fecharPainelTardia,
    });
    form?.after(painelTardia);
    painelTardia.querySelector<HTMLButtonElement>("button:last-of-type")?.focus();
  }

  /** Dupla que já estava no cadastro, fora da chave: pede confirmação dentro da linha. */
  function abrirConfirmacaoForaDaChave(dupla: Pair, li: HTMLElement): void {
    li.replaceChildren();
    li.classList.add("org__dupla--editando");
    const calculo = planejarParaTela([]);
    const quem = rotuloDupla(dupla);
    const painel = montarPainel({
      rotulo: `Incluir ${quem} na chave`,
      texto:
        "erro" in calculo
          ? mensagemErro(calculo.erro)
          : calculo.forte
            ? `${descreverRegeracao(calculo.plano, quem).texto} Incluir ${quem} mesmo assim?`
            : `Incluir ${quem} na chave? Ela ocupa uma vaga livre do sorteio; os resultados já lançados continuam valendo.`,
      detalhes:
        "erro" in calculo
          ? []
          : [
              ...descreverEncaixes(calculo.plano),
              ...(calculo.forte ? descreverRegeracao(calculo.plano, quem).detalhes : []),
            ],
      confirmar: "erro" in calculo ? "Incluir na chave" : calculo.forte ? "Gerar a chave de novo e incluir" : "Incluir na chave",
      perigo: !("erro" in calculo) && calculo.forte,
      aoConfirmar: (msg) => incluirNaChave([], msg, "erro" in calculo || !calculo.forte ? null : calculo.plano),
      aoCancelar: () => {
        confirmandoTardiaId = null;
        render();
      },
    });
    li.append(painel);
    painel.querySelector<HTMLButtonElement>("button:last-of-type")?.focus();
  }

  /** Grava a inclusão (a store recalcula tudo com o estado mais novo do banco). */
  async function incluirNaChave(
    novas: NovaDupla[],
    msg: HTMLElement,
    /** Presente quando a pessoa confirmou gerar a chave de novo (com a lista de perdas que viu). */
    regeracao: PlanoOk | null = null,
  ): Promise<void> {
    if (ocupado || estado.bracket === null) return;
    msg.textContent = "";
    travar(true);
    try {
      const anterior = estado.bracket;
      const res = await store.incluirDuplasTardias(
        ref,
        novas,
        regeracao
          ? {
              permitirMudarEstrutura: true,
              permitirPerdas: true,
              // só aceita perder o que viu na prévia
              maxPerdas: regeracao.perdidos.length,
            }
          : {},
      );
      if (!res.ok) {
        const texto = mensagemErro(res.erro);
        msg.textContent = texto;
        avisar({ texto, tipo: "erro" });
        return;
      }
      const { bracket, incluidas } = res.valor;
      const porId = new Map(incluidas.map((d) => [d.id, d]));
      const jaTinha = new Set(estado.duplas.map((d) => d.id));
      estado.duplas = listarDuplasOrdenadas([
        ...estado.duplas.map((d) => porId.get(d.id) ?? d),
        ...incluidas.filter((d) => !jaTinha.has(d.id)),
      ]);
      for (const n of novas) {
        const criada = incluidas.find((d) => d.nomeDupla === n.nomeDupla);
        if (criada) {
          estado.vinculos[criada.id] = { jogadorAId: n.jogadorAId ?? null, jogadorBId: n.jogadorBId ?? null };
        }
      }
      estado.bracket = bracket;
      if (novas.length > 0) {
        form?.reset();
        deps.seletor()?.limpar();
        ligadoRascunho?.limpar();
        esconderAviso();
      }
      confirmandoTardiaId = null;
      fecharPainelTardia();
      render();
      deps.aoMudar();
      const nomes = incluidas.map((d) => rotuloDupla(d)).join(", ");
      avisar({
        texto:
          incluidas.length === 1
            ? `Dupla ${nomes} incluída na chave.`
            : `${incluidas.length} duplas incluídas na chave: ${nomes}.`,
      });
      if (anterior) await deps.aoIncluirNaChave?.(anterior, bracket);
    } finally {
      travar(false);
    }
  }

  // ----------------------------------------------------------------------
  // W.O. / desistência (com o chaveamento já gerado)
  // ----------------------------------------------------------------------
  /**
   * Chave já gerada, mas sem nenhum placar: remover a dupla descarta a chave
   * (a pessoa gera de novo). Pede confirmação antes.
   */
  function abrirConfirmacaoRemocao(dupla: Pair, li: HTMLElement): void {
    li.replaceChildren();
    li.classList.add("org__dupla--editando");

    const painel = document.createElement("div");
    painel.className = "org__dupla-edicao";
    painel.setAttribute("role", "alertdialog");
    painel.setAttribute("aria-label", `Confirmar a remoção da dupla ${rotuloDupla(dupla)}`);

    const texto = document.createElement("p");
    texto.className = "org__dupla-wo-aviso";
    texto.textContent =
      `Remover ${rotuloDupla(dupla)}? O chaveamento desta categoria será descartado ` +
      "(nenhum placar foi lançado) e você precisará gerá-lo de novo. Duplas em W.O. continuam " +
      "fora no novo sorteio. Isso não pode ser desfeito.";

    const msg = document.createElement("p");
    msg.className = "org__erro";
    msg.setAttribute("role", "alert");

    const acoes = document.createElement("div");
    acoes.className = "org__dupla-acoes";
    const confirmar = document.createElement("button");
    confirmar.type = "button";
    confirmar.className = "org__botao org__botao--perigo";
    confirmar.textContent = "Remover e descartar a chave";
    confirmar.addEventListener("click", () => {
      confirmar.disabled = true;
      void removerComChave(dupla, msg).finally(() => {
        confirmar.disabled = false;
      });
    });
    const cancelar = document.createElement("button");
    cancelar.type = "button";
    cancelar.className = "org__botao";
    cancelar.textContent = "Cancelar";
    cancelar.addEventListener("click", () => {
      confirmandoRemocaoId = null;
      render();
    });
    acoes.append(confirmar, cancelar);

    painel.append(texto, msg, acoes);
    li.append(painel);
    cancelar.focus(); // o foco cai no gesto seguro, não no destrutivo
  }

  async function removerComChave(dupla: Pair, msg: HTMLElement): Promise<void> {
    if (ocupado) return;
    msg.textContent = "";
    travar(true);
    try {
      const res = await store.removerDuplaDescartandoChave(ref, dupla.id);
      if (!res.ok) {
        const texto = mensagemErro(res.erro);
        msg.textContent = texto;
        avisar({ texto, tipo: "erro" });
        return;
      }
      estado.duplas = estado.duplas.filter((d) => d.id !== dupla.id);
      delete estado.vinculos[dupla.id];
      estado.bracket = null;
      confirmandoRemocaoId = null;
      render();
      deps.aoMudar();
      avisar({
        texto: `Dupla ${rotuloDupla(dupla)} removida. O chaveamento foi descartado: gere-o de novo.`,
      });
    } finally {
      travar(false);
    }
  }

  function abrirConfirmacaoWO(dupla: Pair, li: HTMLElement): void {
    li.replaceChildren();
    li.classList.add("org__dupla--editando");

    const painel = document.createElement("div");
    painel.className = "org__dupla-edicao";
    painel.setAttribute("role", "alertdialog");
    painel.setAttribute("aria-label", `Confirmar W.O. da dupla ${rotuloDupla(dupla)}`);

    const texto = document.createElement("p");
    texto.className = "org__dupla-wo-aviso";
    texto.textContent =
      `Marcar ${rotuloDupla(dupla)} como W.O.? Os jogos que ela ainda não disputou ` +
      "serão dados como vitória dos adversários, que avançam. Os jogos já decididos " +
      "continuam valendo. Isso não pode ser desfeito.";

    const msg = document.createElement("p");
    msg.className = "org__erro";
    msg.setAttribute("role", "alert");

    const acoes = document.createElement("div");
    acoes.className = "org__dupla-acoes";
    const confirmar = document.createElement("button");
    confirmar.type = "button";
    confirmar.className = "org__botao org__botao--perigo";
    confirmar.textContent = "Confirmar W.O.";
    confirmar.addEventListener("click", () => {
      confirmar.disabled = true;
      void marcarWO(dupla, msg).finally(() => {
        confirmar.disabled = false;
      });
    });
    const cancelar = document.createElement("button");
    cancelar.type = "button";
    cancelar.className = "org__botao";
    cancelar.textContent = "Cancelar";
    cancelar.addEventListener("click", () => {
      confirmandoWoId = null;
      render();
    });
    acoes.append(confirmar, cancelar);

    painel.append(texto, msg, acoes);
    li.append(painel);
    cancelar.focus(); // o foco cai no gesto seguro, não no destrutivo
  }

  async function marcarWO(dupla: Pair, msg: HTMLElement): Promise<void> {
    if (ocupado) return;
    msg.textContent = "";
    travar(true);
    try {
      const anterior = estado.bracket;
      const res = await store.marcarDuplaWO(ref, dupla.id);
      if (!res.ok) {
        const texto = mensagemErro(res.erro);
        msg.textContent = texto;
        avisar({ texto, tipo: "erro" });
        return;
      }
      const atual = res.valor;
      estado.bracket = atual;
      estado.duplas = listarDuplasOrdenadas(
        estado.duplas.map((d) => {
          const woEm = atual.duplas.find((x) => x.id === d.id)?.woEm;
          return woEm ? { ...d, woEm } : d;
        })
      );
      confirmandoWoId = null;
      render();
      deps.aoMudar();
      const antes = new Set((anterior?.matches ?? []).filter((m) => m.wo === true).map((m) => m.id));
      const resolvidos = atual.matches.filter((m) => m.wo === true && !antes.has(m.id)).length;
      const detalhe =
        resolvidos === 0
          ? ""
          : resolvidos === 1
            ? " 1 jogo foi dado como vitória do adversário."
            : ` ${resolvidos} jogos foram dados como vitória dos adversários.`;
      avisar({ texto: `Dupla ${rotuloDupla(dupla)} marcada como W.O.${detalhe}` });
      if (anterior) await deps.aoMarcarWO?.(anterior, atual);
    } finally {
      travar(false);
    }
  }

  // ----------------------------------------------------------------------
  // Desenho da lista
  // ----------------------------------------------------------------------
  // Depois do chaveamento gerado a lista é só consulta: começa recolhida.
  let listaAberta = false;
  const alternar = q<HTMLButtonElement>(secao, "[data-alternar-duplas]");
  alternar?.addEventListener("click", () => {
    listaAberta = !listaAberta;
    render();
  });

  function render(): void {
    const travadas = estado.bracket !== null;
    const contagem = q<HTMLElement>(secao, "[data-contagem-duplas]");
    if (contagem) {
      const vinculadas = estado.duplas.filter((d) => {
        const v = estado.vinculos[d.id];
        return v && (v.jogadorAId || v.jogadorBId);
      }).length;
      contagem.textContent =
        textoContagem(estado.duplas.length) +
        (vinculadas > 0 ? ` ${vinculadas} vinculada${vinculadas === 1 ? "" : "s"} ao cadastro.` : "");
    }
    if (!lista) return;
    lista.replaceChildren();

    const recolhivel = travadas && estado.duplas.length > 0;
    const recolhida = recolhivel && !listaAberta;
    lista.hidden = recolhida;
    lista.classList.toggle("org__duplas--editavel", !travadas);
    if (alternar) {
      alternar.hidden = !recolhivel;
      alternar.setAttribute("aria-expanded", String(!recolhida));
      alternar.textContent = recolhida ? "Ver lista" : "Recolher lista";
    }
    const avisoTravada = q<HTMLElement>(secao, "[data-aviso-chaveamento]");
    if (avisoTravada) avisoTravada.hidden = !travadas || estado.duplas.length === 0;

    if (editandoId !== null && !estado.duplas.some((d) => d.id === editandoId)) editandoId = null;
    if (
      confirmandoWoId !== null &&
      (!travadas || !estado.duplas.some((d) => d.id === confirmandoWoId && !d.woEm))
    ) {
      confirmandoWoId = null;
    }
    if (
      confirmandoRemocaoId !== null &&
      (!travadas ||
        temJogoDisputado(estado.bracket) ||
        !estado.duplas.some((d) => d.id === confirmandoRemocaoId))
    ) {
      confirmandoRemocaoId = null;
    }
    if (!travadas) fecharPainelTardia();

    // Com a chave gerada, as duplas inscritas depois do sorteio ainda não estão
    // nela: ficam marcadas e ganham o botão "Incluir".
    const foraDaChave = travadas
      ? new Set(duplasForaDaChave(chaveComDuplas()).map((d) => d.id))
      : new Set<string>();
    if (confirmandoTardiaId !== null && !foraDaChave.has(confirmandoTardiaId)) {
      confirmandoTardiaId = null;
    }

    const semPlacares = travadas && !temJogoDisputado(estado.bracket);
    for (const dupla of estado.duplas) {
      const li = document.createElement("li");
      li.className = "org__dupla";
      li.dataset.duplaId = dupla.id;

      if (dupla.id === editandoId) {
        lista.append(li);
        abrirEdicao(dupla, li);
        continue;
      }

      if (dupla.id === confirmandoWoId) {
        lista.append(li);
        abrirConfirmacaoWO(dupla, li);
        continue;
      }

      if (dupla.id === confirmandoRemocaoId) {
        lista.append(li);
        abrirConfirmacaoRemocao(dupla, li);
        continue;
      }
      if (dupla.id === confirmandoTardiaId) {
        lista.append(li);
        abrirConfirmacaoForaDaChave(dupla, li);
        continue;
      }

      const info = document.createElement("div");
      info.className = "org__dupla-info";
      const nome = document.createElement("span");
      nome.className = "org__dupla-nome";
      nome.textContent = rotuloDupla(dupla);
      info.append(nome);
      if (dupla.woEm) {
        // Saiu por desistência/W.O.: continua na lista, marcada.
        li.classList.add("org__dupla--wo");
        const selo = document.createElement("span");
        selo.className = "org__dupla-wo";
        selo.textContent = "W.O.";
        selo.title = "Saiu do campeonato (desistência ou W.O.)";
        info.append(selo);
      }
      if (foraDaChave.has(dupla.id)) {
        li.classList.add("org__dupla--fora");
        const selo = document.createElement("span");
        selo.className = "org__dupla-wo org__dupla-fora";
        selo.textContent = "fora da chave";
        selo.title = "Inscrita depois do sorteio: ainda não está na chave";
        info.append(selo);
      }
      const v = estado.vinculos[dupla.id];
      if (v && (v.jogadorAId || v.jogadorBId)) {
        // Ícone no lugar do texto; o texto fica na dica e no leitor de tela.
        const completa = Boolean(v.jogadorAId && v.jogadorBId);
        const texto = completa ? "Vinculada ao cadastro" : "Parcialmente vinculada ao cadastro";
        const marca = document.createElement("span");
        marca.className = "org__dupla-vinculo" + (completa ? "" : " org__dupla-vinculo--parcial");
        marca.setAttribute("role", "img");
        marca.setAttribute("aria-label", texto);
        marca.title = texto;
        marca.innerHTML =
          '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
          '<circle cx="8" cy="5" r="3" fill="currentColor"/>' +
          '<path d="M2 15c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5" fill="currentColor"/></svg>';
        info.append(marca);
      }
      li.append(info);

      {
        const acoes = document.createElement("div");
        acoes.className = "org__dupla-acoes";
        // Corrigir os atletas vale sempre: o chaveamento só guarda o id da dupla.
        const editar = document.createElement("button");
        editar.type = "button";
        editar.className = "org__acao-linha";
        editar.textContent = "✎";
        editar.title = "Editar";
        editar.setAttribute("aria-label", `Editar dupla ${rotuloDupla(dupla)}`);
        editar.addEventListener("click", () => {
          editandoId = dupla.id;
          render();
        });
        acoes.append(editar);
        if (!travadas) {
          const rem = document.createElement("button");
          rem.type = "button";
          rem.className = "org__acao-linha org__remover";
          rem.textContent = "✕";
          rem.title = "Remover";
          rem.setAttribute("aria-label", `Remover dupla ${rotuloDupla(dupla)}`);
          rem.addEventListener("click", () => void remover(dupla));
          acoes.append(rem);
        } else if (semPlacares) {
          // Chave gerada, mas ninguém jogou: dá para remover descartando a chave.
          const rem = document.createElement("button");
          rem.type = "button";
          rem.className = "org__acao-linha org__remover";
          rem.textContent = "✕";
          rem.title = "Remover (descarta o chaveamento)";
          rem.setAttribute("aria-label", `Remover dupla ${rotuloDupla(dupla)} e descartar o chaveamento`);
          rem.addEventListener("click", () => {
            if (ocupado) return;
            confirmandoRemocaoId = dupla.id;
            render();
          });
          acoes.append(rem);
        }
        if (travadas && foraDaChave.has(dupla.id)) {
          const incluir = document.createElement("button");
          incluir.type = "button";
          incluir.className = "org__wo-botao org__tardia-botao";
          incluir.textContent = "Incluir";
          incluir.title = "Incluir esta dupla na chave";
          incluir.setAttribute("aria-label", `Incluir dupla ${rotuloDupla(dupla)} na chave`);
          incluir.addEventListener("click", () => {
            if (ocupado) return;
            confirmandoTardiaId = dupla.id;
            render();
          });
          acoes.append(incluir);
        } else if (travadas && !dupla.woEm) {
          // Com o chaveamento gerado não dá para remover, mas dá para tirar a
          // dupla da disputa (desistência/W.O.), com confirmação.
          const botaoWo = document.createElement("button");
          botaoWo.type = "button";
          botaoWo.className = "org__wo-botao";
          botaoWo.textContent = "W.O.";
          botaoWo.title = "Marcar desistência ou W.O.";
          botaoWo.setAttribute("aria-label", `Marcar dupla ${rotuloDupla(dupla)} como W.O.`);
          botaoWo.addEventListener("click", () => {
            if (ocupado) return;
            confirmandoWoId = dupla.id;
            render();
          });
          acoes.append(botaoWo);
        }
        li.append(acoes);
      }
      lista.append(li);
    }
  }

  return { render };
}
