import { describe, it, expect } from "vitest";
import { hrefConta, hrefCriarConta, hrefEntrar } from "../src/scripts/rotas-auth";

describe("rotas de autenticação", () => {
  it("entrar e criar conta preservam a volta codificada", () => {
    expect(hrefEntrar()).toBe("/entrar");
    expect(hrefEntrar("/conta")).toBe("/entrar?volta=%2Fconta");
    expect(hrefCriarConta()).toBe("/criar-conta");
    expect(hrefCriarConta("/campeonatos/x?a=1")).toBe("/criar-conta?volta=%2Fcampeonatos%2Fx%3Fa%3D1");
    expect(hrefConta()).toBe("/conta");
  });
});
