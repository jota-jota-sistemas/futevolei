// src/domain/bracket/types.ts
//
// Tipos de domínio do chaveamento (bracket) de uma categoria.
// Conforme a seção "Data Models" do design.md. Tipos puros, sem I/O.

export type PairId = string;
export type MatchId = string;
export type GroupId = string;

export type Format =
  | "fase de grupos"
  | "dupla eliminação"
  | "eliminação simples";
export type BracketSide = "upper" | "lower" | "grande-final" | "grupo";

export interface Pair {
  id: PairId;
  nomeDupla: string; // 1..80 chars (trim), único por categoria case-insensitive
  atletaA: string; // 1..80
  atletaB: string; // 1..80
  seed: number; // 1..N consecutivo (padrão: alfabético — R3.4)
  criadoEm: string; // ISO; desempate de ordenação (R1.7) e de criação
  /**
   * Quando a dupla saiu do campeonato por desistência/W.O. (ISO). Ausente ou
   * `null` = segue na disputa. A dupla continua no chaveamento, só marcada.
   */
  woEm?: string | null;
}

export interface BracketConfig {
  formato: Format;
  // apenas quando formato === "fase de grupos":
  numeroDeGrupos?: number; // 1..floor(N/2)  (R2.5)
  classificadosPorGrupo?: number; // 1..(tamanho do menor grupo - 1) (R2.3)
}

export interface Participant {
  pairId: PairId | null; // null = indefinido (aguardando jogo anterior)
  bye?: boolean; // true quando é um "bye" (R4.6)
}

export interface Match {
  id: MatchId;
  side: BracketSide;
  rodada: number; // 1-based dentro do side
  ordem: number; // posição dentro da rodada (estável, determinística)
  a: Participant;
  b: Participant;
  vencedorId: PairId | null;
  registradoEm: string | null; // ISO (R6.1)
  /**
   * Ordem de disputa (número do jogo) na fila única do torneio: 1, 2, 3, …
   * `null` enquanto o jogo ainda não foi numerado (ex.: confronto futuro do
   * mata-mata cujas duplas ainda não estão definidas). Uma vez atribuído, o
   * número é ESTÁVEL — não muda com recálculos posteriores.
   */
  ordemDisputa: number | null;
  /**
   * Placar da partida: pontos de `a` e de `b`. `null` enquanto o jogo não foi
   * disputado/registrado. Sem empate: o vencedor é quem tem o maior placar, e
   * `vencedorId` é sempre derivado dele (ver `registrarPlacar`).
   */
  placarA: number | null;
  placarB: number | null;
  /**
   * `true` quando o jogo foi decidido por W.O. (uma das duplas saiu do
   * campeonato). Ausente = jogo normal. Não conta como vitória disputada.
   */
  wo?: boolean;
  grupoId?: GroupId; // quando side === "grupo"
  // Ligações de avanço (quem herda os slots deste jogo):
  avancaVencedorPara?: { matchId: MatchId; slot: "a" | "b" };
  // Perdedor segue para outro jogo: upper -> lower, ou semifinal -> disputa de
  // terceiro lugar (ver terceiro.ts).
  encaminhaPerdedorPara?: { matchId: MatchId; slot: "a" | "b" };
}

export interface Group {
  id: GroupId;
  indice: number; // 0-based, ordem determinística
  duplas: PairId[]; // membros do grupo
  jogos: MatchId[]; // round-robin do grupo
}

export interface Standing {
  pairId: PairId;
  jogos: number; // partidas já decididas
  vitorias: number;
  pontos: number; // 3 por vitória, 0 por derrota
  pontosPro: number; // soma dos pontos feitos nas partidas
  saldo: number; // pontos feitos − pontos sofridos
  posicao: number; // 1 = primeiro colocado
}

export interface Bracket {
  campeonatoId: string;
  categoriaId: string;
  formato: Format;
  config: BracketConfig;
  duplas: Pair[]; // snapshot imutável usado na geração
  grupos: Group[]; // vazio quando formato === "dupla eliminação"
  matches: Match[]; // todos os jogos (grupo, upper, lower, grande final)
  campeaId: PairId | null; // definida ao concluir a grande final (R6.7)
  versao: number; // schema version do serializer
}

export type DomainError =
  | { code: "DUPLAS_INSUFICIENTES" } // R4.3
  | { code: "DUPLAS_EXCEDEM_LIMITE" } // R4.4
  | { code: "FORMATO_AUSENTE" } // R2.7
  | { code: "FORMATO_INVALIDO" } // R2.2
  | { code: "GRUPOS_INVALIDO" } // R2.6
  | { code: "CLASSIFICADOS_INVALIDO" } // R2.4
  | { code: "SEED_DUPLICADO"; posicao: number } // R3.2
  | { code: "SEED_FORA_INTERVALO"; posicao: number } // R3.3
  | { code: "SEED_LACUNA"; posicao: number } // R3.3
  | { code: "NOME_DUPLA_INVALIDO" } // R1.2
  | { code: "NOME_ATLETA_INVALIDO"; qual: "A" | "B" } // R1.3
  | { code: "NOME_DUPLICADO" } // R1.4
  | { code: "REMOCAO_BLOQUEADA" } // R1.6
  | { code: "REMOCAO_COM_RESULTADOS" } // remover dupla com a chave já gerada, mas com placares lançados
  | { code: "VENCEDOR_INVALIDO" } // R6.2
  | { code: "JOGO_NAO_PRONTO" } // R6.3
  | { code: "PLACAR_INVALIDO" } // placar não inteiro ou negativo
  | { code: "PLACAR_EMPATE" } // placares iguais (não há empate)
  | { code: "JOGO_ENCERRADO" } // placar ao vivo em jogo já encerrado
  | { code: "TARDIA_BLOQUEADA" } // dupla tardia: sem chaveamento, finalizado ou formato não suportado
  | { code: "TARDIA_SEM_VAGA" } // dupla tardia: a chave está cheia e teria de mudar de tamanho
  | { code: "TARDIA_PERDERIA_RESULTADOS" } // dupla tardia: apagaria resultados já lançados
  | { code: "WO_BLOQUEADO" } // W.O. sem chaveamento ou com campeonato finalizado
  | { code: "DUPLA_JA_EM_WO" } // a dupla já está marcada como W.O.
  | { code: "DUPLA_NAO_ENCONTRADA" } // dupla fora do chaveamento
  | { code: "FALHA_PERSISTENCIA" } // R7.2
  | { code: "FALHA_LEITURA" }; // R7.6
