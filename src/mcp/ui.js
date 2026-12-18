function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Interface de recepção do Muse: lista os eventos (pedidos + mensagens do sistema)
 * em tempo real. Abre em outra aba/aparelho e pede a chave de API do Muse
 * (guardada no localStorage daquela origem). A página em si não contém segredo.
 */
export function renderUiPage({ mcpUrl = '/mcp' }) {
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Oportunidades — Recepção</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: system-ui, -apple-system, sans-serif; margin: 0; background: #0f1115; color: #e8eaed; }
  header { padding: 16px 20px; border-bottom: 1px solid #252a33; display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  h1 { font-size: 16px; margin: 0 12px 0 0; font-weight: 600; }
  input { padding: 8px 10px; border-radius: 6px; border: 1px solid #333a45; background: #161a21; color: inherit; min-width: 220px; }
  button { padding: 8px 12px; border-radius: 6px; border: 1px solid #333a45; background: #1c222c; color: inherit; cursor: pointer; }
  button:hover { background: #252d3a; }
  #status { font-size: 13px; opacity: .8; }
  main { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; padding: 16px 20px; }
  @media (max-width: 800px) { main { grid-template-columns: 1fr; } }
  section { border: 1px solid #252a33; border-radius: 10px; background: #131820; overflow: hidden; }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .04em; margin: 0; padding: 10px 14px; border-bottom: 1px solid #252a33; opacity: .75; }
  ul { list-style: none; margin: 0; padding: 0; max-height: 75vh; overflow: auto; }
  li { padding: 10px 14px; border-bottom: 1px solid #1d222b; font-size: 14px; }
  li:last-child { border-bottom: none; }
  .meta { font-size: 12px; opacity: .65; margin-bottom: 4px; }
  .badge { display: inline-block; padding: 1px 7px; border-radius: 99px; font-size: 11px; font-weight: 600; margin-right: 6px; }
  .pedido { background: #1f3b73; }
  .sistema { background: #2c3a2c; }
  .suspeito { background: #7a2d2d; }
  pre { margin: 0; white-space: pre-wrap; word-break: break-word; font-family: inherit; }
  .offer { margin-top: 6px; padding: 6px 8px; background: #18202b; border-radius: 6px; }
  .offer a { color: #8ab4f8; }
</style>
</head>
<body>
<header>
  <h1>Recepção de eventos</h1>
  <input id="key" type="password" placeholder="Chave de API (ofk_...)" autocomplete="off">
  <button id="save">Conectar</button>
  <button id="clear">Limpar</button>
  <span id="status">desconectado</span>
</header>
<main>
  <section>
    <h2>Pedidos</h2>
    <ul id="pedidos"></ul>
  </section>
  <section>
    <h2>Mensagens do sistema</h2>
    <ul id="sistema"></ul>
  </section>
</main>
<script>
(() => {
  const KEY_STORAGE = 'oportunidadeflip.apiKey';
  const LAST_SEQ_STORAGE = 'oportunidadeflip.lastSeq';
  const MCP_URL = ${JSON.stringify(String(mcpUrl || '/mcp')).replace(/</g, '\\u003c')};
  const keyInput = document.getElementById('key');
  const saveBtn = document.getElementById('save');
  const clearBtn = document.getElementById('clear');
  const statusEl = document.getElementById('status');
  const pedidosEl = document.getElementById('pedidos');
  const sistemaEl = document.getElementById('sistema');

  let source = null;
  let rpcId = 1;
  let lastSeq = Number(localStorage.getItem(LAST_SEQ_STORAGE) || 0);

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }
  function setStatus(text) { statusEl.textContent = text; }

  async function rpc(method, params, { authViaQuery = false } = {}) {
    const key = sessionStorage.getItem(KEY_STORAGE) || '';
    let url = MCP_URL;
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (key) {
      if (authViaQuery) url += '?key=' + encodeURIComponent(key);
      else headers.Authorization = 'Bearer ' + key;
    }
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method, params }) });
    if (res.status === 401) throw new Error('chave inválida (401)');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  async function loadEvents(after) {
    const res = await rpc('tools/call', { name: 'listar_eventos', arguments: { after, limit: 200 } });
    const payload = res?.result?.structuredContent;
    if (!payload) return { events: [], latest_seq: lastSeq };
    return { events: payload.eventos || [], latest_seq: payload.latest_seq ?? lastSeq };
  }

  function renderOffer(offer) {
    return '<div class="offer"><strong>' + esc(offer.titulo) + '</strong>'
      + (offer.preco ? ' — ' + esc(offer.preco) : '')
      + (offer.fonte ? ' <span class="meta">(' + esc(offer.fonte) + ')</span>' : '')
      + (offer.local ? '<div class="meta">' + esc(offer.local) + '</div>' : '')
      + (offer.descricao ? '<div>' + esc(offer.descricao) + '</div>' : '')
      + (offer.link ? '<a href="' + esc(offer.link) + '" target="_blank" rel="noopener">abrir anúncio</a>' : '')
      + '</div>';
  }

  function renderEvent(event) {
    const data = event.data || {};
    const li = document.createElement('li');
    if (event.type === 'pedido') {
      li.innerHTML = '<div class="meta"><span class="badge pedido">pedido</span>#' + esc(event.seq)
        + ' · ' + esc(data.origem || '') + ' · ' + esc(event.created_at || '')
        + (data.suspeito ? ' <span class="badge suspeito">suspeito</span>' : '') + '</div>'
        + '<pre>' + esc(data.texto || '') + '</pre>';
      pedidosEl.prepend(li);
    } else {
      const tipo = data.tipo || 'sistema';
      let body = '';
      if (tipo === 'oferta_enviada' && data.oferta) body = 'Oferta enviada: ' + renderOffer(data.oferta);
      else if (tipo === 'pedido_respondido') body = 'Pedido ' + esc(data.pedido_id || '') + ' respondido com ' + ((data.ofertas || []).length) + ' oferta(s)'
        + (data.ofertas || []).map(renderOffer).join('');
      else if (tipo === 'falha_envio') body = 'Falha de envio (' + esc(data.entidade || '') + '): ' + esc(data.erro || '');
      else body = esc(JSON.stringify(data));
      li.innerHTML = '<div class="meta"><span class="badge sistema">sistema</span>#' + esc(event.seq)
        + ' · ' + esc(tipo) + ' · ' + esc(event.created_at || '') + '</div>' + body;
      sistemaEl.prepend(li);
    }
  }

  async function sync() {
    try {
      const { events, latest_seq: latest } = await loadEvents(lastSeq);
      for (const event of events) renderEvent(event);
      lastSeq = events.length ? events[events.length - 1].seq : latest;
      localStorage.setItem(LAST_SEQ_STORAGE, String(lastSeq));
      setStatus('conectado · último seq ' + lastSeq);
    } catch (err) {
      setStatus('erro: ' + err.message);
      throw err;
    }
  }

  function connect() {
    if (source) { source.close(); source = null; }
    const key = sessionStorage.getItem(KEY_STORAGE);
    if (!key) { setStatus('informe a chave de API'); return; }
    const separator = MCP_URL.includes('?') ? '&' : '?';
    source = new EventSource(MCP_URL + separator + 'key=' + encodeURIComponent(key));
    source.onopen = () => setStatus('stream conectado');
    source.onerror = () => setStatus('stream reconectando...');
    source.onmessage = () => { sync().catch(() => {}); };
    sync().catch(() => {});
  }

  keyInput.value = sessionStorage.getItem(KEY_STORAGE) || '';
  saveBtn.onclick = async () => {
    sessionStorage.setItem(KEY_STORAGE, keyInput.value.trim());
    lastSeq = lastSeq || 0;
    try {
      const res = await rpc('ping', {});
      if (res.error) throw new Error(res.error.message);
      connect();
    } catch (err) {
      setStatus('erro: ' + err.message);
    }
  };
  clearBtn.onclick = () => {
    if (source) { source.close(); source = null; }
    pedidosEl.innerHTML = '';
    sistemaEl.innerHTML = '';
    lastSeq = 0;
    localStorage.removeItem(LAST_SEQ_STORAGE);
    setStatus('limpo');
  };
  if (sessionStorage.getItem(KEY_STORAGE)) connect();
})();
</script>
</body>
</html>`;
}
