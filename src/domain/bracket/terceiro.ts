// src/domain/bracket/terceiro.ts
//
// Disputa de terceiro lugar (issue #55): jogo entre os perdedores das duas
// semifinais. Existe nas chaves em que as duas semifinais eliminam o perdedor:
// eliminação simples (inclusive o mata-mata depois dos grupos) e dupla
// eliminação com semifinais cruzadas. Nas chaves pequenas de dupla eliminação a
// final da chave de perdedores já define o 3º lugar, então não há jogo extra.
//
// O jogo cabe nas colunas que já existem (nenhuma migração): fica no mesmo lado
// e na mesma rodada da final, na posição seguinte (ordem 1), e é identificado
// pelo id fixo abaixo. Quem decide "é o terceiro lugar?" é SÓ esta função, para
// que a final do campeonato nunca seja confundida com ele.

import type { Match } from "./types";

/** Id do jogo de terceiro lugar dentro de um chaveamento. */
export const ID_TERCEIRO_LUGAR = "terceiro-lugar";

/** Este jogo é a disputa de terceiro lugar? */
export function ehTerceiroLugar(jogo: Pick<Match, "id"> | null | undefined): boolean {
  return jogo?.id === ID_TERCEIRO_LUGAR;
}
