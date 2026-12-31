// Função da Vercel: recebe o contato do formulário da página e grava no CRM da GRM
// (painel da GRM > Fluxo de Captação > LP Externa (Headless) > Endpoint e Token).
// O token NUNCA fica no código. Configure na Vercel (Settings > Environment Variables):
//   GRM_LP_TOKEN   valor do campo TOKEN (X-GRM-TOKEN) (obrigatório)
const ENDPOINT = 'https://umhsmvnvggqxxwmejzqa.supabase.co/functions/v1/external-lp-lead-ingest';
const texto = (v, max) => String(v === undefined || v === null ? '' : v).trim().slice(0, max);

// Respostas do formulário (instrução da GRM de 31/12/2026): só texto, em pares pergunta e resposta. Arquivo e mídia ficam de fora
const midia = (v) => /^(data:|blob:)/i.test(v) || /fakepath/i.test(v);
const limpaRespostas = (lista) => (Array.isArray(lista) ? lista : []).slice(0, 20)
  .map((r) => ({ pergunta: texto(r && r.pergunta, 200), resposta: texto(r && r.resposta, 500) }))
  .filter((r) => r.pergunta && r.resposta && !midia(r.resposta));

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ ok: false, erro: 'use POST' }); return; }

  // só aceita envio feito pela própria página
  let origem = '';
  try { origem = new URL(req.headers.origin || '').host; } catch (e) {}
  if (!origem || origem !== req.headers.host) { res.status(403).json({ ok: false, erro: 'origem não permitida' }); return; }

  const token = process.env.GRM_LP_TOKEN;
  if (!token) { res.status(503).json({ ok: false, erro: 'sem_token' }); return; }

  let corpo = req.body;
  if (typeof corpo === 'string') { try { corpo = JSON.parse(corpo); } catch (e) { corpo = {}; } }
  corpo = corpo && typeof corpo === 'object' ? corpo : {};

  const nome = texto(corpo.nome, 120), telefone = texto(corpo.telefone, 25), email = texto(corpo.email, 200);
  const digitos = telefone.replace(/\D/g, '');
  if (nome.length < 2 || digitos.length < 10 || digitos.length > 13) { res.status(400).json({ ok: false, erro: 'nome e telefone são obrigatórios' }); return; }

  const lead = { nome, telefone, _hp: texto(corpo._hp, 200), page_url: texto(corpo.page_url, 2000) };
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) lead.email = email;
  const respostas = limpaRespostas(corpo.respostas_formulario);
  if (respostas.length) lead.respostas_formulario = respostas;
  if (corpo.test_connection === true) lead.test_connection = true;

  // quem preencheu é o visitante, não este servidor: repassa o IP e o navegador dele, que o CRM usa no Lead da Meta
  const ip = texto(req.headers['x-forwarded-for'], 200).split(',')[0].trim(), navegador = texto(req.headers['user-agent'], 500);
  const cabecalhos = { 'Content-Type': 'application/json', 'X-GRM-Token': token };
  if (/^[0-9a-fA-F:.]{3,45}$/.test(ip)) { cabecalhos['X-Forwarded-For'] = ip; cabecalhos['X-Real-IP'] = ip; }
  if (navegador) cabecalhos['User-Agent'] = navegador;

  const corte = new AbortController(), relogio = setTimeout(() => corte.abort(), 12000);
  try {
    const r = await fetch(ENDPOINT, { method: 'POST', signal: corte.signal, headers: cabecalhos, body: JSON.stringify(lead) });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d && d.ok) { res.status(200).json({ ok: true }); return; }
    console.error('CRM da GRM recusou o contato:', r.status, texto(d && d.error, 200)); // sem dados da pessoa no registro
    res.status(502).json({ ok: false, erro: 'crm_recusou', status: r.status });
  } catch (e) {
    console.error('CRM da GRM não respondeu:', e.name);
    res.status(502).json({ ok: false, erro: 'crm_sem_resposta' });
  } finally { clearTimeout(relogio); }
};
