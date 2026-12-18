import express from 'express';

export function createApikeyPageRouter({ config }) {
  const router = express.Router();
  const adminToken = config.auth.adminToken;

  function authorized(req) {
    if (!adminToken) return true;
    return req.query?.token === adminToken || req.get('x-admin-token') === adminToken;
  }

  router.get('/', (req, res) => {
    if (!authorized(req)) {
      res.status(401).type('html').send('<h1>Token inválido</h1><p>Use ?token=SEU_ADMIN_TOKEN</p>');
      return;
    }
    const token = adminToken ? encodeURIComponent(adminToken) : '';
    res.type('html').send(`<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Chave de API do Muse</title>
<style>
body{font-family:system-ui,sans-serif;background:#0b0f14;color:#e6e6e6;margin:0;padding:24px}
.card{max-width:520px;margin:0 auto;background:#141a22;border:1px solid #222c38;border-radius:12px;padding:24px}
h1{font-size:20px;margin:0 0 8px}
input{width:100%;padding:8px;border-radius:8px;border:1px solid #222c38;background:#0b0f14;color:#e6e6e6;margin:8px 0}
button{background:#2563eb;color:#fff;border:0;padding:10px 16px;border-radius:8px;cursor:pointer;font-size:14px}
.result{margin-top:16px;padding:12px;background:#0b0f14;border:1px solid #222c38;border-radius:8px;word-break:break-all;font-family:monospace;font-size:13px}
.hint{font-size:12px;opacity:.7;margin-top:8px}
</style></head><body>
<div class="card">
  <h1>Chave de API do Muse</h1>
  <p class="hint">Gera uma chave (uma única vez mostrada). Guarde-a.</p>
  <input id="name" placeholder="nome (ex.: muse)" value="muse">
  <button id="gen">Gerar chave</button>
  <div id="result" class="result" style="display:none"></div>
  <p class="hint">Depois de gerar, configure o Muse com:<br>
  URL: https://oportunidadeflip.onrender.com/mcp<br>
  Header: Authorization: Bearer &lt;chave&gt;</p>
</div>
<script>
const token = ${JSON.stringify(adminToken || '')};
document.getElementById('gen').onclick=async()=>{
  const name=document.getElementById('name').value.trim()||'muse';
  const r=await fetch('/admin/apikey',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({name})});
  const j=await r.json();
  const el=document.getElementById('result'); el.style.display='block';
  el.textContent = j.key ? ('Chave (copie agora): '+j.key+'\\nid: '+j.id) : JSON.stringify(j);
};
</script>
</body></html>`);
  });

  return router;
}
