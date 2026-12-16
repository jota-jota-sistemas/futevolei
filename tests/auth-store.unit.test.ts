// Testes do authStore com cliente falso (sem rede).
import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { criarAuthStoreBrowser, perfilDeRow } from "../src/store/authStore";

const SESSAO = { user: { id: "u1", email: "Ana@Exemplo.com" } };
const ROW = { id: "u1", nome: "Ana", avatar_url: "http://x/a.png", jogador_id: null };

interface Opcoes {
  session?: unknown;
  rpc?: { data: unknown; error: unknown };
  select?: { data: unknown; error: unknown };
  insert?: { data: unknown; error: unknown };
  update?: { data: unknown; error: unknown };
  otp?: { error: unknown };
  oauth?: { error: unknown };
  senha?: { error: unknown };
  signUp?: { data: unknown; error: unknown };
  reset?: { error: unknown };
  usuario?: { error: unknown };
  lancar?: boolean;
}

function fake(o: Opcoes = {}) {
  const chamadas: Record<string, unknown[]> = {};
  const reg = (k: string, v: unknown) => ((chamadas[k] ??= []).push(v), undefined);
  const consulta = (res: { data: unknown; error: unknown } | undefined, k: string) => {
    const q: Record<string, unknown> = {};
    q.eq = (...a: unknown[]) => (reg(k + ".eq", a), q);
    q.select = (...a: unknown[]) => (reg(k + ".select", a), q);
    q.maybeSingle = () => Promise.resolve(res ?? { data: null, error: null });
    // `await from(...).insert(...)` (sem encadear) resolve para o resultado.
    q.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) =>
      Promise.resolve(res ?? { data: null, error: null }).then(ok, ko);
    return q;
  };
  const auth = {
    getSession: vi.fn(async () => {
      if (o.lancar) throw new Error("rede");
      return { data: { session: "session" in o ? o.session : SESSAO }, error: null };
    }),
    signInWithOtp: vi.fn(async (a: unknown) => (reg("otp", a), o.otp ?? { error: null })),
    signInWithOAuth: vi.fn(async (a: unknown) => (reg("oauth", a), o.oauth ?? { error: null })),
    signInWithPassword: vi.fn(async (a: unknown) => (reg("senha", a), o.senha ?? { error: null })),
    signUp: vi.fn(async (a: unknown) => (reg("signUp", a), o.signUp ?? { data: { session: null }, error: null })),
    resetPasswordForEmail: vi.fn(async (...a: unknown[]) => (reg("reset", a), o.reset ?? { error: null })),
    updateUser: vi.fn(async (a: unknown) => (reg("usuario", a), o.usuario ?? { error: null })),
    signOut: vi.fn(async () => ({ error: null })),
    onAuthStateChange: vi.fn((cb: (e: string, s: unknown) => void) => {
      reg("onChange", cb);
      return { data: { subscription: { unsubscribe: vi.fn() } } };
    }),
  };
  const client = {
    auth,
    rpc: vi.fn(async () => o.rpc ?? { data: false, error: null }),
    from: vi.fn(() => ({
      select: () => consulta(o.select, "select"),
      insert: (v: unknown) => (reg("insert", v), consulta(o.insert, "insert")),
      update: (v: unknown) => (reg("update", v), consulta(o.update, "update")),
    })),
  };
  return { client: client as unknown as SupabaseClient, chamadas, auth, raw: client };
}

const url = (v?: string) => `https://site/entrar${v ? `?volta=${v}` : ""}`;
const store = (o?: Opcoes) => {
  const f = fake(o);
  return {
    ...f,
    s: criarAuthStoreBrowser(f.client, { urlRetorno: url, urlRedefinir: () => "https://site/redefinir-senha" }),
  };
};

describe("login", () => {
  it("link mágico: normaliza o e-mail e usa o retorno", async () => {
    const { s, chamadas } = store();
    const r = await s.entrarComLinkMagico("  Ana@Exemplo.COM ", "/conta");
    expect(r.ok).toBe(true);
    expect(chamadas.otp[0]).toMatchObject({
      email: "ana@exemplo.com",
      options: { emailRedirectTo: "https://site/entrar?volta=/conta" },
    });
  });

  it("link mágico: e-mail inválido nem chama a rede", async () => {
    const { s, auth } = store();
    const r = await s.entrarComLinkMagico("ana");
    expect(r).toEqual({ ok: false, erro: { code: "EMAIL_INVALIDO" } });
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it("link mágico: limite de envios do provedor", async () => {
    const { s } = store({ otp: { error: { status: 429, message: "rate limit" } } });
    const r = await s.entrarComLinkMagico("a@b.com");
    expect(r).toEqual({ ok: false, erro: { code: "LIMITE_ENVIOS" } });
  });

  it("Google: pede o provedor google com o retorno", async () => {
    const { s, chamadas } = store();
    expect((await s.entrarComGoogle()).ok).toBe(true);
    expect(chamadas.oauth[0]).toMatchObject({ provider: "google", options: { redirectTo: "https://site/entrar" } });
  });

  it("falha de rede vira FALHA_REDE, sem lançar", async () => {
    const { s, auth } = store();
    auth.signInWithOAuth.mockRejectedValueOnce(new Error("x"));
    expect(await s.entrarComGoogle()).toEqual({ ok: false, erro: { code: "FALHA_REDE" } });
  });
});

describe("senha", () => {
  it("entrar: normaliza o e-mail e não altera a senha", async () => {
    const { s, chamadas } = store();
    expect((await s.entrarComSenha(" Ana@Exemplo.COM ", " senha 1 ")).ok).toBe(true);
    expect(chamadas.senha[0]).toEqual({ email: "ana@exemplo.com", password: " senha 1 " });
  });

  it("entrar: e-mail ou senha inválidos nem chamam a rede", async () => {
    const { s, auth } = store();
    expect(await s.entrarComSenha("ana", "123456")).toEqual({ ok: false, erro: { code: "EMAIL_INVALIDO" } });
    expect(await s.entrarComSenha("a@b.com", "123")).toEqual({ ok: false, erro: { code: "CREDENCIAIS_INVALIDAS" } });
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("entrar: credenciais erradas e e-mail não confirmado", async () => {
    const errada = store({ senha: { error: { code: "invalid_credentials", status: 400 } } });
    expect(await errada.s.entrarComSenha("a@b.com", "123456")).toEqual({ ok: false, erro: { code: "CREDENCIAIS_INVALIDAS" } });
    const pendente = store({ senha: { error: { code: "email_not_confirmed", status: 400 } } });
    expect(await pendente.s.entrarComSenha("a@b.com", "123456")).toEqual({ ok: false, erro: { code: "EMAIL_NAO_CONFIRMADO" } });
  });

  it("entrar: falha de rede vira FALHA_REDE, sem lançar", async () => {
    const { s, auth } = store();
    auth.signInWithPassword.mockRejectedValueOnce(new Error("x"));
    expect(await s.entrarComSenha("a@b.com", "123456")).toEqual({ ok: false, erro: { code: "FALHA_REDE" } });
  });

  it("criar conta: usa o retorno e pede para confirmar o e-mail (sem sessão)", async () => {
    const { s, chamadas } = store();
    const r = await s.criarConta("  Ana@Exemplo.COM ", "123456", "/conta");
    expect(r).toEqual({ ok: true, valor: { confirmarEmail: true } });
    expect(chamadas.signUp[0]).toEqual({
      email: "ana@exemplo.com",
      password: "123456",
      options: { emailRedirectTo: "https://site/entrar?volta=/conta" },
    });
  });

  it("criar conta: com sessão (confirmação desligada) não pede confirmação", async () => {
    const { s } = store({ signUp: { data: { session: { user: { id: "u1" } } }, error: null } });
    expect(await s.criarConta("a@b.com", "123456")).toEqual({ ok: true, valor: { confirmarEmail: false } });
  });

  it("criar conta: e-mail já cadastrado devolve EMAIL_JA_CADASTRADO", async () => {
    const esperado = { ok: false, erro: { code: "EMAIL_JA_CADASTRADO" } };
    // Com a confirmação ligada o Supabase responde sem erro, sem sessão e sem identidades.
    const ligada = store({ signUp: { data: { session: null, user: { identities: [] } }, error: null } });
    expect(await ligada.s.criarConta("a@b.com", "123456")).toEqual(esperado);
    // Com ela desligada responde com erro `user_already_exists`.
    const desligada = store({ signUp: { data: null, error: { code: "user_already_exists", status: 422 } } });
    expect(await desligada.s.criarConta("a@b.com", "123456")).toEqual(esperado);
  });

  it("criar conta: conta nova com confirmação ligada (identidades preenchidas) pede confirmação", async () => {
    const { s } = store({ signUp: { data: { session: null, user: { identities: [{ id: "i" }] } }, error: null } });
    expect(await s.criarConta("a@b.com", "123456")).toEqual({ ok: true, valor: { confirmarEmail: true } });
  });

  it("criar conta: e-mail ou senha inválidos nem chamam a rede; senha fraca do provedor", async () => {
    const { s, auth } = store();
    expect(await s.criarConta("ana", "123456")).toEqual({ ok: false, erro: { code: "EMAIL_INVALIDO" } });
    expect(await s.criarConta("a@b.com", "123")).toEqual({ ok: false, erro: { code: "SENHA_INVALIDA" } });
    expect(auth.signUp).not.toHaveBeenCalled();
    const fraca = store({ signUp: { data: null, error: { code: "weak_password", status: 422 } } });
    expect(await fraca.s.criarConta("a@b.com", "123456")).toEqual({ ok: false, erro: { code: "SENHA_INVALIDA" } });
  });

  it("criar conta: limite de envios e falha de rede", async () => {
    const lim = store({ signUp: { data: null, error: { status: 429, message: "rate limit" } } });
    expect(await lim.s.criarConta("a@b.com", "123456")).toEqual({ ok: false, erro: { code: "LIMITE_ENVIOS" } });
    const { s, auth } = store();
    auth.signUp.mockRejectedValueOnce(new Error("x"));
    expect(await s.criarConta("a@b.com", "123456")).toEqual({ ok: false, erro: { code: "FALHA_REDE" } });
  });

  it("pedir redefinição: normaliza o e-mail e usa a página de redefinição", async () => {
    const { s, chamadas } = store();
    expect((await s.pedirRedefinicaoSenha(" Ana@Exemplo.COM ")).ok).toBe(true);
    expect(chamadas.reset[0]).toEqual(["ana@exemplo.com", { redirectTo: "https://site/redefinir-senha" }]);
  });

  it("pedir redefinição: e-mail inválido, limite de envios e rede", async () => {
    const { s, auth } = store();
    expect(await s.pedirRedefinicaoSenha("ana")).toEqual({ ok: false, erro: { code: "EMAIL_INVALIDO" } });
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
    const lim = store({ reset: { error: { status: 429, message: "rate limit" } } });
    expect(await lim.s.pedirRedefinicaoSenha("a@b.com")).toEqual({ ok: false, erro: { code: "LIMITE_ENVIOS" } });
    auth.resetPasswordForEmail.mockRejectedValueOnce(new Error("x"));
    expect(await s.pedirRedefinicaoSenha("a@b.com")).toEqual({ ok: false, erro: { code: "FALHA_REDE" } });
  });

  it("definir senha: atualiza a conta logada", async () => {
    const { s, chamadas } = store();
    expect((await s.definirSenha("nova123")).ok).toBe(true);
    expect(chamadas.usuario[0]).toEqual({ password: "nova123" });
  });

  it("definir senha: senha inválida e visitante nem chamam a rede", async () => {
    const { s, auth } = store();
    expect(await s.definirSenha("123")).toEqual({ ok: false, erro: { code: "SENHA_INVALIDA" } });
    const visitante = store({ session: null });
    expect(await visitante.s.definirSenha("nova123")).toEqual({ ok: false, erro: { code: "NAO_AUTENTICADO" } });
    expect(auth.updateUser).not.toHaveBeenCalled();
    expect(visitante.auth.updateUser).not.toHaveBeenCalled();
  });

  it("definir senha: erro do provedor e falha de rede", async () => {
    const igual = store({ usuario: { error: { code: "same_password", status: 422 } } });
    expect(await igual.s.definirSenha("nova123")).toEqual({ ok: false, erro: { code: "SENHA_INVALIDA" } });
    const { s, auth } = store();
    auth.updateUser.mockRejectedValueOnce(new Error("x"));
    expect(await s.definirSenha("nova123")).toEqual({ ok: false, erro: { code: "FALHA_REDE" } });
  });
});

describe("sessão e admin", () => {
  it("sessão em minúsculas; visitante = null", async () => {
    expect(await store().s.sessaoAtual()).toEqual({ ok: true, valor: { userId: "u1", email: "ana@exemplo.com" } });
    expect(await store({ session: null }).s.sessaoAtual()).toEqual({ ok: true, valor: null });
  });

  it("eAdmin: visitante é false sem consultar o banco", async () => {
    const { s, raw } = store({ session: null, rpc: { data: true, error: null } });
    expect(await s.eAdmin()).toEqual({ ok: true, valor: false });
    expect(raw.rpc).not.toHaveBeenCalled();
  });

  it("eAdmin: só true quando o banco responde true", async () => {
    expect(await store({ rpc: { data: true, error: null } }).s.eAdmin()).toEqual({ ok: true, valor: true });
    expect(await store({ rpc: { data: "true", error: null } }).s.eAdmin()).toEqual({ ok: true, valor: false });
    expect(await store({ rpc: { data: null, error: { message: "x" } } }).s.eAdmin()).toEqual({
      ok: false,
      erro: { code: "FALHA_LEITURA" },
    });
  });

  it("eOrganizador: visitante é false sem consultar o banco; só true quando o banco responde true", async () => {
    const visitante = store({ session: null, rpc: { data: true, error: null } });
    expect(await visitante.s.eOrganizador()).toEqual({ ok: true, valor: false });
    expect(visitante.raw.rpc).not.toHaveBeenCalled();

    const sim = store({ rpc: { data: true, error: null } });
    expect(await sim.s.eOrganizador()).toEqual({ ok: true, valor: true });
    expect(sim.raw.rpc).toHaveBeenCalledWith("eh_organizador");
    expect(await store({ rpc: { data: "true", error: null } }).s.eOrganizador()).toEqual({ ok: true, valor: false });
    expect(await store({ rpc: { data: null, error: { message: "x" } } }).s.eOrganizador()).toEqual({
      ok: false,
      erro: { code: "FALHA_LEITURA" },
    });
    expect(await store({ lancar: true }).s.eOrganizador()).toEqual({ ok: false, erro: { code: "FALHA_LEITURA" } });
  });

  it("eAdmin: exceção vira FALHA_LEITURA", async () => {
    expect(await store({ lancar: true }).s.eAdmin()).toEqual({ ok: false, erro: { code: "FALHA_LEITURA" } });
  });

  it("aoMudarSessao repassa a sessão convertida e cancela", async () => {
    const { s, chamadas } = store();
    const ouvinte = vi.fn();
    const cancelar = s.aoMudarSessao(ouvinte);
    await new Promise((r) => setTimeout(r, 0));
    (chamadas.onChange[0] as (e: string, x: unknown) => void)("SIGNED_IN", SESSAO);
    expect(ouvinte).toHaveBeenCalledWith({ userId: "u1", email: "ana@exemplo.com" });
    cancelar();
  });
});

describe("perfil e vínculo", () => {
  it("meuPerfil: visitante recebe null", async () => {
    expect(await store({ session: null }).s.meuPerfil()).toEqual({ ok: true, valor: null });
  });

  it("meuPerfil: converte a linha", async () => {
    const r = await store({ select: { data: ROW, error: null } }).s.meuPerfil();
    expect(r).toEqual({ ok: true, valor: perfilDeRow(ROW) });
  });

  it("meuPerfil: cria o perfil quando não existe", async () => {
    const { s, chamadas } = store({ insert: { data: ROW, error: null } });
    const r = await s.meuPerfil();
    expect(r.ok).toBe(true);
    expect(chamadas.insert[0]).toEqual({ id: "u1" });
  });

  it("vincular: grava jogador_id da própria conta", async () => {
    const { s, chamadas } = store({ update: { data: { ...ROW, jogador_id: "j1" }, error: null } });
    const r = await s.vincularJogador("j1");
    expect(r).toMatchObject({ ok: true, valor: { jogadorId: "j1" } });
    expect(chamadas.update[0]).toMatchObject({ jogador_id: "j1" });
    expect(chamadas["update.eq"][0]).toEqual(["id", "u1"]);
  });

  it("vincular: jogador já vinculado a outra conta", async () => {
    const { s } = store({ update: { data: null, error: { code: "23505" } } });
    expect(await s.vincularJogador("j1")).toEqual({ ok: false, erro: { code: "JOGADOR_JA_VINCULADO" } });
  });

  it("vincular: jogador inexistente e falha genérica", async () => {
    expect(await store({ update: { data: null, error: { code: "23503" } } }).s.vincularJogador("j1")).toEqual({
      ok: false,
      erro: { code: "JOGADOR_NAO_ENCONTRADO" },
    });
    expect(await store({ update: { data: null, error: { code: "XX" } } }).s.vincularJogador("j1")).toEqual({
      ok: false,
      erro: { code: "FALHA_PERSISTENCIA" },
    });
  });

  it("vincular sem login: NAO_AUTENTICADO", async () => {
    expect(await store({ session: null }).s.vincularJogador("j1")).toEqual({
      ok: false,
      erro: { code: "NAO_AUTENTICADO" },
    });
  });

  it("desvincular grava null", async () => {
    const { s, chamadas } = store({ update: { data: ROW, error: null } });
    expect((await s.desvincularJogador()).ok).toBe(true);
    expect(chamadas.update[0]).toMatchObject({ jogador_id: null });
  });
});

describe("virarOrganizador", () => {
  it("grava o e-mail da sessão (minúsculas) em organizadores", async () => {
    const { s, chamadas, raw } = store();
    expect(await s.virarOrganizador()).toEqual({ ok: true, valor: undefined });
    expect(raw.from).toHaveBeenCalledWith("organizadores");
    expect(chamadas.insert[0]).toEqual({ email: "ana@exemplo.com" });
  });

  it("é idempotente: quem já é organizador (23505) recebe sucesso", async () => {
    const { s } = store({ insert: { data: null, error: { code: "23505" } } });
    expect(await s.virarOrganizador()).toEqual({ ok: true, valor: undefined });
  });

  it("outro erro do banco vira FALHA_PERSISTENCIA", async () => {
    const { s } = store({ insert: { data: null, error: { code: "42501" } } });
    expect(await s.virarOrganizador()).toEqual({ ok: false, erro: { code: "FALHA_PERSISTENCIA" } });
  });

  it("sem login (ou sem e-mail) não escreve: NAO_AUTENTICADO", async () => {
    const visitante = store({ session: null });
    expect(await visitante.s.virarOrganizador()).toEqual({ ok: false, erro: { code: "NAO_AUTENTICADO" } });
    expect(visitante.raw.from).not.toHaveBeenCalled();
    const semEmail = store({ session: { user: { id: "u1" } } });
    expect(await semEmail.s.virarOrganizador()).toEqual({ ok: false, erro: { code: "NAO_AUTENTICADO" } });
    expect(semEmail.raw.from).not.toHaveBeenCalled();
  });

  it("exceção vira FALHA_PERSISTENCIA, sem lançar", async () => {
    expect(await store({ lancar: true }).s.virarOrganizador()).toEqual({
      ok: false,
      erro: { code: "FALHA_PERSISTENCIA" },
    });
  });
});
