/**
 * Validação e formatação de ofertas enviadas pelo Muse.
 * A oferta é apresentada no chat sem revelar nada sobre a plataforma de destino.
 */

export const FONTES = ['olx', 'facebook'];

const MAX = {
  titulo: 200,
  preco: 60,
  link: 2000,
  local: 120,
  descricao: 500,
};

export class OfferValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'OfferValidationError';
  }
}

function cleanString(value, max) {
  if (value === undefined || value === null) return null;
  const text = String(value).replace(/\s+/g, ' ').trim();
  if (!text) return null;
  return text.slice(0, max);
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Valida o corpo de uma oferta. Aceita aliases em inglês (title, price, source,
 * url, location, description) e português (titulo, preco, fonte, link, local, descricao).
 * Retorna { titulo, preco, link, fonte, local, descricao } ou lança OfferValidationError.
 */
export function validateOffer(input = {}) {
  const titulo = cleanString(input.titulo ?? input.title, MAX.titulo);
  if (!titulo) throw new OfferValidationError('titulo é obrigatório');

  const fonteRaw = input.fonte ?? input.source ?? null;
  if (!fonteRaw) throw new OfferValidationError('fonte é obrigatória (olx ou facebook)');
  const fonte = String(fonteRaw).trim().toLowerCase();
  if (!FONTES.includes(fonte)) {
    throw new OfferValidationError(`fonte inválida: use uma de ${FONTES.join(', ')}`);
  }

  const link = cleanString(input.link ?? input.url, MAX.link);
  if (link && !isHttpUrl(link)) {
    throw new OfferValidationError('link deve ser uma URL http(s) válida');
  }

  const rawImgs = input.imagens ?? input.images ?? input.fotos ?? null;
  const imagens = [];
  if (Array.isArray(rawImgs)) {
    for (const u of rawImgs) {
      const v = cleanString(u, MAX.link);
      if (v && isHttpUrl(v)) imagens.push(v);
      if (imagens.length >= 10) break;
    }
  }

  return {
    titulo,
    preco: cleanString(input.preco ?? input.price, MAX.preco),
    link,
    fonte,
    local: cleanString(input.local ?? input.location, MAX.local),
    descricao: cleanString(input.descricao ?? input.description, MAX.descricao),
    imagens,
  };
}

export function formatOffer(offer) {
  const lines = [offer.titulo];
  if (offer.preco) lines.push(`💰 ${offer.preco}`);
  if (offer.local) lines.push(`📍 ${offer.local}`);
  if (offer.descricao) lines.push(offer.descricao);
  if (offer.link) lines.push(offer.link);
  if (Array.isArray(offer.imagens) && offer.imagens.length > 0) lines.push(`📸 ${offer.imagens.length} foto(s)`);
  return lines.join('\n');
}

/**
 * Monta a mensagem de um pedido personalizado com as ofertas encontradas.
 * `resposta` pode ser texto livre ou uma lista de ofertas.
 */
export function formatPedidoResponse(resposta, ofertas = []) {
  const parts = [];
  if (Array.isArray(ofertas) && ofertas.length > 0) {
    ofertas.forEach((offer, index) => {
      parts.push(`${index + 1}. ${formatOffer(offer)}`);
    });
  }
  const intro = typeof resposta === 'string' ? resposta.trim() : '';
  if (intro) parts.unshift(intro);
  if (parts.length === 0) parts.push('Não encontrei ofertas para esse pedido agora.');
  return parts.join('\n\n');
}
