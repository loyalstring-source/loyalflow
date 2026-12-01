// Pages for places: the state hotspot map, where field staff were, Near me, and a customer's place.
import { html, when, raw, jsonScript, type Raw } from '../../lib/html.ts';
import { page, modal, type View } from '../layout.ts';
import { field, input, select, button, notice, empty, avatar, pill } from '../components.ts';
import { fmtDate, fmtTime, localDateString } from '../../lib/time.ts';
import type { Employee } from '../../modules/people/model.ts';
import type { Customer } from '../../modules/sales/service.ts';
import type { Hotspots, PlaceCount, GeoStatus, Trail, DaySummary, NearResult, NearItem } from '../../modules/geo/service.ts';
import { MODES, type Trip, type Whereabouts } from '../../modules/geo/trips.ts';
import { STATES, onMap } from '../../modules/geo/india.ts';
import { SHAPES, MAP_W, MAP_H } from '../../modules/geo/india-shapes.ts';

const LEAFLET = raw('<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css"><script src="https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js" defer></script>');
// One hue, light to dark: more leads, darker square.
const RAMP = ['#EEF4FB', '#C6DCF3', '#8FBBE6', '#4F92D3', '#1B6BB8', '#0B3E78'];
const step = (n: number, max: number): number => (n <= 0 || max <= 0 ? 0 : Math.min(5, 1 + Math.floor((Math.sqrt(n) / Math.sqrt(max)) * 4.999)));
const presalesTabs = (v: View, run: boolean): Raw => html`<div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:12px"><a class="chip" href="/presales">Leads</a>${when(run, () => html`<a class="chip" href="/presales/import">Import from Excel</a><a class="chip" href="/presales/share">Share out</a>`)}<a class="chip on" href="/presales/map">Map by state</a><a class="chip" href="/near">Near me</a></div>`;

export interface HotspotData { h: Hotspots; state: string; places: PlaceCount[]; run: boolean; callers: { id: string; full_name: string }[]; who: string; source: string; from: string; to: string; sources: string[]; status: GeoStatus | null }
export function hotspotPage(v: View, d: HotspotData): Raw {
  const qs = (o: Record<string, string>): string => { const p = new URLSearchParams(); for (const [k, val] of Object.entries({ who: d.who, source: d.source, from: d.from, to: d.to, ...o })) if (val) p.set(k, val); const s = p.toString(); return `/presales/map${s ? `?${s}` : ''}`; };
  const ranked = d.h.states.filter((s) => s.leads || s.customers).sort((a, b) => b.leads - a.leads || b.customers - a.customers);
  return page(v, { title: 'Leads by state', navTab: 'presales', wide: true, subtitle: `${d.h.total} lead${d.h.total === 1 ? '' : 's'}${d.who || d.source || d.from || d.to ? ' with these filters' : ''}. Darker states have more leads. Click a state to see its towns.`,
    body: html`${presalesTabs(v, d.run)}
      <section class="card"><form method="get" action="/presales/map" class="row" style="gap:8px;flex-wrap:wrap">${when(d.state, () => html`<input type="hidden" name="state" value="${d.state}">`)}
        ${when(d.run, () => html`<select class="input" name="who" style="max-width:220px" aria-label="Caller"><option value="">All callers</option>${d.callers.map((c) => html`<option value="${c.id}" ${when(c.id === d.who, 'selected')}>${c.full_name}</option>`)}</select>`)}
        <select class="input" name="source" style="max-width:220px" aria-label="Source"><option value="">All sources</option>${d.sources.map((s) => html`<option value="${s}" ${when(s === d.source, 'selected')}>${s}</option>`)}</select>
        <label class="small muted row" style="gap:6px">Added from <input class="input" type="date" name="from" value="${d.from}" style="width:150px"></label><label class="small muted row" style="gap:6px">to <input class="input" type="date" name="to" value="${d.to}" style="width:150px"></label>${button('Show', { type: 'submit' })}</form></section>
      <div class="cols"><div class="col-main">
        <section class="card"><div class="card-head"><h2>India, by state</h2><span class="hot-legend" aria-hidden="true"><span class="small muted">Fewer</span>${RAMP.slice(1).map((c) => html`<i style="background:${c}"></i>`)}<span class="small muted">More leads</span></span></div>
          <div class="hot-wrap"><svg class="hot-map" viewBox="0 0 ${MAP_W} ${MAP_H}" role="img" aria-label="Map of India with leads by state. The same figures are in the table beside the map.">
            ${d.h.states.map((s) => { const sh = SHAPES[s.name]; if (!sh) return html``; const k = step(s.leads, d.h.max); const on = s.name === d.state;
              return html`<a href="${qs({ state: s.name })}#places" class="hot-state ${on ? 'on' : ''}"><title>${s.name}: ${s.leads} lead${s.leads === 1 ? '' : 's'}, ${s.open} open, ${s.customers} customer${s.customers === 1 ? '' : 's'}</title><path d="${sh.d}" fill="${RAMP[k]}"></path>${when(sh.area < 140, () => html`<circle cx="${sh.x}" cy="${sh.y}" r="${s.leads ? 8 : 4.5}" fill="${RAMP[k]}" class="hot-dot"></circle>`)}</a>`; })}
            ${d.h.states.map((s) => { const sh = SHAPES[s.name]; if (!sh) return html``; const k = step(s.leads, d.h.max); const dark = k >= 3; const big = sh.area >= 1400;
              if (!big && !s.leads) return html``;
              return html`<g class="hot-label" pointer-events="none">${when(big, () => html`<text x="${sh.x}" y="${sh.y - (s.leads ? 3 : -3)}" text-anchor="middle" class="hot-code" fill="${dark ? '#fff' : '#5C5C5C'}">${s.code}</text>`)}${when(s.leads, () => html`<text x="${sh.x}" y="${sh.y + (big ? 11 : 4)}" text-anchor="middle" class="hot-n ${big ? '' : 'hot-n-sm'}" fill="${dark ? '#fff' : '#181818'}">${s.leads.toLocaleString('en-IN')}</text>`)}</g>`; })}
          </svg></div>
          <p class="xs muted" style="margin-top:8px">State outlines are simplified for the screen. Small territories are shown as dots.</p>
          ${when(d.h.unknown > 0, () => html`<p class="small" style="margin-top:10px"><b>${d.h.unknown}</b> lead${d.h.unknown === 1 ? ' is' : 's are'} not on the map because the state is not known. ${d.run ? 'Set the state for each town in the list beside the map.' : ''}</p>`)}</section>
        ${when(d.state, () => html`<section class="card" id="places"><div class="card-head"><h2>${d.state}: towns</h2><a class="small" href="${qs({ state: '' })}">Close</a></div>
          ${d.places.length ? html`<div class="table-wrap" style="margin-top:8px"><table><thead><tr><th>Town</th><th class="num">Leads</th><th class="num">Open</th><th class="num">Never called</th><th class="num">Interested</th><th class="num">Demo</th><th class="num">Passed to sales</th><th class="num">Won</th><th class="num">Customers</th></tr></thead><tbody>
            ${d.places.map((p) => html`<tr><td><a href="/presales?who=${d.who || 'all'}&stage=open&q=${encodeURIComponent(p.city)}"><b>${p.city}</b></a></td><td class="num"><b>${p.leads}</b></td><td class="num">${p.open}</td><td class="num">${p.never}</td><td class="num">${p.interested}</td><td class="num">${p.demo}</td><td class="num">${p.handed}</td><td class="num">${p.won}</td><td class="num">${p.customers}</td></tr>`)}</tbody></table></div>` : empty('No leads or customers in this state yet.', '🗺️')}</section>`)}
      </div><div class="col-side">
        <section class="card"><h2>States, most leads first</h2>${ranked.length ? html`<div class="table-wrap" style="margin-top:6px"><table><thead><tr><th>State</th><th class="num">Leads</th><th class="num">Open</th><th class="num">Customers</th></tr></thead><tbody>${ranked.map((s) => html`<tr><td><a href="${qs({ state: s.name })}">${s.name}</a></td><td class="num"><b>${s.leads}</b></td><td class="num">${s.open}</td><td class="num">${s.customers}</td></tr>`)}</tbody></table></div>` : html`<p class="small muted" style="margin-top:8px">No leads yet.</p>`}</section>
        ${when(d.run && d.h.unknownCities.length, () => html`<section class="card"><h2>State not known</h2><p class="small muted" style="margin:6px 0">Choose the state once for each town; every lead and customer there is updated.</p>${d.h.unknownCities.slice(0, 12).map((c) => html`<form data-post="/presales/map/state" class="row" style="gap:6px;margin-top:6px"><input type="hidden" name="city" value="${c.city}"><span style="flex:1;min-width:0;font-size:13px"><b>${c.city || 'No town'}</b> <span class="muted">${c.n}</span></span><span style="width:150px">${select('state', STATES.map((s) => ({ value: s.name, label: s.name })), { blank: 'State' })}</span>${button('Set', { type: 'submit', size: 'sm' })}</form>`)}</section>`)}
        ${when(!!d.status, () => { const s = d.status!; const all = s.leads + s.customers;
          return html`<section class="card"><h2>Positions for Near me</h2><ul class="list" style="margin-top:6px;font-size:13px"><li><span style="flex:1">Exact, from a visit</span><b>${s.byVisit}</b></li><li><span style="flex:1">From Google address lookup</span><b>${s.byGoogle}</b></li><li><span style="flex:1">PIN area (within a few km)</span><b>${s.byPin}</b></li><li><span style="flex:1">No position yet</span><b>${s.none}</b></li><li><span style="flex:1" class="muted">Leads and customers in all</span><span class="muted">${all}</span></li></ul>
          <div class="stack" style="margin-top:10px;gap:8px">${button('Work out states and PIN positions', { post: '/geo/fill', size: 'sm' })}
            ${s.google ? button('Look up the next 100 with Google', { post: '/geo/google', size: 'sm', confirm: 'Ask Google for the position of the next 100 addresses? Google charges for lookups beyond its free monthly allowance.' }) : html`<p class="xs muted">Google lookup is off. The developer adds <span class="mono">GOOGLE_MAPS_KEY</span> to the server settings to switch it on.</p>`}
            <details><summary class="small">${s.pins ? `PIN list: ${s.pins.toLocaleString('en-IN')} codes loaded` : 'PIN list: not loaded yet'}</summary><form class="form" data-ajax action="/geo/pins" style="margin-top:8px">${field('PIN list (.csv with Pincode, Latitude, Longitude)', html`<input class="input" type="file" name="file" accept=".csv,text/csv" required style="padding:8px">`, 'Up to about 5 MB here. The full India Post list is larger: the developer puts it on the server as pincodes.csv in the data folder and it loads by itself.')}${button('Load', { type: 'submit', size: 'sm' })}</form></details></div></section>`; })}
      </div></div>` });
}

// ---------- where field staff were ----------
const SRC: Record<string, [string, 'good' | 'accent' | 'ink' | 'violet']> = { checkin: ['Checked in', 'good'], checkout: ['Checked out', 'ink'], visit: ['Visit', 'accent'], deal_visit: ['Visit on a deal', 'accent'], auto: ['On the move', 'ink'] };
const dm = (d: string): string => new Date(`${d}T06:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
const span = (a: string, b: string): string => (a === b ? dm(a) : `${dm(a)} to ${dm(b)}`);
/** The outline of India with people on it: a filled dot where someone was seen, a ring where someone plans to be. */
function peopleMap(rows: Whereabouts[]): Raw {
  interface Mark { x: number; y: number; seen: string[]; plan: string[] } const marks: Mark[] = [];
  const put = (x: number, y: number, name: string, kind: 'seen' | 'plan'): void => { let m = marks.find((k) => Math.hypot(k.x - x, k.y - y) < 13); if (!m) { m = { x, y, seen: [], plan: [] }; marks.push(m); } m[kind].push(name.split(' ')[0]); };
  for (const r of rows) {
    if (r.seen) { const p = onMap(r.seen.lat, r.seen.lng); put(p.x, p.y, r.e.full_name, 'seen'); }
    if (r.plan) { const p = r.plan.lat !== null && r.plan.lng !== null ? onMap(r.plan.lat, r.plan.lng) : SHAPES[r.plan.state] ? { x: SHAPES[r.plan.state].x, y: SHAPES[r.plan.state].y } : null; if (p && !(r.seen && Math.hypot(onMap(r.seen.lat, r.seen.lng).x - p.x, onMap(r.seen.lat, r.seen.lng).y - p.y) < 13)) put(p.x, p.y, r.e.full_name, 'plan'); }
  }
  const label = (m: Mark): string => { const n = [...m.seen, ...m.plan.filter((x) => !m.seen.includes(x))]; return n.length <= 2 ? n.join(', ') : `${n[0]} +${n.length - 1}`; };
  return html`<div class="hot-wrap"><svg class="hot-map" viewBox="0 0 ${MAP_W} ${MAP_H}" role="img" aria-label="Map of India showing where each person is. The same information is in the table.">
    ${STATES.map((s) => (SHAPES[s.name] ? html`<path d="${SHAPES[s.name].d}" class="who-state"></path>` : html``))}
    ${marks.map((m) => html`<g><title>${[m.seen.length ? `Seen here: ${m.seen.join(', ')}` : '', m.plan.length ? `Planned here: ${m.plan.join(', ')}` : ''].filter(Boolean).join('. ')}</title>
      ${m.seen.length ? html`<circle cx="${m.x}" cy="${m.y}" r="${m.seen.length > 1 ? 9 : 7}" class="who-seen"></circle>${when(m.seen.length > 1, () => html`<text x="${m.x}" y="${m.y + 3.5}" text-anchor="middle" class="who-n">${m.seen.length}</text>`)}` : html`<circle cx="${m.x}" cy="${m.y}" r="7" class="who-plan"></circle>`}
      ${when(m.seen.length && m.plan.some((x) => !m.seen.includes(x)), () => html`<circle cx="${m.x}" cy="${m.y}" r="12" class="who-plan"></circle>`)}
      <text x="${m.x + 13}" y="${m.y + 4}" class="who-name">${label(m)}</text></g>`)}
  </svg></div>
  <p class="xs muted" style="margin-top:6px"><span class="who-key who-key-seen"></span> last seen there &nbsp; <span class="who-key who-key-plan"></span> planned to be there</p>`;
}
export function trackTeamPage(v: View, d: { day: string; today: string; rows: Whereabouts[]; upcoming: Trip[]; codes: string[]; depts: { code: string; name: string }[]; canSet: boolean }): Raw {
  const future = d.day > d.today; const seen = d.rows.filter((r) => r.seen).length; const planned = d.rows.filter((r) => r.plan).length;
  const shift = (n: number): string => localDateString(new Date(new Date(`${d.day}T06:00:00Z`).getTime() + n * 86_400_000));
  return page(v, { title: future ? 'Field team: where they plan to be' : 'Field team: where they are', navTab: 'track', wide: true,
    subtitle: future ? `${fmtDate(d.day)} · ${planned} ${planned === 1 ? 'person has' : 'people have'} a travel plan for this day.` : `${d.day === d.today ? 'Today' : fmtDate(d.day)} · ${seen} of ${d.rows.length} seen${planned ? ` · ${planned} with a travel plan` : ''}. Positions come from check-in, visits, check-out, and LoyalFlow being open on the phone during working hours.`,
    actions: html`${button('Travel plans', { href: '/trips' })}<form method="get" action="/track" class="row" style="gap:6px;flex-wrap:nowrap"><a class="btn" href="/track?day=${shift(-1)}" aria-label="Day before">‹</a><input class="input" type="date" name="day" value="${d.day}" onchange="this.form.submit()" aria-label="Day" style="width:150px"><a class="btn" href="/track?day=${shift(1)}" aria-label="Day after">›</a>${when(d.day !== d.today, () => html`<a class="btn" href="/track">Today</a>`)}</form>`,
    body: html`<div class="cols"><div class="col-main">
      <section class="card"><div class="card-head"><h2>${future ? 'Planned for' : 'On'} ${d.day === d.today ? 'today' : fmtDate(d.day)}</h2></div>${d.rows.some((r) => r.seen || r.plan) ? peopleMap(d.rows) : html`<p class="small muted" style="margin-top:10px">${future ? 'Nobody has entered a travel plan for this day.' : 'No position has been recorded and no travel is planned for this day.'}</p>`}</section>
      <section class="card">${d.rows.length ? html`<div class="table-wrap"><table><thead><tr><th>Person</th>${when(!future, () => html`<th>Last seen</th><th>Where</th><th class="num">Visits</th><th class="num">Distance</th>`)}<th>Travel plan for the day</th><th></th></tr></thead><tbody>
        ${d.rows.map((r) => html`<tr><td><a class="row" style="gap:8px;color:inherit" href="/track/${r.e.id}?day=${d.day <= d.today ? d.day : d.today}">${avatar(r.e.full_name, r.e.id)}<span><b>${r.e.full_name}</b><br><span class="xs muted">${r.e.designation}</span></span></a></td>
          ${when(!future, () => html`<td>${r.seen ? fmtTime(r.seen.at) : html`<span class="muted">Not seen</span>`}</td><td>${r.seen?.place || '—'}</td><td class="num">${r.seen?.visits ?? 0}</td><td class="num">${r.seen && r.seen.points > 1 ? `${r.seen.km} km` : '—'}</td>`)}
          <td>${r.plan ? html`<b>${r.plan.city}</b>${r.plan.state ? `, ${r.plan.state}` : ''}<br><span class="xs muted">${r.plan.purpose}</span>` : html`<span class="muted">None</span>`}</td><td>${when(!future, () => html`<a class="btn btn-sm" href="/track/${r.e.id}?day=${d.day}">Open the day</a>`)}</td></tr>`)}</tbody></table></div>` : empty('Nobody in the tracked teams reports to you.', '🧭')}</section>
    </div><div class="col-side">
      <section class="card"><div class="card-head"><h2>Travel in the next 14 days</h2><a class="small" href="/trips">All plans</a></div>${d.upcoming.length ? html`<ul class="list" style="margin-top:6px">${d.upcoming.map((t) => html`<li><a href="/track?day=${t.from_date > d.today ? t.from_date : d.today}" style="flex:1;min-width:0;color:inherit"><b style="font-size:13px">${t.name}</b> <span class="xs muted">${span(t.from_date, t.to_date)}</span><br><span class="small">${t.stops.map((s) => s.city).join(' → ')}</span><br><span class="xs muted">${t.purpose}</span></a></li>`)}</ul>` : html`<p class="small muted" style="margin-top:8px">No travel plans for the next two weeks.</p>`}</section>
      ${when(d.canSet, () => html`<section class="card"><h2>Which teams are tracked</h2><p class="small muted" style="margin:6px 0 10px">Only between check-in and check-out. Each person is shown a notice first and can see their own trail. Executives are never tracked. Take written consent through HR before switching a team on.</p>
        <form data-post="/track/teams"><div class="lead-items" style="grid-template-columns:1fr">${d.depts.map((x) => html`<label><input type="checkbox" name="codes[]" value="${x.code}" ${when(d.codes.includes(x.code), 'checked')}> <span><b>${x.name}</b></span></label>`)}</div><div class="row" style="margin-top:10px">${button('Save', { type: 'submit' })}</div></form></section>`)}
    </div></div>` });
}

// ---------- travel plans ----------
const moneyLine = (m: Trip['money'][number]): Raw => html`<a href="/money/${m.id}">${m.kind === 'advance' ? 'Advance' : m.kind === 'settlement' ? 'Bills' : 'Claim'} ₹${Math.round(m.amount).toLocaleString('en-IN')}</a> <span class="xs muted">${m.status === 'pending' ? (m.verify_status === 'waiting' ? 'waiting to be verified' : 'with the COO or CEO') : m.status}</span>`;
function tripCard(t: Trip, today: string, o: { own: boolean }): Raw {
  const over = t.to_date < today, on = t.from_date <= today && t.to_date >= today;
  return html`<li class="trip ${t.status === 'cancelled' ? 'trip-off' : ''}"><div style="flex:1;min-width:0">
    <div class="row" style="gap:8px;flex-wrap:wrap"><b>${t.stops.map((s) => s.city).join(' → ')}</b>${t.status === 'cancelled' ? pill('Cancelled', 'ink') : on ? pill('Travelling now', 'good') : over ? pill('Over', 'ink') : pill(`Starts ${dm(t.from_date)}`, 'accent')}</div>
    <div class="small" style="margin-top:2px">${when(!o.own, () => html`<b>${t.name}</b> · `)}${span(t.from_date, t.to_date)}${t.mode ? ` · ${t.mode}` : ''}${t.est_cost ? ` · likely cost ₹${Math.round(t.est_cost).toLocaleString('en-IN')}` : ''}</div>
    <div class="small muted">${t.purpose}${t.meeting ? ` · Meeting: ${t.meeting}` : ''}</div>
    ${when(t.stops.length > 1, () => html`<div class="xs muted" style="margin-top:2px">${t.stops.map((s) => `${s.city} ${span(s.from_date, s.to_date)}`).join(' · ')}</div>`)}
    ${when(t.status === 'cancelled' && t.cancel_reason, () => html`<div class="xs muted">Reason: ${t.cancel_reason}</div>`)}
    ${when(t.money.length, () => html`<div class="small" style="margin-top:4px">${t.money.map((m, i) => html`${i ? ' · ' : ''}${moneyLine(m)}`)}</div>`)}</div>
    ${when(t.status === 'planned' && !over, () => html`<div class="row" style="gap:6px;flex-wrap:wrap">${when(o.own, () => button('Ask for an advance', { modal: `/money/new?kind=advance&trip=${t.id}`, size: 'sm' }))}${button('Cancel', { post: `/trips/${t.id}/cancel`, size: 'sm', kind: 'ghost', prompt: 'Why is this trip cancelled?', promptKey: 'reason' })}</div>`)}
    ${when(o.own && t.status === 'planned' && over, () => button('Claim the expenses', { modal: `/money/new?trip=${t.id}`, size: 'sm' }))}</li>`;
}
export function tripsPage(v: View, d: { mine: Trip[]; team: Trip[]; canPlan: boolean; today: string }): Raw {
  return page(v, { title: 'Travel plans', navTab: 'trips', subtitle: 'Enter a trip before you go: the days, the places and the purpose. Your manager sees it straight away, and an advance can be asked for from the plan.',
    actions: html`${when(d.team.length || !d.canPlan, () => button('Field team map', { href: '/track' }))}${when(d.canPlan, () => button('Plan a trip', { modal: '/trips/new', kind: 'primary', icon: 'plus' }))}`,
    body: html`${when(d.canPlan, () => html`<section class="card"><h2>My plans</h2>${d.mine.length ? html`<ul class="list trips">${d.mine.map((t) => tripCard(t, d.today, { own: true }))}</ul>` : html`<p class="small muted" style="margin-top:8px">You have no travel plans. Press “Plan a trip” before your next journey.</p>`}</section>`)}
      ${when(d.team.length || !d.canPlan, () => html`<section class="card"><div class="card-head"><h2>My team, next 60 days</h2><b class="num">${d.team.length}</b></div>${d.team.length ? html`<ul class="list trips">${d.team.map((t) => tripCard(t, d.today, { own: false }))}</ul>` : html`<p class="small muted" style="margin-top:8px">Nobody in your team has a trip planned.</p>`}</section>`)}
      <p class="xs muted">Travel and fuel money is approved by the COO or the CEO. Requests from Sales, Support and Pre-sales are checked by the verifier first.</p>` });
}
export function tripModal(today: string, cities: string[]): Raw {
  return modal({ title: 'Plan a trip', body: html`<form class="form" data-ajax action="/trips">
    <div class="grid grid-2">${field('First day', html`<input class="input" type="date" name="from" min="${today}" required>`)}${field('Last day', html`<input class="input" type="date" name="to" min="${today}" required>`)}</div>
    ${field('Purpose', input('purpose', { required: true, placeholder: 'Demos for three jewellers and a follow-up visit' }))}
    <datalist id="trip-cities">${cities.map((c) => html`<option value="${c}"></option>`)}</datalist>
    <p class="small" style="margin:4px 0 0"><b>Places, in the order you will visit them</b> <span class="muted">(leave the dates empty if you are there for the whole trip)</span></p>
    ${[0, 1, 2, 3].map((i) => html`<div class="trip-stop"><input class="input" name="city_${i}" list="trip-cities" placeholder="${i === 0 ? 'City or town' : 'Next place (optional)'}" ${when(i === 0, 'required')} autocomplete="off" aria-label="Place ${i + 1}"><input class="input" type="date" name="from_${i}" min="${today}" aria-label="From, place ${i + 1}"><input class="input" type="date" name="to_${i}" min="${today}" aria-label="To, place ${i + 1}"></div>`)}
    ${field('Who you will meet', input('meeting', { placeholder: 'Customers, leads or shops' }))}
    <div class="grid grid-2">${field('How you will travel', select('mode', MODES.map((m) => ({ value: m, label: m })), { blank: 'Not decided' }))}${field('Likely cost (₹)', input('estCost', { type: 'number', min: 0, step: 100, placeholder: 'If you know it' }))}</div>
    <div class="row" style="justify-content:flex-end">${button('Save the plan', { type: 'submit', kind: 'primary' })}</div></form>` });
}

export function trailPage(v: View, d: { e: Employee; trail: Trail; days: DaySummary[]; month: string; self: boolean; tracked: boolean }): Raw {
  const t = d.trail; const today = localDateString(new Date()); const pts = t.points.map((p) => ({ lat: p.lat, lng: p.lng, t: fmtTime(p.at), s: (SRC[p.source] || [p.source])[0], n: p.near || p.place || '', stop: p.source !== 'auto' }));
  const [y, m] = d.month.split('-').map(Number); const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return page(v, { title: d.self ? 'My trail' : `${d.e.full_name}: where they were`, navTab: 'track', wide: true, headExtra: LEAFLET,
    subtitle: `${fmtDate(t.day)} · ${t.points.length ? `${t.points.length} position${t.points.length === 1 ? '' : 's'}, ${t.visits} visit${t.visits === 1 ? '' : 's'}, about ${t.km} km${t.places.length ? ` · ${t.places.join(', ')}` : ''}` : 'no positions recorded'}`,
    actions: html`${when(!d.self, () => button('Field team', { href: `/track?day=${t.day}` }))}<form method="get" action="/track/${d.e.id}" class="row" style="gap:8px"><input class="input" type="date" name="day" value="${t.day}" max="${today}" onchange="this.form.submit()" aria-label="Day"></form>`,
    body: html`${when(d.self, () => notice('accent', 'This is what your manager sees. Your position is recorded at check-in, at each visit you save, at check-out, and every few minutes while LoyalFlow is open during working hours. Nothing is recorded after you check out.'))}
      <div class="cols"><div class="col-main">
        ${when(t.points.length, () => html`<section class="card" style="padding:0;overflow:hidden"><div id="trail-map" class="geo-map" role="img" aria-label="Map of the day’s positions. The same positions are listed below."></div><script type="application/json" id="trail-data">${jsonScript(pts)}</script></section>`)}
        <section class="card"><h2>${fmtDate(t.day)}, in order</h2>${t.points.length ? html`<div class="table-wrap" style="margin-top:8px"><table><thead><tr><th>Time</th><th>What</th><th>Where</th><th class="num">From the last</th><th></th></tr></thead><tbody>
          ${t.points.map((p) => { const s = SRC[p.source] || [p.source, 'ink']; return html`<tr><td style="white-space:nowrap">${fmtTime(p.at)}</td><td>${pill(s[0], s[1])}</td><td>${p.near ? html`<a href="${p.nearHref}"><b>${p.near}</b></a>${p.place ? html` <span class="muted">· ${p.place}</span>` : ''}` : p.place || html`<span class="muted">Place not known</span>`}${when(p.accuracy !== null && p.accuracy! > 300, () => html` <span class="xs muted">(rough, within ${Math.round(p.accuracy! / 100) / 10} km)</span>`)}</td><td class="num">${p.gapKm ? `${p.gapKm} km` : '—'}</td><td><a class="small" href="https://www.google.com/maps?q=${p.lat},${p.lng}" target="_blank" rel="noopener">Map</a></td></tr>`; })}</tbody></table></div>
          <p class="xs muted" style="margin-top:8px">Distance is measured in straight lines between positions, so the road distance is longer.</p>`
          : html`<p class="small muted" style="margin-top:8px">${d.tracked ? 'No position was recorded on this day. Positions come from check-in, visits, check-out, and from LoyalFlow being open on the phone during working hours.' : `${d.e.full_name.split(' ')[0]}’s team is not tracked. Only visits saved with a position appear here.`}</p>`}</section>
      </div><div class="col-side"><section class="card"><div class="card-head"><h2>${new Date(`${d.month}-15T06:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' })}</h2><span class="row" style="gap:6px"><a class="btn btn-sm" href="/track/${d.e.id}?month=${prev}&day=${prev}-01">Earlier</a>${when(next <= today.slice(0, 7), () => html`<a class="btn btn-sm" href="/track/${d.e.id}?month=${next}&day=${next}-01">Later</a>`)}</span></div>
        ${d.days.length ? html`<ul class="list" style="margin-top:6px">${d.days.map((x) => html`<li style="${x.day === t.day ? 'background:var(--accent-soft)' : ''}"><a href="/track/${d.e.id}?day=${x.day}&month=${d.month}" style="flex:1;min-width:0;color:inherit"><b style="font-size:13px">${fmtDate(x.day)}</b><br><span class="xs muted">${x.places.slice(0, 4).join(', ') || 'Place not known'} · ${x.visits} visit${x.visits === 1 ? '' : 's'} · ${x.km} km · ${fmtTime(x.first)}–${fmtTime(x.last)}</span></a></li>`)}</ul>` : html`<p class="small muted" style="margin-top:8px">No positions in this month.</p>`}</section></div></div>` });
}

// ---------- near me ----------
export function nearPage(v: View, d: { sales: boolean }): Raw {
  return page(v, { title: 'Near me', navTab: 'near', headExtra: LEAFLET, subtitle: d.sales ? 'Customers, your open deals and your leads around where you are standing, nearest first.' : 'Customers around where you are standing, nearest first, with their open tickets.',
    body: html`<div class="near" data-near>
      <div class="row" style="gap:6px;flex-wrap:wrap;margin-bottom:12px" data-near-radius>${[2, 5, 10, 25, 50].map((k) => html`<button type="button" class="chip ${k === 5 ? 'on' : ''}" data-r="${k}">${k} km</button>`)}<button type="button" class="btn btn-sm" data-near-refresh style="margin-left:auto">Find again</button></div>
      <div id="near-out"><section class="card"><p class="small muted" data-near-wait>Finding where you are… If the phone asks, allow location for LoyalFlow.</p></section></div></div>` });
}
const KIND: Record<NearItem['kind'], [string, 'good' | 'accent' | 'violet']> = { customer: ['Customer', 'good'], deal: ['Open deal', 'violet'], lead: ['Lead', 'accent'] };
function nearRow(i: NearItem): Raw {
  const nav = i.lat !== null ? `https://www.google.com/maps/dir/?api=1&destination=${i.lat},${i.lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${i.name} ${i.city}`)}`;
  return html`<li class="near-row"><a href="${i.href}" class="near-main"><span class="row" style="gap:6px;flex-wrap:wrap">${pill(KIND[i.kind][0], KIND[i.kind][1])}<b>${i.name}</b></span><span class="xs muted">${[i.sub.replace(/^(Customer|Lead|Open deal)( · )?/, ''), i.city].filter(Boolean).join(' · ')}</span>${when(i.last, () => html`<span class="xs">${i.last}</span>`)}</a>
    <span class="near-km">${i.km === null ? html`<span class="xs muted">same town</span>` : html`<b>${i.km < 1 ? `${Math.round(i.km * 1000)} m` : `${i.km} km`}</b>${when(!i.exact, () => html`<span class="xs muted">about</span>`)}`}</span>
    <span class="near-act">${when(i.phone, () => html`<a class="btn btn-sm" href="tel:+91${i.phone}">Call</a>`)}<a class="btn btn-sm" href="${nav}" target="_blank" rel="noopener">Directions</a></span></li>`;
}
export function nearList(r: NearResult | null, lat: number, lng: number, error = ''): Raw {
  if (!r) return html`<section class="card">${notice('warn', error)}</section>`;
  const pins = r.items.filter((i) => i.lat !== null).slice(0, 80).map((i) => ({ lat: i.lat, lng: i.lng, n: i.name, k: i.kind }));
  return html`${when(r.items.length, () => html`<section class="card" style="padding:0;overflow:hidden"><div id="near-map" class="geo-map geo-map-sm" role="img" aria-label="Map of what is near you. The same places are listed below."></div><script type="application/json" id="near-data">${jsonScript({ me: { lat, lng }, pins })}</script></section>`)}
    <section class="card"><div class="card-head"><h2>Within ${r.radius} km${r.town ? ` · ${r.town}` : ''}</h2><b class="num">${r.items.length}</b></div>
      ${r.items.length ? html`<ul class="list near-list">${r.items.map(nearRow)}</ul>` : html`<p class="small muted" style="margin-top:8px">Nothing on record within ${r.radius} km that has a position. Try a wider distance${r.sameTown.length ? ', or see the same-town list below' : ''}.</p>`}</section>
    ${when(r.sameTown.length, () => html`<section class="card"><div class="card-head"><h2>Also in ${r.town}, position not known yet</h2><b class="num">${r.sameTown.length}</b></div><p class="xs muted" style="margin-top:4px">These get an exact position the first time someone saves a visit there.</p><ul class="list near-list">${r.sameTown.map(nearRow)}</ul></section>`)}`;
}

export function customerPlaceModal(c: Customer, states: string[]): Raw {
  return modal({ title: `Where is ${c.name}?`, body: html`<form class="form" data-ajax action="/customers/${c.id}/place" data-gps>
    <div class="grid grid-2">${field('City or town', input('city', { value: c.city || '', required: true }))}${field('Area or market', input('area', { value: c.area || '' }))}</div>
    <div class="grid grid-2">${field('PIN code', input('pincode', { value: c.pincode || '', placeholder: '6 digits' }))}${field('State', select('state', states.map((s) => ({ value: s, label: s, selected: s === c.state })), { blank: 'Work it out from the PIN or city' }))}</div>
    <label class="row" style="gap:8px;align-items:flex-start"><input type="checkbox" name="here" value="1" style="margin-top:3px"><span><b>I am at this customer’s place now</b><br><span class="xs muted">Saves the phone’s position as the exact spot, for Near me and directions.${c.geo_source === 'visit' ? ' An exact position is already saved.' : ''}</span></span></label>
    <div class="row" style="justify-content:flex-end">${button('Save', { type: 'submit', kind: 'primary' })}</div></form>` });
}
