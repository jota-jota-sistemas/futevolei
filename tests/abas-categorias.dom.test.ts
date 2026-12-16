// @vitest-environment jsdom
// Abas de categoria da página "Acompanhar partidas".
import { describe, it, expect, beforeEach, vi } from "vitest";
import { iniciarAbasCategorias } from "../src/scripts/abas-categorias";

const CATEGORIAS = ["Feminino Iniciante", "Masculino Estreante", "Misto Amador"];

function montar(comAbas = true) {
  document.body.innerHTML = `
    ${comAbas ? `<div data-abas>${CATEGORIAS.map((c, i) =>
      `<button type="button" data-aba data-categoria-alvo="${c}" aria-selected="${i === 0}">${c}</button>`).join("")}</div>` : ""}
    ${CATEGORIAS.map((c, i) => `<article data-categoria data-categoria-nome="${c}" ${comAbas && i > 0 ? "hidden" : ""}></article>`).join("")}`;
}
const abas = () => Array.from(document.querySelectorAll<HTMLButtonElement>("[data-aba]"));
const visiveis = () =>
  Array.from(document.querySelectorAll<HTMLElement>("[data-categoria]")).filter((a) => !a.hidden).map((a) => a.dataset.categoriaNome);
const iniciar = (busca = "") => {
  const substituirUrl = vi.fn();
  iniciarAbasCategorias({
    urlAtual: () => new URL(`https://x.test/campeonatos/e/acompanhar${busca}`),
    substituirUrl,
  });
  return substituirUrl;
};

describe("abas de categoria", () => {
  beforeEach(() => montar());

  it("abre na primeira categoria e mostra só ela", () => {
    iniciar();
    expect(visiveis()).toEqual(["Feminino Iniciante"]);
    expect(abas().map((a) => a.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);
    expect(abas().map((a) => a.tabIndex)).toEqual([0, -1, -1]);
  });

  it("clicar numa aba troca o painel e grava a categoria na URL (sem criar histórico)", () => {
    const substituirUrl = iniciar();
    abas()[2].click();
    expect(visiveis()).toEqual(["Misto Amador"]);
    expect(abas()[2].getAttribute("aria-selected")).toBe("true");
    expect(abas()[0].getAttribute("aria-selected")).toBe("false");
    expect(substituirUrl).toHaveBeenCalledTimes(1);
    expect((substituirUrl.mock.calls[0][0] as URL).searchParams.get("categoria")).toBe("Misto Amador");
  });

  it("link compartilhado: ?categoria= abre direto na categoria pedida", () => {
    iniciar("?categoria=" + encodeURIComponent("Masculino Estreante"));
    expect(visiveis()).toEqual(["Masculino Estreante"]);
    expect(abas()[1].getAttribute("aria-selected")).toBe("true");
  });

  it("nome desconhecido na URL cai na primeira categoria", () => {
    iniciar("?categoria=Inexistente");
    expect(visiveis()).toEqual(["Feminino Iniciante"]);
  });

  it("teclado: setas circulam, Home e End vão às pontas, e a escolha vai para a URL", () => {
    const substituirUrl = iniciar();
    const tecla = (i: number, key: string) =>
      abas()[i].dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    tecla(0, "ArrowLeft");
    expect(visiveis()).toEqual(["Misto Amador"]); // volta da primeira para a última
    tecla(2, "ArrowRight");
    expect(visiveis()).toEqual(["Feminino Iniciante"]); // da última para a primeira
    tecla(0, "End");
    expect(visiveis()).toEqual(["Misto Amador"]);
    tecla(2, "Home");
    expect(visiveis()).toEqual(["Feminino Iniciante"]);
    expect(substituirUrl).toHaveBeenCalledTimes(4);
    expect(document.activeElement).toBe(abas()[0]);
  });

  it("outras teclas não fazem nada", () => {
    const substituirUrl = iniciar();
    abas()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true }));
    expect(visiveis()).toEqual(["Feminino Iniciante"]);
    expect(substituirUrl).not.toHaveBeenCalled();
  });

  it("com uma só categoria (sem abas), não mexe em nada", () => {
    montar(false);
    expect(iniciarAbasCategorias()).toBeNull();
    expect(visiveis()).toEqual(CATEGORIAS);
  });
});
