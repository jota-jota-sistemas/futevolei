// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { iniciarAtualizacaoPeriodica } from "../src/components/bracket/atualizacaoPeriodica";

function definirVisibilidade(estado: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => estado,
  });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  definirVisibilidade("visible");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("atualização periódica (plano B do tempo real)", () => {
  it("recarrega a cada intervalo (20 s por padrão)", async () => {
    const recarregar = vi.fn();
    const ciclo = iniciarAtualizacaoPeriodica({ recarregar });
    await vi.advanceTimersByTimeAsync(19_999);
    expect(recarregar).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(recarregar).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(recarregar).toHaveBeenCalledTimes(2);
    ciclo.parar();
  });

  it("não sobrepõe chamadas: pula o tique se a anterior não terminou", async () => {
    let liberar: () => void = () => {};
    const recarregar = vi.fn(
      () => new Promise<void>((resolve) => (liberar = resolve)),
    );
    const ciclo = iniciarAtualizacaoPeriodica({ recarregar, intervaloMs: 1000 });
    await vi.advanceTimersByTimeAsync(3000);
    expect(recarregar).toHaveBeenCalledTimes(1);
    liberar();
    await vi.advanceTimersByTimeAsync(1000);
    expect(recarregar).toHaveBeenCalledTimes(2);
    ciclo.parar();
  });

  it("pausa com a aba oculta e recarrega na hora ao voltar a ficar visível", async () => {
    const recarregar = vi.fn();
    const ciclo = iniciarAtualizacaoPeriodica({ recarregar, intervaloMs: 1000 });
    definirVisibilidade("hidden");
    await vi.advanceTimersByTimeAsync(5000);
    expect(recarregar).not.toHaveBeenCalled();
    definirVisibilidade("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(recarregar).toHaveBeenCalledTimes(1);
    ciclo.parar();
  });

  it("recarrega quando a rede volta", async () => {
    const recarregar = vi.fn();
    const ciclo = iniciarAtualizacaoPeriodica({ recarregar, intervaloMs: 1000 });
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(recarregar).toHaveBeenCalledTimes(1);
    ciclo.parar();
  });

  it("um erro em recarregar não derruba o ciclo", async () => {
    const recarregar = vi
      .fn()
      .mockRejectedValueOnce(new Error("rede"))
      .mockResolvedValue(undefined);
    const ciclo = iniciarAtualizacaoPeriodica({ recarregar, intervaloMs: 1000 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(recarregar).toHaveBeenCalledTimes(2);
    ciclo.parar();
  });

  it("parar() encerra timer e listeners", async () => {
    const recarregar = vi.fn();
    const ciclo = iniciarAtualizacaoPeriodica({ recarregar, intervaloMs: 1000 });
    ciclo.parar();
    await vi.advanceTimersByTimeAsync(5000);
    definirVisibilidade("visible");
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    expect(recarregar).not.toHaveBeenCalled();
  });
});
