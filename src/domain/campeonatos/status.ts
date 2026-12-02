// src/domain/campeonatos/status.ts
//
// Ciclo de vida do campeonato: Rascunho -> Em andamento -> Finalizado.
// Funções puras, sem I/O.
//
// - Rascunho: o organizador monta e refaz sorteios e chaves à vontade; o público
//   NÃO vê o chaveamento em "Acompanhar partidas".
// - Em andamento: o campeonato foi iniciado e o chaveamento fica visível. O
//   organizador continua podendo regenerar e editar as chaves (nada é travado).
// - Finalizado: encerrado pelo organizador (terminal nesta fase).
//
// Não confundir com `EtapaProgresso` (progresso.ts), que só descreve o quanto da
// organização já foi feito e serve de rótulo na lista.

import type { DadosProgresso } from "./progresso";

export type StatusCampeonato = "rascunho" | "em_andamento" | "finalizado";

export const STATUS_CAMPEONATO: readonly StatusCampeonato[] = ["rascunho", "em_andamento", "finalizado"];

export const STATUS_PADRAO: StatusCampeonato = "rascunho";

const ROTULOS: Record<StatusCampeonato, string> = {
  rascunho: "Rascunho",
  em_andamento: "Em andamento",
  finalizado: "Finalizado",
};

/** Texto exibível do estado (pt-BR). */
export function rotuloStatus(status: StatusCampeonato): string {
  return ROTULOS[status];
}

/** Valor vindo do banco (ausente ou desconhecido) -> estado válido; o padrão é Rascunho. */
export function normalizarStatus(valor: unknown): StatusCampeonato {
  return typeof valor === "string" && (STATUS_CAMPEONATO as readonly string[]).includes(valor)
    ? (valor as StatusCampeonato)
    : STATUS_PADRAO;
}

/** Só o que as regras de transição precisam saber do andamento. */
export type DadosTransicao = Pick<DadosProgresso, "chaveamentos" | "concluidos">;

export type MotivoTransicao =
  | "STATUS_INCOMPATIVEL" // o estado atual não permite esta transição
  | "SEM_CHAVEAMENTO" // iniciar exige ao menos um chaveamento gerado
  | "COM_PLACARES"; // voltar para rascunho exige zero placares lançados

export type ResultadoTransicao = { ok: true } | { ok: false; motivo: MotivoTransicao };

const OK: ResultadoTransicao = { ok: true };
const recusa = (motivo: MotivoTransicao): ResultadoTransicao => ({ ok: false, motivo });

/** Rascunho -> Em andamento. Exige ao menos um chaveamento gerado. */
export function avaliarInicio(status: StatusCampeonato, dados: DadosTransicao): ResultadoTransicao {
  if (status !== "rascunho") return recusa("STATUS_INCOMPATIVEL");
  if (dados.chaveamentos <= 0) return recusa("SEM_CHAVEAMENTO");
  return OK;
}

/** Em andamento -> Rascunho. Só se nenhum placar foi lançado. */
export function avaliarVoltaParaRascunho(status: StatusCampeonato, dados: DadosTransicao): ResultadoTransicao {
  if (status !== "em_andamento") return recusa("STATUS_INCOMPATIVEL");
  if (dados.concluidos > 0) return recusa("COM_PLACARES");
  return OK;
}

/** Em andamento -> Finalizado. */
export function avaliarFinalizacao(status: StatusCampeonato): ResultadoTransicao {
  return status === "em_andamento" ? OK : recusa("STATUS_INCOMPATIVEL");
}

export const podeIniciar = (status: StatusCampeonato, dados: DadosTransicao): boolean =>
  avaliarInicio(status, dados).ok;

export const podeVoltarParaRascunho = (status: StatusCampeonato, dados: DadosTransicao): boolean =>
  avaliarVoltaParaRascunho(status, dados).ok;

export const podeFinalizar = (status: StatusCampeonato): boolean => avaliarFinalizacao(status).ok;

/**
 * Estado de um campeonato que já existia antes do ciclo de vida (backfill; é a
 * mesma regra aplicada pela migração SQL):
 * - todos os jogos concluídos (e existe ao menos um) -> Finalizado;
 * - tem chaveamento -> Em andamento;
 * - o resto -> Rascunho.
 */
export function statusInicialDoExistente(
  dados: Pick<DadosProgresso, "chaveamentos" | "jogos" | "concluidos">
): StatusCampeonato {
  if (dados.jogos > 0 && dados.concluidos >= dados.jogos) return "finalizado";
  if (dados.chaveamentos > 0) return "em_andamento";
  return "rascunho";
}

/** O público pode ver o chaveamento em "Acompanhar partidas"? Só depois de iniciar. */
export function chaveamentoVisivelAoPublico(status: StatusCampeonato): boolean {
  return status !== "rascunho";
}

/**
 * O botão "Acompanhar partidas" aparece na página pública do evento? Só com
 * chaveamento gerado e o campeonato já iniciado.
 */
export function mostrarAcompanharNoDetalhe(status: StatusCampeonato, temChaveamento: boolean): boolean {
  return temChaveamento && chaveamentoVisivelAoPublico(status);
}
