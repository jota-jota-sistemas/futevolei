// Modelo de dados do W.O. (issue #62): `Pair.woEm` e `Match.wo` sobrevivem ao
// round-trip do serializer e dos mappers, e dados antigos (sem os campos)
// continuam carregando sem ganhar campos novos.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gerarChaveamento } from "../src/domain/bracket/generator";
import { numerarJogos } from "../src/domain/bracket/ordenacao";
import { desserializar, serializar } from "../src/domain/bracket/serializer";
import type { Bracket } from "../src/domain/bracket/types";
import { bracketParaLinhas, linhasParaBracket, pairParaDuplaRow } from "../src/store/mappers";
import { mensagemErro } from "../src/scripts/organizar/mensagens";

const ler = (nome: string) => readFileSync(join(__dirname, "..", "supabase", nome), "utf8");

function chaveamento(): Bracket {
  const duplas = Array.from({ length: 4 }, (_, i) => ({
    id: `p${i + 1}`,
    nomeDupla: `D${i + 1}`,
    atletaA: `A${i}`,
    atletaB: `B${i}`,
    seed: i + 1,
    criadoEm: "2026-01-01T00:00:00.000Z",
  }));
  const r = gerarChaveamento({ duplas, config: { formato: "dupla eliminação" } });
  if (!r.ok) throw new Error("falha ao gerar");
  return numerarJogos({ ...r.bracket, campeonatoId: "c", categoriaId: "k" });
}

function comWo(b: Bracket): Bracket {
  const copia: Bracket = JSON.parse(JSON.stringify(b));
  copia.duplas[1].woEm = "2026-02-01T10:00:00.000Z";
  copia.matches[0].wo = true;
  return copia;
}

describe("W.O. no serializer", () => {
  it("preserva woEm e wo no round-trip", () => {
    const b = comWo(chaveamento());
    const volta = desserializar(serializar(b));
    expect(volta).toEqual(b);
    expect(volta.duplas[1].woEm).toBe("2026-02-01T10:00:00.000Z");
    expect(volta.matches[0].wo).toBe(true);
  });

  it("bracket sem os campos continua igual (ausência preservada)", () => {
    const b = chaveamento();
    const volta = desserializar(serializar(b));
    expect(volta).toEqual(b);
    expect("woEm" in volta.duplas[0]).toBe(false);
    expect("wo" in volta.matches[0]).toBe(false);
  });
});

describe("W.O. nos mappers", () => {
  it("preserva woEm e wo ao ir e voltar do banco", () => {
    const b = comWo(chaveamento());
    const linhas = bracketParaLinhas(b, "ch1");
    expect(linhas.jogos.some((j) => j.wo === true)).toBe(true);
    const volta = linhasParaBracket({
      ...linhas,
      duplas: b.duplas.map((d) => pairParaDuplaRow(d, "k")),
    });
    expect(volta.duplas.find((d) => d.id === "p2")?.woEm).toBe("2026-02-01T10:00:00.000Z");
    expect(volta.matches.filter((m) => m.wo === true)).toHaveLength(1);
    expect(volta.duplas.find((d) => d.id === "p1")?.woEm).toBeUndefined();
  });

  it("linhas antigas, sem wo/wo_em, não ganham campos novos", () => {
    const b = chaveamento();
    const linhas = bracketParaLinhas(b, "ch1");
    const jogosAntigos = linhas.jogos.map(({ wo: _wo, ...resto }) => resto);
    const duplasAntigas = b.duplas.map((d) => {
      const { wo_em: _w, ...resto } = pairParaDuplaRow(d, "k");
      return resto;
    });
    const volta = linhasParaBracket({ ...linhas, jogos: jogosAntigos, duplas: duplasAntigas });
    expect(volta.matches.every((m) => !("wo" in m))).toBe(true);
    expect(volta.duplas.every((d) => !("woEm" in d))).toBe(true);
  });

  it("wo_em nulo no banco vira dupla sem woEm", () => {
    const b = chaveamento();
    const linhas = bracketParaLinhas(b, "ch1");
    const volta = linhasParaBracket({
      ...linhas,
      duplas: b.duplas.map((d) => ({ ...pairParaDuplaRow(d, "k"), wo_em: null })),
    });
    expect(volta.duplas.every((d) => !("woEm" in d))).toBe(true);
  });
});

describe("W.O. no banco e nas mensagens", () => {
  it("schema.sql e a migração criam as duas colunas de forma idempotente", () => {
    for (const sql of [ler("schema.sql"), ler("migracao-duplas-wo.sql")]) {
      expect(sql).toMatch(/alter table duplas\s+add column if not exists wo_em timestamptz/);
      expect(sql).toMatch(/alter table jogos\s+add column if not exists wo boolean not null default false/);
    }
  });

  it("os erros novos têm mensagem própria", () => {
    for (const code of ["WO_BLOQUEADO", "DUPLA_JA_EM_WO", "DUPLA_NAO_ENCONTRADA"] as const) {
      expect(mensagemErro({ code })).not.toBe("Ocorreu um erro inesperado.");
    }
  });
});
