// tests/campeonato-status.unit.test.ts
//
// Ciclo de vida do campeonato (rascunho -> em andamento -> finalizado): matriz
// de transições, normalização e regra de backfill dos campeonatos existentes.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  STATUS_CAMPEONATO,
  avaliarFinalizacao,
  avaliarInicio,
  avaliarVoltaParaRascunho,
  chaveamentoVisivelAoPublico,
  mostrarAcompanharNoDetalhe,
  normalizarStatus,
  podeFinalizar,
  podeIniciar,
  podeVoltarParaRascunho,
  rotuloStatus,
  statusInicialDoExistente,
  type StatusCampeonato,
} from "../src/domain/campeonatos/status";

const comChave = { chaveamentos: 1, concluidos: 0 };
const semChave = { chaveamentos: 0, concluidos: 0 };
const comPlacar = { chaveamentos: 2, concluidos: 3 };

describe("normalizarStatus / rotuloStatus", () => {
  it("aceita os três estados", () => {
    for (const s of STATUS_CAMPEONATO) expect(normalizarStatus(s)).toBe(s);
  });
  it("ausente ou inválido vira rascunho", () => {
    for (const v of [undefined, null, "", "ativo", 3, {}]) expect(normalizarStatus(v)).toBe("rascunho");
  });
  it("rótulos em português", () => {
    expect(rotuloStatus("rascunho")).toBe("Rascunho");
    expect(rotuloStatus("em_andamento")).toBe("Em andamento");
    expect(rotuloStatus("finalizado")).toBe("Finalizado");
  });
});

describe("iniciar (rascunho -> em andamento)", () => {
  it("com chaveamento, a partir de rascunho", () => {
    expect(avaliarInicio("rascunho", comChave)).toEqual({ ok: true });
    expect(podeIniciar("rascunho", comChave)).toBe(true);
  });
  it("sem chaveamento: recusa com motivo", () => {
    expect(avaliarInicio("rascunho", semChave)).toEqual({ ok: false, motivo: "SEM_CHAVEAMENTO" });
  });
  it.each<StatusCampeonato>(["em_andamento", "finalizado"])("de %s: incompatível", (s) => {
    expect(avaliarInicio(s, comChave)).toEqual({ ok: false, motivo: "STATUS_INCOMPATIVEL" });
    expect(podeIniciar(s, comChave)).toBe(false);
  });
});

describe("voltar para rascunho (em andamento -> rascunho)", () => {
  it("sem placares lançados", () => {
    expect(avaliarVoltaParaRascunho("em_andamento", comChave)).toEqual({ ok: true });
    expect(podeVoltarParaRascunho("em_andamento", semChave)).toBe(true);
  });
  it("com placares: recusa com motivo", () => {
    expect(avaliarVoltaParaRascunho("em_andamento", comPlacar)).toEqual({ ok: false, motivo: "COM_PLACARES" });
  });
  it.each<StatusCampeonato>(["rascunho", "finalizado"])("de %s: incompatível", (s) => {
    expect(avaliarVoltaParaRascunho(s, comChave)).toEqual({ ok: false, motivo: "STATUS_INCOMPATIVEL" });
  });
});

describe("finalizar (em andamento -> finalizado)", () => {
  it("só de em andamento (mesmo com placares)", () => {
    expect(podeFinalizar("em_andamento")).toBe(true);
    expect(avaliarFinalizacao("em_andamento")).toEqual({ ok: true });
  });
  it.each<StatusCampeonato>(["rascunho", "finalizado"])("de %s: incompatível", (s) => {
    expect(avaliarFinalizacao(s)).toEqual({ ok: false, motivo: "STATUS_INCOMPATIVEL" });
  });
});

describe("statusInicialDoExistente (backfill)", () => {
  it("todos os jogos concluídos -> finalizado", () => {
    expect(statusInicialDoExistente({ chaveamentos: 1, jogos: 7, concluidos: 7 })).toBe("finalizado");
  });
  it("chaveamento com jogos pendentes -> em andamento", () => {
    expect(statusInicialDoExistente({ chaveamentos: 1, jogos: 7, concluidos: 3 })).toBe("em_andamento");
    expect(statusInicialDoExistente({ chaveamentos: 1, jogos: 7, concluidos: 0 })).toBe("em_andamento");
  });
  it("chaveamento sem jogos de verdade não é finalizado", () => {
    expect(statusInicialDoExistente({ chaveamentos: 1, jogos: 0, concluidos: 0 })).toBe("em_andamento");
  });
  it("sem chaveamento -> rascunho", () => {
    expect(statusInicialDoExistente({ chaveamentos: 0, jogos: 0, concluidos: 0 })).toBe("rascunho");
  });
});

describe("chaveamentoVisivelAoPublico", () => {
  it("só depois de iniciar", () => {
    expect(chaveamentoVisivelAoPublico("rascunho")).toBe(false);
    expect(chaveamentoVisivelAoPublico("em_andamento")).toBe(true);
    expect(chaveamentoVisivelAoPublico("finalizado")).toBe(true);
  });
});

describe("mostrarAcompanharNoDetalhe", () => {
  it("exige chaveamento gerado E campeonato iniciado", () => {
    expect(mostrarAcompanharNoDetalhe("rascunho", true)).toBe(false);
    expect(mostrarAcompanharNoDetalhe("em_andamento", false)).toBe(false);
    expect(mostrarAcompanharNoDetalhe("em_andamento", true)).toBe(true);
    expect(mostrarAcompanharNoDetalhe("finalizado", true)).toBe(true);
  });
});

describe("páginas públicas usam a regra do estado", () => {
  const ler = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");

  it("acompanhar: mensagem de espera em rascunho e brackets só quando liberado", () => {
    const fonte = ler("src/pages/campeonatos/[id]/acompanhar.astro");
    expect(fonte).toContain("chaveamentoVisivelAoPublico(campeonato.status)");
    expect(fonte).toContain("O chaveamento será liberado quando o campeonato começar.");
    expect(fonte).toMatch(/liberado && categorias\.length > 0/);
  });

  it("detalhe: botão 'Acompanhar partidas' depende do estado", () => {
    const fonte = ler("src/pages/campeonatos/[id].astro");
    expect(fonte).toContain("mostrarAcompanharNoDetalhe(campeonato.status, campeonato.temChaveamento)");
  });
});

describe("SQL do ciclo de vida", () => {
  const ler = (nome: string) => readFileSync(join(__dirname, "..", "supabase", nome), "utf8");
  const schema = ler("schema.sql");
  const migracao = ler("migracao-status-campeonato.sql");
  const inicio = "do $$\ndeclare\n  coluna_nova boolean;";
  const doBloco = (texto: string) => {
    const i = texto.indexOf(inicio);
    return texto.slice(i, texto.indexOf("end $$;", i) + "end $$;".length);
  };

  it("a migração repete exatamente o bloco do schema.sql (fora dos comentários)", () => {
    expect(doBloco(migracao)).toBe(doBloco(schema));
    expect(schema.split(inicio)).toHaveLength(2);
  });

  it("coluna com padrão rascunho, check nos três estados e backfill só na criação da coluna", () => {
    const sql = doBloco(migracao);
    expect(sql).toMatch(/add column status text not null default 'rascunho'/);
    expect(sql).toMatch(/check \(status in \('rascunho', 'em_andamento', 'finalizado'\)\)/);
    // O update de backfill fica dentro de `if coluna_nova`, para não desfazer mudanças em reexecuções.
    const dentro = sql.slice(sql.indexOf("if coluna_nova then"), sql.indexOf("end if;"));
    expect(dentro).toMatch(/update campeonatos c/);
    expect(sql.match(/update campeonatos/g)).toHaveLength(1);
  });

  it("não cria policy nem dá acesso a anon", () => {
    expect(doBloco(migracao)).not.toMatch(/create policy|\bto anon\b/);
  });
});
