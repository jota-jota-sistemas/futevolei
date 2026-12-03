// @vitest-environment happy-dom
//
// Telas /entrar e /conta: link enviado, erro, redirecionamento seguro e vínculo.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { iniciarEntrar } from "../src/scripts/entrar";
import { avatarSeguro, iniciarConta } from "../src/scripts/conta";
import type { AuthStore } from "../src/store/authStore";
import type { JogadorStore } from "../src/store/jogadorStore";

const tick = () => new Promise((r) => setTimeout(r, 0));

function montarEntrar() {
  document.body.innerHTML = `
    <p data-entrar-estado>Verificando…</p>
    <div data-entrar-formulario hidden>
      <button type="button" data-google>Google</button>
      <form data-form-entrar>
        <input data-email type="email" />
        <input data-senha type="password" />
        <button type="submit" data-entrar-senha>Entrar</button>
        <button type="button" data-criar-conta>Criar conta</button>
        <button type="button" data-esqueci>Esqueci</button>
        <button type="button" data-enviar-link>Link</button>
      </form>
      <p data-entrar-erro></p><p data-entrar-sucesso></p>
    </div>`;
}
const t = (s: string) => document.querySelector(s)!.textContent;

const OK = { ok: true, valor: undefined };

function storeEntrar(
  o: {
    sessao?: boolean;
    otp?: unknown;
    google?: unknown;
    senha?: unknown;
    criar?: unknown;
    esqueci?: unknown;
  } = {}
) {
  const ouvintes: Array<(s: unknown) => void> = [];
  const store = {
    sessaoAtual: vi.fn(async () => ({ ok: true, valor: o.sessao ? { userId: "u", email: "a@b.c" } : null })),
    aoMudarSessao: vi.fn((cb: (s: unknown) => void) => (ouvintes.push(cb), () => {})),
    entrarComLinkMagico: vi.fn(async () => o.otp ?? { ok: true, valor: undefined }),
    entrarComGoogle: vi.fn(async () => o.google ?? { ok: true, valor: undefined }),
    entrarComSenha: vi.fn(async () => o.senha ?? OK),
    criarConta: vi.fn(async () => o.criar ?? { ok: true, valor: { confirmarEmail: true } }),
    pedirRedefinicaoSenha: vi.fn(async () => o.esqueci ?? OK),
  } as unknown as AuthStore;
  return { store, ouvintes };
}

const preencher = (email: string, senha = "") => {
  (document.querySelector("[data-email]") as HTMLInputElement).value = email;
  (document.querySelector("[data-senha]") as HTMLInputElement).value = senha;
};
const clicar = async (sel: string) => {
  document.querySelector<HTMLButtonElement>(sel)!.click();
  await tick();
};
const enviarForm = async () => {
  document.querySelector<HTMLFormElement>("[data-form-entrar]")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await tick();
};

describe("/entrar", () => {
  beforeEach(montarEntrar);

  it("visitante vê o formulário", async () => {
    const { store } = storeEntrar();
    await iniciarEntrar({ store, volta: null, irPara: vi.fn() });
    expect(document.querySelector<HTMLElement>("[data-entrar-formulario]")!.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>("[data-entrar-estado]")!.hidden).toBe(true);
  });

  it("link enviado: mostra confirmação com o e-mail e repassa a volta", async () => {
    const { store } = storeEntrar();
    await iniciarEntrar({ store, volta: "/gerenciar_jogadores", irPara: vi.fn() });
    preencher(" Ana@Exemplo.com ");
    await clicar("[data-enviar-link]");
    expect(store.entrarComLinkMagico).toHaveBeenCalledWith("Ana@Exemplo.com", "/gerenciar_jogadores");
    expect(t("[data-entrar-sucesso]")).toContain("ana@exemplo.com");
    expect(t("[data-entrar-erro]")).toBe("");
    expect(store.entrarComSenha).not.toHaveBeenCalled();
  });

  it("link mágico funciona com a senha em branco e não a envia", async () => {
    const { store } = storeEntrar();
    await iniciarEntrar({ store, volta: null, irPara: vi.fn() });
    preencher("ana@x.com", "");
    await clicar("[data-enviar-link]");
    expect(store.entrarComLinkMagico).toHaveBeenCalledWith("ana@x.com", undefined);
    expect(t("[data-entrar-erro]")).toBe("");
  });

  it("entrar com senha: chama a store e vai para o destino", async () => {
    const irPara = vi.fn();
    const { store } = storeEntrar();
    await iniciarEntrar({ store, volta: "/gerenciar_jogadores", irPara });
    preencher("ana@x.com", "segredo1");
    await enviarForm();
    expect(store.entrarComSenha).toHaveBeenCalledWith("ana@x.com", "segredo1");
    expect(irPara).toHaveBeenCalledWith("/gerenciar_jogadores");
    expect(store.entrarComLinkMagico).not.toHaveBeenCalled();
  });

  it("entrar com senha: credenciais erradas mostram a mensagem e não redirecionam", async () => {
    const irPara = vi.fn();
    const { store } = storeEntrar({ senha: { ok: false, erro: { code: "CREDENCIAIS_INVALIDAS" } } });
    await iniciarEntrar({ store, volta: null, irPara });
    preencher("ana@x.com", "errada");
    await enviarForm();
    expect(t("[data-entrar-erro]")).toBe("E-mail ou senha incorretos.");
    expect(irPara).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLButtonElement>("[data-entrar-senha]")!.disabled).toBe(false);
  });

  it("criar conta: pede para confirmar o e-mail e repassa a volta", async () => {
    const irPara = vi.fn();
    const { store } = storeEntrar();
    await iniciarEntrar({ store, volta: "/conta", irPara });
    preencher(" Ana@X.com ", "segredo1");
    await clicar("[data-criar-conta]");
    expect(store.criarConta).toHaveBeenCalledWith("Ana@X.com", "segredo1", "/conta");
    expect(t("[data-entrar-sucesso]")).toContain("ana@x.com");
    expect(t("[data-entrar-sucesso]")).toContain("confirmação");
    expect(irPara).not.toHaveBeenCalled();
  });

  it("criar conta sem confirmação de e-mail: já entra", async () => {
    const irPara = vi.fn();
    const { store } = storeEntrar({ criar: { ok: true, valor: { confirmarEmail: false } } });
    await iniciarEntrar({ store, volta: null, irPara });
    preencher("ana@x.com", "segredo1");
    await clicar("[data-criar-conta]");
    expect(irPara).toHaveBeenCalledWith("/conta");
  });

  it("criar conta: senha curta mostra a mensagem", async () => {
    const { store } = storeEntrar({ criar: { ok: false, erro: { code: "SENHA_INVALIDA" } } });
    await iniciarEntrar({ store, volta: null, irPara: vi.fn() });
    preencher("ana@x.com", "123");
    await clicar("[data-criar-conta]");
    expect(t("[data-entrar-erro]")).toContain("6 a 72");
    expect(t("[data-entrar-sucesso]")).toBe("");
  });

  it("esqueci minha senha: resposta neutra, sem dizer se o e-mail existe", async () => {
    const { store } = storeEntrar();
    await iniciarEntrar({ store, volta: null, irPara: vi.fn() });
    preencher("ana@x.com");
    await clicar("[data-esqueci]");
    expect(store.pedirRedefinicaoSenha).toHaveBeenCalledWith("ana@x.com");
    expect(t("[data-entrar-sucesso]")).toContain("Se esse e-mail tiver conta");
  });

  it("esqueci minha senha: e-mail inválido mostra erro", async () => {
    const { store } = storeEntrar({ esqueci: { ok: false, erro: { code: "EMAIL_INVALIDO" } } });
    await iniciarEntrar({ store, volta: null, irPara: vi.fn() });
    await clicar("[data-esqueci]");
    expect(t("[data-entrar-erro]")).toBe("Informe um e-mail válido.");
    expect(t("[data-entrar-sucesso]")).toBe("");
  });

  it("erro do envio vira mensagem em pt-BR", async () => {
    const { store } = storeEntrar({ otp: { ok: false, erro: { code: "EMAIL_INVALIDO" } } });
    await iniciarEntrar({ store, volta: null, irPara: vi.fn() });
    await clicar("[data-enviar-link]");
    expect(t("[data-entrar-erro]")).toBe("Informe um e-mail válido.");
    expect(t("[data-entrar-sucesso]")).toBe("");
  });

  it("Google: chama a store; erro reabilita o botão", async () => {
    const { store } = storeEntrar({ google: { ok: false, erro: { code: "FALHA_REDE" } } });
    await iniciarEntrar({ store, volta: null, irPara: vi.fn() });
    const g = document.querySelector<HTMLButtonElement>("[data-google]")!;
    g.click();
    await tick();
    expect(store.entrarComGoogle).toHaveBeenCalledWith(undefined);
    expect(g.disabled).toBe(false);
    expect(t("[data-entrar-erro]")).toMatch(/conexão/i);
  });

  it("já logado: redireciona para a volta segura", async () => {
    const irPara = vi.fn();
    await iniciarEntrar({ store: storeEntrar({ sessao: true }).store, volta: "/campeonatos/x/organizar", irPara });
    expect(irPara).toHaveBeenCalledWith("/campeonatos/x/organizar");
  });

  it("volta maliciosa é ignorada (open redirect): cai em /conta", async () => {
    for (const ruim of ["https://evil.com", "//evil.com", "/\\evil.com", "javascript:alert(1)"]) {
      const irPara = vi.fn();
      await iniciarEntrar({ store: storeEntrar({ sessao: true }).store, volta: ruim, irPara });
      expect(irPara).toHaveBeenCalledWith("/conta");
    }
  });

  it("login concluído depois (retorno do Google) também redireciona", async () => {
    const irPara = vi.fn();
    const { store, ouvintes } = storeEntrar();
    await iniciarEntrar({ store, volta: "/jogadores", irPara });
    ouvintes[0]({ userId: "u", email: "a@b.c" });
    expect(irPara).toHaveBeenCalledWith("/jogadores");
  });
});

// ---------------------------------------------------------------------------

function montarConta() {
  document.body.innerHTML = `
    <p data-conta-estado>Carregando…</p>
    <div data-conta-conteudo hidden>
      <img data-conta-avatar hidden alt="" />
      <p data-conta-nome></p><p data-conta-email></p><p data-conta-papel></p>
      <a data-conta-gerenciar hidden>Gerenciar</a>
      <button data-sair>Sair</button>
      <div data-organizador-cartao>
        <p data-organizador-texto></p>
        <button data-virar-organizador>Quero ser organizador</button>
        <p data-organizador-msg></p>
      </div>
      <form data-senha-form>
        <input data-senha-nova type="password" />
        <input data-senha-confirma type="password" />
        <button type="submit" data-senha-salvar>Salvar senha</button>
      </form>
      <p data-senha-msg></p>
      <p data-vinculo-atual></p>
      <div data-vinculo-form><select data-vinculo-select></select><button data-vincular>Vincular</button></div>
      <button data-desvincular hidden>Remover</button>
      <p data-vinculo-msg></p>
    </div>`;
}

const JOGADORES = [
  { id: "j1", nome: "Ana", apelido: null },
  { id: "j2", nome: "Bia", apelido: "B" },
];

function storesConta(
  o: {
    sessao?: boolean;
    admin?: boolean;
    organizador?: boolean;
    virarOrganizador?: unknown;
    jogadorId?: string | null;
    vincular?: unknown;
    definirSenha?: unknown;
  } = {}
) {
  const perfil = { id: "u", nome: "Ana Silva", avatarUrl: "https://x/a.png", jogadorId: o.jogadorId ?? null };
  const store = {
    sessaoAtual: vi.fn(async () => ({ ok: true, valor: "sessao" in o && !o.sessao ? null : { userId: "u", email: "ana@x.com" } })),
    meuPerfil: vi.fn(async () => ({ ok: true, valor: perfil })),
    eAdmin: vi.fn(async () => ({ ok: true, valor: !!o.admin })),
    eOrganizador: vi.fn(async () => ({ ok: true, valor: !!o.organizador })),
    virarOrganizador: vi.fn(async () => o.virarOrganizador ?? { ok: true, valor: undefined }),
    vincularJogador: vi.fn(async (id: string) => o.vincular ?? { ok: true, valor: { ...perfil, jogadorId: id } }),
    desvincularJogador: vi.fn(async () => ({ ok: true, valor: { ...perfil, jogadorId: null } })),
    sair: vi.fn(async () => ({ ok: true, valor: undefined })),
    definirSenha: vi.fn(async () => o.definirSenha ?? { ok: true, valor: undefined }),
  } as unknown as AuthStore;
  const jogadorStore = { listar: vi.fn(async () => ({ ok: true, valor: JOGADORES })) } as unknown as JogadorStore;
  return { store, jogadorStore };
}

describe("/conta", () => {
  beforeEach(montarConta);

  it("visitante vai para o login", async () => {
    const irPara = vi.fn();
    await iniciarConta({ ...storesConta({ sessao: false }), irPara });
    expect(irPara).toHaveBeenCalledWith("/entrar?volta=%2Fconta");
  });

  it("mostra dados, papel e lista de jogadores", async () => {
    await iniciarConta({ ...storesConta(), irPara: vi.fn() });
    expect(t("[data-conta-nome]")).toBe("Ana Silva");
    expect(t("[data-conta-email]")).toBe("ana@x.com");
    expect(t("[data-conta-papel]")).toBe("Conta comum");
    expect(document.querySelector<HTMLElement>("[data-conta-conteudo]")!.hidden).toBe(false);
    expect(document.querySelectorAll("[data-vinculo-select] option")).toHaveLength(3);
    expect(document.querySelector<HTMLElement>("[data-conta-gerenciar]")!.hidden).toBe(true);
  });

  it("admin vê o link de gerenciamento", async () => {
    await iniciarConta({ ...storesConta({ admin: true }), irPara: vi.fn() });
    expect(t("[data-conta-papel]")).toBe("Administrador");
    expect(document.querySelector<HTMLElement>("[data-conta-gerenciar]")!.hidden).toBe(false);
  });

  it("conta comum: convite para ser organizador, sem link de gerenciar", async () => {
    await iniciarConta({ ...storesConta(), irPara: vi.fn() });
    expect(document.querySelector<HTMLElement>("[data-organizador-cartao]")!.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>("[data-virar-organizador]")!.hidden).toBe(false);
    expect(t("[data-organizador-texto]")).toContain("Organize os seus próprios campeonatos");
  });

  it("'Quero ser organizador': cadastra, muda o papel e libera o link de gerenciar", async () => {
    const s = storesConta();
    await iniciarConta({ ...s, irPara: vi.fn() });
    document.querySelector<HTMLButtonElement>("[data-virar-organizador]")!.click();
    await tick();
    expect(s.store.virarOrganizador).toHaveBeenCalledTimes(1);
    expect(t("[data-conta-papel]")).toBe("Organizador");
    expect(document.querySelector<HTMLElement>("[data-conta-gerenciar]")!.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>("[data-virar-organizador]")!.hidden).toBe(true);
    expect(t("[data-organizador-texto]")).toContain("Você é organizador");
    expect(t("[data-organizador-msg]")).toContain("Pronto");
  });

  it("falha ao virar organizador: mostra a mensagem e mantém o botão", async () => {
    const s = storesConta({ virarOrganizador: { ok: false, erro: { code: "FALHA_PERSISTENCIA" } } });
    await iniciarConta({ ...s, irPara: vi.fn() });
    document.querySelector<HTMLButtonElement>("[data-virar-organizador]")!.click();
    await tick();
    expect(t("[data-organizador-msg]")).toBe("Falha ao salvar. Tente novamente em instantes.");
    expect(t("[data-conta-papel]")).toBe("Conta comum");
    expect(document.querySelector<HTMLElement>("[data-conta-gerenciar]")!.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>("[data-virar-organizador]")!.hidden).toBe(false);
    expect(document.querySelector<HTMLButtonElement>("[data-virar-organizador]")!.disabled).toBe(false);
  });

  it("o link 'Gerenciar': organizador vai direto aos campeonatos; administrador, ao painel", async () => {
    await iniciarConta({ ...storesConta({ organizador: true }), irPara: vi.fn() });
    expect(document.querySelector<HTMLAnchorElement>("[data-conta-gerenciar]")!.getAttribute("href")).toBe(
      "/gerenciar_campeonatos"
    );
    montarConta();
    await iniciarConta({ ...storesConta({ admin: true, organizador: true }), irPara: vi.fn() });
    expect(document.querySelector<HTMLAnchorElement>("[data-conta-gerenciar]")!.getAttribute("href")).toBe("/gerenciar");
  });

  it("virar organizador pelo botão também leva o link direto aos campeonatos", async () => {
    await iniciarConta({ ...storesConta(), irPara: vi.fn() });
    document.querySelector<HTMLButtonElement>("[data-virar-organizador]")!.click();
    await tick();
    expect(document.querySelector<HTMLAnchorElement>("[data-conta-gerenciar]")!.getAttribute("href")).toBe(
      "/gerenciar_campeonatos"
    );
  });

  it("quem já é organizador: papel, link de gerenciar e sem botão de cadastro", async () => {
    await iniciarConta({ ...storesConta({ organizador: true }), irPara: vi.fn() });
    expect(t("[data-conta-papel]")).toBe("Organizador");
    expect(document.querySelector<HTMLElement>("[data-conta-gerenciar]")!.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>("[data-virar-organizador]")!.hidden).toBe(true);
    expect(t("[data-organizador-texto]")).toContain("Você é organizador");
  });

  it("administrador não vê o cartão de organizador (e o papel continua Administrador)", async () => {
    await iniciarConta({ ...storesConta({ admin: true, organizador: true }), irPara: vi.fn() });
    expect(t("[data-conta-papel]")).toBe("Administrador");
    expect(document.querySelector<HTMLElement>("[data-organizador-cartao]")!.hidden).toBe(true);
    expect(document.querySelector<HTMLElement>("[data-conta-gerenciar]")!.hidden).toBe(false);
  });

  const salvarSenha = async (nova: string, confirma: string) => {
    (document.querySelector("[data-senha-nova]") as HTMLInputElement).value = nova;
    (document.querySelector("[data-senha-confirma]") as HTMLInputElement).value = confirma;
    document.querySelector<HTMLFormElement>("[data-senha-form]")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await tick();
  };

  it("definir senha: grava, avisa e limpa os campos", async () => {
    const s = storesConta();
    await iniciarConta({ ...s, irPara: vi.fn() });
    await salvarSenha("segredo1", "segredo1");
    expect(s.store.definirSenha).toHaveBeenCalledWith("segredo1");
    expect(t("[data-senha-msg]")).toContain("Senha salva");
    expect((document.querySelector("[data-senha-nova]") as HTMLInputElement).value).toBe("");
    expect(document.querySelector<HTMLButtonElement>("[data-senha-salvar]")!.disabled).toBe(false);
  });

  it("definir senha: senha curta ou diferente não chama a store", async () => {
    const s = storesConta();
    await iniciarConta({ ...s, irPara: vi.fn() });
    await salvarSenha("123", "123");
    expect(t("[data-senha-msg]")).toContain("6 a 72");
    await salvarSenha("segredo1", "segredo2");
    expect(t("[data-senha-msg]")).toBe("As senhas não são iguais.");
    expect(s.store.definirSenha).not.toHaveBeenCalled();
  });

  it("definir senha: erro da store aparece como mensagem", async () => {
    const s = storesConta({ definirSenha: { ok: false, erro: { code: "SENHA_INVALIDA" } } });
    await iniciarConta({ ...s, irPara: vi.fn() });
    await salvarSenha("segredo1", "segredo1");
    expect(t("[data-senha-msg]")).toContain("6 a 72");
  });

  it("vincular exige escolher um jogador", async () => {
    const s = storesConta();
    await iniciarConta({ ...s, irPara: vi.fn() });
    document.querySelector<HTMLButtonElement>("[data-vincular]")!.click();
    await tick();
    expect(s.store.vincularJogador).not.toHaveBeenCalled();
    expect(t("[data-vinculo-msg]")).toBe("Escolha um jogador da lista.");
  });

  it("vincular exibe o jogador com link e permite remover", async () => {
    const s = storesConta();
    await iniciarConta({ ...s, irPara: vi.fn() });
    (document.querySelector("[data-vinculo-select]") as HTMLSelectElement).value = "j2";
    document.querySelector<HTMLButtonElement>("[data-vincular]")!.click();
    await tick();
    expect(s.store.vincularJogador).toHaveBeenCalledWith("j2");
    expect(t("[data-vinculo-atual]")).toContain("Bia");
    expect(document.querySelector("[data-vinculo-atual] a")!.getAttribute("href")).toBe("/jogadores/perfil?id=j2");
    expect(document.querySelector<HTMLElement>("[data-vinculo-form]")!.hidden).toBe(true);

    document.querySelector<HTMLButtonElement>("[data-desvincular]")!.click();
    await tick();
    expect(t("[data-vinculo-atual]")).toContain("não está vinculada");
    expect(document.querySelector<HTMLElement>("[data-vinculo-form]")!.hidden).toBe(false);
  });

  it("jogador já vinculado a outra conta: mensagem clara", async () => {
    const s = storesConta({ vincular: { ok: false, erro: { code: "JOGADOR_JA_VINCULADO" } } });
    await iniciarConta({ ...s, irPara: vi.fn() });
    (document.querySelector("[data-vinculo-select]") as HTMLSelectElement).value = "j1";
    document.querySelector<HTMLButtonElement>("[data-vincular]")!.click();
    await tick();
    expect(t("[data-vinculo-msg]")).toBe("Esse jogador já está vinculado a outra conta.");
  });

  it("conta já vinculada mostra o jogador no carregamento", async () => {
    await iniciarConta({ ...storesConta({ jogadorId: "j1" }), irPara: vi.fn() });
    expect(t("[data-vinculo-atual]")).toContain("Ana");
    expect(document.querySelector<HTMLElement>("[data-desvincular]")!.hidden).toBe(false);
  });

  it("sair encerra a sessão e volta para a home", async () => {
    const irPara = vi.fn();
    const s = storesConta();
    await iniciarConta({ ...s, irPara });
    document.querySelector<HTMLButtonElement>("[data-sair]")!.click();
    await tick();
    expect(s.store.sair).toHaveBeenCalled();
    expect(irPara).toHaveBeenCalledWith("/");
  });

  it("avatarSeguro só aceita https", () => {
    expect(avatarSeguro("https://x/a.png")).toBe("https://x/a.png");
    expect(avatarSeguro("http://x/a.png")).toBeNull();
    expect(avatarSeguro("javascript:alert(1)")).toBeNull();
    expect(avatarSeguro(null)).toBeNull();
  });
});
