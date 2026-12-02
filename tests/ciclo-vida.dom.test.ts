// @vitest-environment happy-dom
//
// Selo e botões do ciclo de vida do campeonato na tela de organizar.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { iniciarCicloDeVida } from "../src/scripts/organizar/ciclo-vida";
import type { StatusCampeonato } from "../src/domain/campeonatos/status";
import type { CampeonatoRegistro, ResultadoCampeonato } from "../src/domain/campeonatos/types";
import type { CicloDeVida } from "../src/store/campeonatoStore";

function montar(): void {
  document.body.innerHTML = `
    <section data-ciclo data-status="rascunho">
      <span data-ciclo-selo>Rascunho</span>
      <p data-ciclo-ajuda></p>
      <button type="button" data-ciclo-iniciar hidden>Iniciar campeonato</button>
      <button type="button" data-ciclo-voltar hidden>Voltar para rascunho</button>
      <button type="button" data-ciclo-finalizar hidden>Finalizar campeonato</button>
      <div data-ciclo-confirmacao hidden>
        <p data-ciclo-confirmacao-texto></p>
        <button type="button" data-ciclo-confirmar>Confirmar</button>
        <button type="button" data-ciclo-cancelar>Cancelar</button>
      </div>
      <p data-ciclo-status role="status" hidden></p>
    </section>`;
}

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const tick = () => new Promise((r) => setTimeout(r, 0));
const clicar = async (sel: string) => {
  $(sel).click();
  await tick();
  await tick();
};

const registro = (status: StatusCampeonato) => ({ id: "copa-2026", status }) as CampeonatoRegistro;

/** Store fake com estado em memória: cada ação muda o estado como o banco mudaria. */
function criarStore(inicial: CicloDeVida, falha?: { code: string }) {
  let atual = { ...inicial };
  const aplicar = (destino: StatusCampeonato): ResultadoCampeonato<CampeonatoRegistro> => {
    if (falha) return { ok: false, erro: falha as never };
    atual = { ...atual, status: destino };
    return { ok: true, valor: registro(destino) };
  };
  return {
    obterCicloDeVida: vi.fn(async (): Promise<ResultadoCampeonato<CicloDeVida>> => ({ ok: true, valor: { ...atual } })),
    iniciar: vi.fn(async () => aplicar("em_andamento")),
    voltarParaRascunho: vi.fn(async () => aplicar("rascunho")),
    finalizar: vi.fn(async () => aplicar("finalizado")),
  };
}

async function abrir(inicial: CicloDeVida, falha?: { code: string }) {
  const store = criarStore(inicial, falha);
  await iniciarCicloDeVida({ store, campeonatoId: "copa-2026" });
  return store;
}

const visivel = (sel: string) => !$<HTMLButtonElement>(sel).hidden;
const habilitado = (sel: string) => !$<HTMLButtonElement>(sel).disabled;

beforeEach(montar);

describe("rascunho", () => {
  it("com chaveamento: só 'Iniciar campeonato' aparece, habilitado", async () => {
    await abrir({ status: "rascunho", chaveamentos: 1, concluidos: 0 });
    expect($("[data-ciclo-selo]").textContent).toBe("Rascunho");
    expect(visivel("[data-ciclo-iniciar]")).toBe(true);
    expect(habilitado("[data-ciclo-iniciar]")).toBe(true);
    expect(visivel("[data-ciclo-voltar]")).toBe(false);
    expect(visivel("[data-ciclo-finalizar]")).toBe(false);
  });

  it("sem chaveamento: 'Iniciar' fica desabilitado e a ajuda explica por quê", async () => {
    await abrir({ status: "rascunho", chaveamentos: 0, concluidos: 0 });
    expect(visivel("[data-ciclo-iniciar]")).toBe(true);
    expect(habilitado("[data-ciclo-iniciar]")).toBe(false);
    expect($("[data-ciclo-ajuda]").textContent).toContain("Gere o chaveamento");
  });

  it("iniciar pede confirmação e só grava ao confirmar", async () => {
    const store = await abrir({ status: "rascunho", chaveamentos: 1, concluidos: 0 });
    await clicar("[data-ciclo-iniciar]");
    expect($("[data-ciclo-confirmacao]").hidden).toBe(false);
    expect($("[data-ciclo-confirmacao-texto]").textContent).toContain("libera o chaveamento");
    expect(store.iniciar).not.toHaveBeenCalled();

    await clicar("[data-ciclo-confirmar]");
    expect(store.iniciar).toHaveBeenCalledWith("copa-2026");
    expect($("[data-ciclo-confirmacao]").hidden).toBe(true);
    expect($("[data-ciclo-selo]").textContent).toBe("Em andamento");
    expect($("[data-ciclo]").dataset.status).toBe("em_andamento");
    expect($("[data-ciclo-status]").hidden).toBe(false);
    expect($("[data-ciclo-status]").textContent).toContain("Campeonato iniciado");
    expect(visivel("[data-ciclo-iniciar]")).toBe(false);
    expect(visivel("[data-ciclo-finalizar]")).toBe(true);
  });

  it("cancelar a confirmação não grava", async () => {
    const store = await abrir({ status: "rascunho", chaveamentos: 1, concluidos: 0 });
    await clicar("[data-ciclo-iniciar]");
    await clicar("[data-ciclo-cancelar]");
    expect($("[data-ciclo-confirmacao]").hidden).toBe(true);
    expect(store.iniciar).not.toHaveBeenCalled();
    expect($("[data-ciclo-selo]").textContent).toBe("Rascunho");
  });
});

describe("em andamento", () => {
  it("sem placares: 'Voltar para rascunho' habilitado e imediato (sem confirmação)", async () => {
    const store = await abrir({ status: "em_andamento", chaveamentos: 1, concluidos: 0 });
    expect(visivel("[data-ciclo-voltar]")).toBe(true);
    expect(habilitado("[data-ciclo-voltar]")).toBe(true);
    await clicar("[data-ciclo-voltar]");
    expect(store.voltarParaRascunho).toHaveBeenCalledWith("copa-2026");
    expect($("[data-ciclo-selo]").textContent).toBe("Rascunho");
    expect($("[data-ciclo-status]").textContent).toContain("rascunho");
  });

  it("com placares: 'Voltar para rascunho' desabilitado com explicação", async () => {
    await abrir({ status: "em_andamento", chaveamentos: 1, concluidos: 2 });
    expect(visivel("[data-ciclo-voltar]")).toBe(true);
    expect(habilitado("[data-ciclo-voltar]")).toBe(false);
    expect($("[data-ciclo-ajuda]").textContent).toContain("placares");
  });

  it("finalizar pede confirmação e depois não sobra nenhum botão de ação", async () => {
    const store = await abrir({ status: "em_andamento", chaveamentos: 1, concluidos: 2 });
    await clicar("[data-ciclo-finalizar]");
    expect($("[data-ciclo-confirmacao-texto]").textContent).toContain("Finalizar");
    expect(store.finalizar).not.toHaveBeenCalled();
    await clicar("[data-ciclo-confirmar]");
    expect(store.finalizar).toHaveBeenCalledWith("copa-2026");
    expect($("[data-ciclo-selo]").textContent).toBe("Finalizado");
    for (const s of ["[data-ciclo-iniciar]", "[data-ciclo-voltar]", "[data-ciclo-finalizar]"]) {
      expect(visivel(s)).toBe(false);
    }
  });
});

describe("erros", () => {
  it("recusa do store aparece como mensagem em português e o estado é relido", async () => {
    const store = await abrir({ status: "rascunho", chaveamentos: 1, concluidos: 0 }, { code: "SEM_CHAVEAMENTO" });
    await clicar("[data-ciclo-iniciar]");
    await clicar("[data-ciclo-confirmar]");
    const aviso = $("[data-ciclo-status]");
    expect(aviso.hidden).toBe(false);
    expect(aviso.dataset.tipo).toBe("erro");
    expect(aviso.textContent).toContain("Gere o chaveamento");
    expect(store.obterCicloDeVida).toHaveBeenCalledTimes(2); // abertura + releitura
    expect($("[data-ciclo-selo]").textContent).toBe("Rascunho");
  });

  it("falha ao ler o estado: mensagem de erro e nenhum botão", async () => {
    const store = {
      obterCicloDeVida: vi.fn(async () => ({ ok: false, erro: { code: "FALHA_LEITURA" } }) as never),
      iniciar: vi.fn(),
      voltarParaRascunho: vi.fn(),
      finalizar: vi.fn(),
    };
    await iniciarCicloDeVida({ store, campeonatoId: "copa-2026" });
    expect($("[data-ciclo-status]").dataset.tipo).toBe("erro");
    expect(visivel("[data-ciclo-iniciar]")).toBe(false);
  });

  it("sem a marcação na página: não faz nada e não lança", async () => {
    document.body.innerHTML = "";
    await expect(
      iniciarCicloDeVida({ store: criarStore({ status: "rascunho", chaveamentos: 0, concluidos: 0 }), campeonatoId: "x" })
    ).resolves.toBeUndefined();
  });
});
