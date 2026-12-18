/**
 * Orquestração de eventos para o Muse + webhook opcional de push.
 *
 * - Pedido chega (grupo/privado) -> event "pedido" -> Muse recebe via MCP (tools/resources) ou REST (GET /api/events).
 * - Oferta enviada / pedido respondido -> event "sistema" -> Muse também recebe (ex.: para não repetir ofertas).
 * - Se EVENT_WEBHOOK_URL estiver configurado, um dispatcher tenta entregar via POST com retry/backoff.
 */

function publicOffer(offer) {
  return {
    titulo: offer.titulo,
    preco: offer.preco ?? null,
    link: offer.link ?? null,
    fonte: offer.fonte,
    local: offer.local ?? null,
    descricao: offer.descricao ?? null,
  };
}

export function createEventService({ events, offers, inbox, logger = null }) {
  function emitPedido(item) {
    return events.add({
      type: 'pedido',
      data: {
        id: item.id,
        texto: item.texto,
        origem: item.origem,
        criado_em: item.criado_em,
      },
    });
  }

  function emitOfertaEnviada({ offer, pedidoId = null }) {
    // Origem "muse": o próprio Muse criou a oferta — marca como entregue para não ecoar.
    return events.add({
      type: 'sistema',
      fromMuse: true,
      data: {
        tipo: 'oferta_enviada',
        oferta: publicOffer(offer),
        ...(pedidoId ? { pedido_id: pedidoId } : {}),
      },
    });
  }

  function emitPedidoRespondido({ item, ofertas = [] }) {
    return events.add({
      type: 'sistema',
      fromMuse: true,
      data: {
        tipo: 'pedido_respondido',
        pedido_id: item.id,
        ofertas: ofertas.map(publicOffer),
        respondido_em: item.respondido_em,
      },
    });
  }

  function emitFalhaEnvio({ kind, id, erro }) {
    return events.add({
      type: 'sistema',
      fromMuse: false,
      data: {
        tipo: 'falha_envio',
        entidade: kind === 'oferta' ? 'oferta' : 'pedido',
        ...(kind === 'oferta' ? { oferta_id: id } : { pedido_id: id }),
        erro,
      },
    });
  }

  return { emitPedido, emitOfertaEnviada, emitPedidoRespondido, emitFalhaEnvio };
}

/**
 * Dispatcher para EVENT_WEBHOOK_URL (opcional).
 * Sem URL configurada, não faz nada — o Muse lê os eventos pelas ferramentas/recursos MCP.
 */
export function createEventDispatcher({ events, config, logger, fetchImpl = globalThis.fetch, now = () => Date.now() }) {
  const url = config.events.webhookUrl;
  const enabled = Boolean(url);
  let timer = null;
  let stopped = true;
  let running = false;

  function backoff(attempts) {
    // 5s, 10s, 20s, 40s... até 10 min
    return Math.min(5000 * 2 ** Math.max(attempts - 1, 0), 600_000);
  }

  async function tick() {
    if (!enabled || running) return;
    running = true;
    try {
      const pending = events.pending(20);
      for (const event of pending) {
        try {
          const headers = {
            'Content-Type': 'application/json',
            'X-Event-Id': event.id,
            'X-Event-Type': event.type,
            'X-Event-Seq': String(event.seq),
          };
          if (config.events.webhookToken) headers.Authorization = `Bearer ${config.events.webhookToken}`;
          const response = await fetchImpl(url, {
            method: 'POST',
            headers,
            body: JSON.stringify({ seq: event.seq, type: event.type, created_at: event.created_at, data: event.payload }),
            signal: AbortSignal.timeout(config.events.timeoutMs),
          });
          if (response.ok || response.status === 410) {
            events.markDelivered(event.id);
          } else if (response.status >= 500 || response.status === 429) {
            retry(event, `HTTP ${response.status}`);
          } else {
            // 4xx (configuração/endpoint inválido): para de tentar este evento.
            events.markDelivered(event.id);
            logger?.warn?.('webhook rejeitou evento (4xx), evento descartado para push', {
              eventId: event.id,
              status: response.status,
            });
          }
        } catch (err) {
          retry(event, err?.message ?? 'erro de rede');
        }
      }
    } finally {
      running = false;
    }
  }

  function retry(event, error) {
    if (event.attempts + 1 >= config.events.maxAttempts) {
      events.markDelivered(event.id);
      logger?.error?.('webhook de eventos desistiu após maxAttempts', { eventId: event.id, attempts: event.attempts + 1, error });
      return;
    }
    events.markAttempt(event.id, {
      retryAt: new Date(now() + backoff(event.attempts + 1)).toISOString(),
      error,
    });
  }

  return {
    enabled,
    async tick() {
      await tick();
    },
    start({ intervalMs = 10_000 } = {}) {
      if (!enabled || timer) return;
      stopped = false;
      timer = setInterval(() => {
        if (!stopped) tick();
      }, intervalMs);
      timer.unref?.();
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      timer = null;
    },
  };
}
