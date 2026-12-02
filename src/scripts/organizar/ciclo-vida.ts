// src/scripts/organizar/ciclo-vida.ts
//
// Selo de situação e botões do ciclo de vida do campeonato na tela de organizar:
// "Iniciar campeonato", "Voltar para rascunho" e "Finalizar campeonato".
//
// Marcação esperada (ver components/CicloDeVida.astro), dentro da raiz [data-ciclo]:
//   [data-ciclo-selo] [data-ciclo-ajuda] [data-ciclo-status]
//   [data-ciclo-iniciar] [data-ciclo-voltar] [data-ciclo-finalizar]
//   [data-ciclo-confirmacao] [data-ciclo-confirmacao-texto]
//   [data-ciclo-confirmar] [data-ciclo-cancelar]
//
// Iniciar e Finalizar pedem confirmação (painel inline, no padrão da exclusão de
// jogador). Voltar para rascunho é imediato: é reversível e o banco só permite
// quando nenhum placar foi lançado. O sorteio e a edição das chaves NÃO dependem
// do estado: este módulo não toca neles.

import { mensagemDoErro } from "../../domain/campeonatos/mensagens";
import {
  avaliarInicio,
  avaliarVoltaParaRascunho,
  rotuloStatus,
  type StatusCampeonato,
} from "../../domain/campeonatos/status";
import type { CampeonatoStore, CicloDeVida } from "../../store/campeonatoStore";

export interface DepsCicloDeVida {
  store: Pick<CampeonatoStore, "obterCicloDeVida" | "iniciar" | "voltarParaRascunho" | "finalizar">;
  campeonatoId: string;
  /** Raiz da marcação (padrão: o primeiro [data-ciclo] do documento). */
  raiz?: ParentNode;
}

type Acao = "iniciar" | "finalizar";

const AJUDA: Record<StatusCampeonato, string> = {
  rascunho:
    "O público ainda não vê o chaveamento em “Acompanhar partidas”. Monte e refaça os sorteios à vontade e, quando estiver pronto, inicie o campeonato.",
  em_andamento:
    "O chaveamento está liberado ao público em “Acompanhar partidas”. Você ainda pode regenerar e editar as chaves.",
  finalizado: "Campeonato finalizado. O chaveamento e o ranking seguem visíveis ao público.",
};

const CONFIRMACAO: Record<Acao, string> = {
  iniciar:
    "Iniciar o campeonato libera o chaveamento para o público em “Acompanhar partidas”. Deseja iniciar agora?",
  finalizar:
    "Finalizar marca o campeonato como encerrado e não pode ser desfeito por aqui. Deseja finalizar agora?",
};

const SEM_CHAVEAMENTO = "Gere o chaveamento de ao menos uma categoria para poder iniciar o campeonato.";
const COM_PLACARES = "Já há placares lançados, então não dá mais para voltar para rascunho.";

/** Liga o ciclo de vida do campeonato. Nunca lança; erros viram mensagem na tela. */
export async function iniciarCicloDeVida(deps: DepsCicloDeVida): Promise<void> {
  const escopo: ParentNode = deps.raiz ?? document;
  const raiz = escopo.querySelector<HTMLElement>("[data-ciclo]");
  if (!raiz) return;

  const q = <T extends HTMLElement>(seletor: string): T | null => raiz.querySelector<T>(seletor);
  const selo = q("[data-ciclo-selo]");
  const ajuda = q("[data-ciclo-ajuda]");
  const aviso = q("[data-ciclo-status]");
  const btnIniciar = q<HTMLButtonElement>("[data-ciclo-iniciar]");
  const btnVoltar = q<HTMLButtonElement>("[data-ciclo-voltar]");
  const btnFinalizar = q<HTMLButtonElement>("[data-ciclo-finalizar]");
  const painel = q("[data-ciclo-confirmacao]");
  const painelTexto = q("[data-ciclo-confirmacao-texto]");
  const btnConfirmar = q<HTMLButtonElement>("[data-ciclo-confirmar]");
  const btnCancelar = q<HTMLButtonElement>("[data-ciclo-cancelar]");

  let atual: CicloDeVida | null = null;
  let pendente: Acao | null = null;
  let ocupado = false;

  function mensagem(texto: string, tipo: "ok" | "erro" = "ok"): void {
    if (!aviso) return;
    aviso.textContent = texto;
    aviso.dataset.tipo = tipo;
    aviso.hidden = texto === "";
  }

  function fecharConfirmacao(): void {
    pendente = null;
    if (painel) painel.hidden = true;
  }

  function mostrar(botao: HTMLButtonElement | null, visivel: boolean, habilitado = true): void {
    if (!botao) return;
    botao.hidden = !visivel;
    botao.disabled = !habilitado || ocupado;
  }

  function desenhar(): void {
    if (!atual) return;
    const { status } = atual;
    if (selo) {
      selo.textContent = rotuloStatus(status);
      selo.dataset.status = status;
    }
    raiz!.dataset.status = status;

    const podeIniciar = avaliarInicio(status, atual);
    const podeVoltar = avaliarVoltaParaRascunho(status, atual);

    mostrar(btnIniciar, status === "rascunho", podeIniciar.ok);
    mostrar(btnVoltar, status === "em_andamento", podeVoltar.ok);
    mostrar(btnFinalizar, status === "em_andamento");

    // Explica por que um botão visível está desabilitado.
    const motivos: string[] = [AJUDA[status]];
    if (status === "rascunho" && !podeIniciar.ok && podeIniciar.motivo === "SEM_CHAVEAMENTO") {
      motivos.push(SEM_CHAVEAMENTO);
    }
    if (status === "em_andamento" && !podeVoltar.ok && podeVoltar.motivo === "COM_PLACARES") {
      motivos.push(COM_PLACARES);
    }
    if (ajuda) ajuda.textContent = motivos.join(" ");
  }

  async function recarregar(): Promise<boolean> {
    const r = await deps.store.obterCicloDeVida(deps.campeonatoId);
    if (!r.ok) {
      mensagem(mensagemDoErro(r.erro), "erro");
      return false;
    }
    atual = r.valor;
    desenhar();
    return true;
  }

  async function executar(acao: Acao | "voltar"): Promise<void> {
    if (ocupado) return;
    ocupado = true;
    desenhar();
    mensagem("");
    const r =
      acao === "iniciar"
        ? await deps.store.iniciar(deps.campeonatoId)
        : acao === "finalizar"
          ? await deps.store.finalizar(deps.campeonatoId)
          : await deps.store.voltarParaRascunho(deps.campeonatoId);
    ocupado = false;
    if (!r.ok) {
      // Releia o estado: a recusa pode ter vindo de uma mudança em outra aba.
      await recarregar();
      mensagem(mensagemDoErro(r.erro), "erro");
      return;
    }
    await recarregar();
    mensagem(
      acao === "iniciar"
        ? "Campeonato iniciado. O chaveamento já está visível ao público."
        : acao === "finalizar"
          ? "Campeonato finalizado."
          : "Campeonato de volta para rascunho. O público não vê mais o chaveamento."
    );
  }

  function pedirConfirmacao(acao: Acao): void {
    if (!painel || !painelTexto) {
      void executar(acao);
      return;
    }
    pendente = acao;
    mensagem("");
    painelTexto.textContent = CONFIRMACAO[acao];
    painel.hidden = false;
    btnConfirmar?.focus();
  }

  btnIniciar?.addEventListener("click", () => pedirConfirmacao("iniciar"));
  btnFinalizar?.addEventListener("click", () => pedirConfirmacao("finalizar"));
  btnVoltar?.addEventListener("click", () => {
    fecharConfirmacao();
    void executar("voltar");
  });
  btnCancelar?.addEventListener("click", fecharConfirmacao);
  btnConfirmar?.addEventListener("click", () => {
    const acao = pendente;
    fecharConfirmacao();
    if (acao) void executar(acao);
  });

  await recarregar();
}
