// @vitest-environment happy-dom
//
// Tela /redefinir-senha: sessão do link, validações e envio da nova senha.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { iniciarRedefinirSenha } from "../src/scripts/redefinir-senha";
import type { AuthStore } from "../src/store/authStore";

const tick = () => new Promise((r) => setTimeout(r, 0));
const t = (s: string) => document.querySelector(s)!.textContent;
const el = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;

function montar() {
  document.body.innerHTML = `
    <p data-redef-estado>Verificando…</p>
    <a data-redef-voltar href="/entrar" hidden>Login</a>
    <div data-redef-formulario hidden>
      <form data-redef-form>
        <input data-redef-senha type="password" />
        <input data-redef-confirma type="password" />
        <button type="submit" data-redef-enviar>Salvar</button>
      </form>
      <p data-redef-erro></p><p data-redef-sucesso></p>
    </div>`;
}

function storeFalsa(o: { sessao?: boolean; definir?: unknown } = {}) {
  const ouvintes: Array<(s: unknown) => void> = [];
  const cancelar = vi.fn();
  const store = {
    sessaoAtual: vi.fn(async () => ({ ok: true, valor: o.sessao ? { userId: "u", email: "a@b.c" } : null })),
    aoMudarSessao: vi.fn((cb: (s: unknown) => void) => (ouvintes.push(cb), cancelar)),
    definirSenha: vi.fn(async () => o.definir ?? { ok: true, valor: undefined }),
  } as unknown as AuthStore;
  return { store, ouvintes, cancelar };
}

const preencher = (senha: string, confirma: string) => {
  el<HTMLInputElement>("[data-redef-senha]").value = senha;
  el<HTMLInputElement>("[data-redef-confirma]").value = confirma;
};
const enviar = async () => {
  el<HTMLFormElement>("[data-redef-form]").dispatchEvent(new Event("submit", { cancelable: true }));
  await tick();
};

describe("/redefinir-senha", () => {
  beforeEach(montar);
  afterEach(() => vi.useRealTimers());

  it("com a sessão do link: mostra o formulário, sem redirecionar", async () => {
    const irPara = vi.fn();
    await iniciarRedefinirSenha({ store: storeFalsa({ sessao: true }).store, irPara });
    expect(el("[data-redef-formulario]").hidden).toBe(false);
    expect(el("[data-redef-estado]").hidden).toBe(true);
    expect(irPara).not.toHaveBeenCalled();
  });

  it("sessão que chega depois (PASSWORD_RECOVERY) também libera o formulário", async () => {
    const { store, ouvintes, cancelar } = storeFalsa();
    const pronto = iniciarRedefinirSenha({ store, irPara: vi.fn(), esperaSessaoMs: 1000 });
    await tick();
    ouvintes[0]({ userId: "u", email: "a@b.c" });
    await pronto;
    expect(el("[data-redef-formulario]").hidden).toBe(false);
    expect(cancelar).toHaveBeenCalled();
  });

  it("sem sessão: link inválido ou expirado, com atalho para o login", async () => {
    const { store, cancelar } = storeFalsa();
    await iniciarRedefinirSenha({ store, irPara: vi.fn(), esperaSessaoMs: 5 });
    expect(t("[data-redef-estado]")).toContain("Link inválido ou expirado");
    expect(el("[data-redef-formulario]").hidden).toBe(true);
    expect(el("[data-redef-voltar]").hidden).toBe(false);
    expect(cancelar).toHaveBeenCalled();
  });

  it("senha curta: mostra o erro e não chama a store", async () => {
    const { store } = storeFalsa({ sessao: true });
    await iniciarRedefinirSenha({ store, irPara: vi.fn() });
    preencher("123", "123");
    await enviar();
    expect(t("[data-redef-erro]")).toContain("6 a 72");
    expect(store.definirSenha).not.toHaveBeenCalled();
  });

  it("senhas diferentes: mostra o erro e não chama a store", async () => {
    const { store } = storeFalsa({ sessao: true });
    await iniciarRedefinirSenha({ store, irPara: vi.fn() });
    preencher("segredo1", "segredo2");
    await enviar();
    expect(t("[data-redef-erro]")).toBe("As senhas não são iguais.");
    expect(store.definirSenha).not.toHaveBeenCalled();
  });

  it("sucesso: grava a senha, avisa e vai para a conta", async () => {
    const irPara = vi.fn();
    const { store } = storeFalsa({ sessao: true });
    await iniciarRedefinirSenha({ store, irPara, atrasoRedirecionarMs: 0 });
    preencher("segredo1", "segredo1");
    await enviar();
    await tick();
    expect(store.definirSenha).toHaveBeenCalledWith("segredo1");
    expect(t("[data-redef-sucesso]")).toContain("Senha alterada");
    expect(t("[data-redef-erro]")).toBe("");
    expect(irPara).toHaveBeenCalledWith("/conta");
  });

  it("erro da store: mostra a mensagem, reabilita o botão e não redireciona", async () => {
    const irPara = vi.fn();
    const { store } = storeFalsa({ sessao: true, definir: { ok: false, erro: { code: "FALHA_REDE" } } });
    await iniciarRedefinirSenha({ store, irPara, atrasoRedirecionarMs: 0 });
    preencher("segredo1", "segredo1");
    await enviar();
    await tick();
    expect(t("[data-redef-erro]")).toMatch(/conexão/i);
    expect(el<HTMLButtonElement>("[data-redef-enviar]").disabled).toBe(false);
    expect(irPara).not.toHaveBeenCalled();
  });
});
