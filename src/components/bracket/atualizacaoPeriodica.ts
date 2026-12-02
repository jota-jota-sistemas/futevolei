// src/components/bracket/atualizacaoPeriodica.ts
//
// Plano B do tempo real: enquanto uma tela cheia está aberta, relê o
// chaveamento de tempos em tempos e quando a aba volta ao primeiro plano ou a
// rede volta. O websocket do realtime pode cair ou ser suspenso (TV, celular,
// aba em segundo plano) sem aviso; este ciclo garante que o placar atualize.
//
// Helper de DOM/timers puro: quem chama decide o que "recarregar" faz.

export interface OpcoesAtualizacaoPeriodica {
  /** Relê e redesenha. Pode ser assíncrona; erros são ignorados. */
  recarregar: () => void | Promise<void>;
  /** Intervalo entre leituras, em ms (padrão 20 s). */
  intervaloMs?: number;
}

export interface AtualizacaoPeriodica {
  parar(): void;
}

export const INTERVALO_PADRAO_MS = 20_000;

export function iniciarAtualizacaoPeriodica(
  opcoes: OpcoesAtualizacaoPeriodica,
): AtualizacaoPeriodica {
  const intervalo = opcoes.intervaloMs ?? INTERVALO_PADRAO_MS;
  let parado = false;
  let emAndamento = false;

  const executar = async (): Promise<void> => {
    if (parado || emAndamento) return; // sem chamadas sobrepostas
    emAndamento = true;
    try {
      await opcoes.recarregar();
    } catch {
      // Falha de uma leitura não derruba o ciclo: a próxima tenta de novo.
    } finally {
      emAndamento = false;
    }
  };

  const aoTique = (): void => {
    if (document.visibilityState === "hidden") return; // pausa em segundo plano
    void executar();
  };
  const aoMudarVisibilidade = (): void => {
    if (document.visibilityState === "visible") void executar();
  };
  const aoVoltarRede = (): void => {
    void executar();
  };

  const timer = setInterval(aoTique, intervalo);
  document.addEventListener("visibilitychange", aoMudarVisibilidade);
  window.addEventListener("online", aoVoltarRede);

  return {
    parar() {
      if (parado) return;
      parado = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", aoMudarVisibilidade);
      window.removeEventListener("online", aoVoltarRede);
    },
  };
}
