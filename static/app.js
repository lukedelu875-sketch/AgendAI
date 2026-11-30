'use strict';

const $ = (s) => document.querySelector(s);
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = (s) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const fmtLong = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtShort = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' });
const fmtMonth = new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric' });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const now = new Date();
const state = {
  confirmed: [], pending: [], status: null, view: 'cal',
  cursor: new Date(now.getFullYear(), now.getMonth(), 1),
  selected: ymd(now), editing: null,
  prefs: { holidays: true, observances: true, school: 'er', patron: '' },
  hol: {}, holMap: new Map(),
};

// Crea elementi DOM senza mai usare innerHTML: titoli e riassunti arrivano da mail e PDF.
function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  kids.flat().forEach((c) => c != null && n.append(c));
  return n;
}

async function api(path, { method = 'GET', body } = {}) {
  const init = { method, credentials: 'same-origin', headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (body) { init.body = JSON.stringify(body); init.headers['Content-Type'] = 'application/json'; }
  const res = await fetch(path, init);
  if (res.status === 401) { location.href = '/login'; throw new Error('Sessione scaduta.'); }
  if (!res.ok) {
    let msg = 'Qualcosa è andato storto. Riprova.';
    try { const j = await res.json(); msg = typeof j.detail === 'string' ? j.detail : 'Controlla i campi inseriti.'; } catch (_) {}
    throw new Error(msg);
  }
  return res.status === 204 ? null : res.json();
}

let toastTimer;
// Una finestra di dialogo aperta rende inerte tutto ciò che sta fuori: se ce n'è una, il messaggio
// (e il suo «Annulla») va dentro la finestra, altrimenti non sarebbe cliccabile.
function hideToast() { $('#toast').classList.remove('show', 'has-action'); }
function toast(msg, undo) {
  const t = $('#toast');
  const host = document.querySelector('dialog[open]') || document.body;
  if (t.parentElement !== host) host.append(t);
  t.replaceChildren(el('span', { text: msg }));
  if (undo) {
    t.append(el('button', { class: 'toast-btn', type: 'button', text: 'Annulla', onclick: async () => {
      hideToast();
      try { await undo(); } catch (e) { toast(e.message); }
    } }));
  }
  t.classList.toggle('has-action', !!undo);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, undo ? 9000 : 3500);
}
// quando la finestra che ospita il messaggio si chiude, il messaggio torna nella pagina
document.addEventListener('close', (e) => {
  const t = $('#toast');
  if (e.target.tagName === 'DIALOG' && t && t.parentElement === e.target) document.body.append(t);
}, true);

// ---------- logica dei dati ----------
const lastDay = (ev) => (ev.end_at || ev.start_at).slice(0, 10);
const occursOn = (ev, day) => ev.start_at.slice(0, 10) <= day && day <= lastDay(ev);
const isMulti = (ev) => !!ev.end_at && lastDay(ev) > ev.start_at.slice(0, 10);
const spanDays = (ev) => Math.round((parseYmd(lastDay(ev)) - parseYmd(ev.start_at)) / 86400000) + 1;
const byTime = (a, b) => (b.all_day - a.all_day) || a.start_at.localeCompare(b.start_at);

function whenLabel(ev, day) {
  if (ev.all_day) return 'Tutto il giorno';
  const s = ev.start_at, e = ev.end_at;
  if (day === s.slice(0, 10)) return e && e.slice(0, 10) === day ? `${s.slice(11, 16)}–${e.slice(11, 16)}` : s.slice(11, 16);
  if (e && day === e.slice(0, 10)) return `fino alle ${e.slice(11, 16)}`;
  return 'Tutto il giorno';
}

// ---------- festività e ricorrenze ----------
function rebuildHol() {
  const map = new Map();
  for (const items of Object.values(state.hol)) {
    for (const it of items) {
      const end = it.end || it.date;
      for (let d = parseYmd(it.date); ymd(d) <= end; d.setDate(d.getDate() + 1)) {
        const k = ymd(d);
        if (!map.has(k)) map.set(k, []);
        const arr = map.get(k);
        if (!arr.some((x) => x.name === it.name)) arr.push(it);
      }
    }
  }
  state.holMap = map;
}
const dayInfo = (key) => state.holMap.get(key) || [];
const holLoading = new Set();
function ensureYears(years) {
  for (const y of years) {
    if (state.hol[y] || holLoading.has(y)) continue;
    holLoading.add(y);
    api(`/api/holidays?year=${y}`)
      .then((r) => { state.hol[y] = r.items; rebuildHol(); renderAll(); })
      .catch(() => {})
      .finally(() => holLoading.delete(y));
  }
}
async function getYear(y) {
  if (!state.hol[y]) { state.hol[y] = (await api(`/api/holidays?year=${y}`)).items; rebuildHol(); }
  return state.hol[y];
}
function reloadHolidays() { state.hol = {}; rebuildHol(); renderAll(); }
const KIND_LABEL = { holiday: 'Festa', obs: 'Ricorrenza', school: 'Scuola' };

function untilLabel(days) {
  if (days === 0) return 'oggi';
  if (days === 1) return 'domani';
  if (days === -1) return 'ieri';
  return days > 0 ? `fra ${days} giorni` : 'passata';
}
const daysFromToday = (key) => Math.round((parseYmd(key) - parseYmd(ymd(new Date()))) / 86400000);

// ---------- disegno ----------
function sourceLabel(ev) {
  if (ev.source === 'mail') return `Mail: ${ev.source_ref}`;
  if (ev.source === 'pdf') return `PDF: ${ev.source_ref}`;
  if (ev.source === 'image') return `Immagine: ${ev.source_ref}`;
  return null;
}

function eventCard(ev, day, review = false) {
  const pickable = review && isMulti(ev) && spanDays(ev) <= 93;
  const minConf = state.status ? state.status.min_confidence : 0.7;
  const src = sourceLabel(ev);
  const when = el('div', { class: 'when' });
  if (review) when.append(el('div', { text: fmtShort.format(parseYmd(ev.start_at)) }));
  when.append(el('div', { text: whenLabel(ev, day) }));

  const body = el('div', {},
    el('h4', { text: ev.title }),
    ev.location ? el('p', { text: ev.location }) : null,
    ev.summary ? el('p', { class: 'sum', text: ev.summary }) : null,
    src ? el('p', { text: src }) : null,
    pickable ? el('p', { text: `Periodo di ${plural(spanDays(ev), 'giorno', 'giorni')}, fino al ${fmtShort.format(parseYmd(lastDay(ev)))}: scegli i giorni che ti servono.` }) : null,
    review && ev.confidence < minConf ? el('p', { class: 'warn', text: 'Poco sicuro: controlla la data' }) : null,
    review ? el('div', { class: 'review' },
      el('button', { class: 'btn primary', type: 'button', text: 'Conferma', onclick: () => confirmEvent(ev) }),
      pickable ? el('button', { class: 'btn', type: 'button', text: 'Scegli i giorni', onclick: () => openDays(ev) }) : null,
      el('button', { class: 'btn', type: 'button', text: 'Modifica', onclick: () => openDialog(ev) }),
      el('button', { class: 'btn danger', type: 'button', text: 'Scarta', onclick: () => discardEvent(ev) }),
    ) : null,
  );
  const card = el('article', { class: `ev ${ev.source}${ev.done ? ' is-done' : ''}${review ? '' : ' has-done'}` }, when, body);
  if (!review) {
    card.setAttribute('tabindex', '0');
    card.setAttribute('role', 'button');
    card.setAttribute('aria-label', `Modifica ${ev.title}`);
    card.addEventListener('click', () => openDialog(ev));
    card.addEventListener('keydown', (e) => {
      if (e.target === card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openDialog(ev); }
    });
    card.append(el('button', {
      class: 'done', type: 'button', 'aria-pressed': String(!!ev.done),
      'aria-label': ev.done ? `Segna “${ev.title}” come da fare` : `Segna “${ev.title}” come fatto`,
      onclick: (e) => { e.stopPropagation(); toggleDone(ev); },
    }));
  }
  return card;
}

function renderHeader() {
  $('#todayLabel').textContent = fmtLong.format(new Date());
  const s = state.status, line = $('#statusLine');
  line.classList.remove('err');
  if (!s) { line.textContent = ''; return; }
  if (!s.mail_enabled) line.textContent = 'Posta non collegata: puoi inserire gli impegni a mano.';
  else if (s.last_error) { line.textContent = `Controllo posta non riuscito: ${s.last_error}`; line.classList.add('err'); }
  else if (s.last_check) line.textContent = `Posta controllata alle ${s.last_check.slice(11, 16)}. ${s.last_result}.`;
  else line.textContent = 'Primo controllo della posta in arrivo.';
  renderTodayLine();
  const badge = $('#badge');
  badge.hidden = state.pending.length === 0;
  badge.textContent = state.pending.length;
}

function renderTodayLine() {
  const today = ymd(new Date()), line = $('#todayLine');
  const parts = [];
  const hol = dayInfo(today).filter((i) => i.kind === 'holiday');
  if (hol.length) parts.push(`Oggi è festa: ${hol[0].name}.`);
  const evs = state.confirmed.filter((ev) => occursOn(ev, today) && !ev.done).sort(byTime);
  const nowT = `${pad(new Date().getHours())}:${pad(new Date().getMinutes())}`;
  if (evs.length) {
    const next = evs.find((ev) => !ev.all_day && ev.start_at.slice(0, 10) === today && ev.start_at.slice(11, 16) >= nowT);
    const timed = evs.filter((ev) => !ev.all_day && ev.start_at.slice(0, 10) === today);
    let txt = `Oggi ${plural(evs.length, 'impegno', 'impegni')}`;
    if (next) txt += `: il prossimo alle ${next.start_at.slice(11, 16)}, ${next.title}.`;
    else if (timed.length && timed.length === evs.length) txt += ': per oggi hai finito.';
    else if (evs.length === 1) txt = `Oggi: ${evs[0].title}.`;
    else txt += '.';
    parts.push(txt);
  } else if (!hol.length) {
    const upcoming = state.confirmed.filter((ev) => ev.start_at.slice(0, 10) > today && !ev.done)
      .sort((a, b) => a.start_at.localeCompare(b.start_at))[0];
    parts.push(upcoming
      ? `Oggi sei libero. Prossimo impegno: ${fmtShort.format(parseYmd(upcoming.start_at))}, ${upcoming.title}.`
      : 'Oggi sei libero.');
  }
  line.textContent = parts.join(' ');
}

function renderMonth() {
  const y = state.cursor.getFullYear(), m = state.cursor.getMonth();
  $('#monthTitle').textContent = fmtMonth.format(state.cursor);
  const offset = (new Date(y, m, 1).getDay() + 6) % 7;      // la settimana parte da lunedì
  const weeks = Math.ceil((offset + new Date(y, m + 1, 0).getDate()) / 7);
  const today = ymd(new Date());
  ensureYears([...new Set([new Date(y, m, 1 - offset).getFullYear(), new Date(y, m, weeks * 7 - offset).getFullYear(), y])]);
  const grid = $('#grid'); grid.replaceChildren();
  for (let i = 0; i < weeks * 7; i++) {
    const d = new Date(y, m, 1 - offset + i), key = ymd(d);
    const evs = state.confirmed.filter((ev) => occursOn(ev, key));
    const info = dayInfo(key);
    const isHol = info.some((x) => x.kind === 'holiday');
    const isObs = !isHol && info.some((x) => x.kind === 'obs');
    const isSchool = info.some((x) => x.kind === 'school');
    const cls = ['day', d.getMonth() !== m ? 'out' : '', key === today ? 'today' : '', key === state.selected ? 'sel' : '',
      isHol ? 'hol' : '', isObs ? 'obs' : '', isSchool ? 'school' : ''];
    const names = info.length ? `, ${info.map((x) => x.name).join(', ')}` : '';
    grid.append(el('button', {
      class: cls.filter(Boolean).join(' '), type: 'button',
      'aria-label': `${fmtLong.format(d)}${names}, ${plural(evs.length, 'impegno', 'impegni')}`,
      'aria-pressed': String(key === state.selected),
      onclick: () => {
        state.selected = key;
        if (d.getMonth() !== m) state.cursor = new Date(d.getFullYear(), d.getMonth(), 1);
        renderMonth();
      },
    }, el('span', { class: 'n', text: d.getDate() }),
       el('span', { class: 'dots' }, evs.slice(0, 3).map((ev) => el('span', { class: `dot ${ev.source}` })))));
  }
  const list = $('#dayList'); list.replaceChildren();
  const dayEvents = state.confirmed.filter((ev) => occursOn(ev, state.selected)).sort(byTime);
  list.append(el('h3', { class: 'daytitle', text: fmtLong.format(parseYmd(state.selected)) }));
  const infos = dayInfo(state.selected);
  if (infos.length) {
    list.append(el('div', { class: 'tags' }, infos.map((it) => el('p', { class: `tag ${it.kind}` },
      el('b', { text: `${KIND_LABEL[it.kind]}: ` }), it.name,
      it.end ? el('small', { text: `dal ${fmtShort.format(parseYmd(it.date))} al ${fmtShort.format(parseYmd(it.end))}` }) : null,
      it.note ? el('small', { text: it.note }) : null))));
  }
  if (!dayEvents.length) list.append(el('p', { class: 'empty', text: 'Nessun impegno questo giorno. Tocca + per aggiungerne uno.' }));
  const todayBtn = $('#btnToday');
  todayBtn.classList.toggle('away', state.selected !== today || state.cursor.getMonth() !== new Date().getMonth() || state.cursor.getFullYear() !== new Date().getFullYear());
  dayEvents.forEach((ev) => list.append(eventCard(ev, state.selected)));
}

function renderNext() {
  const list = $('#nextList'); list.replaceChildren();
  const today = ymd(new Date()), limit = new Date(); limit.setDate(limit.getDate() + 90);
  ensureYears([new Date().getFullYear(), limit.getFullYear()]);
  const groups = new Map(), special = new Map();
  state.confirmed
    .filter((ev) => lastDay(ev) >= today && ev.start_at.slice(0, 10) <= ymd(limit))
    .sort((a, b) => a.start_at.localeCompare(b.start_at) || byTime(a, b))
    .forEach((ev) => {
      const day = ev.start_at.slice(0, 10) < today ? today : ev.start_at.slice(0, 10);
      if (!groups.has(day)) groups.set(day, []);
      groups.get(day).push(ev);
    });
  // giorni festivi e inizio delle vacanze scolastiche nei prossimi 90 giorni
  for (let d = parseYmd(today); d <= limit; d.setDate(d.getDate() + 1)) {
    const key = ymd(d);
    const its = dayInfo(key).filter((it) => it.kind === 'holiday' || (it.kind === 'school' && it.date === key));
    if (its.length) special.set(key, its);
  }
  const days = [...new Set([...groups.keys(), ...special.keys()])].sort();
  if (!days.length) { list.append(el('p', { class: 'empty', text: 'Niente in programma nei prossimi 90 giorni.' })); return; }
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
  for (const day of days) {
    const title = day === today ? 'Oggi' : day === ymd(tomorrow) ? 'Domani' : fmtLong.format(parseYmd(day));
    list.append(el('h3', { class: 'daytitle', text: title }));
    (special.get(day) || []).forEach((it) => list.append(el('p', { class: `tag ${it.kind}` },
      el('b', { text: `${KIND_LABEL[it.kind]}: ` }), it.name, it.note ? el('small', { text: it.note }) : null)));
    (groups.get(day) || []).sort(byTime).forEach((ev) => list.append(eventCard(ev, day)));
  }
}

function renderPending() {
  const list = $('#pendingList'); list.replaceChildren();
  if (!state.pending.length) {
    list.append(el('p', { class: 'empty', text: 'Tutto controllato. Qui arrivano gli impegni di cui l’AI non è sicura e quelli trovati nei PDF e negli screenshot che analizzi.' }));
    return;
  }
  if (state.pending.length > 1) {
    list.append(el('div', { class: 'bulk' },
      el('button', { class: 'btn small primary', type: 'button', text: 'Conferma i sicuri', onclick: () => bulkPending('confirm', true) }),
      el('button', { class: 'btn small', type: 'button', text: 'Conferma tutti', onclick: () => bulkPending('confirm', false) }),
      el('button', { class: 'btn small danger', type: 'button', text: 'Scarta tutti', onclick: () => bulkPending('discard', false) })));
  }
  state.pending.forEach((ev) => list.append(eventCard(ev, ev.start_at.slice(0, 10), true)));
}

const renderAll = () => { renderHeader(); renderMonth(); renderNext(); renderPending(); };

function showView(name) {
  state.view = name;
  for (const v of ['cal', 'next', 'pending']) $(`#view-${v}`).hidden = v !== name;
  document.querySelectorAll('.tabs button').forEach((b) =>
    b.dataset.view === name ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
}

async function load() {
  const [confirmed, pending, status] = await Promise.all([
    api('/api/events?status=confirmed'), api('/api/events?status=pending'), api('/api/status'),
  ]);
  Object.assign(state, { confirmed, pending, status });
  renderAll();
}

// ---------- azioni ----------
async function confirmEvent(ev) {
  try { await api(`/api/events/${ev.id}`, { method: 'PATCH', body: { status: 'confirmed' } }); await load(); toast('Impegno confermato.'); }
  catch (e) { toast(e.message); }
}
async function discardEvent(ev) {
  try {
    const r = await api(`/api/events/${ev.id}`, { method: 'DELETE' });
    await load();
    toast('Impegno scartato.', () => restoreEvents(r.removed));
  } catch (e) { toast(e.message); }
}

async function restoreEvents(list) {
  await api('/api/import', { method: 'POST', body: { events: list } });
  await load();
  toast(list.length > 1 ? `Ripristinati ${list.length} impegni.` : 'Ripristinato.');
}

async function toggleDone(ev) {
  try { await api(`/api/events/${ev.id}`, { method: 'PATCH', body: { done: !ev.done } }); await load(); }
  catch (e) { toast(e.message); }
}

async function bulkPending(action, onlySure) {
  const minConf = state.status ? state.status.min_confidence : 0.7;
  const sure = (ev) => ev.confidence >= minConf && !isMulti(ev);
  const n = onlySure ? state.pending.filter(sure).length : state.pending.length;
  if (!n) { toast('Nessun impegno abbastanza sicuro: controllali uno per uno.'); return; }
  if (action === 'discard' && !confirm(`Scartare ${plural(n, 'impegno', 'impegni')} da confermare?`)) return;
  if (action === 'confirm' && !onlySure && state.pending.some(isMulti)
      && !confirm('Alcuni sono periodi di più giorni e resteranno interi. Se ti servono solo alcuni giorni, usa “Scegli i giorni”. Confermo comunque?')) return;
  try {
    const r = await api('/api/events/bulk', { method: 'POST', body: { action, only_sure: onlySure } });
    await load();
    const undo = action === 'discard' ? () => restoreEvents(r.events) : async () => {
      for (const ev of r.events) await api(`/api/events/${ev.id}`, { method: 'PATCH', body: { status: 'pending' } });
      await load();
    };
    toast(action === 'confirm' ? `Confermati ${plural(r.count, 'impegno', 'impegni')}.` : `Scartati ${plural(r.count, 'impegno', 'impegni')}.`, undo);
  } catch (e) { toast(e.message); }
}

const dlg = $('#dlg');
const PDF_HINT = 'Gli impegni trovati arrivano in “Da confermare” per un controllo. Su computer puoi incollare uno screenshot con Ctrl+V.';
const QUICK_HINT = 'Scrivi come parli: “verifica di inglese 12 gennaio”, “cena domani alle 20 in via Roma 3”, “ogni lunedì palestra alle 18”.';

// ev: impegno da modificare · prefill: dati di partenza per un impegno nuovo (es. «Duplica»)
function openDialog(ev = null, prefill = null) {
  state.editing = ev;
  const src = ev || prefill;
  $('#dlgTitle').textContent = ev ? 'Modifica impegno' : prefill ? 'Duplica impegno' : 'Nuovo impegno';
  $('#btnSave').textContent = !ev ? 'Salva impegno' : ev.status === 'pending' ? 'Salva e conferma' : 'Salva modifiche';
  $('#btnDelete').hidden = !ev;
  $('#moreActions').hidden = !ev;
  $('#pdfBox').hidden = !!ev;
  $('#quickBox').hidden = !!ev;
  $('#repeatBox').hidden = !!ev;
  $('#formMsg').textContent = '';
  $('#f-quick').value = ''; $('#quickMsg').textContent = QUICK_HINT;
  $('#f-repeat').value = ''; $('#f-repeat-until').value = ''; $('#f-repeat-count').value = ''; syncRepeat();
  $('#f-title').value = src ? src.title : '';
  $('#f-date').value = src ? src.start_at.slice(0, 10) : state.selected;
  $('#f-time').value = src && !src.all_day ? src.start_at.slice(11, 16) : '';
  const endDay = src && src.end_at ? src.end_at.slice(0, 10) : '';
  $('#f-end-date').value = src && endDay !== src.start_at.slice(0, 10) ? endDay : '';
  $('#f-end-time').value = src && !src.all_day && src.end_at ? src.end_at.slice(11, 16) : '';
  $('#f-location').value = src ? src.location : '';
  $('#f-summary').value = src ? src.summary : '';
  $('#f-pdf').value = '';
  $('#pdfMsg').textContent = PDF_HINT;
  updateConflicts();
  dlg.showModal();
  (ev ? $('#f-title') : $('#f-quick')).focus();
}

function syncRepeat() { $('#repeatExtra').hidden = !$('#f-repeat').value; }
$('#f-repeat').addEventListener('change', syncRepeat);

// avviso (non bloccante) se l'orario si sovrappone a un altro impegno dello stesso giorno
function updateConflicts() {
  const msg = $('#conflictMsg'); msg.textContent = '';
  const date = $('#f-date').value, time = $('#f-time').value, endDate = $('#f-end-date').value;
  if (!date || !time || (endDate && endDate !== date)) return;
  const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const a0 = mins(time), endT = $('#f-end-time').value;
  const a1 = endT ? mins(endT) : a0 + 60;
  if (a1 <= a0) return;
  const hit = state.confirmed.find((ev) => {
    if ((state.editing && ev.id === state.editing.id) || ev.all_day || ev.done || isMulti(ev)) return false;
    if (ev.start_at.slice(0, 10) !== date) return false;
    const b0 = mins(ev.start_at.slice(11, 16)), b1 = ev.end_at ? mins(ev.end_at.slice(11, 16)) : b0 + 60;
    return a0 < b1 && b0 < a1;
  });
  if (hit) msg.textContent = `Si sovrappone a “${hit.title}” (${whenLabel(hit, date)}).`;
}
['#f-date', '#f-time', '#f-end-date', '#f-end-time'].forEach((sel) => {
  $(sel).addEventListener('input', updateConflicts); $(sel).addEventListener('change', updateConflicts);
});

// ---- scrittura rapida
function describeParsed(r) {
  const bits = [r.title];
  if (r.start_at) {
    bits.push(fmtLong.format(parseYmd(r.start_at)));
    if (!r.all_day) bits.push(`alle ${r.start_at.slice(11, 16)}${r.end_at && r.end_at.length > 10 ? `–${r.end_at.slice(11, 16)}` : ''}`);
  }
  if (r.location) bits.push(r.location);
  const rep = { daily: 'ogni giorno', weekdays: 'nei giorni feriali', weekly: 'ogni settimana', biweekly: 'ogni 2 settimane', monthly: 'ogni mese', yearly: 'ogni anno' }[r.repeat];
  if (rep) bits.push(rep);
  return bits.join(' · ');
}

function applyQuick(r) {
  $('#f-title').value = r.title;
  if (r.start_at) {
    $('#f-date').value = r.start_at.slice(0, 10);
    $('#f-time').value = r.all_day ? '' : r.start_at.slice(11, 16);
    const endDay = r.end_at ? r.end_at.slice(0, 10) : '';
    $('#f-end-date').value = endDay && endDay !== r.start_at.slice(0, 10) ? endDay : '';
    $('#f-end-time').value = r.end_at && !r.all_day ? r.end_at.slice(11, 16) : '';
  }
  if (r.location) $('#f-location').value = r.location;
  if (r.repeat) { $('#f-repeat').value = r.repeat; syncRepeat(); }
  updateConflicts();
}

async function quickRun(addNow) {
  const text = $('#f-quick').value.trim(), msg = $('#quickMsg');
  if (!text) { msg.textContent = 'Scrivi prima qualcosa, per esempio “dentista giovedì alle 15:30”.'; return; }
  const btns = [$('#btnQuickFill'), $('#btnQuickAdd')];
  btns.forEach((b) => { b.disabled = true; });
  try {
    const r = await api('/api/quick', { method: 'POST', body: { text } });
    applyQuick(r);
    if (!r.found.date) { msg.textContent = 'Non ho trovato la data: ho compilato il resto, scegli tu il giorno.'; return; }
    if (!addNow) { msg.textContent = `Capito: ${describeParsed(r)}. Controlla e salva.`; return; }
    const res = await api('/api/events', { method: 'POST', body: {
      title: r.title, start_at: r.start_at, end_at: r.end_at, all_day: r.all_day, location: r.location, repeat: r.repeat,
    } });
    state.selected = r.start_at.slice(0, 10);
    state.cursor = new Date(parseYmd(r.start_at).getFullYear(), parseYmd(r.start_at).getMonth(), 1);
    dlg.close(); await load();
    toast(res.created > 1 ? `Aggiunti ${res.created} impegni: ${describeParsed(r)}.` : `Aggiunto: ${describeParsed(r)}.`);
  } catch (e) { msg.textContent = e.message; }
  finally { btns.forEach((b) => { b.disabled = false; }); }
}
$('#btnQuickFill').addEventListener('click', () => quickRun(false));
$('#btnQuickAdd').addEventListener('click', () => quickRun(true));
$('#f-quick').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); quickRun(e.shiftKey ? false : true); } });

$('#form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const date = $('#f-date').value, time = $('#f-time').value;
  const endDate = $('#f-end-date').value, endTime = $('#f-end-time').value;
  const allDay = !time;
  let end = '';
  if (allDay) end = endDate;
  else if (endDate || endTime) end = `${endDate || date}T${endTime || time}`;
  const body = {
    title: $('#f-title').value, start_at: allDay ? date : `${date}T${time}`, end_at: end,
    all_day: allDay, location: $('#f-location').value, summary: $('#f-summary').value,
  };
  try {
    let created = 1;
    if (state.editing) {
      if (state.editing.status === 'pending') body.status = 'confirmed';
      await api(`/api/events/${state.editing.id}`, { method: 'PATCH', body });
    } else {
      body.repeat = $('#f-repeat').value;
      if (body.repeat) {
        body.repeat_until = $('#f-repeat-until').value;
        body.repeat_count = Number($('#f-repeat-count').value) || 0;
        if (body.repeat_until && body.repeat_until < date) throw new Error('La data di fine della serie è prima dell’inizio.');
      }
      created = (await api('/api/events', { method: 'POST', body })).created;
    }
    state.selected = date;
    state.cursor = new Date(parseYmd(date).getFullYear(), parseYmd(date).getMonth(), 1);
    dlg.close(); await load();
    toast(created > 1 ? `Aggiunti ${created} impegni (la serie).` : 'Impegno salvato.');
  } catch (err) { $('#formMsg').textContent = err.message; }
});

$('#btnCancel').addEventListener('click', () => dlg.close());

function askScope() {
  return new Promise((resolve) => {
    const d = $('#dlgDel'); let result = null;
    d.querySelectorAll('[data-scope]').forEach((b) => { b.onclick = () => { result = b.dataset.scope || null; d.close(); }; });
    d.onclose = () => resolve(result);
    d.showModal();
  });
}

$('#btnDelete').addEventListener('click', async () => {
  const ev = state.editing;
  if (!ev) return;
  try {
    let scope = 'one';
    if (ev.series) { scope = await askScope(); if (!scope) return; }
    else if (!confirm('Eliminare questo impegno?')) return;
    const r = await api(`/api/events/${ev.id}?scope=${scope}`, { method: 'DELETE' });
    dlg.close(); await load();
    toast(r.removed.length > 1 ? `Eliminati ${r.removed.length} impegni.` : 'Impegno eliminato.', () => restoreEvents(r.removed));
  } catch (e) { $('#formMsg').textContent = e.message; }
});

$('#btnDup').addEventListener('click', () => {
  const ev = state.editing;
  if (!ev) return;
  dlg.close();
  openDialog(null, { ...ev, title: ev.title });
});
$('#btnIcs').addEventListener('click', () => { if (state.editing) location.href = `/api/events/${state.editing.id}/ics`; });

// ---- OCR nel browser (Tesseract.js): lo screenshot si legge sul telefono/computer, senza caricarlo
// e senza spendere token. Il lettore (circa 15 MB) si scarica la prima volta e poi resta in cache.
let ocrWorkerPromise = null;
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src; el.onload = resolve; el.onerror = () => reject(new Error('script non raggiungibile'));
    document.head.appendChild(el);
  });
}
async function getOcrWorker(onStatus) {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      if (!window.Tesseract) {
        onStatus('Scarico il lettore di testo (solo la prima volta)…');
        await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js');
      }
      return window.Tesseract.createWorker('ita', 1, {
        logger: (m) => { if (m.status === 'recognizing text') onStatus(`Leggo il testo… ${Math.round(m.progress * 100)}%`); },
      });
    })().catch((e) => { ocrWorkerPromise = null; throw e; });
  }
  return ocrWorkerPromise;
}
async function ocrInBrowser(file, onStatus) {
  const worker = await getOcrWorker(onStatus);
  const { data } = await worker.recognize(file);
  return (data.text || '').trim();
}

// mode: 'auto' = Gemini (con poco testo) e, se non va, AI di riserva / regole · 'local' = niente AI
async function analyzeFiles(mode) {
  const files = [...$('#f-pdf').files], msg = $('#pdfMsg');
  const btns = [$('#btnPdf'), $('#btnOcr')];
  if (!files.length) { msg.textContent = 'Scegli prima un PDF o uno screenshot.'; return; }
  btns.forEach((b) => { b.disabled = true; });
  try {
    // 1) gli screenshot si leggono nel browser; i PDF e le immagini illeggibili vanno al server
    const texts = [], upload = [];
    for (const f of files) {
      const isImage = f.type.startsWith('image/') && !/heic|heif/i.test(f.type + f.name);
      if (!isImage) { upload.push(f); continue; }
      try {
        msg.textContent = `Leggo ${f.name}…`;
        const t = await ocrInBrowser(f, (m) => { msg.textContent = m; });
        if (t.length >= 15) texts.push(`[${f.name}]\n${t}`); else upload.push(f);
      } catch (e) { upload.push(f); }  // lettore non scaricabile o immagine strana: ci pensa il server
    }
    const totals = { found: 0, added: 0, notes: [] };
    const add = (r) => { totals.found += r.found; totals.added += r.added; if (r.note && r.engine !== 'gemini') totals.notes.push(r.note); };
    if (texts.length) {
      msg.textContent = mode === 'local' ? 'Cerco date e orari…' : 'Cerco gli impegni nel testo…';
      add(await api('/api/text', { method: 'POST', body: { text: texts.join('\n\n'), name: files.map((f) => f.name).join(', '), mode } }));
    }
    if (upload.length) {
      msg.textContent = mode === 'local' ? 'Leggo i file con l’OCR del computer…' : 'Gemini sta leggendo i file…';
      const fd = new FormData(); upload.forEach((f) => fd.append('files', f)); fd.append('mode', mode);
      add(await api('/api/file', { method: 'POST', body: fd }));
    }
    dlg.close(); await load();
    const how = totals.notes.length ? ` ${[...new Set(totals.notes)].join(' ')}` : '';
    if (totals.added) { toast(`Trovati ${plural(totals.added, 'impegno', 'impegni')}. Controlla e conferma.${how}`); showView('pending'); }
    else toast((totals.found ? 'Gli impegni trovati sono già in agenda.' : 'Nessun impegno trovato nei file.') + how);
  } catch (e) {
    msg.textContent = e.message;
    if (mode === 'auto') msg.textContent += ' Puoi provare “Solo OCR (senza AI)”.';
  } finally { btns.forEach((b) => { b.disabled = false; }); }
}
$('#btnPdf').addEventListener('click', () => analyzeFiles('auto'));
$('#btnOcr').addEventListener('click', () => analyzeFiles('local'));

// su computer: incolla uno screenshot con Ctrl+V mentre la finestra è aperta
dlg.addEventListener('paste', (e) => {
  const imgs = [...((e.clipboardData && e.clipboardData.files) || [])].filter((f) => f.type.startsWith('image/'));
  if (!imgs.length || state.editing) return;
  e.preventDefault();
  const dt = new DataTransfer(); imgs.forEach((f) => dt.items.add(f));
  $('#f-pdf').files = dt.files;
  $('#pdfMsg').textContent = `Screenshot incollato (${plural(imgs.length, 'immagine', 'immagini')}). Premi “Analizza con AI” o “Solo OCR”.`;
});

// ---------- scelta dei giorni di un periodo ----------
const dlgD = $('#dlgDays');
const fmtMonthShort = new Intl.DateTimeFormat('it-IT', { month: 'short' });
const daysState = { ev: null, first: '', last: '', picked: new Set() };

function rangeKeys() {
  const keys = [];
  for (let d = parseYmd(daysState.first); ymd(d) <= daysState.last; d.setDate(d.getDate() + 1)) keys.push(ymd(d));
  return keys;
}

function updateDaysUi() {
  const n = daysState.picked.size;
  $('#daysCount').textContent = n ? plural(n, 'giorno scelto', 'giorni scelti') + '.' : 'Nessun giorno scelto.';
  $('#btnDaysSave').disabled = n === 0;
}

function renderDays(focusKey) {
  const { first, last, picked } = daysState;
  const start = parseYmd(first), end = parseYmd(last);
  const gridStart = new Date(start.getFullYear(), start.getMonth(), start.getDate() - ((start.getDay() + 6) % 7));
  const gridEnd = new Date(end.getFullYear(), end.getMonth(), end.getDate() + (6 - ((end.getDay() + 6) % 7)));
  const grid = $('#daysGrid'); grid.replaceChildren();
  for (let d = new Date(gridStart); d <= gridEnd; d.setDate(d.getDate() + 1)) {
    const day = new Date(d), key = ymd(day);
    if (key < first || key > last) { grid.append(el('span', { class: 'day' })); continue; }   // fuori dal periodo
    const monthLabel = key === first || day.getDate() === 1 ? fmtMonthShort.format(day) : '';
    grid.append(el('button', {
      class: `day avail${picked.has(key) ? ' pick' : ''}`, type: 'button', 'data-key': key,
      'aria-pressed': String(picked.has(key)), 'aria-label': fmtLong.format(day),
      onclick: () => { picked.has(key) ? picked.delete(key) : picked.add(key); renderDays(key); },
    }, el('span', { class: 'n', text: day.getDate() }), el('span', { class: 'mo', text: monthLabel })));
  }
  if (focusKey) { const b = grid.querySelector(`[data-key="${focusKey}"]`); if (b) b.focus(); }
  updateDaysUi();
}

function openDays(ev) {
  Object.assign(daysState, { ev, first: ev.start_at.slice(0, 10), last: lastDay(ev), picked: new Set() });
  $('#daysInfo').textContent = `${ev.title}, dal ${fmtShort.format(parseYmd(daysState.first))} al ${fmtShort.format(parseYmd(daysState.last))}. Tocca i giorni che ti servono: ognuno diventa un impegno.`;
  $('#daysMsg').textContent = '';
  renderDays();
  dlgD.showModal();
}

$('#btnDaysAll').addEventListener('click', () => { rangeKeys().forEach((k) => daysState.picked.add(k)); renderDays(); });
$('#btnDaysNone').addEventListener('click', () => { daysState.picked.clear(); renderDays(); });
$('#btnDaysCancel').addEventListener('click', () => dlgD.close());
$('#daysForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const dates = [...daysState.picked].sort();
  if (!dates.length) return;
  $('#btnDaysSave').disabled = true;
  try {
    const r = await api(`/api/events/${daysState.ev.id}/split`, { method: 'POST', body: { dates } });
    dlgD.close(); await load();
    toast(r.created ? `Aggiunti ${plural(r.created, 'giorno', 'giorni')} al calendario.` : 'Quei giorni erano già in agenda.');
  } catch (err) { $('#daysMsg').textContent = err.message; updateDaysUi(); }
});

$('#btnCheck').addEventListener('click', async () => {
  const btn = $('#btnCheck'); btn.disabled = true; btn.textContent = 'Controllo…';
  try {
    const r = await api('/api/mail/check', { method: 'POST' });
    if (r.running) toast('Un controllo è già in corso: aspetto che finisca.');
    // il controllo gira sul server: chiedo lo stato ogni 2 secondi (massimo 5 minuti)
    for (let i = 0; i < 150; i++) {
      await new Promise((ok) => setTimeout(ok, 2000));
      const st = await api('/api/status');
      if (!st.checking) {
        await load();
        if (st.last_error) toast(`Controllo non riuscito: ${st.last_error}`);
        else if (!st.mail_enabled) toast('Nessun account di posta: aggiungilo da Impostazioni.');
        else toast(`Posta controllata. ${st.last_result}.`);
        return;
      }
    }
    toast('Il controllo sta richiedendo più del solito: continua in background.');
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; btn.textContent = 'Controlla posta'; }
});

const shiftMonth = (n) => { state.cursor = new Date(state.cursor.getFullYear(), state.cursor.getMonth() + n, 1); renderMonth(); };
$('#prev').addEventListener('click', () => shiftMonth(-1));
$('#next').addEventListener('click', () => shiftMonth(1));

// ---------- strumenti: oggi, vai a una data, ricerca, festività ----------
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function jumpTo(day) {
  const d = parseYmd(day);
  state.selected = day;
  state.cursor = new Date(d.getFullYear(), d.getMonth(), 1);
  showView('cal'); renderMonth();
  window.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' });
}
const goToday = () => jumpTo(ymd(new Date()));
$('#btnToday').addEventListener('click', goToday);

const jumpInput = $('#jumpDate');
$('#btnJump').addEventListener('click', () => {
  jumpInput.value = state.selected;
  if (jumpInput.showPicker) { try { jumpInput.showPicker(); return; } catch (_) {} }
  jumpInput.focus(); jumpInput.click();
});
jumpInput.addEventListener('change', () => { if (jumpInput.value) jumpTo(jumpInput.value); });

// scorri il calendario a destra o a sinistra per cambiare mese
let touchStart = null;
$('#grid').addEventListener('touchstart', (e) => { const t = e.touches[0]; touchStart = { x: t.clientX, y: t.clientY }; }, { passive: true });
$('#grid').addEventListener('touchend', (e) => {
  if (!touchStart) return;
  const t = e.changedTouches[0], dx = t.clientX - touchStart.x, dy = t.clientY - touchStart.y;
  touchStart = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.8) shiftMonth(dx < 0 ? 1 : -1);
}, { passive: true });

// scorciatoie da tastiera (solo se non stai scrivendo e non c'è una finestra aperta)
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable) return;
  const k = e.key.toLowerCase();
  if (k === 't') { goToday(); }
  else if (e.key === 'ArrowLeft' && state.view === 'cal') shiftMonth(-1);
  else if (e.key === 'ArrowRight' && state.view === 'cal') shiftMonth(1);
  else if (k === 'n') { e.preventDefault(); openDialog(); }
  else if (e.key === '/') { e.preventDefault(); openSearch(); }
  else if (k === 'f') { openHolidays(); }
  else return;
});

// ---- ricerca (senza badare agli accenti e alle maiuscole)
const dlgSearch = $('#dlgSearch');
const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function renderSearch() {
  const q = norm($('#s-q').value).trim(), onlyFuture = $('#s-future').checked, list = $('#searchList');
  list.replaceChildren();
  if (!q) { $('#s-count').textContent = 'Scrivi una parola: cerco nel titolo, nel luogo, nelle note e nella provenienza.'; return; }
  const today = ymd(new Date());
  const words = q.split(/\s+/);
  const hits = [...state.confirmed, ...state.pending]
    .filter((ev) => (!onlyFuture || lastDay(ev) >= today))
    .filter((ev) => { const hay = norm(`${ev.title} ${ev.summary} ${ev.location} ${ev.source_ref}`); return words.every((w) => hay.includes(w)); })
    .sort((a, b) => a.start_at.localeCompare(b.start_at));
  $('#s-count').textContent = hits.length ? `${plural(hits.length, 'risultato', 'risultati')}${hits.length > 60 ? ' (mostro i primi 60)' : ''}.` : 'Nessun risultato.';
  hits.slice(0, 60).forEach((ev) => {
    const d = parseYmd(ev.start_at);
    list.append(el('button', { class: `res ${ev.source}`, type: 'button', onclick: () => {
      dlgSearch.close();
      if (ev.status === 'pending') showView('pending'); else jumpTo(ev.start_at.slice(0, 10));
    } },
      el('div', { class: 'd' }, fmtShort.format(d), el('span', { text: String(d.getFullYear()) })),
      el('div', {}, el('strong', { text: ev.title }),
        el('small', { text: [ev.status === 'pending' ? 'Da confermare' : null, ev.all_day ? null : ev.start_at.slice(11, 16), ev.location || null].filter(Boolean).join(' · ') || ' ' }))));
  });
}
function openSearch() { $('#s-q').value = ''; renderSearch(); dlgSearch.showModal(); $('#s-q').focus(); }
$('#btnSearch').addEventListener('click', openSearch);
$('#s-q').addEventListener('input', renderSearch);
$('#s-future').addEventListener('change', renderSearch);
$('#sClose2').addEventListener('click', () => dlgSearch.close());

// ---- festività dell'anno, con i ponti
const dlgHol = $('#dlgHol');
const holState = { year: new Date().getFullYear(), only: false };
async function renderHolidays() {
  $('#hYear').textContent = holState.year;
  $('#hAll').setAttribute('aria-pressed', String(!holState.only));
  $('#hOnly').setAttribute('aria-pressed', String(holState.only));
  const list = $('#holList'), info = $('#hInfo');
  list.replaceChildren(); info.textContent = 'Carico…';
  let items;
  try { items = await getYear(holState.year); } catch (e) { info.textContent = e.message; return; }
  items = items.filter((it) => !(holState.only && it.kind !== 'holiday'));
  const festivi = items.filter((it) => it.kind === 'holiday').length;
  info.textContent = festivi
    ? `${plural(festivi, 'giorno festivo', 'giorni festivi')} nel ${holState.year}. I suggerimenti sui ponti contano un solo giorno di ferie.`
    : 'Nessuna festività da mostrare: controlla le impostazioni del calendario.';
  let month = -1, upcoming = null;
  const today = ymd(new Date());
  for (const it of items) {
    const d = parseYmd(it.date);
    if (d.getMonth() !== month) {
      month = d.getMonth();
      list.append(el('h3', { class: 'monthhead', text: new Intl.DateTimeFormat('it-IT', { month: 'long' }).format(d) }));
    }
    const diff = daysFromToday(it.end || it.date);
    const rowDiff = daysFromToday(it.date);
    const when = it.end ? `dal ${fmtShort.format(d)} al ${fmtShort.format(parseYmd(it.end))}` : untilLabel(rowDiff);
    const row = el('button', { class: `hrow ${it.kind}${diff < 0 ? ' past' : ''}`, type: 'button', onclick: () => { dlgHol.close(); jumpTo(it.date); } },
      el('div', { class: 'd' }, String(d.getDate()), el('span', { text: new Intl.DateTimeFormat('it-IT', { weekday: 'short' }).format(d) })),
      el('div', {}, el('strong', { text: it.name }),
        el('small', { class: rowDiff >= 0 && rowDiff <= 14 ? 'soon' : '', text: `${KIND_LABEL[it.kind]} · ${when}` }),
        it.note ? el('small', { class: it.note.startsWith('Ponte') ? 'bridge' : '', text: it.note }) : null));
    if (!upcoming && it.date >= today) upcoming = row;
    list.append(row);
  }
  if (upcoming && holState.year === new Date().getFullYear()) upcoming.scrollIntoView({ block: 'center' });
}
function openHolidays() { holState.year = state.cursor.getFullYear(); dlgHol.showModal(); renderHolidays(); }
$('#btnHolidays').addEventListener('click', openHolidays);
$('#hPrev').addEventListener('click', () => { holState.year--; renderHolidays(); });
$('#hNext').addEventListener('click', () => { holState.year++; renderHolidays(); });
$('#hAll').addEventListener('click', () => { holState.only = false; renderHolidays(); });
$('#hOnly').addEventListener('click', () => { holState.only = true; renderHolidays(); });
$('#hClose').addEventListener('click', () => dlgHol.close());
$('#fab').addEventListener('click', () => openDialog());
document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));

// ---------- tema giorno / notte ----------
const THEME_KEY = 'agenda-theme';
const storedTheme = () => { try { return localStorage.getItem(THEME_KEY); } catch (_) { return null; } };
function applyTheme(theme, save) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').setAttribute('content', theme === 'dark' ? '#0F1724' : '#17243A');
  $('#btnTheme').setAttribute('aria-label', theme === 'dark' ? 'Passa al tema chiaro' : 'Passa al tema scuro');
  if (save) { try { localStorage.setItem(THEME_KEY, theme); } catch (_) {} }
}
$('#btnTheme').addEventListener('click', () =>
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', true));
applyTheme(document.documentElement.dataset.theme || 'light', false);
// finché non scegli a mano, l'app segue il tema del telefono
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
  if (!storedTheme()) applyTheme(e.matches ? 'dark' : 'light', false);
});

// ---------- impostazioni: chiave Gemini e account di posta ----------
const dlgS = $('#dlgSettings');
const say = (sel, text, ok = false) => { const n = $(sel); n.textContent = text; n.className = ok ? 'msg ok' : 'msg'; };

function renderGemini() {
  const g = state.settings.gemini;
  $('#gStatus').textContent = g.configured
    ? `Chiave attiva (…${g.hint}), ${g.source === 'env' ? 'letta dal file .env' : 'salvata dal sito'}.`
    : 'Nessuna chiave: senza, l’AI non può leggere mail, PDF e screenshot.';
  $('#g-key').value = '';
  $('#g-key').placeholder = g.configured ? 'Incolla una nuova chiave per sostituirla' : 'Incolla qui la chiave';
  $('#g-model').value = g.model;
  $('#g-model').placeholder = g.default_model;
  $('#gRemove').hidden = g.source !== 'site';
}

const FB_PRESETS = {
  groq: { url: 'https://api.groq.com/openai/v1', model: 'es. llama-3.3-70b-versatile' },
  mistral: { url: 'https://api.mistral.ai/v1', model: 'es. mistral-small-latest' },
  openrouter: { url: 'https://openrouter.ai/api/v1', model: 'un modello con “:free” nel nome' },
  ollama: { url: 'http://localhost:11434/v1', model: 'il modello scaricato con ollama pull' },
  other: { url: '', model: 'nome del modello' },
};

function renderFallback() {
  const f = state.settings.fallback, o = state.settings.ocr;
  $('#fStatus').textContent = f.configured
    ? `Attiva: ${f.model}${f.has_key ? ` (chiave …${f.hint})` : ''}, ${f.source === 'env' ? 'letta dal file .env' : 'salvata dal sito'}.`
    : 'Non configurata: se Gemini finisce la quota, per i file resta solo l’OCR.';
  $('#fb-preset').value = f.preset || '';
  $('#fb-url').value = f.base_url; $('#fb-model').value = f.model;
  $('#fb-key').value = ''; $('#fb-key').placeholder = f.has_key ? 'Incolla una nuova chiave per sostituirla' : '';
  $('#fbRemove').hidden = f.source !== 'site';
  $('#ocrStatus').textContent = o.available
    ? `OCR sul computer: pronto (${o.engine}${o.italian ? '' : ', senza il pacchetto italiano: leggerà peggio le lettere accentate'}).`
    : `OCR sul computer: non pronto. ${o.problems.join(' · ')} (vedi il README, sezione “Quando Gemini finisce la quota”).`;
}

$('#fb-preset').addEventListener('change', () => {
  const p = FB_PRESETS[$('#fb-preset').value];
  if (!p) return;
  if (p.url) $('#fb-url').value = p.url;
  $('#fb-model').placeholder = p.model;
});

function accountRow(a) {
  const checked = a.last_check ? `${fmtShort.format(parseYmd(a.last_check))}, ${a.last_check.slice(11, 16)}` : null;
  return el('div', { class: `acct${a.enabled ? '' : ' off'}` },
    el('div', { class: 'acct-info' },
      el('strong', { text: a.label || a.email }),
      el('p', { text: a.label ? `${a.email} · ${a.imap_server}` : a.imap_server }),
      !a.enabled ? el('p', { text: 'In pausa: non viene letto.' })
        : a.last_error ? el('p', { class: 'err', text: a.last_error })
        : checked ? el('p', { text: `Ultimo controllo: ${checked}` }) : null,
    ),
    el('div', { class: 'acct-actions' },
      el('button', { class: 'btn small', type: 'button', text: a.enabled ? 'Pausa' : 'Riattiva', onclick: () => patchAccount(a, { enabled: !a.enabled }) }),
      el('button', { class: 'btn small danger', type: 'button', text: 'Rimuovi', onclick: () => removeAccount(a) }),
    ));
}

function renderAccounts() {
  const list = $('#acctList'); list.replaceChildren();
  const accounts = state.settings.accounts;
  if (!accounts.length) list.append(el('p', { class: 'hint', text: 'Nessun account collegato: l’agenda non legge la posta.' }));
  accounts.forEach((a) => list.append(accountRow(a)));
}

async function openSettings() {
  say('#gMsg', ''); say('#fbMsg', ''); say('#aMsg', ''); say('#aFormMsg', '');
  dlgS.showModal();
  try {
    state.settings = await api('/api/settings');
    renderGemini(); renderFallback(); renderAccounts();
  } catch (e) { say('#aMsg', e.message); }
  loadExtras();
}

// ---------- impostazioni: regole, festività, telefono, copie, azzeramento ----------
const linesOf = (sel) => $(sel).value.split('\n').map((x) => x.trim()).filter(Boolean);

async function loadExtras() {
  for (const m of ['#rMsg', '#pMsg', '#iMsg', '#bMsg', '#zMsg']) say(m, '');
  try {
    const [rules, prefs, ics, backups] = await Promise.all([
      api('/api/settings/mail-rules'), api('/api/prefs'), api('/api/ics'), api('/api/backups'),
    ]);
    $('#r-trust').value = rules.trust.join('\n'); $('#r-ignore').value = rules.ignore.join('\n');
    Object.assign(state.prefs, prefs);
    $('#p-holidays').checked = prefs.holidays; $('#p-obs').checked = prefs.observances; $('#p-school').checked = prefs.school === 'er';
    const sel = $('#p-patron'); sel.replaceChildren(el('option', { value: '', text: 'Nessuno' }));
    prefs.patrons.forEach((p) => sel.append(el('option', { value: p.key, text: `${p.city}: ${p.saint}` })));
    sel.value = prefs.patron || '';
    renderIcs(ics); renderBackups(backups);
  } catch (e) { say('#bMsg', e.message); }
}

$('#rulesForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const r = await api('/api/settings/mail-rules', { method: 'PUT', body: { trust: linesOf('#r-trust'), ignore: linesOf('#r-ignore') } });
    $('#r-trust').value = r.trust.join('\n'); $('#r-ignore').value = r.ignore.join('\n');
    say('#rMsg', 'Regole salvate. Valgono dal prossimo controllo.', true);
  } catch (err) { say('#rMsg', err.message); }
});

async function savePrefs() {
  try {
    await api('/api/prefs', { method: 'PUT', body: {
      holidays: $('#p-holidays').checked, observances: $('#p-obs').checked,
      school: $('#p-school').checked ? 'er' : '', patron: $('#p-patron').value,
    } });
    reloadHolidays(); say('#pMsg', 'Salvato.', true);
  } catch (err) { say('#pMsg', err.message); }
}
['#p-holidays', '#p-obs', '#p-school', '#p-patron'].forEach((sel) => $(sel).addEventListener('change', savePrefs));

function renderIcs(info) {
  const box = $('#icsBox'); box.replaceChildren();
  if (!info.enabled) {
    box.append(el('button', { class: 'btn small', type: 'button', text: 'Crea l’indirizzo del calendario', onclick: () => icsAction('POST', '/api/ics/token') }));
    return;
  }
  const url = `${location.origin}${info.path}`;
  const field = el('input', { type: 'text', readonly: 'readonly', value: url, 'aria-label': 'Indirizzo del calendario', onfocus: (e) => e.target.select() });
  box.append(field, el('div', { class: 'actions' },
    el('button', { class: 'btn small', type: 'button', text: 'Copia', onclick: async () => {
      try { await navigator.clipboard.writeText(url); say('#iMsg', 'Indirizzo copiato.', true); }
      catch (_) { field.select(); say('#iMsg', 'Selezionato: copialo con Ctrl+C.', true); }
    } }),
    el('button', { class: 'btn small', type: 'button', text: 'Cambia indirizzo', onclick: () => {
      if (confirm('Il vecchio indirizzo smetterà di funzionare: dovrai iscrivere di nuovo i tuoi calendari. Continuo?')) icsAction('POST', '/api/ics/token');
    } }),
    el('button', { class: 'btn small danger', type: 'button', text: 'Disattiva', onclick: () => icsAction('DELETE', '/api/ics') })));
}
async function icsAction(method, path) {
  try { renderIcs(await api(path, { method })); say('#iMsg', ''); } catch (e) { say('#iMsg', e.message); }
}

const BACKUP_KIND = { auto: 'automatica', prima: 'prima di un’eliminazione', manuale: 'manuale' };
function renderBackups(list) {
  const box = $('#backupList'); box.replaceChildren();
  if (!list.length) { box.append(el('p', { class: 'hint', text: 'Ancora nessuna copia: la prima arriva stanotte o prima di una eliminazione.' })); return; }
  list.forEach((b) => {
    const m = b.name.match(/^calendario-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})\d{2}-([a-z]+)\.json$/);
    const label = m ? `${fmtShort.format(new Date(+m[1], +m[2] - 1, +m[3]))}, ${m[4]}:${m[5]}` : b.name;
    box.append(el('div', { class: 'acct' },
      el('div', { class: 'acct-info' }, el('strong', { text: label }),
        el('p', { text: `${plural(b.events, 'impegno', 'impegni')} · ${BACKUP_KIND[m ? m[6] : ''] || (m ? m[6] : '')}` })),
      el('div', { class: 'acct-actions' }, el('button', { class: 'btn small', type: 'button', text: 'Ripristina', onclick: async () => {
        if (!confirm('Rimetto nel calendario gli impegni di questa copia? Quelli già presenti non si duplicano.')) return;
        try {
          const r = await api('/api/backups/restore', { method: 'POST', body: { name: b.name } });
          say('#bMsg', `Ripristinati ${plural(r.added, 'impegno', 'impegni')}${r.duplicates ? `, ${r.duplicates} erano già presenti` : ''}.`, true);
          await load();
        } catch (e) { say('#bMsg', e.message); }
      } }))));
  });
}

$('#importFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    const events = Array.isArray(data) ? data : data.events;
    if (!Array.isArray(events)) throw new Error('Il file non sembra un backup dell’agenda.');
    const r = await api('/api/import', { method: 'POST', body: { events } });
    say('#bMsg', `Importati ${plural(r.added, 'impegno', 'impegni')}${r.duplicates ? `, ${r.duplicates} già presenti` : ''}${r.invalid ? `, ${r.invalid} non validi` : ''}.`, true);
    await load();
  } catch (err) { say('#bMsg', err instanceof SyntaxError ? 'Il file non è un JSON valido.' : err.message); }
});

function countScope(scope) {
  const all = [...state.confirmed, ...state.pending], today = ymd(new Date());
  return all.filter((ev) => ({
    pending: ev.status === 'pending', done: !!ev.done, past: lastDay(ev) < today,
    imported: ev.source !== 'manual', all: true,
  }[scope])).length;
}
const SCOPE_TEXT = {
  pending: 'quelli da confermare', done: 'quelli segnati come fatti', past: 'quelli già passati',
  imported: 'quelli arrivati da mail, PDF e immagini', all: 'TUTTO il calendario',
};
$('#zGo').addEventListener('click', async () => {
  const scope = $('#z-scope').value, forget = $('#z-forget').checked, n = countScope(scope);
  if (!n && !forget) { say('#zMsg', 'Non c’è niente da eliminare con questa scelta.'); return; }
  const text = `Eliminare ${SCOPE_TEXT[scope]} (${plural(n, 'impegno', 'impegni')})?${forget ? '\nLe mail già lette verranno dimenticate.' : ''}\nPrima salvo una copia di sicurezza e potrai annullare.`;
  if (!confirm(text)) return;
  const btn = $('#zGo'); btn.disabled = true;
  try {
    const r = await api('/api/reset', { method: 'POST', body: { scope, forget_mail: forget } });
    await load(); loadExtras();
    say('#zMsg', `Eliminati ${plural(r.removed, 'impegno', 'impegni')}. Copia salvata: puoi ripristinarla qui sopra.`, true);
    if (r.removed) toast(`Eliminati ${plural(r.removed, 'impegno', 'impegni')}.`, () => restoreEvents(r.events));
  } catch (err) { say('#zMsg', err.message); }
  finally { btn.disabled = false; }
});

$('#zRescan').addEventListener('click', async () => {
  const days = Number($('#z-days').value);
  if (!confirm(`Rileggo la posta degli ultimi ${days} giorni? Può usare qualche richiesta all’AI.`)) return;
  const btn = $('#zRescan'); btn.disabled = true;
  try {
    const r = await api('/api/mail/rescan', { method: 'POST', body: { days } });
    say('#zMsg', r.running ? 'Un controllo è già in corso: riprova tra poco.' : 'Lettura avviata: gli impegni nuovi compaiono qui in pochi minuti.', !r.running);
    if (!r.running) toast('Rilettura della posta avviata.');
  } catch (err) { say('#zMsg', err.message); }
  finally { btn.disabled = false; }
});

async function patchAccount(a, body) {
  say('#aMsg', '');
  try {
    state.settings.accounts = (await api(`/api/accounts/${a.id}`, { method: 'PATCH', body })).accounts;
    renderAccounts();
  } catch (e) { say('#aMsg', e.message); }
}

async function removeAccount(a) {
  if (!confirm(`Rimuovere ${a.label || a.email}? Gli impegni già trovati restano in agenda.`)) return;
  say('#aMsg', '');
  try {
    state.settings.accounts = (await api(`/api/accounts/${a.id}`, { method: 'DELETE' })).accounts;
    renderAccounts();
  } catch (e) { say('#aMsg', e.message); }
}

$('#btnSettings').addEventListener('click', openSettings);
$('#sClose').addEventListener('click', () => dlgS.close());
dlgS.addEventListener('close', () => load().catch(() => {}));

$('#geminiForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#gSave'); btn.disabled = true; say('#gMsg', 'Provo la chiave…', true);
  try {
    const r = await api('/api/settings/gemini', { method: 'PUT', body: { api_key: $('#g-key').value, model: $('#g-model').value } });
    state.settings.gemini = r.gemini; renderGemini();
    say('#gMsg', r.warning || 'Chiave verificata e salvata.', !r.warning);
  } catch (err) { say('#gMsg', err.message); }
  finally { btn.disabled = false; }
});

$('#btnDiag').addEventListener('click', async () => {
  const btn = $('#btnDiag'), list = $('#diagList');
  btn.disabled = true; list.innerHTML = ''; say('#diagMsg', 'Controllo in corso… può servire qualche secondo.', true);
  try {
    const r = await api('/api/diagnose', { method: 'POST' });
    for (const c of r.checks) {
      const li = document.createElement('li');
      li.className = c.ok === true ? 'ok' : c.ok === false ? 'ko' : 'warn';
      const b = document.createElement('b'); b.textContent = `${c.ok === true ? '✓' : c.ok === false ? '✗' : '•'} ${c.name}`;
      const d = document.createElement('span'); d.textContent = c.detail;
      li.append(b, d);
      if (c.fix && c.ok !== true) { const f = document.createElement('small'); f.textContent = c.fix; li.append(f); }
      list.append(li);
    }
    const bad = r.checks.filter((c) => c.ok === false).length;
    say('#diagMsg', bad ? `${plural(bad, 'cosa da sistemare', 'cose da sistemare')}.` : 'Tutto a posto.', !bad);
  } catch (e) { say('#diagMsg', e.message); }
  finally { btn.disabled = false; }
});

$('#fallbackForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#fbSave'); btn.disabled = true; say('#fbMsg', 'Provo il servizio…', true);
  try {
    const r = await api('/api/settings/fallback', { method: 'PUT', body: {
      preset: $('#fb-preset').value, base_url: $('#fb-url').value,
      model: $('#fb-model').value, api_key: $('#fb-key').value,
    } });
    state.settings.fallback = r.fallback; renderFallback();
    say('#fbMsg', r.warning || 'Servizio verificato e salvato.', !r.warning);
  } catch (err) { say('#fbMsg', err.message); }
  finally { btn.disabled = false; }
});

$('#fbRemove').addEventListener('click', async () => {
  if (!confirm('Rimuovere l’AI di riserva salvata dal sito?')) return;
  try {
    const r = await api('/api/settings/fallback', { method: 'DELETE' });
    state.settings.fallback = r.fallback; renderFallback();
    say('#fbMsg', 'AI di riserva rimossa.', true);
  } catch (err) { say('#fbMsg', err.message); }
});

$('#gRemove').addEventListener('click', async () => {
  if (!confirm('Rimuovere la chiave salvata dal sito?')) return;
  try {
    const r = await api('/api/settings/gemini-key', { method: 'DELETE' });
    state.settings.gemini = r.gemini; renderGemini();
    say('#gMsg', r.gemini.configured ? 'Chiave rimossa: ora vale quella del file .env.' : 'Chiave rimossa.', true);
  } catch (err) { say('#gMsg', err.message); }
});

$('#acctForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('#aSave'); btn.disabled = true; say('#aFormMsg', 'Provo ad accedere…', true);
  try {
    const r = await api('/api/accounts', { method: 'POST', body: {
      label: $('#a-label').value, email: $('#a-email').value,
      password: $('#a-pass').value, imap_server: $('#a-server').value,
    } });
    state.settings.accounts = r.accounts; renderAccounts();
    e.target.reset(); $('#addBox').open = false; say('#aFormMsg', '');
    say('#aMsg', 'Account aggiunto. Premi “Controlla posta” per leggerlo subito: guarda gli ultimi giorni.', true);
  } catch (err) { say('#aFormMsg', err.message); }
  finally { btn.disabled = false; }
});

// aggiorna quando torni sull'app e ogni minuto
document.addEventListener('visibilitychange', () => { if (!document.hidden) load().catch(() => {}); });
setInterval(() => { if (!document.hidden && !dlg.open) load().catch(() => {}); }, 60000);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

showView('cal');
api('/api/prefs').then((p) => Object.assign(state.prefs, p)).catch(() => {});
load().catch((e) => toast(e.message));
