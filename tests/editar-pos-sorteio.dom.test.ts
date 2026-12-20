// @vitest-environment happy-dom
//
// Corrigir os atletas de uma dupla DEPOIS do sorteio (issue #53): a edição vale
// com o chaveamento gerado, atualiza a cópia das duplas em memória e não mexe
// no seed nem na posição na chave. Store simulada.
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { BracketStore } from "../src/store/bracketStore";
import type { Bracket, DomainError, Pair } from "../src/domain/bracket/types";
import { ligarDuplas } from "../src/scripts/organizar/duplas";
import { criarRascunho } from "../src/scripts/organizar/rascunho";

const REF = { campeonatoId: "c1", categoriaId: "k1" };
const par = (id: string, a: string, b: string, seed = 0): Pair => ({
  id,
  nomeDupla: `${a} & ${b} ${id}`,
  atletaA: a,
  atletaB: b,
  seed,
  criadoEm: "2026-01-01T00:00:00.000Z",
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
const q = <T extends Element>(sel: string) => document.querySelector(sel) as T;
const qa = <T extends Element>(sel: string) => Array.from(document.querySelectorAll(sel)) as T[];
const digitar = (el: HTMLInputElement, v: string) => {
  el.value = v;
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

const HTML = `
  <section id="s">
    <form data-form-dupla>
      <input id="dupla-atleta-a" name="atletaA" /><input id="dupla-atleta-b" name="atletaB" />
      <button type="submit" data-add-dupla>Adicionar</button><p data-erro-dupla></p>
    </form>
    <p data-contagem-duplas></p><button type="button" data-alternar-duplas hidden></button>
    <p data-aviso-chaveamento hidden></p><ul data-lista-duplas></ul>
  </section>`;

let store: { editarDupla: ReturnType<typeof vi.fn>; removerDupla: ReturnType<typeof vi.fn> };

beforeEach(() => {
  document.body.innerHTML = "";
  store = {
    editarDupla: vi.fn(async (_r, id, d) => okR(par(id, d.atletaA, d.atletaB))),
    removerDupla: vi.fn(),
  };
});

function montar(duplas: Pair[], bracket: Bracket | null) {
  document.body.innerHTML = HTML;
  const estado = { duplas, bracket, vinculos: {} as never };
  const aoMudar = vi.fn();
  const ctl = ligarDuplas({
    secao: q("#s"),
    store: store as unknown as BracketStore,
    ref: REF,
    estado,
    rascunho: criarRascunho("p:", memoria()),
    avisar: () => {},
    aoMudar,
    seletor: () => null,
    opcoesJogadores: () => null,
  });
  ctl.render();
  return { estado, aoMudar };
}

// Jogo já decidido: com placar lançado, remover a dupla continua indisponível.
const JOGO = { id: "m1", a: { bye: false }, b: { bye: false }, placarA: 18, placarB: 10, vencedorId: "1" };
const chaveamento = (duplas: Pair[]): Bracket =>
  ({ matches: [JOGO], duplas, campeaId: null }) as unknown as Bracket;

const salvarEdicao = () =>
  q<HTMLFormElement>(".org__dupla-edicao").dispatchEvent(new Event("submit", { cancelable: true }));

describe("editar dupla com o chaveamento gerado", () => {
  it("o ✎ abre a edição e salvar grava pela store", async () => {
    const duplas = [par("1", "Ana", "Bia", 1), par("2", "Cris", "Duda", 2)];
    montar(duplas, chaveamento(duplas));
    qa<HTMLButtonElement>(".org__acao-linha")[0].click();
    const campos = qa<HTMLInputElement>(".org__dupla-edicao input");
    digitar(campos[0], "Ana Lima");
    salvarEdicao();
    await esperar();
    expect(store.editarDupla).toHaveBeenCalledTimes(1);
    expect(store.editarDupla.mock.calls[0][1]).toBe("1");
    expect(store.editarDupla.mock.calls[0][2]).toMatchObject({ atletaA: "Ana Lima", atletaB: "Bia" });
  });

  it("atualiza os nomes na lista e na cópia das duplas do chaveamento, sem mexer no seed", async () => {
    const duplas = [par("1", "Ana", "Bia", 1), par("2", "Cris", "Duda", 2)];
    const { estado, aoMudar } = montar(duplas, chaveamento(duplas));
    qa<HTMLButtonElement>(".org__acao-linha")[0].click();
    digitar(qa<HTMLInputElement>(".org__dupla-edicao input")[0], "Ana Lima");
    salvarEdicao();
    await esperar();

    const noBracket = estado.bracket!.duplas.find((d) => d.id === "1")!;
    expect(noBracket.atletaA).toBe("Ana Lima");
    expect(noBracket.nomeDupla).toContain("Ana Lima");
    expect(noBracket.seed).toBe(1); // a posição na chave não muda
    expect(estado.bracket!.duplas.find((d) => d.id === "2")!.atletaA).toBe("Cris"); // as outras ficam
    expect(estado.bracket!.matches).toEqual([JOGO]); // os jogos não são tocados
    expect(estado.duplas.find((d) => d.id === "1")!.atletaA).toBe("Ana Lima");
    expect(qa(".org__dupla-nome").map((e) => e.textContent)).toContain("Ana Lima & Bia");
    expect(aoMudar).toHaveBeenCalled(); // a página redesenha a chave com o nome novo
  });

  it("erro da store: mostra a mensagem, mantém a edição aberta e não altera o chaveamento", async () => {
    store.editarDupla.mockResolvedValue(erroR("FALHA_PERSISTENCIA"));
    const duplas = [par("1", "Ana", "Bia", 1)];
    const bracket = chaveamento(duplas);
    const { estado } = montar(duplas, bracket);
    qa<HTMLButtonElement>(".org__acao-linha")[0].click();
    digitar(qa<HTMLInputElement>(".org__dupla-edicao input")[0], "Ana Lima");
    salvarEdicao();
    await esperar();
    expect(qa(".org__dupla-edicao .org__erro")[0].textContent).toContain("Falha ao salvar");
    expect(estado.bracket).toBe(bracket);
    expect(estado.duplas[0].atletaA).toBe("Ana");
  });

  it("cancelar a edição não grava", () => {
    const duplas = [par("1", "Ana", "Bia", 1)];
    montar(duplas, chaveamento(duplas));
    qa<HTMLButtonElement>(".org__acao-linha")[0].click();
    qa<HTMLButtonElement>(".org__dupla-edicao button").find((b) => b.textContent === "Cancelar")!.click();
    expect(store.editarDupla).not.toHaveBeenCalled();
    expect(qa(".org__dupla-edicao")).toHaveLength(0);
  });

  it("dupla em W.O. também pode ter os atletas corrigidos", async () => {
    const duplas = [{ ...par("1", "Ana", "Bia", 1), woEm: "2026-02-01T00:00:00.000Z" }];
    montar(duplas, chaveamento(duplas));
    expect(qa(".org__acao-linha")).toHaveLength(1);
    expect(qa(".org__wo-botao")).toHaveLength(0);
  });

  it("remover continua indisponível com o chaveamento gerado", () => {
    const duplas = [par("1", "Ana", "Bia", 1)];
    montar(duplas, chaveamento(duplas));
    expect(qa(".org__remover")).toHaveLength(0);
    expect(store.removerDupla).not.toHaveBeenCalled();
  });

  it("sem chaveamento a edição segue como antes (não há cópia a atualizar)", async () => {
    const duplas = [par("1", "Ana", "Bia")];
    const { estado } = montar(duplas, null);
    qa<HTMLButtonElement>(".org__acao-linha")[0].click();
    digitar(qa<HTMLInputElement>(".org__dupla-edicao input")[0], "Ana Lima");
    salvarEdicao();
    await esperar();
    expect(estado.bracket).toBeNull();
    expect(estado.duplas[0].atletaA).toBe("Ana Lima");
  });
});
