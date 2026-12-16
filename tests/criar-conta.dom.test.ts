// @vitest-environment happy-dom
//
// Tela /criar-conta: validações locais, conta nova, e-mail já cadastrado e redirecionamento seguro.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { iniciarCriarConta } from "../src/scripts/criar-conta";
import type { AuthStore } from "../src/store/authStore";

const tick = () => new Promise((r) => setTimeout(r, 0));
const t = (s: string) => document.querySelector(s)!.textContent;
const el = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;

function montar() {
  document.body.innerHTML = `
    <p data-criar-estado>Verificando…</p>
    <div data-criar-formulario hidden>
      <form data-criar-form>
        <input data-criar-email type="email" />
        <input data-criar-senha type="password" />
        <input data-criar-confirma type="password" />
        <button type="submit" data-criar-enviar>Criar conta</button>
      </form>
      <p data-criar-erro></p>
      <p data-criar-atalhos hidden>
        <a data-criar-entrar href="/entrar">Entrar</a>
        <a data-criar-esqueci href="/entrar">Esqueci</a>
      </p>
      <p data-criar-sucesso></p>
      <a data-criar-ja-tem href="/entrar">Entrar</a>
    </div>`;
}

function storeFalsa(o: { sessao?: boolean; criar?: unknown } = {}) {
  const ouvintes: Array<(s: unknown) => void> = [];
  const store = {
    sessaoAtual: vi.fn(async () => ({ ok: true, valor: o.sessao ? { userId: "u", email: "a@b.c" } : null })),
    aoMudarSessao: vi.fn((cb: (s: unknown) => void) => (ouvintes.push(cb), () => {})),
    criarConta: vi.fn(async () => o.criar ?? { ok: true, valor: { confirmarEmail: false } }),
  } as unknown as AuthStore;
  return { store, ouvintes };
}

const preencher = (email: string, senha: string, confirma = senha) => {
  el<HTMLInputElement>("[data-criar-email]").value = email;
  el<HTMLInputElement>("[data-criar-senha]").value = senha;
  el<HTMLInputElement>("[data-criar-confirma]").value = confirma;
};
const enviar = async () => {
  el<HTMLFormElement>("[data-criar-form]").dispatchEvent(new Event("submit", { cancelable: true }));
  await tick();
};

describe("/criar-conta", () => {
  beforeEach(montar);

  it("visitante vê o formulário", async () => {
    await iniciarCriarConta({ store: storeFalsa().store, volta: null, irPara: vi.fn() });
    expect(el("[data-criar-formulario]").hidden).toBe(false);
    expect(el("[data-criar-estado]").hidden).toBe(true);
  });

  it("conta nova entra na hora e vai para /conta", async () => {
    const irPara = vi.fn();
    const { store } = storeFalsa();
    await iniciarCriarConta({ store, volta: null, irPara });
    preencher("ana@x.com", "segredo1");
    await enviar();
    expect(store.criarConta).toHaveBeenCalledWith("ana@x.com", "segredo1", undefined);
    expect(irPara).toHaveBeenCalledWith("/conta");
  });

  it("repassa a volta segura à store e ao redirecionamento", async () => {
    const irPara = vi.fn();
    const { store } = storeFalsa();
    await iniciarCriarConta({ store, volta: "/gerenciar_jogadores", irPara });
    preencher("ana@x.com", "segredo1");
    await enviar();
    expect(store.criarConta).toHaveBeenCalledWith("ana@x.com", "segredo1", "/gerenciar_jogadores");
    expect(irPara).toHaveBeenCalledWith("/gerenciar_jogadores");
  });

  it("volta maliciosa é ignorada (open redirect)", async () => {
    for (const ruim of ["https://evil.com", "//evil.com", "/\\evil.com", "javascript:alert(1)"]) {
      montar();
      const irPara = vi.fn();
      const { store } = storeFalsa();
      await iniciarCriarConta({ store, volta: ruim, irPara });
      preencher("ana@x.com", "segredo1");
      await enviar();
      expect(store.criarConta).toHaveBeenCalledWith("ana@x.com", "segredo1", undefined);
      expect(irPara).toHaveBeenCalledWith("/conta");
    }
  });

  it("senha curta: mostra o erro e não chama a store", async () => {
    const { store } = storeFalsa();
    await iniciarCriarConta({ store, volta: null, irPara: vi.fn() });
    preencher("ana@x.com", "123");
    await enviar();
    expect(t("[data-criar-erro]")).toContain("6 a 72");
    expect(store.criarConta).not.toHaveBeenCalled();
  });

  it("senhas diferentes: mostra o erro e não chama a store", async () => {
    const { store } = storeFalsa();
    await iniciarCriarConta({ store, volta: null, irPara: vi.fn() });
    preencher("ana@x.com", "segredo1", "segredo2");
    await enviar();
    expect(t("[data-criar-erro]")).toBe("As senhas não são iguais.");
    expect(store.criarConta).not.toHaveBeenCalled();
  });

  it("e-mail já cadastrado: mensagem clara, com atalhos e a volta preservada", async () => {
    const irPara = vi.fn();
    const { store } = storeFalsa({ criar: { ok: false, erro: { code: "EMAIL_JA_CADASTRADO" } } });
    await iniciarCriarConta({ store, volta: "/conta", irPara });
    preencher("ana@x.com", "segredo1");
    await enviar();
    expect(t("[data-criar-erro]")).toContain("Esse e-mail já tem conta");
    expect(el("[data-criar-atalhos]").hidden).toBe(false);
    expect(el("[data-criar-entrar]").getAttribute("href")).toBe("/entrar?volta=%2Fconta");
    expect(el("[data-criar-esqueci]").getAttribute("href")).toBe("/entrar?volta=%2Fconta");
    expect(el("[data-criar-ja-tem]").getAttribute("href")).toBe("/entrar?volta=%2Fconta");
    expect(irPara).not.toHaveBeenCalled();
    expect(el<HTMLButtonElement>("[data-criar-enviar]").disabled).toBe(false);
  });

  it("outro erro (rede) mostra a mensagem, sem atalhos", async () => {
    const { store } = storeFalsa({ criar: { ok: false, erro: { code: "FALHA_REDE" } } });
    await iniciarCriarConta({ store, volta: null, irPara: vi.fn() });
    preencher("ana@x.com", "segredo1");
    await enviar();
    expect(t("[data-criar-erro]")).toMatch(/conexão/i);
    expect(el("[data-criar-atalhos]").hidden).toBe(true);
  });

  it("confirmação de e-mail ligada: avisa para confirmar e não redireciona", async () => {
    const irPara = vi.fn();
    const { store } = storeFalsa({ criar: { ok: true, valor: { confirmarEmail: true } } });
    await iniciarCriarConta({ store, volta: null, irPara });
    preencher("Ana@X.com", "segredo1");
    await enviar();
    expect(t("[data-criar-sucesso]")).toContain("ana@x.com");
    expect(t("[data-criar-sucesso]")).toContain("confirmação");
    expect(irPara).not.toHaveBeenCalled();
  });

  it("já logado: redireciona sem mostrar o formulário", async () => {
    const irPara = vi.fn();
    await iniciarCriarConta({ store: storeFalsa({ sessao: true }).store, volta: "/jogadores", irPara });
    expect(irPara).toHaveBeenCalledWith("/jogadores");
    expect(el("[data-criar-formulario]").hidden).toBe(true);
  });

  it("login concluído depois também redireciona", async () => {
    const irPara = vi.fn();
    const { store, ouvintes } = storeFalsa();
    await iniciarCriarConta({ store, volta: null, irPara });
    ouvintes[0]({ userId: "u", email: "a@b.c" });
    expect(irPara).toHaveBeenCalledWith("/conta");
  });
});
