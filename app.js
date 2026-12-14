'use strict';
/* Agenda Duda — PWA offline-first.
   Agenda pessoal: aulas individuais, compromissos, provas, mensalidades das alunas e cartão de crédito.
   Todos os dados ficam no próprio aparelho (IndexedDB). Sem servidor, sem conta. */

// ======================================================================
// Utilidades
// ======================================================================
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const DAY = 864e5;
const pad = n => String(n).padStart(2, '0');
const startOfDay = (t = Date.now()) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const dateKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
const dow = (t = Date.now()) => (new Date(t).getDay() + 6) % 7; // 0 = segunda
const addDays = (s, n) => { const [y, m, d] = s.split('-').map(Number); return dateKey(new Date(y, m - 1, d + n).getTime()); };
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const byText = f => (a, b) => String(f(a)).localeCompare(String(f(b)), 'pt-BR');
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const brl = n => (Number(n) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const fmtNum = n => (Math.round(n * 100) / 100).toString().replace('.', ',');
const monthKey = (t = Date.now()) => dateKey(t).slice(0, 7);
const addMonths = (m, n) => { const [y, mo] = m.split('-').map(Number); const d = new Date(y, mo - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const monthLabel = m => { const [y, mo] = m.split('-').map(Number); return cap(new Date(y, mo - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })); };
const fmtDate = s => s ? s.split('-').reverse().join('/') : '';
const fmtShort = s => { const t = parseDate(s), d = new Date(t); return `${DIAS[dow(t)]}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`; };
const ageOf = (birth, ref = dateKey()) => {
  if (!birth) return null;
  const [y, m, d] = birth.split('-').map(Number), [ry, rm, rd] = ref.split('-').map(Number);
  let a = ry - y; if (rm < m || (rm === m && rd < d)) a--; return a;
};
const pl = (n, a, b) => `${n} ${n === 1 ? a : b}`;
const num = v => { const n = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) ? n : NaN; };
const digits = s => String(s || '').replace(/\D/g, '');

const STATUS = { agendado: 'Agendada', feita: 'Feita', faltou: 'Faltou', desmarcou: 'Desmarcou' };
const STATUS_CLS = { agendado: '', feita: 'ok', faltou: 'risk', desmarcou: 'warn' };
const DIAS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const DIAS_FULL = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
const FORMAS = ['Pix', 'Dinheiro', 'Cartão', 'Transferência', 'Outro'];

// ======================================================================
// Banco de dados local (IndexedDB)
// ======================================================================
const STORES = ['students', 'lessons', 'payments', 'events', 'expenses', 'meta'];
let idb;
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('agendaduda', 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      STORES.forEach(s => { if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: s === 'meta' ? 'key' : 'id' }); });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const store = (s, mode = 'readonly') => idb.transaction(s, mode).objectStore(s);
const rq = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const dbAll = s => rq(store(s).getAll());
const dbPut = (s, v) => rq(store(s, 'readwrite').put(v));
const dbDel = (s, k) => rq(store(s, 'readwrite').delete(k));
const dbClear = s => rq(store(s, 'readwrite').clear());

let S = { students: [], lessons: [], payments: [], events: [], expenses: [], meta: {} };
async function loadAll() {
  for (const s of ['students', 'lessons', 'payments', 'events', 'expenses']) S[s] = await dbAll(s);
  S.meta = {};
  for (const m of await dbAll('meta')) S.meta[m.key] = m.value;
}
async function save(name, obj) {
  await dbPut(name, obj);
  const arr = S[name], i = arr.findIndex(x => x.id === obj.id);
  if (i >= 0) arr[i] = obj; else arr.push(obj);
  return obj;
}
async function removeItem(name, id) { await dbDel(name, id); S[name] = S[name].filter(x => x.id !== id); }
async function setMeta(key, value) { S.meta[key] = value; await dbPut('meta', { key, value }); }
const setting = (k, d) => S.meta[k] == null ? d : S.meta[k];
const stu = id => S.students.find(p => p.id === id);
const lesson = id => S.lessons.find(a => a.id === id);


// ======================================================================
// Aulas individuais: geradas a partir dos horários fixos de cada aluna
// ======================================================================
const cmpL = (a, b) => (a.date + (a.time || '')).localeCompare(b.date + (b.time || ''));
const lessonsOf = sid => S.lessons.filter(a => a.studentId === sid).sort(cmpL);
function counts(list) { const c = { agendado: 0, feita: 0, faltou: 0, desmarcou: 0 }; list.forEach(a => c[a.status]++); return c; }
const slotsLabel = p => (p.slots || []).slice().sort((a, b) => a.dow - b.dow || a.time.localeCompare(b.time)).map(s => `${DIAS[s.dow]} ${s.time}`).join(' · ') || 'Sem horário fixo';
const MODALIDADES = ['Flex', 'Pole dance', 'Flex + Pole', 'Outra'];

// Cria as aulas dos horários fixos (de 14 dias atrás até 60 dias à frente) e remove
// as futuras, ainda "agendadas", cujo horário fixo deixou de existir.
async function ensureLessons() {
  const today = dateKey(), from0 = addDays(today, -14), to = addDays(addMonths(today.slice(0, 7), 1) + '-01', -1);
  const have = new Set(S.lessons.filter(a => a.slotKey).map(a => a.slotKey));
  for (const k of Object.keys(S.meta)) if (k.startsWith('skip:')) have.add(k.slice(5));
  for (const p of S.students) {
    const slots = p.slots || [], valid = new Set();
    if (p.active !== false && slots.length) {
      let d = p.startDate && p.startDate > from0 ? p.startDate : from0;
      while (d <= to) {
        const w = dow(parseDate(d));
        for (const s of slots) {
          if (Number(s.dow) !== w) continue;
          const key = `${p.id}|${d}|${s.time}`; valid.add(key);
          if (have.has(key)) continue;
          have.add(key);
          await save('lessons', { id: uid(), studentId: p.id, date: d, time: s.time, dur: Number(s.dur) || 50, status: 'agendado', slotKey: key, auto: true, note: '', createdAt: Date.now() });
        }
        d = addDays(d, 1);
      }
    }
    const stale = S.lessons.filter(a => a.studentId === p.id && a.auto && a.status === 'agendado' && !a.moved && a.date >= today && !valid.has(a.slotKey));
    for (const a of stale) await removeItem('lessons', a.id);
  }
}
function pendingRepos() {
  const lim = addDays(dateKey(), -90);
  return S.lessons.filter(a => a.status === 'desmarcou' && !a.dispensed && a.date >= lim && !S.lessons.some(x => x.repoFor === a.id) && (stu(a.studentId) || {}).active !== false).sort(cmpL);
}
const reposOf = sid => pendingRepos().filter(a => a.studentId === sid);
const mins = t => t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : 0;
function overlapIds(items) {
  const ids = new Set(), act = items.filter(a => a.time && a.status !== 'desmarcou');
  for (let i = 0; i < act.length; i++) for (let j = i + 1; j < act.length; j++) {
    const a = act[i], b = act[j];
    if (mins(a.time) < mins(b.time) + (b.dur || 50) && mins(b.time) < mins(a.time) + (a.dur || 50)) { ids.add(a.id); ids.add(b.id); }
  }
  return ids;
}

// ======================================================================
// Compromissos e provas
// ======================================================================
const EV_CATS = ['Faculdade', 'Estágio', 'Prova', 'Pessoal', 'Outro'];
function eventsOn(date) {
  const w = dow(parseDate(date));
  return S.events.filter(e => e.repeat === 'weekly' ? (dow(parseDate(e.date)) === w && date >= e.date && (!e.until || date <= e.until)) : e.date === date)
    .map(e => ({ ...e, kind: 'event' })).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
}
function upcomingExams(days = 45) {
  const today = dateKey(), lim = addDays(today, days);
  return S.events.filter(e => e.cat === 'Prova' && e.date >= today && e.date <= lim).sort(cmpL);
}
const daysUntil = d => Math.round((parseDate(d) - parseDate(dateKey())) / DAY);
function dayItems(date) {
  const ls = S.lessons.filter(a => a.date === date).map(a => ({ ...a, kind: 'lesson' }));
  return [...ls, ...eventsOn(date)].sort((a, b) => (a.time || '').localeCompare(b.time || ''));
}

// ======================================================================
// Mensalidades das alunas
// ======================================================================
const dueDateOf = (s, month) => `${month}-${pad(Math.max(1, Math.min(28, Number(s.dueDay) || 10)))}`;
function payRow(s, month) {
  const rec = S.payments.find(x => x.id === `${s.id}|${month}`);
  const startM = (s.startDate || '').slice(0, 7);
  if (!rec) {
    if (s.active === false || !(Number(s.valor) > 0)) return null;
    if ((startM && month < startM) || month > monthKey()) return null;
  }
  const due = dueDateOf(s, month), paid = !!rec;
  const amount = paid ? rec.amount : Number(s.valor);
  const status = paid ? 'pago' : due < dateKey() ? 'atrasado' : 'pendente';
  const c = counts(S.lessons.filter(a => a.studentId === s.id && a.date.startsWith(month)));
  return { s, month, due, paid, rec, amount, status, c };
}
const payRows = month => S.students.map(s => payRow(s, month)).filter(Boolean).sort(byText(r => r.s.name));
function overdueAll() {
  const out = [], cur = monthKey();
  for (let i = -6; i <= 0; i++) out.push(...payRows(addMonths(cur, i)).filter(r => r.status === 'atrasado'));
  return out;
}
// Lembretes: alunas cuja mensalidade vence amanhã (ou hoje) e ainda não foi paga
function reminders() {
  const today = dateKey(), tom = addDays(today, 1), out = [];
  for (const s of S.students) {
    if (s.active === false || !(Number(s.valor) > 0)) continue;
    for (const d of [today, tom]) {
      const m = d.slice(0, 7);
      if (dueDateOf(s, m) !== d) continue;
      if (s.startDate && m < s.startDate.slice(0, 7)) continue;
      if (S.payments.some(x => x.id === `${s.id}|${m}`)) continue;
      out.push({ s, month: m, due: d, amount: Number(s.valor), sent: S.meta[`rem:${s.id}|${m}`], when: d === today ? 'hoje' : 'amanhã' });
    }
  }
  return out.sort(byText(r => r.s.name));
}
const chipFor = st => st === 'pago' ? 'ok' : st === 'atrasado' ? 'risk' : 'warn';

// ======================================================================
// Cartão de crédito compartilhado
// ======================================================================
const EXP_CATS = ['Mercado', 'Alimentação', 'Transporte', 'Casa', 'Saúde', 'Lazer', 'Compras', 'Assinaturas', 'Estudos', 'Outros'];
const KINDS = { avista: 'À vista (gasto do dia a dia)', parcelado: 'Parcelado', fixo: 'Fixo mensal (assinatura)' };
const closeDay = () => Math.max(1, Math.min(28, Number(setting('closeDay', 20)) || 20));
const dueDayCard = () => Math.max(1, Math.min(28, Number(setting('cardDue', 5)) || 5));
const holder = w => w === 'd1' ? setting('h1', 'Duda') : w === 'd2' ? setting('h2', 'Guilherme') : 'Dividido';
const invMonth = date => { const d = Number(date.slice(8)); return d > closeDay() ? addMonths(date.slice(0, 7), 1) : date.slice(0, 7); };
const monthDiff = (a, b) => (Number(a.slice(0, 4)) - Number(b.slice(0, 4))) * 12 + Number(a.slice(5)) - Number(b.slice(5));
const round2 = n => Math.round(n * 100) / 100;
function invDue(m) { const dm = dueDayCard() > closeDay() ? m : addMonths(m, 1); return `${dm}-${pad(dueDayCard())}`; }
function entriesOf(month) {
  return S.expenses.flatMap(e => {
    const i = monthDiff(month, e.firstMonth);
    if (i < 0) return [];
    if (e.kind === 'avista' && i !== 0) return [];
    if (e.kind === 'parcelado' && i >= e.n) return [];
    if (e.kind === 'fixo' && e.until && month > e.until) return [];
    return [{ e, idx: i, amount: Number(e.amount) || 0, label: e.kind === 'parcelado' ? `${e.desc} (${i + 1}/${e.n})` : e.desc }];
  }).sort((a, b) => b.e.date.localeCompare(a.e.date) || a.label.localeCompare(b.label));
}
function splitOf(entries) {
  const r = { d1: 0, d2: 0, total: 0 };
  for (const x of entries) {
    r.total += x.amount;
    if (x.e.who === 'd1') r.d1 += x.amount; else if (x.e.who === 'd2') r.d2 += x.amount; else { r.d1 += x.amount / 2; r.d2 += x.amount / 2; }
  }
  r.d1 = round2(r.d1); r.d2 = round2(r.d2); r.total = round2(r.total);
  return r;
}
function byCat(entries) {
  const m = {};
  entries.forEach(x => { m[x.e.cat] = (m[x.e.cat] || 0) + x.amount; });
  return Object.entries(m).map(([c, v]) => [c, round2(v)]).sort((a, b) => b[1] - a[1]);
}
const invPaid = m => S.meta['inv:' + m];

// ======================================================================
// Mensagens de WhatsApp
// ======================================================================
const fill = (tpl, o) => String(tpl).replace(/\{(\w+)\}/g, (_, k) => o[k] == null ? '' : o[k]);
const MSG_CONFIRM = 'Oi, {nome}! Confirmando sua aula {data} às {hora}. Até lá! 💖';
const MSG_COBRANCA = 'Oi, {nome}! Passando para lembrar da mensalidade de {mes}: {valor}, com vencimento em {venc}. Qualquer dúvida é só falar! 💖';
const firstName = p => (p.name || '').trim().split(/\s+/)[0];
function waLink(p, msg) {
  let n = digits(p.phone); if (!n) return '';
  if (n.length <= 11) n = '55' + n;
  return `https://wa.me/${n}?text=${encodeURIComponent(msg)}`;
}
const confirmMsg = (p, a) => fill(setting('msgConfirm', MSG_CONFIRM), { nome: firstName(p), data: fmtShort(a.date), hora: a.time });
const cobrancaMsg = r => fill(setting('msgCobranca', MSG_COBRANCA), { nome: firstName(r.s), mes: monthLabel(r.month).toLowerCase(), valor: brl(r.amount), venc: fmtDate(r.due) });

// ======================================================================
// Estado da interface
// ======================================================================
const UI = { view: 'hoje', agDate: dateKey(), stuId: null, q: '', inactive: false, finMonth: monthKey(), finTab: 'alunas', cardMonth: invMonth(dateKey()), showAll: false };
let M = {};

const svg = p => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const ICON = {
  hoje: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  agenda: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4"/>',
  alunas: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.7a3.5 3.5 0 0 1 0 6.6M18 14.6c2.2.7 3.5 2.5 3.5 5.4"/>',
  financas: '<circle cx="12" cy="12" r="9"/><path d="M14.8 9.2c-.6-.9-1.6-1.4-2.8-1.4-1.6 0-2.8.8-2.8 2.1 0 3 5.8 1.4 5.8 4.4 0 1.3-1.3 2.1-3 2.1-1.3 0-2.4-.5-3-1.5M12 6v1.8M12 16.2V18"/>',
  ajustes: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>'
};
const TABS = [['hoje', 'Hoje'], ['agenda', 'Agenda'], ['alunas', 'Alunas'], ['financas', 'Finanças']];

function header(title, sub, actions = '') {
  return `<header class="top"><div><h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}</div>
    <div class="actions">${actions}<button class="icon" data-action="settings" aria-label="Ajustes">${svg(ICON.ajustes)}</button></div></header>`;
}
const empty = (t, s, btn = '') => `<div class="empty"><b>${t}</b>${s}${btn ? `<div style="margin-top:14px">${btn}</div>` : ''}</div>`;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
}
const monthShort = m => monthLabel(m).split(' ')[0].toLowerCase();

// ======================================================================
// Componentes
// ======================================================================
function lrow(a, o = {}) {
  const p = stu(a.studentId), st = a.status;
  const quick = (st === 'agendado' || o.always) ? `<div class="qa">
    <button class="btn ok" data-action="set-status" data-id="${a.id}" data-s="feita">Feita</button>
    <button class="btn warnb" data-action="set-status" data-id="${a.id}" data-s="desmarcou">Desmarcou</button>
    <button class="btn danger" data-action="set-status" data-id="${a.id}" data-s="faltou">Faltou</button></div>` : '';
  return `<div class="srow ${st}"><button class="sinfo" data-action="open-lesson" data-id="${a.id}">
    <span class="time">${o.date ? fmtShort(a.date).slice(5) : a.time}</span>
    <span class="grow"><div class="t">${esc(p ? p.name : '(aluna removida)')}</div>
    <div class="s">${o.date ? a.time + ' · ' : ''}${esc(p ? p.modalidade || '' : '')}${p && p.modalidade ? ' · ' : ''}${a.dur || 50} min${a.repoFor ? ' · reposição' : ''}${o.conflict && o.conflict.has(a.id) ? ' · ⚠ conflito de horário' : ''}</div></span>
    <span class="chip ${STATUS_CLS[st]}">${STATUS[st]}</span></button>${quick}</div>`;
}
function erow(e, o = {}) {
  const ex = e.cat === 'Prova';
  return `<div class="srow"><button class="sinfo" data-action="open-event" data-id="${e.id}">
    <span class="time">${e.time || (o.date ? fmtShort(e.date).slice(5) : '—')}</span>
    <span class="grow"><div class="t">${esc(e.title)}</div>
    <div class="s">${o.date && e.time ? fmtShort(e.date) + ' · ' : ''}${esc(e.cat)}${e.repeat === 'weekly' ? ' · toda semana' : ''}${o.conflict && o.conflict.has(e.id) ? ' · ⚠ conflito' : ''}</div></span>
    <span class="chip ${ex ? 'risk' : 'info'}">${ex ? 'prova' : esc(e.cat)}</span></button></div>`;
}
const itemRow = (a, o = {}) => a.kind === 'lesson' ? lrow(a, o) : erow(a, o);
function needsBackup() {
  const last = S.meta.lastBackup;
  return (S.students.length || S.expenses.length || S.events.length) && (!last || Date.now() - last > 14 * DAY);
}
const backupBanner = () => needsBackup() ? `<div class="banner"><span>Faz tempo que você não faz backup. Salve uma cópia dos seus dados.</span><button class="btn small" data-action="export">Fazer backup</button></div>` : '';
const examChip = d => { const n = daysUntil(d); return n === 0 ? 'hoje' : n === 1 ? 'amanhã' : `em ${n} dias`; };

// ======================================================================
// Visões
// ======================================================================
function renderNav() {
  $('#nav').innerHTML = `<div class="brand">Agenda Duda</div>` + TABS.map(([id, l]) =>
    `<button data-action="tab" data-id="${id}" class="${UI.view === id ? 'on' : ''}" aria-label="${l}">${svg(ICON[id])}<span>${l}</span></button>`).join('');
}
function render() {
  renderNav();
  const V = { hoje: vHoje, agenda: vAgenda, alunas: vAlunas, financas: vFinancas }[UI.view];
  $('#main').innerHTML = V();
}

// ---------- Hoje ----------
function vHoje() {
  const now = new Date(), h = now.getHours();
  const greet = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  const name = setting('name', '');
  const today = dateKey();
  let out = header(`${greet}${name ? ', ' + esc(name) : ''}`, cap(now.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })));
  if (!S.students.length && !S.events.length && !S.expenses.length) {
    return out + `<div class="card"><h2>Vamos começar</h2>
      <p class="muted">1) Cadastre cada aluna com o valor, o dia de pagamento e os horários fixos · 2) As aulas aparecem sozinhas na agenda · 3) Acompanhe quem pagou e quem tem reposição · 4) Lance os gastos do cartão na aba Finanças.</p>
      <div class="row" style="margin-top:14px;flex-wrap:wrap"><button class="btn primary" data-action="new-student">Cadastrar primeira aluna</button><button class="btn" data-action="new-event" data-date="${today}">+ Compromisso</button></div></div>`;
  }
  out += backupBanner();

  const todays = dayItems(today), conflict = overlapIds(todays);
  const done = todays.filter(a => a.kind === 'lesson' && a.status === 'feita').length, tl = todays.filter(a => a.kind === 'lesson' && a.status !== 'desmarcou').length;
  out += `<div class="card"><h2>Hoje <span class="chip info">${todays.length ? (tl ? `${done} de ${tl} aulas feitas` : pl(todays.length, 'compromisso', 'compromissos')) : 'livre'}</span></h2>
    ${todays.length ? todays.map(a => itemRow(a, { conflict })).join('') : `<p class="muted">Nada marcado para hoje.</p>`}
    <div class="row" style="flex-wrap:wrap"><button class="btn small ghost" data-action="new-lesson" data-date="${today}">+ Aula avulsa</button><button class="btn small ghost" data-action="new-event" data-date="${today}">+ Compromisso</button></div></div>`;

  const ex = upcomingExams(30);
  if (ex.length) out += `<div class="card" style="margin-top:14px"><h2>Próximas provas <span class="chip risk">${ex.length}</span></h2>
    <div class="list">${ex.map(e => `<button class="item" data-action="open-event" data-id="${e.id}"><div class="grow"><div class="t">${esc(e.title)}</div><div class="s">${fmtShort(e.date)}${e.time ? ' às ' + e.time : ''}</div></div><span class="chip ${daysUntil(e.date) <= 7 ? 'risk' : 'warn'}">${examChip(e.date)}</span></button>`).join('')}</div></div>`;

  const pend = S.lessons.filter(a => a.date < today && a.date >= addDays(today, -30) && a.status === 'agendado').sort(cmpL);
  if (pend.length) out += `<div class="card" style="margin-top:14px"><h2>Sem registro <span class="chip warn">${pend.length}</span></h2>
    <p class="muted small" style="margin-bottom:10px">Aulas passadas que ainda estão como “agendada”. Marque o que aconteceu.</p>
    ${pend.map(a => lrow(a, { date: true, always: true })).join('')}</div>`;

  const repos = pendingRepos();
  if (repos.length) out += `<div class="card" style="margin-top:14px"><h2>Reposições pendentes <span class="chip warn">${repos.length}</span></h2>
    <div class="list">${repos.map(a => { const p = stu(a.studentId); return `<div class="item" style="flex-wrap:wrap"><div class="grow"><div class="t">${esc(p ? p.name : '?')}</div><div class="s">Desmarcou ${fmtShort(a.date)} às ${a.time}</div></div>
      <button class="btn small" data-action="repo-new" data-id="${a.id}">Agendar</button><button class="btn small ghost" data-action="repo-skip" data-id="${a.id}">Dispensar</button></div>`; }).join('')}</div></div>`;

  const rem = reminders();
  if (rem.length) out += `<div class="card" style="margin-top:14px"><h2>Lembretes de cobrança <span class="chip warn">${rem.length}</span></h2>
    <div class="list">${rem.map(r => `<div class="item" style="flex-wrap:wrap"><div class="grow"><div class="t">${esc(r.s.name)}</div><div class="s">vence ${r.when} · ${brl(r.amount)}${r.sent ? ' · lembrete enviado' : ''}</div></div>
      ${r.s.phone ? `<button class="btn small ${r.sent ? 'ghost' : 'primary'}" data-action="rem-send" data-pid="${r.s.id}" data-m="${r.month}">${r.sent ? 'Enviar de novo' : 'Enviar no WhatsApp'}</button>` : `<span class="chip info">sem telefone</span>`}</div>`).join('')}</div></div>`;
  const m = monthKey(), rows = payRows(m), od = overdueAll();
  const receber = rows.filter(r => !r.paid).reduce((s, r) => s + r.amount, 0);
  if (rows.length || od.length) out += `<div class="card" style="margin-top:14px"><h2>Alunas <button class="btn small ghost" data-action="goto-fin" data-id="alunas">Abrir</button></h2>
    <div class="tiles" style="grid-template-columns:1fr 1fr"><div class="tile"><b>${brl(receber)}</b><span>a receber em ${monthShort(m)}</span></div>
    <div class="tile"><b style="color:${od.length ? 'var(--risk)' : 'inherit'}">${od.length}</b><span>${od.length === 1 ? 'pagamento atrasado' : 'pagamentos atrasados'}</span></div></div></div>`;

  if (S.expenses.length) {
    const im = invMonth(today), es = splitOf(entriesOf(im));
    out += `<div class="card" style="margin-top:14px"><h2>Fatura do cartão <button class="btn small ghost" data-action="goto-fin" data-id="cartao">Abrir</button></h2>
      <div class="tiles" style="grid-template-columns:1fr 1fr 1fr"><div class="tile"><b>${brl(es.total)}</b><span>fatura de ${monthShort(im)}</span></div>
      <div class="tile"><b>${brl(es.d1)}</b><span>${esc(holder('d1'))}</span></div><div class="tile"><b>${brl(es.d2)}</b><span>${esc(holder('d2'))}</span></div></div>
      <p class="small muted" style="margin-top:8px">${invPaid(im) ? 'Fatura paga.' : 'Vence em ' + fmtDate(invDue(im)) + '.'}</p></div>`;
  }
  return out;
}

// ---------- Agenda ----------
function vAgenda() {
  const d = UI.agDate, t = parseDate(d);
  const monday = addDays(d, -dow(t));
  const strip = DIAS.map((l, i) => {
    const k = addDays(monday, i), n = dayItems(k).filter(a => a.status !== 'desmarcou').length;
    return `<button data-action="ag-day" data-id="${k}" class="${k === d ? 'on' : ''} ${k === dateKey() ? 'today' : ''}">${l}<b>${Number(k.slice(8))}</b><span>${n ? '•'.repeat(Math.min(n, 4)) : ' '}</span></button>`;
  }).join('');
  const list = dayItems(d), conflict = overlapIds(list);
  const title = cap(new Date(t).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }));
  return header('Agenda', '', `<button class="btn primary" data-action="new-lesson" data-date="${d}">+ Aula</button><button class="btn" data-action="new-event" data-date="${d}">+ Evento</button>`)
    + `<div class="daynav"><button class="btn" data-action="ag-step" data-id="-1" aria-label="Dia anterior">‹</button><div class="title">${title}</div>
       <button class="btn" data-action="ag-step" data-id="1" aria-label="Próximo dia">›</button></div>
       <div class="weekstrip">${strip}</div>
       ${d !== dateKey() ? `<div style="margin-bottom:12px"><button class="btn small" data-action="ag-today">Voltar para hoje</button></div>` : ''}
       ${list.length ? list.map(a => itemRow(a, { conflict })).join('') : `<div class="card">${empty('Dia livre', 'Nada marcado neste dia.', `<button class="btn" data-action="new-lesson" data-date="${d}">+ Aula avulsa</button>`)}</div>`}`;
}

// ---------- Alunas ----------
function stuList() {
  const q = norm(UI.q);
  const list = S.students.filter(p => (UI.inactive || p.active !== false) && (!q || norm(p.name).includes(q))).sort(byText(p => p.name));
  if (!list.length) return `<div class="card">${empty(q ? 'Ninguém encontrado' : 'Nenhuma aluna', q ? 'Tente outro nome.' : 'Cadastre suas alunas para a agenda e as mensalidades se montarem sozinhas.', q ? '' : `<button class="btn primary" data-action="new-student">Cadastrar aluna</button>`)}</div>`;
  const today = dateKey(), lateIds = new Set(overdueAll().map(r => r.s.id));
  return `<div class="card"><div class="list">${list.map(p => {
    const nx = lessonsOf(p.id).find(a => a.date >= today && a.status === 'agendado');
    const rp = reposOf(p.id).length, late = lateIds.has(p.id);
    return `<button class="item" data-action="open-stu" data-id="${p.id}"><div class="grow"><div class="t">${esc(p.name)}${p.active === false ? ' <span class="chip info">inativa</span>' : ''}</div>
      <div class="s">${esc(p.modalidade || '')}${p.modalidade ? ' · ' : ''}${esc(slotsLabel(p))}</div><div class="s">${nx ? 'Próxima: ' + fmtShort(nx.date) + ' ' + nx.time : 'Sem aula futura'}</div></div>
      <div style="text-align:right">${rp ? `<div><span class="chip warn">${pl(rp, 'reposição', 'reposições')}</span></div>` : ''}${late ? `<div style="margin-top:4px"><span class="chip risk">atrasado</span></div>` : ''}</div></button>`;
  }).join('')}</div></div>`;
}
function vAlunas() {
  if (UI.stuId && stu(UI.stuId)) return vAluna(stu(UI.stuId));
  return header('Alunas', pl(S.students.filter(p => p.active !== false).length, 'aluna ativa', 'alunas ativas'), `<button class="btn primary" data-action="new-student">+ Aluna</button>`)
    + `<div class="card" style="margin-bottom:14px"><input class="search" type="search" placeholder="Buscar aluna…" data-input="stu-q" value="${esc(UI.q)}" style="width:100%">
       <label class="check" style="margin-top:10px"><input type="checkbox" data-input="stu-inactive" ${UI.inactive ? 'checked' : ''}><span>Mostrar inativas</span></label></div><div id="plist">${stuList()}</div>`;
}
function vAluna(p) {
  const today = dateKey(), all = lessonsOf(p.id), c = counts(all.filter(a => a.status !== 'agendado' || a.date < today));
  const rp = reposOf(p.id), cur = payRow(p, monthKey());
  const months = []; for (let i = 0; i >= -5; i--) months.push(addMonths(monthKey(), i));
  const hist = months.map(m => payRow(p, m)).filter(Boolean);
  const shown = UI.showAll ? all.slice().reverse() : all.filter(a => a.date <= today && a.date >= addDays(today, -60)).reverse().slice(0, 12);
  const next = all.filter(a => a.date >= today && a.status === 'agendado').slice(0, 4);
  return `<header class="top"><div><button class="btn small ghost" data-action="back-stu">‹ Alunas</button><h1 style="margin-top:6px">${esc(p.name)}</h1>
    <p class="sub">${esc(p.modalidade || '')}${p.modalidade ? ' · ' : ''}${p.valor ? brl(p.valor) + '/mês' : 'sem mensalidade'} · vence dia ${p.dueDay || 10}</p></div>
    <div class="actions"><button class="btn" data-action="edit-stu" data-id="${p.id}">Editar</button></div></header>
    <div class="card"><div class="row" style="flex-wrap:wrap;gap:8px">${p.active === false ? '<span class="chip info">inativa</span>' : ''}<span class="chip">${esc(slotsLabel(p))}</span>${p.phone ? `<span class="chip">${esc(p.phone)}</span>` : ''}</div>
      ${p.notes ? `<p style="margin-top:10px;white-space:pre-wrap">${esc(p.notes)}</p>` : ''}</div>
    <div class="card" style="margin-top:14px"><h2>Reposições ${rp.length ? `<span class="chip warn">${rp.length} pendente${rp.length > 1 ? 's' : ''}</span>` : '<span class="chip ok">em dia</span>'}</h2>
      ${rp.length ? `<div class="list">${rp.map(a => `<div class="item" style="flex-wrap:wrap"><div class="grow"><div class="t">Desmarcou ${fmtShort(a.date)}</div><div class="s">${a.time}</div></div>
        <button class="btn small" data-action="repo-new" data-id="${a.id}">Agendar</button><button class="btn small ghost" data-action="repo-skip" data-id="${a.id}">Dispensar</button></div>`).join('')}</div>` : `<p class="muted">Nenhuma reposição pendente.</p>`}</div>
    <div class="card" style="margin-top:14px"><h2>Mensalidade</h2>
      ${hist.length ? `<div class="list">${hist.map(r => `<button class="item" data-action="open-charge" data-pid="${p.id}" data-m="${r.month}"><div class="grow"><div class="t">${cap(monthLabel(r.month))}</div><div class="s">vence ${fmtDate(r.due)}${r.paid ? ' · pago em ' + fmtDate(r.rec.paidDate) : ''}</div></div>
        <div style="text-align:right"><b>${brl(r.amount)}</b><div><span class="chip ${chipFor(r.status)}">${r.status}</span></div></div></button>`).join('')}</div>` : `<p class="muted">Defina o valor da mensalidade no cadastro.</p>`}</div>
    <div class="card" style="margin-top:14px"><h2>Aulas</h2>
      <div class="tiles" style="grid-template-columns:repeat(3,1fr);margin-bottom:12px"><div class="tile"><b>${c.feita}</b><span>feitas</span></div><div class="tile"><b>${c.desmarcou}</b><span>desmarcadas</span></div><div class="tile"><b>${c.faltou}</b><span>faltas</span></div></div>
      ${next.length ? `<p class="small muted" style="margin-bottom:6px">Próximas</p>${next.map(a => lrow(a, { date: true })).join('')}` : ''}
      <p class="small muted" style="margin:10px 0 6px">${UI.showAll ? 'Histórico completo' : 'Últimas aulas'}</p>
      ${shown.length ? shown.map(a => lrow(a, { date: true })).join('') : `<p class="muted">Nenhuma aula registrada ainda.</p>`}
      ${all.length > shown.length || UI.showAll ? `<button class="btn small ghost" data-action="show-all">${UI.showAll ? 'Ver menos' : 'Ver tudo'}</button>` : ''}
      <div style="margin-top:8px"><button class="btn small" data-action="new-lesson" data-date="${today}" data-pid="${p.id}">+ Aula avulsa</button></div></div>`;
}

// ---------- Finanças ----------
function vFinancas() {
  const seg = `<div class="seg"><button data-action="fin-tab" data-id="alunas" class="${UI.finTab === 'alunas' ? 'on' : ''}">Alunas</button><button data-action="fin-tab" data-id="cartao" class="${UI.finTab === 'cartao' ? 'on' : ''}">Cartão</button></div>`;
  return header('Finanças', UI.finTab === 'alunas' ? 'Mensalidades das alunas' : 'Cartão de crédito compartilhado') + seg + (UI.finTab === 'alunas' ? finAlunas() : finCartao());
}
function finAlunas() {
  const m = UI.finMonth, rows = payRows(m);
  const sum = f => rows.filter(f).reduce((s, r) => s + r.amount, 0);
  const rec = sum(r => r.paid), rcv = sum(r => !r.paid), late = sum(r => r.status === 'atrasado');
  return `<div class="daynav"><button class="btn" data-action="fin-step" data-id="-1" aria-label="Mês anterior">‹</button><div class="title">${monthLabel(m)}</div><button class="btn" data-action="fin-step" data-id="1" aria-label="Próximo mês">›</button></div>
    <div class="card"><div class="tiles money"><div class="tile"><b style="color:var(--ok)">${brl(rec)}</b><span>recebido</span></div><div class="tile"><b>${brl(rcv)}</b><span>a receber</span></div>
      <div class="tile"><b style="color:${late ? 'var(--risk)' : 'inherit'}">${brl(late)}</b><span>em atraso</span></div></div></div>
    <div class="card" style="margin-top:14px"><h2>Alunas</h2>${rows.length ? `<div class="list">${rows.map(r => `<button class="item" data-action="open-charge" data-pid="${r.s.id}" data-m="${r.month}">
      <div class="grow"><div class="t">${esc(r.s.name)}</div><div class="s">vence ${fmtDate(r.due)}${r.paid ? ' · pago em ' + fmtDate(r.rec.paidDate) : ''}</div></div>
      <div style="text-align:right"><b>${brl(r.amount)}</b><div><span class="chip ${chipFor(r.status)}">${r.status}</span></div></div></button>`).join('')}</div>`
      : `<p class="muted">Nada a cobrar neste mês. Informe a mensalidade e o dia de pagamento no cadastro de cada aluna.</p>`}</div>`;
}
function finCartao() {
  const m = UI.cardMonth, en = entriesOf(m), sp = splitOf(en), cats = byCat(en), paid = invPaid(m);
  const mx = cats.length ? cats[0][1] : 1;
  return `<div class="daynav"><button class="btn" data-action="card-step" data-id="-1" aria-label="Fatura anterior">‹</button><div class="title">Fatura de ${monthLabel(m)}</div><button class="btn" data-action="card-step" data-id="1" aria-label="Próxima fatura">›</button></div>
    <div class="card"><div class="metric"><span class="v">${brl(sp.total)}</span><span class="chip ${paid ? 'ok' : 'warn'}">${paid ? 'paga' : 'em aberto'}</span></div>
      <p class="small muted" style="margin:6px 0 12px">Fecha dia ${closeDay()} · vence ${fmtDate(invDue(m))}</p>
      <div class="tiles money" style="grid-template-columns:1fr 1fr"><div class="tile"><b>${brl(sp.d1)}</b><span>${esc(holder('d1'))}</span></div><div class="tile"><b>${brl(sp.d2)}</b><span>${esc(holder('d2'))}</span></div></div>
      <div class="row" style="margin-top:12px"><button class="btn small ${paid ? '' : 'ok'}" data-action="inv-toggle" data-id="${m}">${paid ? 'Desfazer “fatura paga”' : 'Marcar fatura como paga'}</button></div></div>
    ${cats.length ? `<div class="card" style="margin-top:14px"><h2>Por categoria</h2>${cats.map(([c, v]) => `<div style="margin-bottom:8px"><div class="row between small"><span>${esc(c)}</span><b>${brl(v)}</b></div><div style="height:6px;border-radius:3px;background:var(--bg);margin-top:3px"><div style="height:100%;width:${Math.max(3, Math.round(v / mx * 100))}%;border-radius:3px;background:var(--acc)"></div></div></div>`).join('')}</div>` : ''}
    <div class="card" style="margin-top:14px"><h2>Lançamentos <button class="btn small primary" data-action="new-exp">+ Gasto</button></h2>
      ${en.length ? `<div class="list">${en.map(x => `<button class="item" data-action="open-exp" data-id="${x.e.id}"><div class="grow"><div class="t">${esc(x.label)}</div>
        <div class="s">${fmtShort(x.e.date)} · ${esc(x.e.cat)} · ${esc(holder(x.e.who))}${x.e.kind === 'fixo' ? ' · fixo' : ''}</div></div><b>${brl(x.amount)}</b></button>`).join('')}</div>`
      : `<p class="muted">Nenhum lançamento nesta fatura. Toque em “+ Gasto” para lançar.</p>`}</div>`;
}

// ======================================================================
// Modais
// ======================================================================
function openModal(html, wide = false) {
  M = {};
  $('#modal-root').innerHTML = `<div class="overlay"><div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">${html}</div></div>`;
  const f = $('#modal-root input:not([type=hidden]):not([type=radio]):not([type=file]):not([type=checkbox]):not([type=date]):not([type=time]), #modal-root textarea');
  if (f && matchMedia('(hover:hover)').matches) f.focus();
}
function closeModal() { $('#modal-root').innerHTML = ''; M = {}; }
const formVals = f => Object.fromEntries(new FormData(f).entries());
const btnsRow = (id, delAction, extra = '') => `<div class="btns">${id && delAction ? `<button type="button" class="btn danger left" data-action="${delAction}" data-id="${id}">Excluir</button>` : ''}${extra}<button type="button" class="btn" data-action="close-modal">Cancelar</button><button class="btn primary">Salvar</button></div>`;
const stuOptions = sel => S.students.filter(p => p.active !== false || p.id === sel).sort(byText(p => p.name)).map(p => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
const opts = (list, sel) => list.map(o => `<option ${o === sel ? 'selected' : ''}>${esc(o)}</option>`).join('');

// ----- Aluna -----
function slotRow(s) {
  return `<div class="slotrow"><select name="slot_dow" aria-label="Dia">${DIAS_FULL.map((d, i) => `<option value="${i}" ${Number(s.dow) === i ? 'selected' : ''}>${d}</option>`).join('')}</select>
    <input type="time" name="slot_time" value="${esc(s.time)}" required aria-label="Hora"><input type="number" name="slot_dur" min="10" max="240" step="5" value="${s.dur}" aria-label="Duração em minutos">
    <button type="button" data-action="slot-del" aria-label="Remover horário">×</button></div>`;
}
function studentModal(id) {
  const p = id ? stu(id) : { active: true, modalidade: 'Flex', valor: '', dueDay: 10, startDate: dateKey(), slots: [] };
  const dd = Number(setting('defDur', 50));
  openModal(`<h2>${id ? 'Editar aluna' : 'Nova aluna'}</h2><form data-form="student" data-id="${id || ''}">
    <label class="field"><span>Nome</span><input name="name" required value="${esc(p.name || '')}" autocomplete="off"></label>
    <div class="two"><label class="field"><span>Telefone (WhatsApp)</span><input name="phone" type="tel" inputmode="tel" value="${esc(p.phone || '')}" placeholder="(48) 99999-9999"></label>
    <label class="field"><span>Modalidade</span><select name="modalidade">${opts(MODALIDADES, p.modalidade)}</select></label></div>
    <div class="two"><label class="field"><span>Mensalidade (R$)</span><input name="valor" type="number" inputmode="decimal" min="0" step="0.01" value="${p.valor === '' || p.valor == null ? '' : p.valor}"></label>
    <label class="field"><span>Dia de pagamento</span><input name="dueDay" type="number" min="1" max="28" value="${p.dueDay || 10}"></label></div>
    <label class="field"><span>Começou em</span><input name="startDate" type="date" value="${esc(p.startDate || dateKey())}"></label>
    <div class="field"><span>Horários fixos da semana</span><div id="slots">${(p.slots || []).map(slotRow).join('')}</div>
      <button type="button" class="btn small" data-action="slot-add" data-dur="${dd}">+ Horário</button>
      <p class="small muted" style="margin-top:6px">As aulas aparecem sozinhas na agenda até o fim do mês (no mês seguinte, o app gera as novas). Sem horário fixo? Lance as aulas avulsas.</p></div>
    <label class="field"><span>Observações</span><textarea name="notes">${esc(p.notes || '')}</textarea></label>
    <label class="check"><input type="checkbox" name="active" ${p.active !== false ? 'checked' : ''}><span>Aluna ativa (desmarque para arquivar)</span></label>
    ${btnsRow(id, 'del-stu')}</form>`, true);
}

// ----- Aula -----
function lessonModal(id) {
  const a = lesson(id), p = stu(a.studentId);
  const wa = p && waLink(p, confirmMsg(p, a));
  openModal(`<h2>${esc(p ? p.name : 'Aula')}</h2><form data-form="lesson" data-id="${id}">
    <div class="two"><label class="field"><span>Data</span><input type="date" name="date" required value="${a.date}"></label>
    <label class="field"><span>Hora</span><input type="time" name="time" required value="${a.time}"></label></div>
    <div class="two"><label class="field"><span>Duração (min)</span><input type="number" name="dur" min="10" max="240" step="5" value="${a.dur || 50}"></label>
    <label class="field"><span>Situação</span><select name="status">${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${a.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <label class="field"><span>Anotação</span><textarea name="note" style="min-height:64px">${esc(a.note || '')}</textarea></label>
    ${wa ? `<p style="margin-bottom:4px"><a class="btn small" href="${wa}" target="_blank" rel="noopener">Confirmar por WhatsApp</a></p>` : ''}
    ${btnsRow(id, 'del-lesson')}</form>`);
}
function newLessonModal(date, pid = '', repoFor = '') {
  if (!S.students.some(p => p.active !== false)) { toast('Cadastre uma aluna primeiro.'); return; }
  const first = pid || (S.students.filter(p => p.active !== false).sort(byText(p => p.name))[0] || {}).id;
  const orig = repoFor ? lesson(repoFor) : null;
  openModal(`<h2>${repoFor ? 'Agendar reposição' : 'Nova aula'}</h2><form data-form="newlesson" data-repo="${repoFor}">
    <label class="field"><span>Aluna</span><select name="studentId">${stuOptions(first)}</select></label>
    <div class="two"><label class="field"><span>Data</span><input type="date" name="date" required value="${date}"></label>
    <label class="field"><span>Hora</span><input type="time" name="time" required value="${orig ? orig.time : '08:00'}"></label></div>
    <label class="field"><span>Duração (min)</span><input type="number" name="dur" min="10" max="240" step="5" value="${orig ? orig.dur || 50 : setting('defDur', 50)}"></label>
    ${btnsRow('', '')}</form>`);
}

// ----- Compromisso / prova -----
function eventModal(id, date) {
  const e = id ? S.events.find(x => x.id === id) : { title: '', cat: 'Faculdade', date: date || dateKey(), time: '', dur: 60, repeat: 'none', until: '', note: '' };
  openModal(`<h2>${id ? 'Editar compromisso' : 'Novo compromisso'}</h2><form data-form="event" data-id="${id || ''}">
    <label class="field"><span>Título</span><input name="title" required value="${esc(e.title)}" placeholder="Ex.: Prova de Neuro, Estágio, Dentista"></label>
    <div class="two"><label class="field"><span>Tipo</span><select name="cat">${opts(EV_CATS, e.cat)}</select></label>
    <label class="field"><span>Data</span><input type="date" name="date" required value="${e.date}"></label></div>
    <div class="two"><label class="field"><span>Hora (opcional)</span><input type="time" name="time" value="${esc(e.time || '')}"></label>
    <label class="field"><span>Duração (min)</span><input type="number" name="dur" min="10" max="720" step="5" value="${e.dur || 60}"></label></div>
    <div class="two"><label class="field"><span>Repetir</span><select name="repeat"><option value="none" ${e.repeat !== 'weekly' ? 'selected' : ''}>Não repete</option><option value="weekly" ${e.repeat === 'weekly' ? 'selected' : ''}>Toda semana</option></select></label>
    <label class="field"><span>Repetir até (opcional)</span><input type="date" name="until" value="${esc(e.until || '')}"></label></div>
    <label class="field"><span>Anotação</span><textarea name="note" style="min-height:64px">${esc(e.note || '')}</textarea></label>
    ${btnsRow(id, 'del-event')}</form>`);
}

// ----- Mensalidade -----
function chargeModal(sid, month) {
  const s = stu(sid), r = payRow(s, month) || { s, month, due: dueDateOf(s, month), paid: false, amount: Number(s.valor) || 0, status: 'pendente' };
  const rec = r.rec, wa = waLink(s, cobrancaMsg(r));
  openModal(`<h2>${esc(s.name)}</h2><p class="muted" style="margin-bottom:12px">${monthLabel(month)} · ${esc(s.modalidade || '')}</p>
    <div class="card" style="background:var(--bg);box-shadow:none;margin-bottom:14px"><div class="metric"><span class="v">${brl(r.amount)}</span><span class="chip ${chipFor(r.status)}">${r.status}</span></div>
      <p class="small muted" style="margin-top:6px">vence em ${fmtDate(r.due)}</p></div>
    ${rec ? `<p>Pago em <b>${fmtDate(rec.paidDate)}</b>${rec.method ? ' · ' + esc(rec.method) : ''}</p>
      <div class="btns"><button class="btn" data-action="close-modal">Fechar</button><button class="btn danger" data-action="unpay" data-pid="${sid}" data-m="${month}">Desfazer pagamento</button></div>`
    : `<form data-form="pay" data-pid="${sid}" data-m="${month}"><div class="two"><label class="field"><span>Data do pagamento</span><input type="date" name="paidDate" value="${dateKey()}" required></label>
      <label class="field"><span>Forma</span><select name="method">${FORMAS.map(f => `<option>${f}</option>`).join('')}</select></label></div>
      <label class="field"><span>Valor recebido (R$)</span><input type="number" name="amount" step="0.01" min="0" inputmode="decimal" value="${r.amount}" required></label>
      ${wa ? `<p style="margin-bottom:4px"><a class="btn small" href="${wa}" target="_blank" rel="noopener" data-test="wa-cobranca">Lembrar por WhatsApp</a></p>` : `<p class="small muted">Cadastre o telefone da aluna para enviar o lembrete por WhatsApp.</p>`}
      <div class="btns"><button type="button" class="btn" data-action="close-modal">Cancelar</button><button class="btn primary">Marcar como pago</button></div></form>`}`);
}

// ----- Gasto do cartão -----
function expenseModal(id) {
  const e = id ? S.expenses.find(x => x.id === id) : { desc: '', amount: '', date: dateKey(), cat: 'Mercado', who: 'd1', kind: 'avista', n: 2, cur: 1, until: '', note: '' };
  const cur = e.kind === 'parcelado' && id ? monthDiff(invMonth(e.date), e.firstMonth) + 1 : 1;
  const parc = e.kind === 'parcelado';
  openModal(`<h2>${id ? 'Editar gasto' : 'Novo gasto no cartão'}</h2><form data-form="expense" data-id="${id || ''}">
    <label class="field"><span>Descrição</span><input name="desc" required value="${esc(e.desc)}" placeholder="Ex.: Supermercado, Celular, Netflix"></label>
    <div class="two"><label class="field"><span id="amt-l">${parc ? 'Valor da parcela (R$)' : 'Valor (R$)'}</span><input name="amount" type="number" step="0.01" min="0.01" inputmode="decimal" required value="${e.amount}"></label>
    <label class="field"><span>Data da compra</span><input type="date" name="date" required value="${e.date}"></label></div>
    <div class="two"><label class="field"><span>Quem usou</span><select name="who"><option value="d1" ${e.who === 'd1' ? 'selected' : ''}>${esc(holder('d1'))}</option><option value="d2" ${e.who === 'd2' ? 'selected' : ''}>${esc(holder('d2'))}</option><option value="both" ${e.who === 'both' ? 'selected' : ''}>Dividido (50% / 50%)</option></select></label>
    <label class="field"><span>Categoria</span><select name="cat">${opts(EXP_CATS, e.cat)}</select></label></div>
    <label class="field"><span>Tipo</span><select name="kind" data-input="exp-kind">${Object.entries(KINDS).map(([k, l]) => `<option value="${k}" ${e.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <div id="exp-parc" class="${parc ? '' : 'hide'}"><div class="two"><label class="field"><span>Total de parcelas</span><input name="n" type="number" min="2" max="60" value="${Math.max(2, e.n || 2)}"></label>
      <label class="field"><span>Nº da parcela na fatura da compra</span><input name="cur" type="number" min="1" max="60" value="${Math.max(1, cur)}"></label></div>
      <p class="small muted" style="margin-bottom:10px">O valor acima é o de cada parcela. As próximas faturas já ficam lançadas sozinhas.</p></div>
    <div id="exp-fixo" class="${e.kind === 'fixo' ? '' : 'hide'}"><label class="field"><span>Até quando (opcional)</span><input name="until" type="month" value="${esc(e.until || '')}"></label></div>
    <label class="field"><span>Anotação</span><textarea name="note" style="min-height:56px">${esc(e.note || '')}</textarea></label>
    ${btnsRow(id, 'del-exp')}</form>`, true);
}

// ----- Ajustes / backup -----
async function settingsModal() {
  let usage = '';
  try { const e = await navigator.storage.estimate(); usage = `${(e.usage / 1048576).toFixed(1)} MB usados`; } catch (_) {}
  const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
  const last = S.meta.lastBackup ? new Date(S.meta.lastBackup).toLocaleDateString('pt-BR') : 'nunca';
  openModal(`<h2>Ajustes</h2><form data-form="settings">
    <div class="two"><label class="field"><span>Seu nome</span><input name="name" value="${esc(setting('name', ''))}"></label>
    <label class="field"><span>Duração padrão da aula (min)</span><input name="defDur" type="number" min="10" max="240" step="5" value="${setting('defDur', 50)}"></label></div>
    <h2 style="font-size:1.05rem;margin-top:6px">Cartão de crédito</h2>
    <div class="two"><label class="field"><span>Titular 1 (cartão físico)</span><input name="h1" value="${esc(setting('h1', 'Duda'))}"></label>
    <label class="field"><span>Titular 2 (cartão online)</span><input name="h2" value="${esc(setting('h2', 'Guilherme'))}"></label></div>
    <div class="two"><label class="field"><span>Dia de fechamento da fatura</span><input name="closeDay" type="number" min="1" max="28" value="${closeDay()}"></label>
    <label class="field"><span>Dia de vencimento</span><input name="cardDue" type="number" min="1" max="28" value="${dueDayCard()}"></label></div>
    <p class="small muted" style="margin-bottom:10px">Compras feitas até o dia do fechamento entram na fatura do mês; depois, na seguinte. Confira esses dois dias no app do banco.</p>
    <label class="field"><span>Mensagem de confirmação de aula (WhatsApp) — use {nome} {data} {hora}</span><textarea name="msgConfirm" style="min-height:70px">${esc(setting('msgConfirm', MSG_CONFIRM))}</textarea></label>
    <label class="field"><span>Mensagem de cobrança (WhatsApp) — use {nome} {mes} {valor} {venc}</span><textarea name="msgCobranca" style="min-height:70px">${esc(setting('msgCobranca', MSG_COBRANCA))}</textarea></label>
    <div class="btns" style="margin-top:0"><button class="btn primary">Salvar ajustes</button></div></form>
    <hr style="border:0;border-top:1px solid var(--line);margin:18px 0">
    <h2 style="font-size:1.05rem">Backup</h2>
    <p class="small muted" style="margin-bottom:10px">Seus dados ficam só neste aparelho. Faça backup de vez em quando e guarde o arquivo no iCloud ou no Drive. Último backup: <b>${last}</b>. ${usage}${persisted ? ' · armazenamento protegido' : ''}</p>
    <div class="row" style="flex-wrap:wrap"><button class="btn primary" data-action="export">Exportar backup</button><button class="btn" data-action="import-pick">Restaurar backup</button></div>
    <input type="file" id="import-file" accept="application/json,.json" class="hide">
    <hr style="border:0;border-top:1px solid var(--line);margin:18px 0">
    <div class="row between"><button class="btn danger small" data-action="wipe">Apagar tudo</button><button class="btn" data-action="close-modal">Fechar</button></div>`);
}
async function exportData() {
  const data = { app: 'agendaduda', version: 1, exportedAt: Date.now(), students: S.students, lessons: S.lessons, payments: S.payments, events: S.events, expenses: S.expenses, meta: S.meta };
  const name = `agendaduda-backup-${dateKey()}.json`;
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); await setMeta('lastBackup', Date.now()); toast('Backup salvo.'); render(); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  await setMeta('lastBackup', Date.now()); toast('Backup baixado.'); render();
}
async function importData(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch (_) { toast('Arquivo inválido.'); return; }
  if (!data || data.app !== 'agendaduda') { toast('Esse arquivo não é um backup do Agenda Duda.'); return; }
  if (!confirm('Restaurar vai SUBSTITUIR tudo o que está no app agora. Continuar?')) return;
  for (const s of STORES) await dbClear(s);
  for (const s of ['students', 'lessons', 'payments', 'events', 'expenses']) for (const o of data[s] || []) await dbPut(s, o);
  for (const [k, v] of Object.entries(data.meta || {})) await dbPut('meta', { key: k, value: v });
  await loadAll(); closeModal(); render(); toast('Backup restaurado.');
}

// ======================================================================
// Ações (cliques)
// ======================================================================
async function cascadeDeleteStudent(id) {
  for (const a of S.lessons.filter(x => x.studentId === id)) await removeItem('lessons', a.id);
  for (const a of S.payments.filter(x => x.studentId === id)) await removeItem('payments', a.id);
  await removeItem('students', id);
}
const ACTIONS = {
  tab: (el, id) => { UI.view = id; UI.stuId = null; render(); scrollTo(0, 0); },
  'goto-fin': (el, id) => { UI.view = 'financas'; UI.finTab = id; render(); scrollTo(0, 0); },
  settings: () => settingsModal(),
  'close-modal': () => closeModal(),
  export: () => exportData(),
  'import-pick': () => $('#import-file').click(),
  wipe: async () => {
    if (!confirm('Apagar TODOS os dados do app neste aparelho? Isso não pode ser desfeito.')) return;
    if (!confirm('Tem certeza? Se não tiver backup, tudo será perdido.')) return;
    for (const s of STORES) await dbClear(s);
    await loadAll(); closeModal(); UI.stuId = null; UI.view = 'hoje'; render(); toast('Dados apagados.');
  },
  // agenda
  'ag-day': (el, id) => { UI.agDate = id; render(); },
  'ag-step': (el, id) => { UI.agDate = addDays(UI.agDate, Number(id)); render(); },
  'ag-today': () => { UI.agDate = dateKey(); render(); },
  'new-lesson': el => newLessonModal(el.dataset.date || dateKey(), el.dataset.pid || ''),
  'open-lesson': (el, id) => lessonModal(id),
  'set-status': async (el, id) => {
    const a = lesson(id); a.status = el.dataset.s; await save('lessons', a); render();
    toast(a.status === 'feita' ? 'Aula registrada.' : a.status === 'faltou' ? 'Falta registrada.' : 'Marcada como desmarcou — reposição pendente.');
  },
  'del-lesson': async (el, id) => {
    if (!confirm('Excluir esta aula?')) return;
    const a = lesson(id); if (a && a.slotKey) await setMeta('skip:' + a.slotKey, true);
    await removeItem('lessons', id); closeModal(); render(); toast('Aula excluída.');
  },
  'repo-new': (el, id) => { const a = lesson(id); newLessonModal(dateKey(), a.studentId, id); },
  'repo-skip': async (el, id) => { const a = lesson(id); a.dispensed = true; await save('lessons', a); render(); toast('Reposição dispensada.'); },
  // eventos
  'new-event': el => eventModal('', el.dataset.date || dateKey()),
  'open-event': (el, id) => eventModal(id),
  'del-event': async (el, id) => {
    if (!confirm('Excluir este compromisso?')) return;
    await removeItem('events', id); closeModal(); render(); toast('Compromisso excluído.');
  },
  // alunas
  'new-student': () => studentModal(),
  'edit-stu': (el, id) => studentModal(id),
  'open-stu': (el, id) => { UI.view = 'alunas'; UI.stuId = id; UI.showAll = false; render(); scrollTo(0, 0); },
  'back-stu': () => { UI.stuId = null; render(); },
  'show-all': () => { UI.showAll = !UI.showAll; render(); },
  'slot-add': el => $('#slots').insertAdjacentHTML('beforeend', slotRow({ dow: 0, time: '08:00', dur: el.dataset.dur || 50 })),
  'slot-del': el => el.closest('.slotrow').remove(),
  'del-stu': async (el, id) => {
    const p = stu(id);
    if (!confirm(`Excluir ${p.name} com todas as aulas e pagamentos? Isso não pode ser desfeito. (Para só parar de dar aula, desmarque “Aluna ativa”.)`)) return;
    await cascadeDeleteStudent(id); UI.stuId = null; closeModal(); render(); toast('Aluna excluída.');
  },
  // finanças
  'fin-tab': (el, id) => { UI.finTab = id; render(); },
  'fin-step': (el, id) => { UI.finMonth = addMonths(UI.finMonth, Number(id)); render(); },
  'open-charge': el => chargeModal(el.dataset.pid, el.dataset.m),
  'rem-send': (el) => {
    const s = stu(el.dataset.pid), m = el.dataset.m;
    const r = reminders().find(x => x.s.id === s.id && x.month === m); if (!r) return;
    const url = waLink(s, cobrancaMsg(r)); if (!url) { toast('Aluna sem telefone.'); return; }
    window.open(url, '_blank', 'noopener');
    return setMeta(`rem:${s.id}|${m}`, dateKey()).then(render);
  },
  unpay: async el => { await removeItem('payments', `${el.dataset.pid}|${el.dataset.m}`); closeModal(); render(); toast('Pagamento desfeito.'); },
  // cartão
  'card-step': (el, id) => { UI.cardMonth = addMonths(UI.cardMonth, Number(id)); render(); },
  'inv-toggle': async (el, id) => { await setMeta('inv:' + id, invPaid(id) ? false : true); render(); toast(invPaid(id) ? 'Fatura marcada como paga.' : 'Marcação removida.'); },
  'new-exp': () => expenseModal(),
  'open-exp': (el, id) => expenseModal(id),
  'del-exp': async (el, id) => {
    const e = S.expenses.find(x => x.id === id);
    if (!confirm(e.kind === 'avista' ? 'Excluir este gasto?' : 'Excluir este lançamento em TODAS as faturas (parcelas ou fixo)?')) return;
    await removeItem('expenses', id); closeModal(); render(); toast('Gasto excluído.');
  }
};
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const h = ACTIONS[el.dataset.action];
  if (!h) return;
  if (el.tagName === 'A') e.preventDefault();
  try { await h(el, el.dataset.id, e); } catch (err) { console.error(err); toast('Algo deu errado: ' + err.message); }
});

// ----- submissão de formulários -----
const FORMS = {
  async student(f) {
    const fd = new FormData(f), id = f.dataset.id;
    const name = String(fd.get('name') || '').trim(); if (!name) return;
    const dows = fd.getAll('slot_dow'), times = fd.getAll('slot_time'), durs = fd.getAll('slot_dur');
    const slots = dows.map((d, i) => ({ dow: Number(d), time: times[i], dur: Number(durs[i]) || 50 })).filter(s => s.time);
    const p = id ? stu(id) : { id: uid(), createdAt: Date.now() };
    Object.assign(p, {
      name, phone: String(fd.get('phone') || '').trim(), modalidade: fd.get('modalidade'), startDate: fd.get('startDate') || dateKey(),
      slots, valor: num(fd.get('valor')) || 0, dueDay: Math.max(1, Math.min(28, Number(fd.get('dueDay')) || 10)),
      notes: String(fd.get('notes') || ''), active: fd.get('active') === 'on'
    });
    await save('students', p); await ensureLessons();
    closeModal(); UI.view = 'alunas'; UI.stuId = p.id; render(); toast('Aluna salva.');
  },
  async lesson(f) {
    const v = formVals(f), a = lesson(f.dataset.id);
    if (!v.date || !v.time) return;
    if (a.auto && (a.date !== v.date || a.time !== v.time)) a.moved = true;
    Object.assign(a, { date: v.date, time: v.time, dur: Number(v.dur) || 50, status: v.status, note: v.note.trim() });
    await save('lessons', a); closeModal(); render(); toast('Aula salva.');
  },
  async newlesson(f) {
    const v = formVals(f);
    await save('lessons', { id: uid(), studentId: v.studentId, date: v.date, time: v.time, dur: Number(v.dur) || 50, status: 'agendado', auto: false, repoFor: f.dataset.repo || '', note: '', createdAt: Date.now() });
    if (UI.view === 'agenda') UI.agDate = v.date;
    closeModal(); render(); toast(f.dataset.repo ? 'Reposição agendada.' : 'Aula criada.');
  },
  async event(f) {
    const v = formVals(f), id = f.dataset.id;
    const e = id ? S.events.find(x => x.id === id) : { id: uid(), createdAt: Date.now() };
    Object.assign(e, { title: v.title.trim(), cat: v.cat, date: v.date, time: v.time || '', dur: Number(v.dur) || 60, repeat: v.repeat, until: v.until || '', note: v.note.trim() });
    if (!e.title) return;
    await save('events', e); if (UI.view === 'agenda') UI.agDate = e.date;
    closeModal(); render(); toast('Compromisso salvo.');
  },
  async pay(f) {
    const v = formVals(f), sid = f.dataset.pid, m = f.dataset.m;
    await save('payments', { id: `${sid}|${m}`, studentId: sid, month: m, paidDate: v.paidDate, method: v.method, amount: num(v.amount) || 0 });
    closeModal(); render(); toast('Pagamento registrado.');
  },
  async expense(f) {
    const v = formVals(f), id = f.dataset.id;
    const amount = num(v.amount); if (!(amount > 0)) { toast('Informe o valor.'); return; }
    const e = id ? S.expenses.find(x => x.id === id) : { id: uid(), createdAt: Date.now() };
    const base = invMonth(v.date);
    let n = 1, firstMonth = base, until = '';
    if (v.kind === 'parcelado') {
      n = Math.max(2, Number(v.n) || 2); const cur = Math.max(1, Math.min(n, Number(v.cur) || 1));
      firstMonth = addMonths(base, -(cur - 1));
    }
    if (v.kind === 'fixo') until = v.until || '';
    Object.assign(e, { desc: v.desc.trim(), amount: round2(amount), date: v.date, cat: v.cat, who: v.who, kind: v.kind, n, firstMonth, until, note: v.note.trim() });
    await save('expenses', e); UI.view = 'financas'; UI.finTab = 'cartao'; UI.cardMonth = base;
    closeModal(); render(); toast('Gasto salvo.');
  },
  async settings(f) {
    const v = formVals(f);
    await setMeta('name', v.name.trim()); await setMeta('defDur', Math.max(10, Math.min(240, Number(v.defDur) || 50)));
    await setMeta('h1', v.h1.trim() || 'Duda'); await setMeta('h2', v.h2.trim() || 'Guilherme');
    await setMeta('closeDay', Math.max(1, Math.min(28, Number(v.closeDay) || 20))); await setMeta('cardDue', Math.max(1, Math.min(28, Number(v.cardDue) || 5)));
    await setMeta('msgConfirm', v.msgConfirm.trim() || MSG_CONFIRM); await setMeta('msgCobranca', v.msgCobranca.trim() || MSG_COBRANCA);
    closeModal(); UI.cardMonth = invMonth(dateKey()); render(); toast('Ajustes salvos.');
  }
};
document.addEventListener('submit', async e => {
  const f = e.target.closest('form[data-form]'); if (!f) return;
  e.preventDefault();
  const h = FORMS[f.dataset.form]; if (!h) return;
  try { await h(f); } catch (err) { console.error(err); toast('Algo deu errado: ' + err.message); }
});
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.id === 'import-file') await importData(el.files[0]);
  if (el.dataset && el.dataset.input === 'stu-inactive') { UI.inactive = el.checked; $('#plist').innerHTML = stuList(); }
  if (el.dataset && el.dataset.input === 'exp-kind') {
    const k = el.value, f = el.closest('form');
    $('#exp-parc').classList.toggle('hide', k !== 'parcelado'); $('#exp-fixo').classList.toggle('hide', k !== 'fixo');
    $('#amt-l').textContent = k === 'parcelado' ? 'Valor da parcela (R$)' : 'Valor (R$)';
  }
});
document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset && el.dataset.input === 'stu-q') { UI.q = el.value; $('#plist').innerHTML = stuList(); }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#modal-root').innerHTML) closeModal(); });
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) return;
  await ensureLessons();
  if (!$('#modal-root').innerHTML) render();
});

// ======================================================================
// Início
// ======================================================================
(async function init() {
  try {
    idb = await openDB();
    await loadAll();
    await ensureLessons();
    UI.cardMonth = invMonth(dateKey());
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch (err) {
    $('#main').innerHTML = `<div class="card"><h2>Não consegui abrir o armazenamento</h2><p class="muted">${esc(err.message)}. Se estiver em aba privada do Safari, abra em uma aba normal.</p></div>`;
    return;
  }
  render();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
