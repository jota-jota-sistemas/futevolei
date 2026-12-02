// @vitest-environment happy-dom
//
// Inscrever uma dupla DEPOIS do sorteio (issue #53): o formulário mostra onde ela
// cai na chave e pede confirmação; as duplas que já estavam fora da chave ganham
// selo e botão "Incluir". Store simulada, chave real do gerador.
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { BracketStore } from "../src/store/bracketStore";
import type { Bracket, DomainError, Format, Pair } from "../src/domain/bracket/types";
import { gerarChaveamento } from "../src/domain/bracket/generator";
import { numerarJogos } from "../src/domain/bracket/ordenacao";
import { planejarDuplasTardias } from "../src/domain/bracket/tardia";
import { registrarPlacar } from "../src/domain/bracket/progression";
import { ligarDuplas } from "../src/scripts/organizar/duplas";
import { criarRascunho } from "../src/scripts/organizar/rascunho";

const REF = { campeonatoId: "c1", categoriaId: "k1" };
const okR = <T,>(valor: T) => ({ ok: true as const, valor });
const erroR = (code: string) => ({ ok: false as const, erro: { code } as unknown as DomainError });
const memoria = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
};
const esperar = () => new Promise((r) => setTimeout(r, 0));
const toasts = () =>
  Array.from(document.querySelectorAll(".toast")).map((t) => t.querySelector(".toast__texto")?.textContent);
const q = <T extends Element>(sel: string) => document.querySelector(sel) as T;
const qa = <T extends Element>(sel: string) => Array.from(document.querySelectorAll(sel)) as T[];
const digitar = (el: HTMLInputElement, v: string) => {
  el.value = v;
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

function par(i: number, seed: number): Pair {
  return {
    id: `d${i}`,
    nomeDupla: `A${i} & B${i} t${i}`,
    atletaA: `A${i}`,
    atletaB: `B${i}`,
    seed,
    criadoEm: `2025-01-01T00:00:${String(i).padStart(2, "0")}.000Z`,
  };
}

function sorteio(n: number, formato: Format = "eliminação simples"): Bracket {
  const duplas = Array.from({ length: n }, (_, k) => par(k + 1, n - k));
  const r = gerarChaveamento({ duplas, config: { formato } });
  if (!r.ok) throw new Error(r.erro.code);
  const b = numerarJogos({ ...r.bracket, campeonatoId: "c1", categoriaId: "k1" });
  return { ...b, duplas: b.duplas.map((d) => ({ ...d, seed: 0 })) };
}

const HTML = `
  <section id="s">
    <form data-form-dupla>
      <input id="dupla-atleta-a" name="atletaA" /><input id="dupla-atleta-b" name="atletaB" />
      <button type="submit" data-add-dupla>Adicionar</button><p data-erro-dupla></p>
    </form>
    <p data-contagem-duplas></p><button type="button" data-alternar-duplas hidden></button>
    <p data-aviso-chaveamento hidden></p><ul data-lista-duplas></ul>
  </section>`;

let store: {
  incluirDuplasTardias: ReturnType<typeof vi.fn>;
  adicionarDupla: ReturnType<typeof vi.fn>;
  marcarDuplaWO: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  document.body.innerHTML = "";
  store = { incluirDuplasTardias: vi.fn(), adicionarDupla: vi.fn(), marcarDuplaWO: vi.fn() };
});

function montar(bracket: Bracket, extras: Pair[] = []) {
  document.body.innerHTML = HTML;
  const estado = { duplas: [...bracket.duplas, ...extras], bracket, vinculos: {} as never };
  const aoMudar = vi.fn();
  const aoIncluirNaChave = vi.fn();
  const ctl = ligarDuplas({
    secao: q("#s"),
    store: store as unknown as BracketStore,
    ref: REF,
    estado,
    rascunho: criarRascunho("p:", memoria()),
    avisar: (o) => {
      const t = document.createElement("div");
      t.className = "toast";
      t.innerHTML = '<span class="toast__texto"></span>';
      (t.firstElementChild as HTMLElement).textContent = o.texto;
      document.body.append(t);
    },
    aoMudar,
    aoIncluirNaChave,
    seletor: () => null,
    opcoesJogadores: () => null,
  });
  ctl.render();
  return { estado, aoMudar, aoIncluirNaChave };
}

const enviar = (a: string, b: string) => {
  digitar(q("#dupla-atleta-a"), a);
  digitar(q("#dupla-atleta-b"), b);
  q<HTMLFormElement>("[data-form-dupla]").dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
};
const painel = () => document.querySelector("[role=alertdialog]");
const botao = (texto: string) =>
  qa<HTMLButtonElement>("[role=alertdialog] button").find((b) => b.textContent === texto)!;

/** Resposta da store calculada pelo próprio domínio (como a store real faz). */
function respostaDoDominio(bracket: Bracket) {
  return async (_r: unknown, novas: { nomeDupla: string; atletaA: string; atletaB: string }[]) => {
    const criadas: Pair[] = novas.map((n, i) => ({
      id: `novo${i + 1}`,
      nomeDupla: n.nomeDupla,
      atletaA: n.atletaA,
      atletaB: n.atletaB,
      seed: 0,
      criadoEm: "2026-02-01T00:00:00.000Z",
    }));
    const plano = planejarDuplasTardias(bracket, criadas);
    if (!plano.ok) return { ok: false as const, erro: plano.erro };
    return okR({
      bracket: plano.bracket,
      incluidas: plano.incluidas.map((id) => plano.bracket.duplas.find((d) => d.id === id)!),
      perdidos: [],
      estruturaMudou: false,
    });
  };
}

describe("inscrever depois do sorteio", () => {
  it("mostra onde a dupla cai e só grava depois de confirmar", async () => {
    const b = sorteio(6);
    montar(b);
    enviar("Ana", "Bia");
    await esperar();
    expect(painel()).not.toBeNull();
    expect(painel()!.textContent).toContain("Ana & Bia");
    expect(painel()!.textContent).toContain("enfrenta A5 & B5"); // o seed 2 perde o bye
    expect(store.incluirDuplasTardias).not.toHaveBeenCalled();
    expect(store.adicionarDupla).not.toHaveBeenCalled();
  });

  it("Cancelar fecha o painel sem gravar", async () => {
    montar(sorteio(6));
    enviar("Ana", "Bia");
    botao("Cancelar").click();
    expect(painel()).toBeNull();
    expect(store.incluirDuplasTardias).not.toHaveBeenCalled();
  });

  it("confirmar inclui na chave, atualiza lista e chave, limpa o formulário e avisa", async () => {
    const b = sorteio(6);
    store.incluirDuplasTardias.mockImplementation(respostaDoDominio(b));
    const { estado, aoMudar, aoIncluirNaChave } = montar(b);
    enviar("Ana", "Bia");
    botao("Incluir na chave").click();
    await esperar();

    expect(store.incluirDuplasTardias).toHaveBeenCalledTimes(1);
    const [ref, novas, opcoes] = store.incluirDuplasTardias.mock.calls[0];
    expect(ref).toEqual(REF);
    expect(novas).toHaveLength(1);
    expect(novas[0]).toMatchObject({ atletaA: "Ana", atletaB: "Bia" });
    expect(opcoes).toEqual({});

    expect(estado.duplas).toHaveLength(7);
    expect(estado.bracket!.duplas).toHaveLength(7);
    expect(q<HTMLInputElement>("#dupla-atleta-a").value).toBe("");
    expect(painel()).toBeNull();
    expect(aoMudar).toHaveBeenCalled();
    expect(aoIncluirNaChave).toHaveBeenCalledWith(b, estado.bracket);
    expect(toasts()[0]).toContain("incluída na chave");
    expect(qa(".org__dupla-fora")).toHaveLength(0);
  });

  it("chave cheia: abre um painel de regeração (perigo), sem resultados a perder", async () => {
    montar(sorteio(8));
    enviar("Ana", "Bia");
    expect(painel()).not.toBeNull();
    expect(painel()!.textContent).toContain("A chave está cheia");
    expect(painel()!.textContent).toContain("Nenhum resultado será apagado");
    expect(botao("Gerar a chave de novo e incluir").className).toContain("org__botao--perigo");
    expect(store.incluirDuplasTardias).not.toHaveBeenCalled();
  });

  it("confirmar a regeração manda os dois avisos e o teto de perdas que a pessoa viu", async () => {
    const b = sorteio(8);
    store.incluirDuplasTardias.mockImplementation(async (_r: unknown, novas: { nomeDupla: string; atletaA: string; atletaB: string }[]) => {
      const criada: Pair = { id: "novo1", nomeDupla: novas[0].nomeDupla, atletaA: "Ana", atletaB: "Bia", seed: 0, criadoEm: "2026-02-01T00:00:00.000Z" };
      const plano = planejarDuplasTardias(b, [criada], { permitirMudarEstrutura: true, permitirPerdas: true });
      if (!plano.ok) throw new Error(plano.erro.code);
      return okR({ bracket: plano.bracket, incluidas: [plano.bracket.duplas.find((d) => d.id === "novo1")!], perdidos: plano.perdidos, estruturaMudou: true });
    });
    const { estado } = montar(b);
    enviar("Ana", "Bia");
    botao("Gerar a chave de novo e incluir").click();
    await esperar();
    expect(store.incluirDuplasTardias.mock.calls[0][2]).toEqual({
      permitirMudarEstrutura: true,
      permitirPerdas: true,
      maxPerdas: 0,
    });
    expect(estado.bracket!.matches.length).toBeGreaterThan(b.matches.length); // chave de 16
    expect(estado.duplas).toHaveLength(9);
  });

  it("resultados que se perdem aparecem listados no painel antes de confirmar", async () => {
    let b = sorteio(6);
    // joga os 4 jogos da 1ª e 2ª rodadas: o seed 2 (d5) já jogou
    for (let i = 0; i < 4; i++) {
      const m = b.matches.find((x) => x.vencedorId === null && x.a.pairId && x.b.pairId && !x.a.bye && !x.b.bye)!;
      const rr = registrarPlacar(b, m.id, 15, 10, `2026-03-01T10:0${i}:00.000Z`);
      if (!rr.ok) throw new Error("falha");
      b = numerarJogos(rr.bracket);
    }
    montar(b);
    enviar("Ana", "Bia");
    const texto = painel()!.textContent!;
    expect(texto).toContain("já jogou");
    expect(texto).toContain("apaga os resultados abaixo");
    expect(texto).toMatch(/Jogo \d+: .* x .*\(15 x 10\), venceu/);
    expect(botao("Gerar a chave de novo e incluir")).toBeTruthy();
  });

  it("Cancelar na regeração não grava", async () => {
    montar(sorteio(8));
    enviar("Ana", "Bia");
    botao("Cancelar").click();
    expect(painel()).toBeNull();
    expect(store.incluirDuplasTardias).not.toHaveBeenCalled();
  });

  it("erro da store: mensagem no painel, painel aberto, estado intacto", async () => {
    store.incluirDuplasTardias.mockResolvedValue(erroR("TARDIA_PERDERIA_RESULTADOS"));
    const b = sorteio(6);
    const { estado, aoIncluirNaChave } = montar(b);
    enviar("Ana", "Bia");
    botao("Incluir na chave").click();
    await esperar();
    expect(painel()).not.toBeNull();
    expect(painel()!.querySelector(".org__erro")!.textContent).toContain("apagaria resultados");
    expect(estado.bracket).toBe(b);
    expect(estado.duplas).toHaveLength(6);
    expect(aoIncluirNaChave).not.toHaveBeenCalled();
  });

  it("duplo toque em Incluir grava uma vez só", async () => {
    const b = sorteio(6);
    store.incluirDuplasTardias.mockImplementation(respostaDoDominio(b));
    montar(b);
    enviar("Ana", "Bia");
    const confirmar = botao("Incluir na chave");
    confirmar.click();
    confirmar.click();
    await esperar();
    expect(store.incluirDuplasTardias).toHaveBeenCalledTimes(1);
  });

  it("atleta em branco: erro no formulário, sem painel", async () => {
    montar(sorteio(6));
    enviar(" ", "Bia");
    expect(painel()).toBeNull();
    expect(q("[data-erro-dupla]").textContent).not.toBe("");
  });

  it("fase de grupos: mostra o grupo em que a dupla entra e confirma sem perigo", async () => {
    const duplas = Array.from({ length: 7 }, (_, k) => par(k + 1, k + 1));
    const r = gerarChaveamento({
      duplas,
      config: { formato: "fase de grupos", numeroDeGrupos: 2, classificadosPorGrupo: 2 },
    });
    if (!r.ok) throw new Error("falha");
    montar(numerarJogos(r.bracket));
    enviar("Ana", "Bia");
    expect(painel()!.textContent).toContain("entra no Grupo 1 e ganha 3 jogos");
    expect(botao("Incluir na chave").className).not.toContain("perigo");
  });

  it("fase de grupos com o mata-mata já gerado: mensagem clara, sem painel", async () => {
    const duplas = Array.from({ length: 8 }, (_, k) => par(k + 1, k + 1));
    const r = gerarChaveamento({
      duplas,
      config: { formato: "fase de grupos", numeroDeGrupos: 2, classificadosPorGrupo: 2 },
    });
    if (!r.ok) throw new Error("falha");
    const mata = sorteio(4).matches.slice(0, 1);
    montar({ ...r.bracket, matches: [...r.bracket.matches, ...mata] });
    enviar("Ana", "Bia");
    expect(painel()).toBeNull();
    expect(q("[data-erro-dupla]").textContent).toContain("Não é possível incluir");
  });
});

describe("duplas fora da chave", () => {
  const orfa = (): Pair => ({ ...par(7, 0), criadoEm: "2026-02-01T00:00:00.000Z" });

  it("aparecem com o selo e o botão Incluir, sem botão de W.O.", () => {
    montar(sorteio(6), [orfa()]);
    expect(qa(".org__dupla-fora")).toHaveLength(1);
    expect(qa(".org__dupla-fora")[0].textContent).toBe("fora da chave");
    expect(qa(".org__tardia-botao")).toHaveLength(1);
    // as 6 que estão na chave têm W.O.; a que está fora não
    expect(qa(".org__wo-botao").filter((b) => !b.classList.contains("org__tardia-botao"))).toHaveLength(6);
  });

  it("sem dupla fora da chave não há selo nem botão", () => {
    montar(sorteio(6));
    expect(qa(".org__dupla-fora")).toHaveLength(0);
    expect(qa(".org__tardia-botao")).toHaveLength(0);
  });

  it("Incluir mostra o encaixe e, confirmado, chama a store com lista vazia", async () => {
    const b = sorteio(6);
    const o = orfa();
    store.incluirDuplasTardias.mockImplementation(async () => {
      const plano = planejarDuplasTardias({ ...b, duplas: [...b.duplas, o] }, []);
      if (!plano.ok) throw new Error(plano.erro.code);
      return okR({
        bracket: plano.bracket,
        incluidas: [plano.bracket.duplas.find((d) => d.id === "d7")!],
        perdidos: [],
        estruturaMudou: false,
      });
    });
    const { estado } = montar(b, [o]);
    qa<HTMLButtonElement>(".org__tardia-botao")[0].click();
    expect(painel()!.textContent).toContain("A7 & B7 enfrenta A5 & B5");
    botao("Incluir na chave").click();
    await esperar();
    expect(store.incluirDuplasTardias.mock.calls[0][1]).toEqual([]);
    expect(estado.bracket!.matches.length).toBe(b.matches.length);
    expect(qa(".org__dupla-fora")).toHaveLength(0);
    expect(estado.duplas.find((d) => d.id === "d7")!.seed).toBe(7);
  });

  it("Cancelar volta à lista sem gravar", () => {
    montar(sorteio(6), [orfa()]);
    qa<HTMLButtonElement>(".org__tardia-botao")[0].click();
    botao("Cancelar").click();
    expect(painel()).toBeNull();
    expect(qa(".org__tardia-botao")).toHaveLength(1);
    expect(store.incluirDuplasTardias).not.toHaveBeenCalled();
  });
});
