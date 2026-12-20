// @vitest-environment happy-dom
//
// Lista de duplas com chaveamento gerado: botão "W.O.", confirmação e o que
// muda na tela depois (issue #62). Store simulada.
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { BracketStore } from "../src/store/bracketStore";
import type { Bracket, DomainError, Pair } from "../src/domain/bracket/types";
import { ligarDuplas } from "../src/scripts/organizar/duplas";
import { criarRascunho } from "../src/scripts/organizar/rascunho";

const REF = { campeonatoId: "c1", categoriaId: "k1" };
const par = (id: string, a: string, b: string, woEm?: string): Pair => ({
  id,
  nomeDupla: `${a} & ${b} ${id}`,
  atletaA: a,
  atletaB: b,
  seed: 0,
  criadoEm: "2026-01-01T00:00:00.000Z",
  ...(woEm ? { woEm } : {}),
});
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

const HTML = `
  <section id="s">
    <form data-form-dupla>
      <input id="dupla-atleta-a" name="atletaA" /><input id="dupla-atleta-b" name="atletaB" />
      <button type="submit" data-add-dupla>Adicionar</button>
      <p data-erro-dupla></p>
    </form>
    <p data-contagem-duplas></p><button type="button" data-alternar-duplas hidden></button>
    <p data-aviso-chaveamento hidden></p><ul data-lista-duplas></ul>
  </section>`;

const jogo = (id: string, wo = false, jogado = false) => ({
  id,
  wo: wo ? true : undefined,
  a: { bye: false },
  b: { bye: false },
  placarA: jogado ? 18 : null,
  placarB: jogado ? 10 : null,
  vencedorId: jogado ? "1" : null,
});
const chaveamento = (over: Record<string, unknown> = {}): Bracket =>
  ({ matches: [jogo("m1", false, true), jogo("m2")], duplas: [], campeaId: null, ...over }) as unknown as Bracket;
const chaveamentoSemPlacares = (): Bracket =>
  ({ matches: [jogo("m1"), jogo("m2")], duplas: [], campeaId: null }) as unknown as Bracket;

let store: {
  marcarDuplaWO: ReturnType<typeof vi.fn>;
  removerDupla: ReturnType<typeof vi.fn>;
  removerDuplaDescartandoChave: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  document.body.innerHTML = "";
  store = {
    marcarDuplaWO: vi.fn(),
    removerDupla: vi.fn(async () => okR(undefined)),
    removerDuplaDescartandoChave: vi.fn(async () => okR(undefined)),
  };
});

function montar(duplas: Pair[], bracket: Bracket | null) {
  document.body.innerHTML = HTML;
  const estado = { duplas, bracket, vinculos: {} as never };
  const aoMudar = vi.fn();
  const aoMarcarWO = vi.fn();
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
    aoMarcarWO,
    seletor: () => null,
    opcoesJogadores: () => null,
  });
  ctl.render();
  return { estado, aoMudar, aoMarcarWO };
}

const botoesWo = () => qa<HTMLButtonElement>(".org__wo-botao");
const confirmacao = () => document.querySelector("[role=alertdialog]");
const botao = (texto: string) =>
  qa<HTMLButtonElement>("[role=alertdialog] button").find((b) => b.textContent === texto)!;

describe("botão W.O. na lista de duplas", () => {
  it("com chaveamento gerado e placar lançado cada dupla ativa tem W.O. e editar, mas não remover", () => {
    montar([par("1", "Ana", "Bia"), par("2", "Cris", "Duda")], chaveamento());
    expect(botoesWo()).toHaveLength(2);
    expect(botoesWo()[0].getAttribute("aria-label")).toContain("como W.O.");
    expect(qa(".org__acao-linha")).toHaveLength(2); // só o ✎ de cada dupla
    expect(qa(".org__remover")).toHaveLength(0);
  });

  it("sem chaveamento não há botão W.O. (editar e remover seguem como antes)", () => {
    montar([par("1", "Ana", "Bia")], null);
    expect(botoesWo()).toHaveLength(0);
    expect(qa(".org__acao-linha")).toHaveLength(2);
  });

  it("dupla já em W.O. aparece com o selo e sem botão", () => {
    montar([par("1", "Ana", "Bia", "2026-02-01T00:00:00.000Z"), par("2", "Cris", "Duda")], chaveamento());
    expect(qa(".org__dupla-wo")).toHaveLength(1);
    expect(qa(".org__dupla-wo")[0].textContent).toBe("W.O.");
    expect(qa("li.org__dupla--wo")).toHaveLength(1);
    expect(botoesWo()).toHaveLength(1);
  });

  it("o aviso do chaveamento gerado continua visível", () => {
    montar([par("1", "Ana", "Bia")], chaveamento());
    expect(q<HTMLElement>("[data-aviso-chaveamento]").hidden).toBe(false);
  });
});

describe("confirmação e efeito do W.O.", () => {
  it("clicar em W.O. pede confirmação e não grava nada", () => {
    montar([par("1", "Ana", "Bia")], chaveamento());
    botoesWo()[0].click();
    expect(confirmacao()).not.toBeNull();
    expect(confirmacao()!.textContent).toContain("não pode ser desfeito");
    expect(store.marcarDuplaWO).not.toHaveBeenCalled();
  });

  it("Cancelar fecha a confirmação sem gravar", () => {
    montar([par("1", "Ana", "Bia")], chaveamento());
    botoesWo()[0].click();
    botao("Cancelar").click();
    expect(confirmacao()).toBeNull();
    expect(botoesWo()).toHaveLength(1);
    expect(store.marcarDuplaWO).not.toHaveBeenCalled();
  });

  it("confirmar chama a store, marca a dupla, atualiza o chaveamento e avisa", async () => {
    const atual = chaveamento({
      matches: [jogo("m1", true), jogo("m2")],
      duplas: [par("1", "Ana", "Bia", "2026-02-01T00:00:00.000Z"), par("2", "Cris", "Duda")],
    });
    store.marcarDuplaWO.mockResolvedValue(okR(atual));
    const anterior = chaveamento();
    const { estado, aoMudar, aoMarcarWO } = montar([par("1", "Ana", "Bia"), par("2", "Cris", "Duda")], anterior);

    botoesWo()[0].click();
    botao("Confirmar W.O.").click();
    await esperar();

    expect(store.marcarDuplaWO).toHaveBeenCalledTimes(1);
    expect(store.marcarDuplaWO).toHaveBeenCalledWith(REF, "1");
    expect(estado.bracket).toBe(atual);
    expect(estado.duplas.find((d) => d.id === "1")?.woEm).toBe("2026-02-01T00:00:00.000Z");
    expect(estado.duplas.find((d) => d.id === "2")?.woEm).toBeUndefined();
    expect(confirmacao()).toBeNull();
    expect(qa(".org__dupla-wo")).toHaveLength(1);
    expect(botoesWo()).toHaveLength(1);
    expect(aoMudar).toHaveBeenCalled();
    expect(aoMarcarWO).toHaveBeenCalledWith(anterior, atual);
    expect(toasts()[0]).toContain("marcada como W.O.");
    expect(toasts()[0]).toContain("1 jogo foi dado como vitória do adversário");
  });

  it("o aviso conta vários jogos no plural", async () => {
    store.marcarDuplaWO.mockResolvedValue(
      okR(chaveamento({ matches: [jogo("m1", true), jogo("m2", true)], duplas: [par("1", "Ana", "Bia", "x")] })),
    );
    montar([par("1", "Ana", "Bia")], chaveamento());
    botoesWo()[0].click();
    botao("Confirmar W.O.").click();
    await esperar();
    expect(toasts()[0]).toContain("2 jogos foram dados como vitória dos adversários");
  });

  it("erro da store: mostra a mensagem, mantém a confirmação aberta e não altera o estado", async () => {
    store.marcarDuplaWO.mockResolvedValue(erroR("WO_BLOQUEADO"));
    const anterior = chaveamento();
    const { estado, aoMarcarWO } = montar([par("1", "Ana", "Bia")], anterior);
    botoesWo()[0].click();
    botao("Confirmar W.O.").click();
    await esperar();
    expect(estado.bracket).toBe(anterior);
    expect(estado.duplas[0].woEm).toBeUndefined();
    expect(confirmacao()).not.toBeNull();
    expect(confirmacao()!.querySelector(".org__erro")!.textContent).toContain("W.O.");
    expect(toasts()[0]).toContain("W.O.");
    expect(aoMarcarWO).not.toHaveBeenCalled();
  });

  it("duplo toque em Confirmar grava uma vez só", async () => {
    store.marcarDuplaWO.mockResolvedValue(okR(chaveamento({ duplas: [par("1", "Ana", "Bia", "x")] })));
    montar([par("1", "Ana", "Bia")], chaveamento());
    botoesWo()[0].click();
    const confirmar = botao("Confirmar W.O.");
    confirmar.click();
    confirmar.click();
    await esperar();
    expect(store.marcarDuplaWO).toHaveBeenCalledTimes(1);
  });

  it("nunca chama removerDupla", async () => {
    store.marcarDuplaWO.mockResolvedValue(okR(chaveamento({ duplas: [par("1", "Ana", "Bia", "x")] })));
    montar([par("1", "Ana", "Bia")], chaveamento());
    botoesWo()[0].click();
    botao("Confirmar W.O.").click();
    await esperar();
    expect(store.removerDupla).not.toHaveBeenCalled();
  });
});

describe("remover dupla com o chaveamento gerado e sem placares", () => {
  const remover = () => qa<HTMLButtonElement>(".org__remover");
  it("mostra o ✕ em cada dupla quando nenhum placar foi lançado", () => {
    montar([par("1", "Ana", "Bia"), par("2", "Cris", "Duda")], chaveamentoSemPlacares());
    expect(remover()).toHaveLength(2);
    expect(remover()[0].getAttribute("aria-label")).toContain("descartar o chaveamento");
  });
  it("jogo decidido por W.O. não esconde o ✕; placar real esconde", () => {
    const comWo = {
      matches: [{ ...jogo("m1", true), placarA: null, placarB: null, vencedorId: "2" }, jogo("m2")],
      duplas: [],
      campeaId: null,
    } as unknown as Bracket;
    montar([par("1", "Ana", "Bia", "2026-02-01T00:00:00.000Z"), par("2", "Cris", "Duda")], comWo);
    expect(remover()).toHaveLength(2);
    montar([par("1", "Ana", "Bia")], chaveamento()); // tem jogo com placar 18 x 10
    expect(remover()).toHaveLength(0);
  });
  it("clicar no ✕ pede confirmação e não grava nada", () => {
    montar([par("1", "Ana", "Bia")], chaveamentoSemPlacares());
    remover()[0].click();
    expect(confirmacao()!.textContent).toContain("chaveamento desta categoria será descartado");
    expect(store.removerDuplaDescartandoChave).not.toHaveBeenCalled();
  });
  it("Cancelar fecha a confirmação sem gravar", () => {
    montar([par("1", "Ana", "Bia")], chaveamentoSemPlacares());
    remover()[0].click();
    botao("Cancelar").click();
    expect(confirmacao()).toBeNull();
    expect(store.removerDuplaDescartandoChave).not.toHaveBeenCalled();
  });
  it("confirmar remove a dupla, zera o chaveamento e avisa", async () => {
    const { estado, aoMudar } = montar(
      [par("1", "Ana", "Bia"), par("2", "Cris", "Duda")],
      chaveamentoSemPlacares(),
    );
    remover()[0].click();
    botao("Remover e descartar a chave").click();
    await esperar();
    expect(store.removerDuplaDescartandoChave).toHaveBeenCalledWith(REF, "1");
    expect(store.removerDupla).not.toHaveBeenCalled();
    expect(estado.bracket).toBeNull();
    expect(estado.duplas.map((d) => d.id)).toEqual(["2"]);
    expect(aoMudar).toHaveBeenCalled();
    expect(toasts().join(" ")).toContain("gere-o de novo");
  });
  it("erro da store: mostra a mensagem e mantém chave e dupla", async () => {
    store.removerDuplaDescartandoChave.mockResolvedValue(erroR("REMOCAO_COM_RESULTADOS"));
    const { estado } = montar([par("1", "Ana", "Bia")], chaveamentoSemPlacares());
    remover()[0].click();
    botao("Remover e descartar a chave").click();
    await esperar();
    expect(confirmacao()!.textContent).toContain("já há placares lançados");
    expect(estado.bracket).not.toBeNull();
    expect(estado.duplas).toHaveLength(1);
  });
  it("duplo toque em confirmar grava uma vez só", async () => {
    montar([par("1", "Ana", "Bia")], chaveamentoSemPlacares());
    remover()[0].click();
    const confirmar = botao("Remover e descartar a chave");
    confirmar.click();
    confirmar.click();
    await esperar();
    expect(store.removerDuplaDescartandoChave).toHaveBeenCalledTimes(1);
  });
});
