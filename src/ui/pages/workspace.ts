// The reporting workspace pages: company overview (the home page for the leadership team) and the department report,
// which opens as a floating panel over the overview and also stands as a page of its own.
import { html, raw, when, type Raw } from '../../lib/html.ts';
import { page, type View } from '../layout.ts';
import { avatar, hasPhoto, teamColor } from '../components.ts';
import { ASSET_V } from '../layout.ts';
import type { Overview, DeptReport, DeptLine, Status } from '../../modules/reports/workspace.ts';
import type { ChartCard, Attention } from '../../modules/brief/service.ts';
import { monthName, dayLabel } from '../../modules/brief/service.ts';
import type { Tile } from '../../modules/kpi/engine.ts';

/** Loads the reporting stylesheet. Its indigo accent applies to reporting pages only. */
export const reportsTheme = (): Raw => html`<link rel="stylesheet" href="/static/reports.css?v=${ASSET_V}"><i class="rx-theme" hidden></i>`;

const ST: Record<Status, [cls: string, glyph: string, word: string]> = { good: ['good', '✓', 'On track'], warn: ['warn', '!', 'Watch'], crit: ['crit', '▼', 'Behind'], none: ['none', '–', 'No data yet'] };
/** Status is always a colour, a symbol and a word together. */
export const statusTag = (s: Status, word?: string): Raw => html`<span class="rx-tag rx-${ST[s][0]}"><span aria-hidden="true">${ST[s][1]}</span>${word || ST[s][2]}</span>`;
const initials = (name: string): string => { const w = name.replace(/&/g, ' ').split(/\s+/).filter(Boolean); return (w.length > 1 ? w[0][0] + w[1][0] : name.slice(0, 2)).toUpperCase(); };
const nums = (l: (number | null)[]): number[] => l.filter((x): x is number => x !== null && Number.isFinite(x));

function spark(values: (number | null)[], w = 120, h = 44): Raw {
  const v = nums(values); if (v.length < 2) return raw('');
  const lo = Math.min(...v), hi = Math.max(...v), r = hi - lo || 1;
  const pts = v.map((x, i) => [(i * w) / (v.length - 1), h - 6 - ((x - lo) / r) * (h - 12)]);
  const d = 'M' + pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' L');
  return raw(`<svg class="rx-spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path d="${d} L${w},${h} L0,${h} Z" fill="currentColor" opacity=".09"/><path class="rx-draw" pathLength="1" d="${d}" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="${pts[pts.length - 1][0].toFixed(1)}" cy="${pts[pts.length - 1][1].toFixed(1)}" r="3" fill="currentColor"/></svg>`);
}
function ring(pct: number | null, big: string, label: string, size = 184): Raw {
  const r = size / 2 - 11, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct ?? 0));
  const fs = big.length > 8 ? 26 : big.length > 6 ? 30 : 36;
  return raw(`<svg class="rx-ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${big} ${label}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--rx-track)" stroke-width="9"/>
    <circle class="rx-sweep" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--rx-accent)" stroke-width="9" stroke-linecap="round" stroke-dasharray="${((c * p) / 100).toFixed(1)} ${c.toFixed(1)}" style="--rx-c:${c.toFixed(1)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
    <text x="50%" y="48%" text-anchor="middle" font-size="${fs}" font-weight="700" fill="var(--rx-ink)" letter-spacing="-1">${escapeXml(big)}</text><text x="50%" y="62%" text-anchor="middle" font-size="${label.length > 22 ? 10.5 : 12.5}" fill="var(--rx-t2)">${escapeXml(label)}</text></svg>`);
}
const escapeXml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const short = (n: number, money?: boolean): string => { const a = Math.abs(n); const f = (x: number): string => (x >= 100 ? x.toFixed(0) : x.toFixed(1).replace(/\.0$/, '')); return (money ? '₹' : '') + (a >= 1e7 ? f(n / 1e7) + ' Cr' : a >= 1e5 ? f(n / 1e5) + ' L' : a >= 1000 && money ? f(n / 1000) + 'k' : String(Math.round(n * 10) / 10)); };

/** A trend chart from figures the overview already holds. Every point can be reached by keyboard and is read out; the same numbers sit in a table underneath. */
function trend(c: ChartCard): Raw {
  if (c.type === 'hbars') {
    const max = Math.max(1, ...c.series[0]);
    return html`<div class="rx-rows">${c.labels.map((l, i) => html`<div class="rx-hrow"><span>${l}</span><span class="rx-bar"><b style="width:${Math.round((c.series[0][i] / max) * 100)}%"></b></span><b class="rx-num">${c.series[0][i]}${c.unit || ''}</b></div>`)}</div>`;
  }
  const w = 1040, h = 240, all = c.series.flat(); const lo0 = Math.min(0, ...all), hi0 = Math.max(...all, c.top || 0, 1); const pad = (hi0 - lo0) * 0.12; const lo = lo0, hi = hi0 + pad;
  const n = c.labels.length; const X = (i: number): number => 56 + (n > 1 ? (i * (w - 96)) / (n - 1) : (w - 96) / 2); const Y = (v: number): number => 14 + ((hi - v) / (hi - lo || 1)) * (h - 60);
  const grid = [0, 1, 2, 3].map((k) => lo + ((hi0 - lo) * k) / 3).map((t) => `<text x="44" y="${(Y(t) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--rx-mut)">${escapeXml(short(t, c.money))}${c.unit && !c.money ? escapeXml(c.unit) : ''}</text><line x1="56" x2="${w - 40}" y1="${Y(t).toFixed(1)}" y2="${Y(t).toFixed(1)}" stroke="var(--rx-line)"/>`).join('');
  const xs = c.labels.map((l, i) => `<text x="${X(i).toFixed(1)}" y="${h - 12}" text-anchor="middle" font-size="11.5" fill="var(--rx-t2)">${escapeXml(l)}</text>`).join('');
  const line = (s: number[]): string => 'M' + s.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(' L');
  const main = c.series[0]; const second = c.series[1];
  const dots = main.map((v, i) => `<circle class="rx-pt" tabindex="0" role="img" cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="5" data-tip="${escapeXml(`${c.labels[i]}|${short(v, c.money)}${c.unit && !c.money ? c.unit : ''} ${c.names[0] || ''}|${second ? `${short(second[i], c.money)}${c.unit && !c.money ? c.unit : ''} ${c.names[1] || ''}` : ''}`)}" aria-label="${escapeXml(`${c.labels[i]}: ${short(v, c.money)} ${c.names[0] || ''}${second ? `, ${short(second[i], c.money)} ${c.names[1] || ''}` : ''}`)}"/>`).join('');
  return html`<div class="rx-chart">${raw(`<svg width="100%" viewBox="0 0 ${w} ${h}" role="group" aria-label="${escapeXml(c.title)}">${grid}
      <path d="${line(main)} L${X(n - 1).toFixed(1)},${h - 34} L${X(0).toFixed(1)},${h - 34} Z" fill="var(--rx-accent)" opacity=".08"/><path class="rx-draw" pathLength="1" d="${line(main)}" fill="none" stroke="var(--rx-accent)" stroke-width="2.2"/>
      ${second ? `<path d="${line(second)}" fill="none" stroke="var(--rx-accent2)" stroke-width="1.8" stroke-dasharray="5 5"/>` : ''}${dots}${xs}</svg>`)}
    <div class="rx-legend">${c.names.map((nm, i) => html`<span><i class="${i ? 'dash' : ''}"></i>${nm}</span>`)}${when(c.note, () => html`<span class="rx-mut">${c.note}</span>`)}</div>
    <details class="rx-table"><summary>Show as a table</summary><table><tr><th></th>${c.names.map((nm) => html`<th>${nm}</th>`)}</tr>${c.labels.map((l, i) => html`<tr><td>${l}</td>${c.series.map((s) => html`<td class="rx-num">${short(s[i], c.money)}${c.unit && !c.money ? c.unit : ''}</td>`)}</tr>`)}</table></details></div>`;
}

const alertRow = (a: Attention): Raw => html`<div class="rx-alert"><span class="rx-glyph rx-${a.tone}" aria-hidden="true">${a.tone === 'crit' ? '▼' : '!'}</span><div><b>${a.title}</b><span>${a.tag} · ${a.team}${a.sub ? ` · ${a.sub}` : ''}</span></div>${when(a.href, () => html`<a class="rx-btn" href="${a.href}">Open</a>`)}</div>`;

let rowSuffix = '';
function deptRow(l: DeptLine, i: number): Raw {
  return html`<a class="rx-lrow" href="/reports/dept/${l.code}${rowSuffix}" data-rx-pop style="--i:${i}" aria-label="${l.name}: ${l.lead ? `${l.lead.value}, ${ST[l.status][2]}` : 'no data yet'}. Opens the department report.">
    <span class="rx-ini" style="background:${teamColor(l.code)};color:#fff">${initials(l.name)}</span>
    <span class="rx-who"><b>${l.name}</b><span>${l.sub}</span></span>
    <span class="rx-val rx-num">${l.lead ? l.lead.value : '—'}${when(l.prev !== undefined, () => html`<small class="rx-prev">${l.prev ? `${monthName(l.prev.label, true).slice(0, 3)}: ${l.prev.value}` : 'Earlier: no data'}</small>`)}</span>
    <span class="rx-barwrap"><span class="rx-bar"><b class="rx-b-${l.status}" style="width:${l.lead && l.lead.pct !== null ? Math.max(2, Math.min(100, l.lead.pct)) : 0}%"></b></span><small class="rx-pctnum">${l.lead && l.lead.pct !== null ? `${Math.round(l.lead.pct)}%` : ''}</small></span>
    ${statusTag(l.status)}<span class="rx-chev" aria-hidden="true">›</span></a>`;
}

export interface OverviewPageData { o: Overview; approvals: { id: string; title: string }[]; canSet: boolean; now: Date; months?: string[]; views?: { name: string; href: string }[] }
export function overviewPage(v: View, d: OverviewPageData): Raw {
  const o = d.o; rowSuffix = o.past ? `?month=${o.month}` : ''; const first = v.user.full_name.split(' ')[0]; const hr = new Date(d.now.getTime() + 330 * 60000).getUTCHours();
  const measured = o.lines.length - o.counts.none; const rest = [o.counts.warn ? `${o.counts.warn} to watch` : '', o.counts.crit ? `${o.counts.crit} behind` : '', o.counts.none ? `${o.counts.none} not reporting yet` : ''].filter(Boolean).join(' · ');
  return page(v, {
    title: 'Company overview', navTab: 'overview', wide: true, bare: true,
    body: html`${reportsTheme()}<div class="rx">
      <div class="rx-top"><form class="rx-period rx-pick" method="get" action="/overview"><label>Period <select name="month" onchange="this.form.submit()" aria-label="Month">${(d.months || [o.month]).map((m, i) => html`<option value="${i === 0 ? '' : m}" ${when(m === o.month, 'selected')}>${monthName(m, true)}${i === 0 ? ' to date' : ''}</option>`)}</select></label>${when(!!o.compare, () => html`<input type="hidden" name="compare" value="1">`)}<span>${o.past ? 'Finished month' : `Working day ${o.elapsed} of ${o.workdays}`}</span></form>
        <a class="rx-btn ${o.compare ? 'rx-fill' : 'rx-quiet'}" href="/overview?${o.past ? `month=${o.month}&` : ''}${o.compare ? '' : 'compare=1'}" aria-pressed="${o.compare ? 'true' : 'false'}">${o.compare ? `Comparing with ${monthName(o.compare, true)}` : 'Compare with the month before'}</a>
        <details class="rx-views"><summary class="rx-btn rx-quiet">Saved views${d.views?.length ? ` (${d.views.length})` : ''}</summary><div class="rx-views-list">${(d.views || []).map((x) => html`<a href="${x.href}">${x.name}</a>`)}<button type="button" class="rx-views-add" data-modal="/reports/views/new?href=${encodeURIComponent(`/overview?${o.past ? `month=${o.month}&` : ''}${o.compare ? 'compare=1' : ''}`.replace(/[?&]$/, ''))}">Save this view</button>${when(d.views?.length, () => html`<a href="/reports?view=list#saved">Manage</a>`)}</div></details><a class="rx-btn rx-quiet" href="/reports?view=list">All reports</a>${when(d.canSet, () => html`<a class="rx-btn rx-quiet" href="/targets">Targets</a>`)}<a class="rx-btn rx-quiet" href="/overview?view=wall">Wall display</a></div>
      <p class="rx-eyebrow">Good ${hr < 12 ? 'morning' : hr < 17 ? 'afternoon' : 'evening'}, ${first}</p><h1>Company overview</h1>
      <div class="rx-hero">${ring(o.lines.length ? (o.counts.good / o.lines.length) * 100 : 0, `${o.counts.good} of ${o.lines.length}`, 'departments on track')}
        <div><p class="rx-delta">${measured} of ${o.lines.length} departments reporting</p><p class="rx-lede">${rest || 'Every department is on track'}</p>
        <p class="rx-fine">A count of departments meeting their own targets for ${monthName(o.month, true)}. Departments measure different things, so no combined score is shown.</p></div></div>
      ${when(o.cards.length, () => html`<div class="rx-g${Math.min(4, o.cards.length)}">${o.cards.map((c, i) => html`<a class="rx-card rx-metric" href="${c.href}" data-rx-pop style="--i:${i}"><h3>${c.name}</h3><div class="rx-mrow"><div><div class="rx-big rx-num">${c.value}</div><div class="rx-sub rx-s-${c.status}">${c.sub}</div></div>${spark(c.weeks)}</div><div class="rx-src">${c.source}</div></a>`)}</div>`)}
      <section class="rx-card rx-gap"><div class="rx-head"><h2>Departments against their own targets</h2><span class="rx-mut">Click a department to open its report · ${monthName(o.month, true)} to date</span></div>
        <div class="rx-list">${o.lines.map(deptRow)}</div></section>
      <div class="rx-two rx-gap">
        <section class="rx-card"><div class="rx-head"><h2>What changed since last week</h2><span class="rx-mut">Largest moves first</span></div>
          ${o.changes.length ? html`<table class="rx-t"><tr><th>Change</th><th>Department</th><th>Last week</th><th>This week</th></tr>${o.changes.map((c) => html`<tr><td><b>${c.title}</b></td><td><a href="/reports/dept/${c.code}" data-rx-pop>${c.dept}</a></td><td class="rx-num">${c.before}</td><td class="rx-num">${c.after} <span class="rx-s-${c.good ? 'good' : 'crit'}" aria-label="${c.up ? 'up' : 'down'}, ${c.good ? 'better' : 'worse'}">${c.up ? '↑' : '↓'}</span></td></tr>`)}</table>`
            : html`<p class="rx-empty">${o.past ? 'Week-by-week changes are shown for the current month only.' : 'Nothing has two weeks of figures to compare yet.'}</p>`}</section>
        <div class="rx-stack">
          <section class="rx-card"><div class="rx-head"><h2>Needs attention</h2>${when(o.quiet, () => html`<span class="rx-mut">${o.quiet} ${o.quiet === 1 ? 'team has' : 'teams have'} nothing to flag</span>`)}</div>
            ${o.attention.length ? html`${o.attention.slice(0, 5).map(alertRow)}${when(o.attention.length > 5, () => html`<details class="rx-more"><summary>See all ${o.attention.length}</summary>${o.attention.slice(5).map(alertRow)}</details>`)}` : html`<p class="rx-empty">${o.past ? 'Alerts are live, so they are shown for the current month only.' : 'Nothing needs attention right now.'}</p>`}</section>
          ${when(d.approvals.length, () => html`<section class="rx-card"><div class="rx-head"><h2>Waiting for your approval</h2><a class="rx-mut" href="/approvals">See all ${d.approvals.length}</a></div>
            ${d.approvals.slice(0, 3).map((a) => html`<div class="rx-alert"><span class="rx-glyph rx-warn" aria-hidden="true">!</span><div><b>${a.title}</b></div><a class="rx-btn" href="/approvals">Open</a></div>`)}</section>`)}
        </div></div>
      <div class="rx-foot"><span>${o.past ? `Figures for the whole of ${monthName(o.month, true)}` : `Figures as of ${dayLabel(o.day)}, worked out when the page opens`}</span><a href="/reports/dictionary">What each measure means</a></div>
      <dialog class="rx-pop" id="rx-pop" aria-label="Department report"><div class="rx-pop-body" id="rx-pop-body"></div></dialog>
    </div>`
  });
}

const tileCard = (t: Tile, i: number): Raw => html`<div class="rx-card rx-metric" style="--i:${i}"><h3>${t.name}</h3><div class="rx-mrow"><div><div class="rx-big rx-num">${t.display}</div><div class="rx-sub rx-s-${t.rag === 'neutral' ? 'none' : t.rag}">${t.targetDisplay === 'not set' ? t.delta || 'No target set' : `Target ${t.targetDisplay}${t.delta ? ` · ${t.delta}` : ''}`}</div></div>${spark(t.series.map((p) => p.value))}</div><div class="rx-src">${t.definition || ''}${t.manual ? ' Typed in by hand.' : ''}</div></div>`;

/** The department report. `panel` is the floating version shown over the overview. */
export function deptBody(r: DeptReport, panel: boolean): Raw {
  const cards = [...r.rows.map((x, i) => html`<a class="rx-card rx-metric" ${x.report ? html`href="${x.report}"` : ''} style="--i:${i}"><h3>${x.name}</h3><div class="rx-mrow"><div><div class="rx-big rx-num">${x.value}</div><div class="rx-sub rx-s-${x.status}">${x.outlook ? `${x.outlook} · ` : ''}target ${x.target}</div></div>${spark(x.weeks)}</div><div class="rx-src">${x.help}</div></a>`), ...r.tiles.map((t, i) => tileCard(t, i + r.rows.length))].slice(0, 3);
  const max = r.breakdown ? Math.max(1, ...r.breakdown.rows.map((x) => Math.abs(x.n))) : 1;
  return html`<div class="rx-dept">
    <div class="rx-dhead"><div><p class="rx-eyebrow">Department report${r.head ? ` · led by ${r.head}` : ''} · ${monthName(r.month, true)} to date</p><h1 id="rx-dept-title">${r.name}</h1></div>
      <div class="rx-dctl">${statusTag(r.status)}${panel ? html`<a class="rx-btn rx-quiet" href="/reports/dept/${r.code}">Open as a page</a><button class="rx-btn rx-quiet rx-x" type="button" data-rx-close aria-label="Close">✕</button>` : html`<a class="rx-btn rx-quiet" href="/">Company overview</a>`}</div></div>
    ${when(r.note, () => html`<p class="rx-fine" style="margin-top:8px">${r.note}</p>`)}
    ${r.primary ? html`<div class="rx-hero">${ring(r.primary.pct, r.primary.value, `of ${r.primary.target} target`)}
        <div><p class="rx-delta">${r.primary.name}</p><p class="rx-lede">${r.primary.outlook || `${r.primary.pct ?? 0}% of target`}</p><p class="rx-fine">${r.primary.help}</p></div></div>`
      : html`<div class="rx-nodata"><b>No data yet</b><span>${r.reason}. This is shown as “no data”, not as zero.</span></div>`}
    ${when(cards.length, () => html`<div class="rx-g${cards.length}">${cards}</div>`)}
    ${r.charts.map((c) => html`<section class="rx-card rx-gap"><div class="rx-head"><h2>${c.title}</h2>${when(c.report, () => html`<a class="rx-mut" href="${c.report}">Open the report</a>`)}</div>${trend(c)}</section>`)}
    <div class="rx-two rx-gap">
      <section class="rx-card"><div class="rx-head"><h2>${r.breakdown ? r.breakdown.title : 'Breakdown'}</h2>${when(r.breakdown, () => html`<a class="rx-mut" href="${r.breakdown!.href}">${r.breakdown!.period} · all rows</a>`)}</div>
        ${r.breakdown ? html`<div class="rx-rows">${r.breakdown.rows.map((x) => html`<div class="rx-hrow"><span class="rx-person">${(() => { const m = /^\/people\/([\w-]+)$/.exec(x.href || ''); return m && hasPhoto(m[1]) ? avatar(x.label, m[1]) : raw(''); })()}${x.href ? html`<a href="${x.href}">${x.label}</a>` : x.label}</span><span class="rx-bar"><b style="width:${Math.round((Math.abs(x.n) / max) * 100)}%"></b></span><b class="rx-num">${x.value}</b></div>`)}</div>`
          : r.detail ? html`<p class="rx-empty">Nothing recorded for this month yet.</p>` : html`<div class="rx-nodata"><b>Team totals only</b><span>The breakdown behind these figures is for ${r.head || 'the team lead'} and the leadership team.</span></div>`}</section>
      <div class="rx-stack">
        <section class="rx-card"><div class="rx-head"><h2>Needs attention</h2></div>${r.attention.length ? r.attention.slice(0, 4).map(alertRow) : html`<p class="rx-empty">Nothing needs attention in this department right now.</p>`}</section>
        <section class="rx-card"><div class="rx-head"><h2>Next actions</h2></div><div class="rx-acts">${r.actions.map(([label, href], i) => html`<a class="rx-btn ${i === 0 ? 'rx-fill' : ''}" href="${href}">${label}</a>`)}</div></section>
      </div></div>
    ${when(r.reports.length, () => html`<section class="rx-card rx-gap"><div class="rx-head"><h2>All ${r.name} reports</h2><span class="rx-mut">${r.reports.length} detailed reports, each with Excel export</span></div><div class="rx-chips">${r.reports.map((x) => html`<a href="/reports/${x.key}">${x.title}</a>`)}</div></section>`)}
    ${when(r.missing.length, () => html`<div class="rx-miss rx-gap"><b>Not collected yet.</b> ${r.missing.join(' · ')}</div>`)}
  </div>`;
}
export function deptPage(v: View, r: DeptReport): Raw {
  return page(v, { title: `${r.name} report`, navTab: 'reports:company', wide: true, bare: true, body: html`${reportsTheme()}<div class="rx">${deptBody(r, false)}</div>` });
}
export function deptPanel(r: DeptReport): Raw { return deptBody(r, true); }
