/**
 * Monitoramento de inatividade do socket Baileys: se o WhatsApp parar de
 * enviar eventos por muito tempo (keep-alive silencioso), força reconexão.
 */
export function startWatchdog({
  getSocket,
  connect,
  intervalMs = 120_000,
  maxIdleMs = 8 * 60_000,
  now = () => Date.now(),
  logger = null,
} = {}) {
  let lastEventAt = now();
  let timer = null;
  let reconnecting = false;

  return {
    touch() {
      lastEventAt = now();
    },

    start() {
      if (timer) return;
      timer = setInterval(async () => {
        if (reconnecting) return;
        const idle = now() - lastEventAt;
        if (idle < maxIdleMs) return;
        reconnecting = true;
        logger?.warn?.('socket Baileys inativo; forçando reconexão', { idleMs: idle });
        try {
          await connect();
        } catch (err) {
          logger?.error?.('falha ao reconectar após inatividade', { error: err });
        } finally {
          lastEventAt = now();
          reconnecting = false;
        }
      }, intervalMs);
      timer.unref?.();
    },

    stop() {
      clearInterval(timer);
      timer = null;
    },
  };
}
