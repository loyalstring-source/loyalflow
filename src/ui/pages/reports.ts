// Reports: one hub and one report screen for every module.
import { html, raw, when, type Raw } from '../../lib/html.ts';
import { page, modal, type View } from '../layout.ts';
import { reportsTheme } from './workspace.ts';
import { button, field, input, notice, empty, icon, avatar, hasPhoto, photoIdByName, pill, donut, trendLine, paceTone, statusTone, TONE_WORD } from '../components.ts';
import { MODULE_NAME, MENU_OF, type ReportDef, type ReportResult, type RunCtx, type Cell, type Column, type ModuleId } from '../../modules/reports/engine.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (d: string): string => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : d; };
export const money = (n: number): string => '₹' + Math.round(n).toLocaleString('en-IN');
export function cellText(c: Cell, col: Column): string {
  if (c == null || c === '') return '—';
  if (typeof c === 'object') return c.text;
  if (typeof c === 'number') return col.fmt === 'money' ? money(c) : col.fmt === 'pct' ? `${c}%` : col.fmt === 'num' ? c.toLocaleString('en-IN', { maximumFractionDigits: 1 }) : c.toLocaleString('en-IN');
  return col.fmt === 'date' ? day(c) : c;
}
const isNum = (col: Column): boolean => ['int', 'money', 'pct', 'num'].includes(col.fmt || '');
/** A person in a report comes with their photo, when they have one: by the link to their profile, or by their name. */
const faceFor = (text: string, href = ''): Raw => { const m = /^\/people\/([\w-]+)$/.exec(href); const id = m ? m[1] : photoIdByName(text); return id && (m || hasPhoto(id)) ? html`<span class="cell-face">${avatar(text, id)}</span>` : raw(''); };   // a linked person always gets an avatar (initials if no photo), so names line up
const cellHtml = (c: Cell, col: Column): Raw => (c && typeof c === 'object' ? html`${faceFor(c.text, c.href)}<a href="${c.href}">${c.text}</a>` : typeof c === 'string' && col.fmt !== 'date' && statusTone(c) ? pill(c, statusTone(c)!) : typeof c === 'string' ? html`${faceFor(c)}${cellText(c, col)}` : html`${cellText(c, col)}`);

const TONE: Record<string, string> = { sales: 'orange', support: 'blue', dev: 'violet', production: 'grey', company: 'navy', people: 'green', admin: 'grey' };
const ICON: Record<ModuleId, string> = { sales: 'star', support: 'ticket', dev: 'code', production: 'factory', finance: 'rupee', attendance: 'calendar', hiring: 'user', appraisals: 'star', sops: 'checklist', approvals: 'approval', dsr: 'checklist', assets: 'laptop', admin: 'settings' };

export function reportsHubPage(v: View, d: { reports: ReportDef[]; menu: string; floor?: boolean; views?: { name: string; href: string }[] }): Raw {
  const groups = [...new Set(d.reports.map((r) => r.module))];
  return page(v, {
    title: 'Reports', navTab: `reports:${d.menu || 'company'}`,
    subtitle: `${d.reports.length} report${d.reports.length === 1 ? '' : 's'} you can run. Each takes a date range and exports to Excel.`,
    actions: d.floor ? button('View from above', { href: '/reports' }) : when(d.menu && d.menu !== 'company', () => button('All reports', { href: '/reports' })),
    body: d.reports.length ? html`${reportsTheme()}${when(d.views?.length && !d.menu, () => html`<section class="card" id="saved"><div class="card-head"><h2>Your saved views</h2><a class="small" href="/reports/dictionary">What each measure means</a></div><ul class="list" style="margin-top:6px">${d.views!.map((x) => html`<li><a href="${x.href}" style="flex:1"><b style="font-size:13px">${x.name}</b></a>${button('Remove', { post: '/reports/views/delete', body: { name: x.name }, size: 'sm', kind: 'ghost' })}</li>`)}</ul></section>`)}${groups.map((g) => html`<section class="card"><div class="card-head"><h2 style="gap:10px"><span class="sq sq-sm sq-${TONE[MENU_OF[g]] || 'blue'}">${icon(ICON[g], 16)}</span>${MODULE_NAME[g]}</h2><span class="small muted">${d.reports.filter((r) => r.module === g).length}</span></div>
        <div class="report-grid">${d.reports.filter((r) => r.module === g).map((r) => html`<a class="report-link" href="/reports/${r.key}"><b>${r.title}</b><span class="small muted">${r.about}</span></a>`)}</div></section>`)}`
      : empty('There are no reports for your role here. Ask an administrator if you need one.', '📊')
  });
}

const short = (n: number, unit?: string): string => {
  const a = Math.abs(n); const f = (x: number): string => (x >= 100 ? x.toFixed(0) : x.toFixed(1).replace(/\.0$/, ''));
  const t = a >= 1e7 ? f(n / 1e7) + ' Cr' : a >= 1e5 ? f(n / 1e5) + ' L' : a >= 1e4 ? f(n / 1e3) + 'k' : n.toLocaleString('en-IN', { maximumFractionDigits: 1 });
  return unit === '₹' ? '₹' + t : t;
};
const isMonths = (labels: string[]): boolean => labels.length >= 2 && labels.every((l) => /^[A-Z][a-z]{2} \d{4}$/.test(l));

// Columns for a run of months: time reads left to right.
function columnChart(c: NonNullable<ReportResult['chart']>, fmt: (n: number) => string): Raw {
  const n = c.labels.length; const max = Math.max(...c.values);
  const step = Math.pow(10, Math.floor(Math.log10(max))); const top = Math.ceil(max / step) * step;
  const W = Math.max(900, n * 56), H = 210, L = 48, R = 12, T = 18, B = 30; const pw = W - L - R, ph = H - T - B; const slot = pw / n; const bw = Math.min(26, slot * 0.5);
  const y = (v: number): number => T + ph - (v / top) * ph; const every = Math.ceil(n / 12);
  return html`<svg class="colchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${c.title}. ${c.labels.map((l, i) => `${l}: ${fmt(c.values[i])}`).join('; ')}">
    <defs><linearGradient id="ccg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#3B8BEB"></stop><stop offset="1" stop-color="#0B5CAB"></stop></linearGradient><linearGradient id="ccg-now" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#F29A3A"></stop><stop offset="1" stop-color="#D9730D"></stop></linearGradient></defs>
    ${[0, 0.5, 1].map((g) => html`<line class="cc-grid" x1="${L}" x2="${W - R}" y1="${y(top * g).toFixed(1)}" y2="${y(top * g).toFixed(1)}"></line><text class="cc-axis" x="${L - 6}" y="${(y(top * g) + 3.5).toFixed(1)}" text-anchor="end">${short(top * g, c.unit)}</text>`)}
    ${c.labels.map((l, i) => { const v = c.values[i]; const x = L + slot * i + (slot - bw) / 2; const h = Math.max(v > 0 ? 2 : 0, T + ph - y(v)); const r = Math.min(4, h); const yy = T + ph - h;
      return html`<g class="cc-col"><title>${l}: ${fmt(v)}</title><rect class="cc-hit" x="${(L + slot * i).toFixed(1)}" y="${T}" width="${slot.toFixed(1)}" height="${ph}"></rect>
        ${when(v > 0, () => html`<path class="cc-bar ${i === n - 1 ? 'cc-now' : ''}" d="M${x.toFixed(1)} ${T + ph}V${(yy + r).toFixed(1)}q0 ${-r} ${r} ${-r}h${(bw - 2 * r).toFixed(1)}q${r} 0 ${r} ${r}V${T + ph}z"></path>`)}
        ${when(n <= 12 && v > 0, () => html`<text class="cc-val" x="${(x + bw / 2).toFixed(1)}" y="${(yy - 5).toFixed(1)}" text-anchor="middle">${short(v, c.unit)}</text>`)}
        ${when(i % every === 0, () => html`<text class="cc-axis" x="${(x + bw / 2).toFixed(1)}" y="${H - 10}" text-anchor="middle">${n > 6 ? l.replace(/ \d\d(\d\d)$/, " '$1") : l}</text>`)}</g>`; })}
  </svg>`;
}

function barChart(c: NonNullable<ReportResult['chart']>): Raw {
  const max = Math.max(0, ...c.values); if (!c.labels.length || max <= 0) return html``;
  const fmt = (n: number): string => (c.unit === '₹' ? money(n) : n.toLocaleString('en-IN', { maximumFractionDigits: 1 }) + (c.unit && c.unit !== '₹' ? ' ' + c.unit : ''));
  const total = c.values.reduce((a, b) => a + b, 0); const share = c.unit !== 'days' && c.labels.length > 1;
  return html`<section class="card"><div class="card-head"><h2>${c.title}</h2></div>
    ${isMonths(c.labels) ? columnChart(c, fmt) : html`<div class="hbars" role="img" aria-label="${c.title}. ${c.labels.map((l, i) => `${l}: ${fmt(c.values[i])}`).join('; ')}">${c.labels.map((l, i) => html`<div class="hbar" title="${l}: ${fmt(c.values[i])}"><span class="hbar-label">${l}</span><span class="hbar-track"><span class="hbar-fill" style="width:${Math.max(c.values[i] > 0 ? 0.6 : 0, (c.values[i] / max) * 100).toFixed(1)}%;background:hsl(212 78% ${(70 - (c.values[i] / max) * 32).toFixed(0)}%)"></span></span><span class="hbar-value num">${fmt(c.values[i])}${when(share && total > 0, () => html` <span class="hbar-share">${Math.round((c.values[i] / total) * 100)}%</span>`)}</span></div>`)}</div>`}</section>`;
}

// One card for each person against the month's target: a ring for the percentage, a bar with the target marked on it, and the daily trend.
function peopleCards(r: ReportResult): Raw {
  const ppl = r.people!; const now = new Date();
  return html`<section class="card"><div class="card-head"><h2>${r.peopleTitle || 'Each person'}</h2><span class="pp-key"><i class="pp-k-good"></i>Target met<i class="pp-k-warn"></i>On the way<i class="pp-k-crit"></i>Behind for this date</span></div>
    <div class="pp-grid">${ppl.map((p) => { const pct = p.target ? Math.round((p.value / p.target) * 100) : null; const tone = paceTone(pct, now); const scale = Math.max(p.target || 0, p.value, 1); const mark = p.target ? (p.target / scale) * 100 : null;
      return html`<a class="pp-card pp-${tone}" href="/people/${p.id}" title="${p.name}: ${money(p.value)} collected${p.target ? ` of ${money(p.target)}` : ', no target set'}">
        <div class="pp-top">${donut(pct, { tone, size: 62, label: pct == null ? `${p.name}: no target` : `${p.name}: ${pct}% of target` })}<div class="pp-who"><span class="pp-name">${avatar(p.name, p.id)}<b>${p.name}</b></span>${pill(TONE_WORD[tone], tone === 'good' ? 'good' : tone === 'crit' ? 'crit' : tone === 'warn' ? 'warn' : 'ink')}</div></div>
        <div class="pp-fig"><b class="num">${money(p.value)}</b><span class="muted">${p.target ? `of ${money(p.target)}` : 'no target set'}</span></div>
        <div class="pp-track" aria-hidden="true"><i class="pp-fill" style="width:${((p.value / scale) * 100).toFixed(1)}%"></i>${when(mark != null, () => html`<i class="pp-mark" style="left:${mark!.toFixed(1)}%"></i>`)}</div>
        <div class="pp-trend">${trendLine(p.trend, { w: 150, h: 32, color: tone === 'good' ? 'var(--good)' : tone === 'crit' ? 'var(--crit)' : tone === 'warn' ? '#C28A1A' : '#8A8A8A', label: `${p.name}: collections on each of the last 30 days` })}<span class="xs muted">Last 30 days<br>Today ${money(p.today)} · week ${money(p.week)}</span></div></a>`; })}</div></section>`;
}

// Headline figures: the totals line as tiles, or the size and the biggest item when a report has no totals.
function kpiTiles(r: ReportResult): Raw {
  const tiles: { label: string; value: string; pct?: number }[] = [];
  if (r.totals) r.totals.forEach((c, i) => { if (i > 0 && typeof c === 'number' && tiles.length < 5) tiles.push({ label: r.columns[i].header, value: cellText(c, r.columns[i]), pct: r.columns[i].fmt === 'pct' ? c : undefined }); });
  if (!tiles.length) {
    tiles.push({ label: r.rows.length === 1 ? 'Line' : 'Lines', value: r.rows.length.toLocaleString('en-IN') });
    const ch = r.chart; if (ch && ch.values.length > 1 && Math.max(...ch.values) > 0) { const i = ch.values.indexOf(Math.max(...ch.values)); tiles.push({ label: 'Highest', value: ch.labels[i] }); }
  }
  return html`<div class="kpis kpis-colour">${tiles.map((t, i) => html`<div class="kpi kpi-c${(i % 5) + 1}"><span class="kpi-label">${t.label}</span><b class="kpi-value num">${t.value}</b>${when(t.pct != null, () => html`<span class="meter" aria-hidden="true"><span style="width:${Math.max(0, Math.min(100, t.pct!))}%"></span></span>`)}</div>`)}</div>`;
}

export interface ReportPageData { def: ReportDef; result: ReportResult; ctx: RunCtx; siblings: ReportDef[]; departments: { id: string; name: string }[]; people: { id: string; full_name: string }[]; ranges: { label: string; from: string; to: string }[]; query: string; saveHref?: string }
export function reportPage(v: View, d: ReportPageData): Raw {
  const { def, result: r, ctx } = d; const menu = MENU_OF[def.module];
  // Shade the first count or money column so the big lines stand out.
  const barCol = r.rows.length > 1 ? r.columns.findIndex((c, i) => i > 0 && (c.fmt === 'int' || c.fmt === 'money') && r.rows.some((row) => typeof row[i] === 'number' && (row[i] as number) > 0)) : -1;
  // Every other count or money column is tinted by size: the darker the cell, the bigger the figure in that column.
  const heat = r.columns.map((c, i) => (i > 0 && i !== barCol && r.rows.length > 2 && (c.fmt === 'int' || c.fmt === 'money') ? Math.max(0, ...r.rows.map((row) => (typeof row[i] === 'number' ? (row[i] as number) : 0))) : 0));
  const barMax = barCol < 0 ? 1 : Math.max(...r.rows.map((row) => (typeof row[barCol] === 'number' ? (row[barCol] as number) : 0)));
  return page(v, {
    title: def.title, navTab: `reports:${menu}`, subtitle: def.about,
    actions: html`${when(d.saveHref, () => button('Save this view', { modal: `/reports/views/new?href=${encodeURIComponent(d.saveHref!)}`, icon: 'star' }))}${button('Export to Excel', { href: `/reports/${def.key}.xlsx${d.query}`, icon: 'download' })}${button('Print', { cls: 'js-print' })}`,
    body: html`${reportsTheme()}<div class="report-layout">
      <nav class="card report-side" aria-label="${MODULE_NAME[def.module]} reports"><h3>${MODULE_NAME[def.module]}</h3>${d.siblings.map((s) => html`<a href="/reports/${s.key}${d.query}" class="${s.key === def.key ? 'active' : ''}">${s.title}</a>`)}<a href="${menu === 'company' ? '/reports' : `/reports?module=${menu}`}" class="report-back">All ${menu === 'company' ? '' : MODULE_NAME[def.module].toLowerCase() + ' '}reports</a></nav>
      <div class="report-main">
        <form class="card report-filters" method="get" action="/reports/${def.key}">
          ${when(!def.noRange, () => html`<label>From<input class="input" type="date" name="from" value="${ctx.from}"></label><label>To<input class="input" type="date" name="to" value="${ctx.to}"></label>`)}
          ${when(def.filters.includes('department'), () => html`<label>Department<select class="input" name="department"><option value="">All</option>${d.departments.map((x) => html`<option value="${x.id}" ${when(x.id === ctx.departmentId, 'selected')}>${x.name}</option>`)}</select></label>`)}
          ${when(def.filters.includes('person'), () => html`<label>Person<select class="input" name="person"><option value="">Everyone</option>${d.people.map((x) => html`<option value="${x.id}" ${when(x.id === ctx.personId, 'selected')}>${x.full_name}</option>`)}</select></label>`)}
          ${when(!def.noRange || def.filters.length, () => html`<button class="btn btn-primary" type="submit">Show</button>`)}
          ${when(!def.noRange, () => html`<span class="report-quick">${d.ranges.map((q) => html`<a class="chip ${q.from === ctx.from && q.to === ctx.to ? 'on' : ''}" href="/reports/${def.key}?range=${q.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}${ctx.departmentId ? `&department=${ctx.departmentId}` : ''}${ctx.personId ? `&person=${ctx.personId}` : ''}">${q.label}</a>`)}</span>`)}
        </form>
        ${when(ctx.people, () => notice('accent', 'You are seeing your own team. People with company-wide access see everyone.'))}
        ${when(r.note, () => html`<p class="small muted" style="margin:0 2px">${r.note}</p>`)}
        ${when(r.rows.length, () => kpiTiles(r))}
        ${when(r.people?.length, () => peopleCards(r))}
        ${when(r.chart && r.rows.length && !r.people?.length, () => barChart(r.chart!))}
        <section class="card"><div class="card-head"><h2>${r.rows.length} ${r.rows.length === 1 ? 'line' : 'lines'}</h2>${when(!def.noRange, () => html`<span class="small muted">${day(ctx.from)} to ${day(ctx.to)}</span>`)}</div>
          ${r.rows.length ? html`<div class="table-wrap"><table><thead><tr>${r.columns.map((c) => html`<th class="${isNum(c) ? 'num' : ''}" style="${isNum(c) ? 'text-align:right' : ''}">${c.header}</th>`)}</tr></thead>
            <tbody>${r.rows.map((row) => html`<tr>${row.map((c, i) => { const col = r.columns[i]; const n = isNum(col);
              if (n && col.fmt === 'pct' && typeof c === 'number') return html`<td class="num" style="text-align:right;white-space:nowrap">${cellText(c, col)}<span class="meter meter-cell" aria-hidden="true"><span style="width:${Math.max(0, Math.min(100, c))}%"></span></span></td>`;
              const bar = i === barCol && typeof c === 'number' && c > 0 ? `background:linear-gradient(to left,#DCEBFB ${((c / barMax) * 100).toFixed(1)}%,transparent 0) no-repeat;` : heat[i] && typeof c === 'number' && c > 0 ? `background-color:rgba(31,111,208,${(0.03 + 0.19 * (c / heat[i])).toFixed(3)});` : '';
              return html`<td class="${n ? 'num' : ''}" style="${bar}${n ? 'text-align:right;white-space:nowrap' : ''}">${cellHtml(c, col)}</td>`; })}</tr>`)}</tbody>
            ${when(r.totals, () => html`<tfoot><tr>${r.totals!.map((c, i) => html`<td class="${isNum(r.columns[i]) ? 'num' : ''}" style="font-weight:700;border-top:2px solid var(--ink);${isNum(r.columns[i]) ? 'text-align:right;white-space:nowrap' : ''}">${c == null ? '' : cellText(c, r.columns[i])}</td>`)}</tr></tfoot>`)}</table></div>`
            : empty('Nothing in this period. Try a longer date range.', '🗓️')}</section>
      </div></div>
      <script>document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('.js-print')) window.print(); });</script>`
  });
}

export function saveViewModal(href: string): Raw {
  return modal({ title: 'Save this view', body: html`<form class="form" data-ajax action="/reports/views"><input type="hidden" name="href" value="${href}">
    ${field('Name', input('name', { required: true, placeholder: 'For example: Sales, this month' }), 'Only you see your saved views. A period such as "This month" moves with the calendar.')}
    <div class="row" style="justify-content:flex-end;gap:8px">${button('Save', { type: 'submit', kind: 'primary' })}</div></form>` });
}

export interface DictData { measures: { name: string; dept: string; help: string; unit: string; kind: string; direction: string }[]; kpis: { name: string; dept: string; help: string; period: string; direction: string; manual: boolean }[]; reports: { key: string; title: string; about: string; module: ModuleId }[] }
export function dictionaryPage(v: View, d: DictData): Raw {
  const depts = [...new Set(d.measures.map((m) => m.dept))]; const better = (x: string): string => (x === 'up' ? 'Higher is better' : x === 'down' ? 'Lower is better' : '');
  const mods = [...new Set(d.reports.map((r) => r.module))];
  return page(v, { title: 'What each measure means', navTab: 'reports:company', subtitle: 'Every figure on the overview, the department pages and the reports, in plain words: what is counted, over what period, and which direction is good.',
    actions: button('Back to reports', { href: '/reports?view=list' }),
    body: html`${reportsTheme()}
      <section class="card"><h2>How to read the status</h2><dl class="rx-dict">
        <dt>On track, Watch, Behind</dt><dd>Each measure is compared with its own target for the month, taking into account how many working days have gone. On track means the month is heading to meet the target; Watch means it is slightly short; Behind means it will miss unless something changes.</dd>
        <dt>No data yet</dt><dd>Nothing has been recorded for this measure in the period. It is never shown as zero, because zero would look like a bad result.</dd>
        <dt>Not collected yet</dt><dd>LoyalFlow does not record this at all today. It is listed so that the gap is visible.</dd>
        <dt>No combined company score</dt><dd>Departments measure different things in different units, so they are never added into one number. The overview counts how many departments are meeting their own targets.</dd></dl></section>
      <section class="card"><div class="card-head"><h2>Monthly measures with targets</h2><span class="small muted">${d.measures.length} measures</span></div>
        ${depts.map((dn) => html`<h3 style="margin-top:16px">${dn}</h3><dl class="rx-dict">${d.measures.filter((m) => m.dept === dn).map((m) => html`<dt>${m.name}</dt><dd>${m.help}<small>${m.kind === 'rate' ? 'A percentage for the month' : 'Adds up over the month'} · ${better(m.direction)}</small></dd>`)}</dl>`)}</section>
      <section class="card"><div class="card-head"><h2>Weekly and live indicators</h2><span class="small muted">${d.kpis.length} indicators</span></div>
        <dl class="rx-dict">${d.kpis.map((k) => html`<dt>${k.name}</dt><dd>${k.help || 'No description written yet.'}<small>${k.period === 'week' ? 'This week' : k.period === 'month' ? 'This month' : 'Right now'}${better(k.direction) ? ` · ${better(k.direction)}` : ''}${k.manual ? ' · Entered by hand' : ''}</small></dd>`)}</dl></section>
      ${when(d.reports.length, () => html`<section class="card"><div class="card-head"><h2>Reports you can run</h2><span class="small muted">${d.reports.length} reports</span></div>
        ${mods.map((mo) => html`<h3 style="margin-top:16px">${MODULE_NAME[mo]}</h3><dl class="rx-dict">${d.reports.filter((r) => r.module === mo).map((r) => html`<dt><a href="/reports/${r.key}">${r.title}</a></dt><dd>${r.about}</dd>`)}</dl>`)}</section>`)}` });
}
