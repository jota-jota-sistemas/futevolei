// src/domain/bracket/tardia.ts
//
// Dupla tardia (issue #53): inclui no chaveamento já gerado uma dupla que se
// inscreveu depois do sorteio. Funções PURAS e imutáveis (`agora` não é lido
// aqui: os carimbos dos resultados reaplicados são os originais).
//
// Como funciona (chaves de mata-mata: eliminação simples e dupla eliminação):
//   1. Recupera o seed de cada dupla a partir da 1ª rodada. O sorteio aleatório
//      não grava os seeds, mas a posição na 1ª rodada segue `ordemDeSlots(S)`,
//      então o seed sai do slot em que a dupla está.
//   2. A dupla tardia recebe o PRÓXIMO seed (o último). Na ordem clássica isso
//      tira a vaga de um bye: o melhor cabeça que avançava sem jogar passa a
//      enfrentar a dupla nova. Nada mais muda de lugar.
//   3. Gera a chave de novo com os seeds recuperados + a nova. Com o mesmo S,
//      os ids e a estrutura são idênticos; com S maior (a chave estava cheia),
//      a estrutura muda inteira.
//   4. Reaplica, na ordem em que foram lançados, os resultados já registrados:
//      cada um volta ao jogo de mesmo id com as mesmas duas duplas (ou, se a
//      estrutura mudou, a qualquer jogo pendente com as mesmas duas duplas).
//      O que não encontra lugar é um resultado PERDIDO e é devolvido na lista.
//   5. W.O., numeração dos jogos e placares ao vivo são preservados.
//
// Duplas que estão no cadastro mas fora da chave (inscritas depois do sorteio e
// nunca incluídas) entram junto, pela ordem de inscrição.

import type {
  Bracket,
  DomainError,
  Match,
  MatchId,
  Pair,
  PairId,
} from "./types";
import { gerarChaveamento, ordemDeSlots } from "./generator";
import { numerarJogos } from "./ordenacao";
import {
  atualizarPlacarAoVivo,
  registrarPlacar,
  registrarVencedor,
} from "./progression";
import { aplicarWOsPendentes } from "./wo";

const LIMITE_DUPLAS = 128;

/** Um resultado já lançado que não coube na chave nova. */
export interface ResultadoPerdido {
  matchId: MatchId;
  a: PairId;
  b: PairId;
  vencedorId: PairId;
  placarA: number | null;
  placarB: number | null;
}

/** Onde a dupla incluída caiu na 1ª rodada. */
export interface Encaixe {
  pairId: PairId;
  matchId: MatchId;
  /** Quem ela enfrenta; `null` = ficou com bye e avança direto. */
  adversarioId: PairId | null;
  ordemDisputa: number | null;
  /** Fase de grupos: índice (0-based) do grupo em que a dupla entrou. */
  grupoIndice?: number;
  /** Fase de grupos: quantos jogos novos ela ganhou. */
  jogosNovos?: number;
}

export interface OpcoesTardia {
  /** Aceita gerar a chave com outro tamanho (a chave estava cheia). Padrão: não. */
  permitirMudarEstrutura?: boolean;
  /** Aceita apagar resultados que não têm onde voltar. Padrão: não. */
  permitirPerdas?: boolean;
}

export type ResultadoTardia =
  | {
      ok: true;
      bracket: Bracket;
      /** Duplas que entraram agora (as novas e as que estavam fora da chave). */
      incluidas: PairId[];
      encaixes: Encaixe[];
      perdidos: ResultadoPerdido[];
      estruturaMudou: boolean;
    }
  | { ok: false; erro: DomainError; perdidos?: ResultadoPerdido[] };

const falha = (code: DomainError["code"], perdidos?: ResultadoPerdido[]): ResultadoTardia =>
  ({ ok: false, erro: { code } as DomainError, ...(perdidos ? { perdidos } : {}) });

function jogosDaPrimeiraRodada(bracket: Pick<Bracket, "matches">): Match[] {
  return bracket.matches
    .filter((m) => m.side === "upper" && m.rodada === 1)
    .sort((x, y) => x.ordem - y.ordem);
}

/**
 * Seed de cada dupla que está na chave, lido dos slots da 1ª rodada. `null` se
 * o chaveamento não é de mata-mata puro ou se a estrutura não bate.
 */
export function reconstruirSeeds(bracket: Bracket): Map<PairId, number> | null {
  if (bracket.formato === "fase de grupos" || (bracket.grupos?.length ?? 0) > 0) return null;
  const r1 = jogosDaPrimeiraRodada(bracket);
  if (r1.length === 0) return null;
  const s = r1.length * 2;
  if ((s & (s - 1)) !== 0) return null; // S precisa ser potência de 2
  const slots = ordemDeSlots(s);
  const seeds = new Map<PairId, number>();
  r1.forEach((m, j) => {
    const a = m.a.pairId;
    const b = m.b.pairId;
    if (a !== null) seeds.set(a, slots[2 * j]);
    if (b !== null) seeds.set(b, slots[2 * j + 1]);
  });
  return seeds;
}

/** Duplas do cadastro que não estão na chave (inscritas depois do sorteio). */
export function duplasForaDaChave(bracket: Bracket): Pair[] {
  if (bracket.matches.length === 0) return [];
  if (bracket.formato === "fase de grupos" || (bracket.grupos?.length ?? 0) > 0) {
    const nosGrupos = new Set((bracket.grupos ?? []).flatMap((g) => g.duplas));
    return bracket.duplas.filter((d) => !nosGrupos.has(d.id));
  }
  const naChave = reconstruirSeeds(bracket);
  if (naChave === null) return [];
  return bracket.duplas.filter((d) => !naChave.has(d.id));
}

const proximaPotenciaDeDois = (n: number): number => {
  let s = 1;
  while (s < n) s *= 2;
  return s;
};

const mesmoPar = (m: Match, x: PairId, y: PairId): boolean =>
  (m.a.pairId === x && m.b.pairId === y) || (m.a.pairId === y && m.b.pairId === x);

const jogavel = (m: Match): boolean =>
  m.vencedorId === null &&
  m.a.pairId !== null &&
  m.b.pairId !== null &&
  m.a.bye !== true &&
  m.b.bye !== true;

/** Resultado de verdade: decidido por placar/registro, não por W.O. nem por bye. */
function resultadoReal(m: Match): boolean {
  return (
    m.vencedorId !== null &&
    m.wo !== true &&
    m.registradoEm !== null &&
    m.a.pairId !== null &&
    m.b.pairId !== null &&
    m.a.bye !== true &&
    m.b.bye !== true
  );
}

/**
 * Planeja a inclusão de duplas tardias num chaveamento de mata-mata já gerado.
 * `novas` são duplas recém-criadas (seed qualquer; o seed definitivo é calculado
 * aqui). Não grava nada e não altera `bracket`.
 *
 * Erros:
 * - `TARDIA_BLOQUEADA`: sem jogos, estrutura não reconhecida, dupla repetida ou
 *   fase de grupos já encerrada (mata-mata gerado);
 * - `DUPLAS_EXCEDEM_LIMITE`: passaria de 128 duplas;
 * - `TARDIA_SEM_VAGA`: a chave está cheia e `permitirMudarEstrutura` é falso;
 * - `TARDIA_PERDERIA_RESULTADOS`: algum resultado não tem onde voltar e
 *   `permitirPerdas` é falso (a lista vem em `perdidos`).
 */
export function planejarDuplasTardias(
  bracket: Bracket,
  novas: ReadonlyArray<Pair>,
  opcoes: OpcoesTardia = {},
): ResultadoTardia {
  if (bracket.matches.length === 0) return falha("TARDIA_BLOQUEADA");
  if (bracket.formato === "fase de grupos") return planejarEmGrupos(bracket, novas);
  const seedsAtuais = reconstruirSeeds(bracket);
  if (seedsAtuais === null) return falha("TARDIA_BLOQUEADA");

  const idsNaChave = new Set(seedsAtuais.keys());
  const foraDaChave = duplasForaDaChave(bracket);
  const entrantes: Pair[] = [...foraDaChave];
  for (const n of novas) {
    if (idsNaChave.has(n.id) || entrantes.some((e) => e.id === n.id)) {
      if (!foraDaChave.some((f) => f.id === n.id)) return falha("TARDIA_BLOQUEADA");
      continue; // já estava fora da chave e foi pedida de novo
    }
    entrantes.push(n);
  }
  if (entrantes.length === 0) return falha("TARDIA_BLOQUEADA");
  // Ordem de inscrição: as mais antigas ficam com os seeds menores.
  entrantes.sort(
    (x, y) => x.criadoEm.localeCompare(y.criadoEm) || x.id.localeCompare(y.id),
  );

  const naChave = idsNaChave.size;
  const total = naChave + entrantes.length;
  if (total > LIMITE_DUPLAS) return falha("DUPLAS_EXCEDEM_LIMITE");

  const sAtual = jogosDaPrimeiraRodada(bracket).length * 2;
  const estruturaMudou = proximaPotenciaDeDois(total) !== sAtual;
  if (estruturaMudou && !opcoes.permitirMudarEstrutura) return falha("TARDIA_SEM_VAGA");

  // Seeds: as da chave como estão; as entrantes continuam a numeração.
  const duplasComSeed: Pair[] = bracket.duplas
    .filter((d) => idsNaChave.has(d.id))
    .map((d) => ({ ...d, seed: seedsAtuais.get(d.id) as number }));
  entrantes.forEach((e, i) => duplasComSeed.push({ ...e, seed: naChave + i + 1 }));

  const gen = gerarChaveamento({ duplas: duplasComSeed, config: { ...bracket.config } });
  if (!gen.ok) return { ok: false, erro: gen.erro };

  let novo: Bracket = {
    ...gen.bracket,
    campeonatoId: bracket.campeonatoId,
    categoriaId: bracket.categoriaId,
  };
  // Duplas que já saíram por W.O. continuam fora da disputa. O carimbo é o da
  // última saída; os jogos que já eram W.O. voltam com o carimbo original (abaixo).
  const saidas = bracket.duplas.map((d) => d.woEm).filter((x): x is string => !!x).sort();
  novo = aplicarWOsPendentes(novo, saidas[saidas.length - 1] ?? "");
  const perdidos: ResultadoPerdido[] = [];

  // --- Reaplica os resultados, na ordem em que foram lançados --------------
  const reais = bracket.matches
    .filter(resultadoReal)
    .sort(
      (x, y) =>
        (x.registradoEm as string).localeCompare(y.registradoEm as string) ||
        (x.ordemDisputa ?? Number.POSITIVE_INFINITY) - (y.ordemDisputa ?? Number.POSITIVE_INFINITY) ||
        x.id.localeCompare(y.id),
    );

  for (const velho of reais) {
    const a = velho.a.pairId as PairId;
    const b = velho.b.pairId as PairId;
    const mesmoId = novo.matches.find((m) => m.id === velho.id);
    const alvo =
      mesmoId && jogavel(mesmoId) && mesmoPar(mesmoId, a, b)
        ? mesmoId
        : estruturaMudou
          ? novo.matches.find((m) => jogavel(m) && mesmoPar(m, a, b))
          : undefined;

    let aplicado = false;
    if (alvo) {
      const carimbo = velho.registradoEm as string;
      const mesmaOrientacao = alvo.a.pairId === velho.a.pairId;
      const res =
        velho.placarA !== null && velho.placarB !== null
          ? registrarPlacar(
              novo,
              alvo.id,
              mesmaOrientacao ? velho.placarA : velho.placarB,
              mesmaOrientacao ? velho.placarB : velho.placarA,
              carimbo,
            )
          : registrarVencedor(novo, alvo.id, velho.vencedorId as PairId, carimbo);
      if (res.ok) {
        novo = res.bracket;
        aplicado = true;
      }
    }
    if (!aplicado) {
      perdidos.push({
        matchId: velho.id,
        a,
        b,
        vencedorId: velho.vencedorId as PairId,
        placarA: velho.placarA,
        placarB: velho.placarB,
      });
    }
  }

  if (perdidos.length > 0 && !opcoes.permitirPerdas) {
    return falha("TARDIA_PERDERIA_RESULTADOS", perdidos);
  }

  // --- Placar ao vivo (jogo começado e ainda sem vencedor) -----------------
  for (const velho of bracket.matches) {
    if (velho.vencedorId !== null || velho.placarA === null || velho.placarB === null) continue;
    const a = velho.a.pairId;
    const b = velho.b.pairId;
    if (a === null || b === null) continue;
    const alvo = novo.matches.find((m) => m.id === velho.id);
    if (!alvo || !jogavel(alvo) || !mesmoPar(alvo, a, b)) continue;
    const igual = alvo.a.pairId === a;
    const res = atualizarPlacarAoVivo(
      novo,
      alvo.id,
      igual ? velho.placarA : velho.placarB,
      igual ? velho.placarB : velho.placarA,
    );
    if (res.ok) novo = res.bracket;
  }

  // --- Numeração: o que já tinha número e continua igual mantém o número ----
  const antigos = new Map(bracket.matches.map((m) => [m.id, m]));
  novo = {
    ...novo,
    matches: novo.matches.map((m) => {
      const v = antigos.get(m.id);
      if (!v) return m;
      // Mesmo jogo: toda dupla definida agora já estava nele (um jogo futuro que
      // perdeu uma dupla por causa da inclusão mantém o número; um que ganhou
      // uma dupla diferente recebe número novo).
      const antes = new Set([v.a.pairId, v.b.pairId].filter((x): x is PairId => x !== null));
      const agoraNele = [m.a.pairId, m.b.pairId].filter((x): x is PairId => x !== null);
      const mesmos = agoraNele.every((x) => antes.has(x));
      if (!mesmos) return m;
      let copia = m;
      if (v.ordemDisputa !== null) copia = { ...copia, ordemDisputa: v.ordemDisputa };
      // Jogo decidido por W.O. que já existia: mantém o carimbo da época.
      if (v.wo === true && m.wo === true) copia = { ...copia, registradoEm: v.registradoEm };
      return copia;
    }),
  };
  novo = numerarJogos(novo);

  // --- Onde cada dupla incluída caiu ---------------------------------------
  const r1 = jogosDaPrimeiraRodada(novo);
  const encaixes: Encaixe[] = entrantes.map((e) => {
    const m = r1.find((x) => x.a.pairId === e.id || x.b.pairId === e.id);
    const outro = m ? (m.a.pairId === e.id ? m.b : m.a) : null;
    return {
      pairId: e.id,
      matchId: m?.id ?? "",
      adversarioId: outro && outro.bye !== true ? outro.pairId : null,
      ordemDisputa: m?.ordemDisputa ?? null,
    };
  });

  return {
    ok: true,
    bracket: novo,
    incluidas: entrantes.map((e) => e.id),
    encaixes,
    perdidos,
    estruturaMudou,
  };
}

// ---------------------------------------------------------------------------
// Fase de grupos
// ---------------------------------------------------------------------------

/**
 * Dupla tardia na fase de grupos: entra no MENOR grupo (empate: o de menor
 * índice) e ganha um jogo contra cada membro dele. Nada do que já foi lançado é
 * tocado: os grupos continuam como estão, só um deles cresce. Vale enquanto o
 * mata-mata não foi gerado. Jogos novos contra dupla que saiu por W.O. já nascem
 * decididos para a dupla nova, como qualquer jogo pendente de uma dupla em W.O.
 */
function planejarEmGrupos(bracket: Bracket, novas: ReadonlyArray<Pair>): ResultadoTardia {
  if (bracket.grupos.length === 0 || bracket.matches.some((m) => m.side !== "grupo")) {
    return falha("TARDIA_BLOQUEADA");
  }
  const nosGrupos = new Set(bracket.grupos.flatMap((g) => g.duplas));
  const entrantes: Pair[] = bracket.duplas.filter((d) => !nosGrupos.has(d.id));
  for (const n of novas) {
    if (nosGrupos.has(n.id)) return falha("TARDIA_BLOQUEADA");
    if (!entrantes.some((e) => e.id === n.id)) entrantes.push(n);
  }
  if (entrantes.length === 0) return falha("TARDIA_BLOQUEADA");
  entrantes.sort((x, y) => x.criadoEm.localeCompare(y.criadoEm) || x.id.localeCompare(y.id));

  const total = nosGrupos.size + entrantes.length;
  if (total > LIMITE_DUPLAS) return falha("DUPLAS_EXCEDEM_LIMITE");

  const grupos = bracket.grupos.map((g) => ({ ...g, duplas: [...g.duplas], jogos: [...g.jogos] }));
  const proximaOrdem = new Map<string, number>();
  for (const g of grupos) {
    const ordens = bracket.matches.filter((m) => m.grupoId === g.id).map((m) => m.ordem);
    proximaOrdem.set(g.id, ordens.length > 0 ? Math.max(...ordens) + 1 : 0);
  }

  const novosJogos: Match[] = [];
  const noGrupo = new Map<PairId, { indice: number; jogos: MatchId[] }>();
  for (const e of entrantes) {
    const alvo = grupos.reduce((menor, g) => (g.duplas.length < menor.duplas.length ? g : menor));
    const ids: MatchId[] = [];
    for (const outro of alvo.duplas) {
      const ordem = proximaOrdem.get(alvo.id) as number;
      proximaOrdem.set(alvo.id, ordem + 1);
      const jogo: Match = {
        id: `grupo-${alvo.indice}-${outro}-${e.id}`,
        side: "grupo",
        rodada: 1,
        ordem,
        a: { pairId: outro },
        b: { pairId: e.id },
        vencedorId: null,
        registradoEm: null,
        ordemDisputa: null,
        placarA: null,
        placarB: null,
        grupoId: alvo.id,
      };
      novosJogos.push(jogo);
      alvo.jogos.push(jogo.id);
      ids.push(jogo.id);
    }
    alvo.duplas.push(e.id);
    noGrupo.set(e.id, { indice: alvo.indice, jogos: ids });
  }

  // Seeds definitivos das que entraram (continuam a contagem; o dos demais não muda).
  const seedDe = new Map(entrantes.map((e, i) => [e.id, nosGrupos.size + i + 1]));
  const duplas: Pair[] = bracket.duplas.map((d) =>
    seedDe.has(d.id) ? { ...d, seed: seedDe.get(d.id) as number } : d,
  );
  for (const e of entrantes) {
    if (!duplas.some((d) => d.id === e.id)) duplas.push({ ...e, seed: seedDe.get(e.id) as number });
  }

  let novo: Bracket = {
    ...bracket,
    duplas,
    grupos,
    matches: [...bracket.matches, ...novosJogos],
  };
  const saidas = duplas.map((d) => d.woEm).filter((x): x is string => !!x).sort();
  novo = aplicarWOsPendentes(novo, saidas[saidas.length - 1] ?? "");
  novo = numerarJogos(novo);

  const porId = new Map(novo.matches.map((m) => [m.id, m]));
  const encaixes: Encaixe[] = entrantes.map((e) => {
    const g = noGrupo.get(e.id) as { indice: number; jogos: MatchId[] };
    const numeros = g.jogos
      .map((id) => porId.get(id)?.ordemDisputa ?? null)
      .filter((n): n is number => n !== null);
    return {
      pairId: e.id,
      matchId: g.jogos[0] ?? "",
      adversarioId: null,
      ordemDisputa: numeros.length > 0 ? Math.min(...numeros) : null,
      grupoIndice: g.indice,
      jogosNovos: g.jogos.length,
    };
  });

  return {
    ok: true,
    bracket: novo,
    incluidas: entrantes.map((e) => e.id),
    encaixes,
    perdidos: [],
    estruturaMudou: false,
  };
}
