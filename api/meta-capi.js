// Função da Vercel: recebe os eventos da página e envia para a API de Conversões da Meta.
// O token NUNCA fica no código. Configure na Vercel (Settings > Environment Variables):
//   META_CAPI_TOKEN      token gerado no Gerenciador de Eventos (obrigatório)
//   META_TEST_EVENT_CODE código de teste da aba "Testar eventos" (opcional, só para testar)
const crypto = require('crypto');
const PIXEL_ID = process.env.META_PIXEL_ID || '2687470005057757';
const VERSAO = process.env.META_API_VERSION || 'v26.0';
const PERMITIDOS = ['PageView', 'ViewContent', 'Lead', 'CompleteRegistration', 'Schedule', 'InitiateCheckout', 'PerfilSelecionado', 'DescontoRoleta',
  'VideoPlay', 'VideoProgresso', 'PopupCemPrimeiros', 'PopupPro', 'PopupAnual'];

function lerCookie(cabecalho, nome) {
  const m = (cabecalho || '').match(new RegExp('(?:^|;\\s*)' + nome + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : undefined;
}

function limpar(obj) {
  const saida = {};
  if (!obj || typeof obj !== 'object') return saida;
  Object.keys(obj).slice(0, 15).forEach(function (k) {
    const v = obj[k];
    if (typeof v === 'string') saida[k] = v.slice(0, 200);
    else if (typeof v === 'number' || typeof v === 'boolean') saida[k] = v;
  });
  return saida;
}

// Dados do formulário vão para a Meta só em SHA-256, no formato que ela pede (minúsculas, telefone com 55).
const sha = (v) => (v ? crypto.createHash('sha256').update(v).digest('hex') : undefined);
function contatoCifrado(c) {
  if (!c || typeof c !== 'object') return {};
  const email = String(c.email || '').trim().toLowerCase().slice(0, 200);
  const fone = String(c.zap || '').replace(/\D/g, '').slice(0, 13);
  const nomes = String(c.nome || '').trim().toLowerCase().slice(0, 120).split(/\s+/).filter(Boolean);
  return {
    em: sha(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? email : ''),
    ph: sha(fone.length === 10 || fone.length === 11 ? '55' + fone : ''),
    fn: sha(nomes[0]),
    ln: sha(nomes.length > 1 ? nomes[nomes.length - 1] : ''),
    country: sha('br')
  };
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ erro: 'use POST' }); return; }

  const token = process.env.META_CAPI_TOKEN;
  if (!token) { res.status(500).json({ erro: 'META_CAPI_TOKEN não configurado na Vercel' }); return; }

  const host = req.headers.host || '';
  const origem = req.headers.origin || req.headers.referer || '';
  if (origem && host && origem.indexOf(host) < 0) { res.status(403).json({ erro: 'origem não permitida' }); return; }

  let corpo = req.body;
  if (typeof corpo === 'string') { try { corpo = JSON.parse(corpo); } catch (e) { corpo = {}; } }
  corpo = corpo || {};

  const nome = String(corpo.event_name || '');
  if (PERMITIDOS.indexOf(nome) < 0) { res.status(400).json({ erro: 'evento não permitido' }); return; }

  const cookies = req.headers.cookie || '';
  const userData = {
    client_ip_address: String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || undefined,
    client_user_agent: req.headers['user-agent'] || undefined,
    fbp: lerCookie(cookies, '_fbp') || (typeof corpo.fbp === 'string' ? corpo.fbp : undefined),
    fbc: lerCookie(cookies, '_fbc') || (typeof corpo.fbc === 'string' ? corpo.fbc : undefined)
  };

  if (['Lead', 'CompleteRegistration', 'Schedule'].includes(nome)) Object.assign(userData, contatoCifrado(corpo.contato));

  const payload = {
    data: [{
      event_name: nome,
      event_time: Math.floor(Date.now() / 1000),
      event_id: String(corpo.event_id || '').slice(0, 100),
      event_source_url: String(corpo.url || origem || '').slice(0, 500),
      action_source: 'website',
      user_data: userData,
      custom_data: limpar(corpo.custom_data)
    }]
  };
  if (process.env.META_TEST_EVENT_CODE) payload.test_event_code = process.env.META_TEST_EVENT_CODE;
  else if (/^TEST\d{1,8}$/.test(String(corpo.test_event_code || ''))) payload.test_event_code = corpo.test_event_code; // página aberta com ?teste_meta=TEST1234

  try {
    const r = await fetch('https://graph.facebook.com/' + VERSAO + '/' + PIXEL_ID + '/events?access_token=' + encodeURIComponent(token), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const j = await r.json();
    if (r.ok) res.status(200).json({ ok: true, recebidos: j.events_received });
    else res.status(502).json({ ok: false, erro: j.error && j.error.message });
  } catch (e) {
    res.status(502).json({ ok: false, erro: 'falha ao falar com a Meta' });
  }
};
