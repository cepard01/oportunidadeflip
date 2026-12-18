import express from 'express';
import QRCode from 'qrcode';

export function createPairPageRouter({ config, gateway }) {
  const router = express.Router();
  const adminToken = config.auth.adminToken;

  function authorized(req) {
    if (!adminToken) return true; // se não houver token, libera (setup inicial)
    return req.query?.token === adminToken || req.get('x-admin-token') === adminToken;
  }

  router.get('/', async (req, res) => {
    if (!authorized(req)) {
      res.status(401).type('html').send('<h1>Token inválido</h1><p>Use ?token=SEU_ADMIN_TOKEN</p>');
      return;
    }
    const status = gateway?.status?.() ?? {};
    const qr = status.qr ?? null;
    const code = status.pairingCode ?? null;
    const registered = Boolean(status.user);
    const state = status.state ?? 'unknown';

    let qrDataUrl = null;
    if (qr) {
      try { qrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 2 }); } catch {}
    }

    const token = adminToken ? `?token=${encodeURIComponent(adminToken)}` : '';
    res.type('html').send(`<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Parear WhatsApp</title>
<style>
body{font-family:system-ui,sans-serif;background:#0b0f14;color:#e6e6e6;margin:0;padding:24px}
.card{max-width:420px;margin:0 auto;background:#141a22;border:1px solid #222c38;border-radius:12px;padding:24px;text-align:center}
h1{font-size:20px;margin:0 0 8px}
.status{opacity:.8;font-size:13px;margin-bottom:16px}
.qr{margin:16px auto;background:#fff;padding:12px;border-radius:8px;display:inline-block}
.code{font-size:28px;letter-spacing:4px;margin:16px 0;font-weight:700;color:#7dd3fc}
button{background:#2563eb;color:#fff;border:0;padding:10px 16px;border-radius:8px;cursor:pointer;font-size:14px}
button:disabled{opacity:.5;cursor:not-allowed}
.hint{font-size:12px;opacity:.7;margin-top:12px}
</style></head><body>
<div class="card">
  <h1>Parear WhatsApp (zip)</h1>
  <div class="status">Estado: <b>${state}</b>${registered ? ' — já pareado ✅' : ''}</div>
  ${qrDataUrl ? `<div class="qr"><img src="${qrDataUrl}" alt="QR"></div><p class="hint">Escaneie este QR em WhatsApp > Aparelhos conectados.</p>` : ''}
  ${code ? `<div>Código de 8 dígitos:</div><div class="code">${code}</div><p class="hint">Digite em WhatsApp > Aparelhos conectados > Vincular com número de telefone.</p>` : ''}
  ${!qrDataUrl && !code && !registered ? '<p class="hint">Aguardando QR/código ser gerado... a página atualiza a cada 3s.</p>' : ''}
  <div style="margin-top:16px"><button id="gen">Gerar novo código de 8 dígitos</button></div>
  <p class="hint" id="msg"></p>
</div>
<script>
const token = ${JSON.stringify(adminToken || '')};
async function gen(){
  const btn=document.getElementById('gen'); btn.disabled=true;
  const r=await fetch('/admin/pair',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({phone:${JSON.stringify(config.whatsapp.pairPhone || '')})});
  const j=await r.json();
  document.getElementById('msg').textContent = j.code ? ('Código: '+j.code) : (j.message||'erro');
  setTimeout(()=>location.reload(),1500);
}
document.getElementById('gen').onclick=gen;
if (!${qrDataUrl ? 'true' : 'false'} && !${code ? 'true' : 'false'} && !${registered ? 'true' : 'false'}) setTimeout(()=>location.reload(),3000);
</script>
</body></html>`);
  });

  return router;
}
