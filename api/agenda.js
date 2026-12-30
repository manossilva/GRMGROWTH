// Função da Vercel: mostra os horários livres e marca a reunião de instalação na agenda da GRM.
// Quem lê e escreve no Google Agenda é um script na conta grmimobi@gmail.com (Google Apps Script).
// O endereço desse script NUNCA fica no código. Configure na Vercel (Settings > Environment Variables):
//   AGENDA_URL   endereço do script publicado, https://script.google.com/macros/s/.../exec (obrigatório)

// ===== Regras do Ramon (30/12/2026) =====
const REGRA = {
  janelas: [[9, 11], [14, 18]], // horas do dia em que atende, de segunda a sexta
  duracao: 15,                  // minutos de reunião
  intervalo: 30,                // de quantos em quantos minutos abre um horário
  antecedencia: 120,            // minutos mínimos entre marcar e a reunião
  dias: 5,                      // quantos dias de atendimento aparecem (a próxima semana útil)
  procura: 15                   // se os primeiros dias estiverem cheios, até onde procurar outros
};
const MIN = 60000, DIA = 864e5, FUSO = -180 * MIN; // Brasília e Sergipe: UTC-3, sem horário de verão
const texto = (v, max) => String(v === undefined || v === null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const RESPOSTAS = {
  perfil: { gestor: 'Gestor de tráfego', agencia: 'Agência', empresa: 'Empresa que anuncia' },
  clientes: { 'mais-de-10': 'Mais de 10 clientes', '6-a-10': '6 a 10 clientes', '2-a-5': '2 a 5 clientes', '1': '1 cliente' },
  investimento: { 'mais-de-3000': 'Mais de R$ 3.000 por mês', '1000-a-3000': 'R$ 1.000 a R$ 3.000 por mês', 'menos-de-1000': 'Menos de R$ 1.000 por mês' }
};

// "local" é a hora de Brasília guardada como se fosse UTC, para contar dias sem depender do servidor
const chave = (local) => new Date(local).toISOString().slice(0, 10);
const hora = (local) => new Date(local).toISOString().slice(11, 16);
function feriado(local) {
  const d = new Date(local), md = chave(local).slice(5), a = d.getUTCFullYear();
  if (['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'].includes(md)) return true;
  const g = a % 19, c = Math.floor(a / 100), h = (c - Math.floor(c / 4) - Math.floor((8 * c + 13) / 25) + 19 * g + 15) % 30;
  const i = h - Math.floor(h / 28) * (1 - Math.floor(29 / (h + 1)) * Math.floor((21 - g) / 11)), j = (a + Math.floor(a / 4) + i + 2 - c + Math.floor(c / 4)) % 7;
  const l = i - j, mes = 3 + Math.floor((l + 40) / 44), dia = l + 28 - 31 * Math.floor(mes / 4);
  return Math.floor(local / DIA) * DIA === Date.UTC(a, mes - 1, dia) - 2 * DIA; // Sexta-feira Santa
}
function horasDoDia(dia, agora) {
  const s = new Date(dia).getUTCDay(), r = [];
  if (s === 0 || s === 6 || feriado(dia)) return r;
  REGRA.janelas.forEach(([de, ate]) => {
    for (let t = dia + de * 60 * MIN; t + REGRA.duracao * MIN <= dia + ate * 60 * MIN; t += REGRA.intervalo * MIN)
      if (t >= agora + FUSO + REGRA.antecedencia * MIN) r.push(t);
  });
  return r;
}
function calendario(agora) {
  const r = [];
  for (let dia = Math.floor((agora + FUSO) / DIA) * DIA; r.length < REGRA.procura; dia += DIA) { const horas = horasDoDia(dia, agora); if (horas.length) r.push({ dia, horas }); }
  return r;
}

async function script(corpo, limite) {
  const corte = new AbortController(), relogio = setTimeout(() => corte.abort(), limite);
  try {
    const r = await fetch(process.env.AGENDA_URL, { method: 'POST', redirect: 'follow', signal: corte.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    return await r.json();
  } finally { clearTimeout(relogio); }
}
async function livres(agora) {
  const dias = calendario(agora), de = dias[0].dia - FUSO, ate = dias[dias.length - 1].dia + DIA - FUSO;
  const d = await script({ acao: 'ocupados', de: new Date(de).toISOString(), ate: new Date(ate).toISOString() }, 12000);
  if (!d || !d.ok || !Array.isArray(d.ocupados)) throw new Error('resposta ' + texto(d && d.erro, 60));
  const oc = d.ocupados.map((o) => [Date.parse(o.inicio), Date.parse(o.fim)]);
  const r = dias.map((x) => ({ dia: chave(x.dia), horas: x.horas.filter((t) => !oc.some(([a, b]) => t - FUSO < b && t - FUSO + REGRA.duracao * MIN > a)).map(hora) }));
  const i = Math.max(0, r.findIndex((x) => x.horas.length)); // começa no primeiro dia com horário livre
  return r.slice(i, i + REGRA.dias);
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') { res.status(405).json({ ok: false, erro: 'use GET ou POST' }); return; }
  if (!/^https:\/\/script\.google\.com\//.test(process.env.AGENDA_URL || '')) { res.status(503).json({ ok: false, erro: 'sem_agenda' }); return; }
  const agora = Date.now();

  if (req.method === 'GET') {
    try { res.status(200).json({ ok: true, duracao: REGRA.duracao, dias: await livres(agora) }); }
    catch (e) { console.error('agenda não respondeu:', e.name, e.message); res.status(502).json({ ok: false, erro: 'agenda_fora' }); }
    return;
  }

  // marcar: só aceita envio feito pela própria página
  let origem = '';
  try { origem = new URL(req.headers.origin || '').host; } catch (e) {}
  if (!origem || origem !== req.headers.host) { res.status(403).json({ ok: false, erro: 'origem não permitida' }); return; }
  let c = req.body;
  if (typeof c === 'string') { try { c = JSON.parse(c); } catch (e) { c = {}; } }
  c = c && typeof c === 'object' ? c : {};
  const nome = texto(c.nome, 80), telefone = texto(c.telefone, 25), email = texto(c.email, 200).toLowerCase(), dig = telefone.replace(/\D/g, '');
  if (c._hp || nome.length < 2 || dig.length < 10 || dig.length > 13 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]{2,}$/.test(email)) { res.status(400).json({ ok: false, erro: 'contato incompleto' }); return; }
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(texto(c.inicio, 20)), local = m ? Date.parse(m[1] + 'T' + m[2] + ':00Z') : NaN;
  if (!m || !calendario(agora).some((x) => x.horas.includes(local))) { res.status(409).json({ ok: false, erro: 'ocupado' }); return; }
  const respostas = Object.keys(RESPOSTAS).map((k) => RESPOSTAS[k][texto(c[k], 30)]).filter(Boolean);
  try {
    const d = await script({ acao: 'marcar', inicio: new Date(local - FUSO).toISOString(), minutos: REGRA.duracao, nome, telefone, email, respostas }, 25000);
    if (d && d.ok) {
      const q = Date.parse(d.inicio) + FUSO, meet = /^https:\/\/meet\.google\.com\/[\w-]+$/.test(d.meet || '') ? d.meet : '';
      res.status(200).json({ ok: true, ja: !!d.ja, inicio: chave(q) + 'T' + hora(q), meet }); return;
    }
    if (d && d.erro === 'ocupado') { res.status(409).json({ ok: false, erro: 'ocupado' }); return; }
    console.error('agenda recusou a reunião:', texto(d && d.erro, 60)); res.status(502).json({ ok: false, erro: 'agenda_recusou' });
  } catch (e) { console.error('agenda não respondeu ao marcar:', e.name); res.status(502).json({ ok: false, erro: 'agenda_fora' }); }
};
module.exports.config = { maxDuration: 30 };
