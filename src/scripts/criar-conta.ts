// src/scripts/criar-conta.ts
//
// Tela /criar-conta: cria a conta com e-mail e senha. Com a confirmação de
// e-mail desligada no Supabase a conta já entra; com ela ligada, mostra o aviso
// para confirmar o e-mail. Quem já está logado segue para o destino.
//
// O destino vem de `?volta=` e é validado contra open redirect (caminhoSeguro).

import type { AuthStore } from "../store/authStore";
import { caminhoSeguro, normalizarEmail, validarSenha } from "../domain/auth/validation";
import { mensagemAuth } from "../domain/auth/mensagens";
import { hrefConta, hrefEntrar } from "./rotas-auth";

export interface OpcoesCriarConta {
  store: AuthStore;
  /** Valor bruto de `?volta=` (null quando ausente). */
  volta: string | null;
  raiz?: ParentNode;
  irPara?: (url: string) => void;
}

export async function iniciarCriarConta(opcoes: OpcoesCriarConta): Promise<void> {
  const { store } = opcoes;
  const raiz = opcoes.raiz ?? document;
  const irPara = opcoes.irPara ?? ((url: string) => window.location.replace(url));
  const q = <T extends HTMLElement>(sel: string) => raiz.querySelector<T>(sel);

  const estado = q("[data-criar-estado]");
  const formulario = q("[data-criar-formulario]");
  const form = q<HTMLFormElement>("[data-criar-form]");
  const campoEmail = q<HTMLInputElement>("[data-criar-email]");
  const campoSenha = q<HTMLInputElement>("[data-criar-senha]");
  const campoConfirma = q<HTMLInputElement>("[data-criar-confirma]");
  const enviar = q<HTMLButtonElement>("[data-criar-enviar]");
  const erro = q("[data-criar-erro]");
  const atalhos = q("[data-criar-atalhos]");
  const sucesso = q("[data-criar-sucesso]");
  const linkEntrar = q<HTMLAnchorElement>("[data-criar-entrar]");
  const linkEsqueci = q<HTMLAnchorElement>("[data-criar-esqueci]");
  const linkJaTem = q<HTMLAnchorElement>("[data-criar-ja-tem]");

  // Destino seguro. `voltaSegura` só é repassada quando existe.
  const voltaSegura = caminhoSeguro(opcoes.volta, "");
  const destino = voltaSegura || hrefConta();

  // Os links para /entrar levam a volta junto.
  const hrefLogin = hrefEntrar(voltaSegura || undefined);
  for (const a of [linkEntrar, linkEsqueci, linkJaTem]) a?.setAttribute("href", hrefLogin);

  const mostrarErro = (texto: string, comAtalhos = false) => {
    if (sucesso) sucesso.textContent = "";
    if (erro) erro.textContent = texto;
    if (atalhos) atalhos.hidden = !comAtalhos;
  };

  // Já logado: não há o que criar.
  const sessao = await store.sessaoAtual();
  if (sessao.ok && sessao.valor) {
    if (estado) estado.textContent = "Você já está logado. Redirecionando…";
    irPara(destino);
    return;
  }

  store.aoMudarSessao((nova) => {
    if (nova) irPara(destino);
  });

  if (estado) estado.hidden = true;
  if (formulario) formulario.hidden = false;
  if (!sessao.ok) mostrarErro(mensagemAuth(sessao.erro));

  form?.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    if (!campoEmail || !campoSenha || !campoConfirma || !enviar) return;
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
    const email = campoEmail.value;
    const r = await store.criarConta(email, senha, voltaSegura || undefined);
    enviar.disabled = false;

    if (!r.ok) {
      mostrarErro(mensagemAuth(r.erro), r.erro.code === "EMAIL_JA_CADASTRADO");
      return;
    }
    if (!r.valor.confirmarEmail) {
      irPara(destino);
      return;
    }
    // Confirmação de e-mail ligada no Supabase: a conta só vale depois do link.
    if (sucesso) {
      sucesso.textContent = `Enviamos um e-mail de confirmação para ${normalizarEmail(email)}. Abra o e-mail e toque no link para ativar a conta.`;
    }
  });
}
