/**
 * Cliente para a API da Meta Llama (OpenAI-compatible chat completions).
 * Suporta texto e imagens (vision) via content parts.
 */
export function createMetaAiClient({ token, baseUrl = 'https://api.llama.com/v1', model = 'llama-3.3-70b-instruct', visionModel = 'llama-4-scout-17b-16e-instruct', fetchImpl = globalThis.fetch } = {}) {
  if (!token) {
    return {
      enabled: false,
      async complete() { return null; },
    };
  }

  const base = String(baseUrl).replace(/\/+$/, '');

  async function complete({ messages, image = null, model: overrideModel = null, temperature = 0.8, maxTokens = 400 } = {}) {
    const useModel = overrideModel || (image ? visionModel : model);
    const content = buildContent(messages, image);
    const body = {
      model: useModel,
      messages: content,
      temperature,
      max_tokens: maxTokens,
    };
    try {
      const res = await fetchImpl(`${base}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Meta AI HTTP ${res.status}: ${text.slice(0, 200)}`);
      }
      const json = await res.json();
      const choice = json?.choices?.[0]?.message?.content;
      return typeof choice === 'string' ? choice.trim() : null;
    } catch (err) {
      return { error: err?.message ?? String(err) };
    }
  }

  return { enabled: true, complete };
}

function buildContent(messages, image) {
  // messages: array of { role, content (string) }
  const out = messages.map((m) => ({ role: m.role, content: m.content }));
  if (image) {
    // attach image to last user message
    const last = out[out.length - 1];
    if (last && last.role === 'user') {
      const parts = [{ type: 'text', text: last.content }];
      const dataUrl = `data:${image.mime};base64,${image.base64}`;
      parts.push({ type: 'image_url', image_url: { url: dataUrl } });
      last.content = parts;
    }
  }
  return out;
}