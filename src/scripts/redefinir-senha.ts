// src/scripts/redefinir-senha.ts
//
// Tela /redefinir-senha: destino do link "Esqueci minha senha". O cliente do
// Supabase processa o link ao iniciar e abre uma sessão de recuperação; com ela
// a pessoa define a nova senha. Diferente de /entrar, esta tela NÃO redireciona
// só por haver sessão (senão o link levaria a pessoa embora antes de digitar).

import type { AuthStore } from "../store/authStore";
import type { Sessao } from "../domain/auth/types";
import { mensagemAuth } from "../domain/auth/mensagens";
import { validarSenha } from "../domain/auth/validation";
import { hrefConta } from "./rotas-auth";

export interface OpcoesRedefinirSenha {
  store: AuthStore;
  raiz?: ParentNode;
  irPara?: (url: string) => void;
  /** Quanto esperar a sessão do link antes de dizer que ele é inválido. */
  esperaSessaoMs?: number;
  /** Pausa entre mostrar o sucesso e ir para "Minha conta". */
  atrasoRedirecionarMs?: number;
}

export async function iniciarRedefinirSenha(opcoes: OpcoesRedefinirSenha): Promise<void> {
  const { store } = opcoes;
  const raiz = opcoes.raiz ?? document;
  const irPara = opcoes.irPara ?? ((url: string) => window.location.replace(url));
  const esperaSessaoMs = opcoes.esperaSessaoMs ?? 3000;
  const atrasoRedirecionarMs = opcoes.atrasoRedirecionarMs ?? 1500;
  const q = <T extends HTMLElement>(sel: string) => raiz.querySelector<T>(sel);

  const estado = q("[data-redef-estado]");
  const formulario = q("[data-redef-formulario]");
  const form = q<HTMLFormElement>("[data-redef-form]");
  const campoSenha = q<HTMLInputElement>("[data-redef-senha]");
  const campoConfirma = q<HTMLInputElement>("[data-redef-confirma]");
  const enviar = q<HTMLButtonElement>("[data-redef-enviar]");
  const erro = q("[data-redef-erro]");
  const sucesso = q("[data-redef-sucesso]");
  const voltar = q("[data-redef-voltar]");

  const mostrarErro = (texto: string) => {
    if (sucesso) sucesso.textContent = "";
    if (erro) erro.textContent = texto;
  };

  // 1) Espera a sessão de recuperação (já pronta ou chegando em instantes).
  const sessaoInicial = await store.sessaoAtual();
  let sessao: Sessao | null = sessaoInicial.ok ? sessaoInicial.valor : null;
  if (!sessao) {
    sessao = await new Promise<Sessao | null>((resolver) => {
      let cancelar: () => void = () => {};
      const fim = setTimeout(() => {
        cancelar();
        resolver(null);
      }, esperaSessaoMs);
      cancelar = store.aoMudarSessao((nova) => {
        if (!nova) return;
        clearTimeout(fim);
        cancelar();
        resolver(nova);
      });
    });
  }

  if (!sessao) {
    if (estado) {
      estado.textContent = "Link inválido ou expirado. Peça um novo em “Esqueci minha senha”.";
    }
    if (voltar) voltar.hidden = false;
    return;
  }

  if (estado) estado.hidden = true;
  if (formulario) formulario.hidden = false;

  // 2) Define a nova senha.
  form?.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    if (!campoSenha || !campoConfirma || !enviar) return;
    const senha = campoSenha.value;
    if (!validarSenha(senha)) {
      mostrarErro(mensagemAuth({ code: "SENHA_INVALIDA" }));
      return;
    }
    if (senha !== campoConfirma.value) {
      mostrarErro("As senhas não são iguais.");
      return;
    }
    enviar.disabled = true;
    mostrarErro("");
    const r = await store.definirSenha(senha);
    if (!r.ok) {
      enviar.disabled = false;
      mostrarErro(mensagemAuth(r.erro));
      return;
    }
    // Sucesso: mantém o botão desabilitado (evita reenvio) e segue para a conta.
    if (sucesso) sucesso.textContent = "Senha alterada! Levando você para a sua conta…";
    setTimeout(() => irPara(hrefConta()), atrasoRedirecionarMs);
  });
}
