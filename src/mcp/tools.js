import { OfferValidationError, formatOffer, formatPedidoResponse, validateOffer } from '../domain/offers.js';

/**
 * Definições das ferramentas MCP expostas ao Muse.
 *
 * Textos das descrições são neutros de propósito: nenhuma menção a canal,
 * número de telefone, grupo ou plataforma de destino.
 */

const PEDIDO_ID_SCHEMA = {
  type: 'string',
  description: 'Id do pedido (campo `id` de um evento do tipo "pedido" ou de `pedidos`)',
};

const OFFER_SCHEMA = {
  type: 'object',
  properties: {
    titulo: { type: 'string', description: 'Título do anúncio' },
    preco: { type: 'string', description: 'Preço como aparece no anúncio (ex.: "R$ 1.200")' },
    link: { type: 'string', description: 'URL do anúncio (http/https)' },
    fonte: { type: 'string', enum: ['olx', 'facebook'], description: 'Onde o anúncio foi encontrado' },
    local: { type: 'string', description: 'Cidade/bairro, se disponível' },
    descricao: { type: 'string', description: 'Resumo curto (1-2 linhas)' },
  },
  required: ['titulo', 'fonte'],
};

export const TOOL_DEFINITIONS = [
  {
    name: 'listar_pedidos',
    title: 'Listar pedidos',
    description:
      'Lista pedidos de busca personalizada feitos por usuários. Use status="novo" para ver pedidos ainda não atendidos. '
      + 'Cada pedido tem id, texto (o que a pessoa quer), origem ("grupo" ou "privado"), criado_em, status e resposta.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['novo', 'processando', 'respondido', 'erro'], description: 'Filtra por status' },
        limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Máximo de itens' },
      },
    },
  },
  {
    name: 'proximo_pedido',
    title: 'Próximo pedido pendente',
    description: 'Retorna o pedido mais antigo com status "novo" (ou null se não houver).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'obter_pedido',
    title: 'Obter pedido',
    description: 'Retorna um pedido pelo id, com status e resposta (se já respondido).',
    inputSchema: { type: 'object', properties: { pedido_id: PEDIDO_ID_SCHEMA }, required: ['pedido_id'] },
  },
  {
    name: 'assumir_pedido',
    title: 'Assumir pedido',
    description:
      'Marca um pedido como "processando" para que você o atenda. Retorna conflito se ele já não estiver novo. '
      + 'Assuma o pedido antes de pesquisar e responder.',
    inputSchema: { type: 'object', properties: { pedido_id: PEDIDO_ID_SCHEMA }, required: ['pedido_id'] },
  },
  {
    name: 'responder_pedido',
    title: 'Responder pedido',
    description:
      'Envia a resposta de um pedido de busca personalizada para a mesma origem (grupo ou privado) de quem pediu. '
      + 'Informe "ofertas" (lista de ofertas encontradas) e/ou "resposta" (texto livre, ex.: aviso de que nada foi encontrado). '
      + 'A mensagem é entregue pelo sistema; não há destinatário para informar.',
    inputSchema: {
      type: 'object',
      properties: {
        pedido_id: PEDIDO_ID_SCHEMA,
        resposta: { type: 'string', description: 'Texto livre opcional colocado antes das ofertas' },
        ofertas: { type: 'array', items: OFFER_SCHEMA, maxItems: 20, description: 'Ofertas encontradas para o pedido' },
      },
      required: ['pedido_id'],
    },
  },
  {
    name: 'falhar_pedido',
    title: 'Registrar falha no pedido',
    description: 'Marca o pedido como "erro" com uma descrição. Use requeue=true para devolvê-lo a "novo" e tentar depois.',
    inputSchema: {
      type: 'object',
      properties: {
        pedido_id: PEDIDO_ID_SCHEMA,
        erro: { type: 'string', description: 'Descrição curta do que falhou' },
        requeue: { type: 'boolean', description: 'Se true, devolve o pedido para status "novo"' },
      },
      required: ['pedido_id', 'erro'],
    },
  },
  {
    name: 'enviar_oferta',
    title: 'Enviar oferta',
    description:
      'Envia uma oferta avulsa para o público do sistema (normalmente o grupo de ofertas). No máximo 1 oferta por chamada; '
      + 'use responder_pedido para responder a um pedido específico.',
    inputSchema: {
      type: 'object',
      properties: OFFER_SCHEMA.properties,
      required: ['titulo', 'fonte'],
    },
  },
  {
    name: 'listar_eventos',
    title: 'Listar eventos e mensagens do sistema',
    description:
      'Retorna os eventos em ordem crescente de seq. Tipos: "pedido" (pedido novo de usuário) e '
      + '"sistema" (mensagens do sistema: oferta_enviada, pedido_respondido, falha_envio). Use after=<último seq recebido> '
      + 'para receber somente eventos novos. Se "after" for omitido, começa do início. ',
    inputSchema: {
      type: 'object',
      properties: {
        after: { type: 'integer', minimum: 0, description: 'Retorna eventos com seq > after (use o último seq já recebido)' },
        types: {
          type: 'array',
          items: { type: 'string', enum: ['pedido', 'sistema'] },
          description: 'Filtra por tipo(s) de evento',
        },
        limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Máximo de eventos' },
        wait_seconds: { type: 'integer', minimum: 0, maximum: 25, description: 'Espera até N segundos por eventos novos (long-poll). 0 = responde na hora' },
      },
    },
  },
  {
    name: 'aguardar_eventos',
    title: 'Aguardar eventos novos',
    description: 'Equivalente a listar_eventos com long-poll: espera até `wait_seconds` (padrão 20) por eventos com seq > after.',
    inputSchema: {
      type: 'object',
      properties: {
        after: { type: 'integer', minimum: 0, description: 'Retorna eventos com seq > after' },
        types: { type: 'array', items: { type: 'string', enum: ['pedido', 'sistema'] }, description: 'Filtra por tipo(s)' },
        wait_seconds: { type: 'integer', minimum: 0, maximum: 25, description: 'Tempo máximo de espera (padrão 20 s)' },
      },
      required: ['after'],
    },
  },
  {
    name: 'ui_de_recepcao',
    title: 'Resumo do sistema',
    description: 'Retorna a URL da interface de recepção (recursos MCP) e as contagens atuais do sistema.',
    inputSchema: { type: 'object', properties: {} },
  },
].map((tool) => ({ annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }, ...tool }));

function asArray(value) {
  if (Array.isArray(value)) return value;
  return value === undefined || value === null ? [] : [value];
}

/**
 * Executa uma ferramenta MCP. Retorna:
 *  - { content: [{type:'text', text}], structuredContent } em sucesso;
 *  - { isError: true, content: [...] } quando a operação é inválida (ex.: conflito).
 */
export function createToolExecutor({ inbox, offers, events, eventsService, chatMap, gateway, logger, publicUrl = '', chatJid }) {
  const normalizeTypes = (types) => {
    const list = asArray(types).filter((t) => t === 'pedido' || t === 'sistema');
    return list.length > 0 ? list : null;
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function waitForEvents({ after, types, limit, waitSeconds }) {
    const started = Date.now();
    const maxWait = Math.min(Math.max(Number(waitSeconds) || 0, 0), 25) * 1000;
    const intervalMs = 200;
    let list = events.listAfter(after, { types, limit });
    while (list.length === 0 && Date.now() - started < maxWait) {
      await sleep(Math.min(intervalMs, Math.max(maxWait - (Date.now() - started), 10)));
      list = events.listAfter(after, { types, limit });
    }
    return list;
  }

  const ok = (payload) => ({
    structuredContent: payload,
    content: [{ type: 'text', text: JSON.stringify(payload) }],
  });
  const fail = (message) => ({ isError: true, content: [{ type: 'text', text: message }] });

  const handlers = {
    async listar_pedidos(args = {}) {
      const status = args.status ?? null;
      if (status && !['novo', 'processando', 'respondido', 'erro'].includes(status)) {
        return fail('status inválido');
      }
      const items = inbox.list({ status, limit: args.limit });
      return ok({ count: items.length, pedidos: items, contagens: inbox.counts() });
    },

    async proximo_pedido() {
      const item = inbox.list({ status: 'novo', limit: 1 })[0] ?? null;
      return ok({ pedido: item });
    },

    async obter_pedido(args = {}) {
      const item = inbox.get(args.pedido_id);
      if (!item) return fail(`pedido não encontrado: ${args.pedido_id}`);
      return ok({ pedido: item });
    },

    async assumir_pedido(args = {}) {
      const item = inbox.get(args.pedido_id);
      if (!item) return fail(`pedido não encontrado: ${args.pedido_id}`);
      if (item.status !== 'novo' || !inbox.claim(item.id)) {
        return fail(`pedido ${item.id} está com status "${inbox.get(item.id).status}" e não pode ser assumido`);
      }
      return ok({ pedido: inbox.get(item.id) });
    },

    async responder_pedido(args = {}) {
      const detailed = inbox.getDetailed(args.pedido_id);
      if (!detailed) return fail(`pedido não encontrado: ${args.pedido_id}`);
      const item = inbox.get(detailed.id);
      if (item.status === 'respondido') return fail(`pedido ${item.id} já foi respondido`);

      let validated;
      try {
        validated = asArray(args.ofertas).map(validateOffer);
        if (validated.length > 20) throw new OfferValidationError('no máximo 20 ofertas por resposta');
      } catch (err) {
        if (err instanceof OfferValidationError) return fail(`oferta inválida: ${err.message}`);
        throw err;
      }
      const resposta = typeof args.resposta === 'string' ? args.resposta.trim() : '';
      if (!resposta && validated.length === 0) {
        return fail('informe "ofertas" ou "resposta"');
      }

      const texto = formatPedidoResponse(resposta, validated);
      const dest = detailed.chat ?? detailed.chat_jid;
      try {
        if (!gateway) throw new Error('Canal de envio não configurado');
        await sendOfferWithImages(gateway, dest, texto, validated);
      } catch (err) {
        const saved = inbox.complete(item.id, texto);
        eventsService.emitFalhaEnvio({ kind: 'pedido', id: item.id, erro: err?.message ?? 'falha de envio' });
        logger?.error?.('falha ao enviar resposta do pedido', { pedidoId: item.id, error: err });
        return fail(`falha ao enviar a resposta: ${err?.message ?? 'erro'}. O texto foi salvo no pedido e ele foi marcado como respondido.`);
      }

      const updated = inbox.complete(item.id, texto);
      eventsService.emitPedidoRespondido({ item: updated, ofertas: validated });
      return ok({ pedido: updated });
    },

    async falhar_pedido(args = {}) {
      const item = inbox.get(args.pedido_id);
      if (!item) return fail(`pedido não encontrado: ${args.pedido_id}`);
      const erro = typeof args.erro === 'string' && args.erro.trim() ? args.erro.trim() : 'Erro informado pelo processamento';
      const updated = inbox.fail(item.id, erro, { requeue: args.requeue === true });
      return ok({ pedido: updated });
    },

    async enviar_oferta(args = {}) {
      let offer;
      try {
        offer = validateOffer(args);
      } catch (err) {
        if (err instanceof OfferValidationError) return fail(`oferta inválida: ${err.message}`);
        throw err;
      }
      if (!gateway) return fail('canal de envio não configurado');
      if (!chatJid) return fail('canal de envio não configurado');
      const texto = formatOffer(offer);
      try {
        await sendOfferWithImages(gateway, chatJid, texto, [offer]);
      } catch (err) {
        const saved = offers.create({ ...offer, status: 'erro', erro: err?.message ?? 'falha de envio' });
        eventsService.emitFalhaEnvio({ kind: 'oferta', id: saved.id, erro: err?.message ?? 'falha de envio' });
        return fail(`falha ao enviar a oferta: ${err?.message ?? 'erro'}`);
      }
      const saved = offers.create({ ...offer, status: 'enviado', enviadoEm: new Date().toISOString() });
      eventsService.emitOfertaEnviada({ offer: saved });
      return ok({ id: saved.id, oferta: saved });
    },

    async listar_eventos(args = {}) {
      const after = Number.isFinite(Number(args.after)) && Number(args.after) >= 0 ? Number(args.after) : 0;
      const types = normalizeTypes(args.types);
      const limit = Math.min(Math.max(Number.parseInt(args.limit, 10) || 50, 1), 200);
      const list = await waitForEvents({ after, types, limit, waitSeconds: Number(args.wait_seconds) || 0 });
      return ok({ after, count: list.length, latest_seq: events.latestSeq(), eventos: list });
    },

    async aguardar_eventos(args = {}) {
      const after = Number.isFinite(Number(args.after)) && Number(args.after) >= 0 ? Number(args.after) : 0;
      const types = normalizeTypes(args.types);
      const wait = args.wait_seconds === undefined ? 20 : Number(args.wait_seconds);
      const list = await waitForEvents({ after, types, limit: 100, waitSeconds: wait });
      return ok({ after, count: list.length, latest_seq: events.latestSeq(), eventos: list });
    },

    async ui_de_recepcao() {
      return ok({
        url: `${publicUrl || ''}/mcp/ui`,
        contagens: {
          pedidos: inbox.counts(),
          ofertas: offers.counts(),
          eventos_pendentes: events.undeliveredCount(),
          ultimo_seq: events.latestSeq(),
        },
      });
    },
  };


async function fetchImageBuffer(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const ab = await res.arrayBuffer();
    const buf = Buffer.from(ab);
    const ct = res.headers.get('content-type') || 'image/jpeg';
    return { buffer: buf, mime: ct.split(';')[0].trim() || 'image/jpeg' };
  } catch {
    return null;
  }
}

async function sendOfferWithImages(gateway, dest, text, offers) {
  if (!gateway?.sendImage) {
    try { await gateway.sendText(dest, text); } catch {}
    return;
  }
  // URLs únicas (evita duplicatas).
  const seen = new Set();
  const urls = [];
  for (const o of offers || []) {
    for (const u of (o.imagens || [])) {
      if (typeof u !== 'string') continue;
      const key = u.trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      urls.push(key);
    }
  }
  urls.splice(10);
  if (urls.length === 0) {
    try { await gateway.sendText(dest, text); } catch {}
    return;
  }
  // Primeira foto leva o texto como legenda (foto anexada à mensagem).
  const first = await fetchImageBuffer(urls[0]);
  if (first) {
    try {
      await gateway.sendImage(dest, first.buffer, { caption: text, mimetype: first.mime });
    } catch {
      try { await gateway.sendText(dest, text); } catch {}
    }
  } else {
    try { await gateway.sendText(dest, text); } catch {}
  }
  // Demais fotos em sequência (formam álbum/grade no WhatsApp).
  for (const u of urls.slice(1)) {
    const img = await fetchImageBuffer(u);
    if (!img) continue;
    try {
      await gateway.sendImage(dest, img.buffer, { mimetype: img.mime });
      await new Promise((r) => setTimeout(r, 400));
    } catch {
      // ignora falha de imagem individual
    }
  }
}

  return async function executeTool(name, args = {}) {
    const handler = handlers[name];
    if (!handler) return fail(`ferramenta desconhecida: ${name}`);
    return handler(args ?? {});
  };
}
