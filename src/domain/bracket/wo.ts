// src/domain/bracket/wo.ts
//
// W.O. / desistência (issue #62): tira uma dupla da disputa DEPOIS que o
// chaveamento foi gerado, sem perder o que já foi jogado. Funções PURAS e
// imutáveis (a entrada nunca é mutada; `agora` é injetado).
//
// Regras (a cascata em si vive em `progression.ts`, em `resolverWOs`, porque
// precisa rodar também depois de cada resultado registrado):
//   - os jogos JÁ decididos continuam valendo; só os pendentes mudam;
//   - todo jogo pendente com a dupla em W.O. e um adversário definido vira
//     vitória do adversário (`wo = true`) e o adversário AVANÇA, em cascata;
//   - na dupla eliminação, a dupla em W.O. que perde na chave de vencedores é
//     encaminhada à de perdedores como qualquer perdedora e perde de novo lá;
//   - se o adversário ainda não está definido, o jogo fica esperando: assim
//     que ele chega (por avanço), `registrarVencedor` resolve o W.O.;
//   - na fase de grupos o jogo pendente vira vitória com placar convencional
//     (`PLACAR_WO_VENCEDOR` x `PLACAR_WO_PERDEDOR`); a dupla permanece no grupo
//     com o que já fez;
//   - se as DUAS duplas de um jogo estão em W.O., avança a de melhor seed;
//   - a dupla fica no chaveamento, marcada com `woEm`.

import { clonarBracket, resolverWOs } from "./progression";
import type { Bracket, DomainError, PairId } from "./types";

export { PLACAR_WO_PERDEDOR, PLACAR_WO_VENCEDOR } from "./progression";

export type ResultadoWO =
  | { ok: true; bracket: Bracket }
  | { ok: false; erro: DomainError };

/**
 * Marca a dupla como W.O. e resolve, em cascata, todos os jogos pendentes dela.
 *
 * - `DUPLA_NAO_ENCONTRADA`: a dupla não está no chaveamento.
 * - `DUPLA_JA_EM_WO`: a dupla já estava marcada.
 * - `WO_BLOQUEADO`: o chaveamento não tem jogos (nada a resolver; vale a
 *   remoção normal da dupla).
 */
export function marcarWO(
  bracket: Bracket,
  pairId: PairId,
  agora: string,
): ResultadoWO {
  const alvo = bracket.duplas.find((d) => d.id === pairId);
  if (!alvo) return { ok: false, erro: { code: "DUPLA_NAO_ENCONTRADA" } };
  if (alvo.woEm) return { ok: false, erro: { code: "DUPLA_JA_EM_WO" } };
  if (bracket.matches.length === 0) {
    return { ok: false, erro: { code: "WO_BLOQUEADO" } };
  }

  const proximo = clonarBracket(bracket);
  const copia = proximo.duplas.find((d) => d.id === pairId);
  if (copia) copia.woEm = agora;
  resolverWOs(proximo, agora);
  return { ok: true, bracket: proximo };
}

/**
 * Resolve os jogos pendentes de TODAS as duplas já marcadas em W.O. Serve para
 * quando o chaveamento ganha jogos novos depois do W.O. (mata-mata gerado após
 * a fase de grupos: uma dupla em W.O. que se classificou perde na estreia).
 * Sem duplas em W.O., devolve uma cópia idêntica.
 */
export function aplicarWOsPendentes(bracket: Bracket, agora: string): Bracket {
  const proximo = clonarBracket(bracket);
  resolverWOs(proximo, agora);
  return proximo;
}

/** Verdadeiro se a dupla está marcada como W.O. neste chaveamento. */
export function duplaEmWO(
  bracket: Pick<Bracket, "duplas">,
  pairId: PairId | null,
): boolean {
  if (pairId === null) return false;
  return bracket.duplas.some((d) => d.id === pairId && !!d.woEm);
}
