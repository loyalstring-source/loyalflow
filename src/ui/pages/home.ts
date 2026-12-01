// Home for the COO and CEO: today across every team, on one screen.
import { html, when, type Raw } from '../../lib/html.ts';
import { page, greeting, todayLine, type View } from '../layout.ts';
import { icon, pill, avatar } from '../components.ts';
import { inr } from '../../lib/time.ts';
import type { Home, AttRow, TaskRow } from '../../modules/brief/home.ts';
import type { PersonTeam } from '../../modules/brief/people-targets.ts';
import { fmt } from '../../modules/brief/service.ts';

const pct = (a: number, b: number): number => (b > 0 ? Math.round((a / b) * 100) : 0);
const bar = (parts: { n: number; cls: string; label: string }[], total: number): Raw => html`<span class="hm-bar" role="img" aria-label="${parts.map((p) => `${p.label} ${p.n}`).join(', ')}">${parts.filter((p) => p.n > 0).map((p) => html`<i class="${p.cls}" style="width:${total ? (p.n / total) * 100 : 0}%" title="${p.label}: ${p.n}"></i>`)}</span>`;

const attRow = (r: AttRow): Raw => html`<tr><td><b>${r.name}</b></td><td class="num">${r.inn}<span class="muted"> / ${r.heads}</span></td><td class="num">${r.leave || ''}</td><td class="num">${r.notIn ? html`<b class="hm-crit">${r.notIn}</b>` : ''}</td><td class="hm-barcell">${bar([{ n: r.inn, cls: 'hm-good', label: 'In' }, { n: r.leave, cls: 'hm-leave', label: 'On leave' }, { n: r.notIn, cls: 'hm-miss', label: 'Not in' }], r.heads)}</td></tr>`;
const taskRow = (t: TaskRow): Raw => (t.style === 'hourly'
  ? html`<tr><td><a href="/dsr?team=${t.id}"><b>${t.name}</b></a></td><td colspan="4">${t.planned ? html`${t.hours} h logged by ${t.planned} of ${t.heads}` : html`<span class="muted">Nothing logged yet today</span>`}</td><td class="hm-barcell">${bar([{ n: t.planned, cls: 'hm-good', label: 'Logged' }, { n: Math.max(0, t.heads - t.planned), cls: 'hm-miss', label: 'Not logged' }], t.heads)}</td></tr>`
  : t.lines
    ? html`<tr><td><a href="/dsr?team=${t.id}"><b>${t.name}</b></a></td><td class="num">${t.lines}</td><td class="num">${t.done}</td><td class="num">${t.partial || ''}</td><td class="num">${t.notDone ? html`<b class="hm-crit">${t.notDone}</b>` : ''}</td><td class="hm-barcell">${bar([{ n: t.done, cls: 'hm-good', label: 'Done' }, { n: t.partial, cls: 'hm-leave', label: 'Partly done' }, { n: t.notDone, cls: 'hm-miss', label: 'Not done or blocked' }, { n: t.waiting, cls: 'hm-wait', label: 'Not updated yet' }], t.lines)}</td></tr>`
    : html`<tr><td><a href="/dsr?team=${t.id}"><b>${t.name}</b></a></td><td colspan="5"><span class="muted">No tasks planned for today</span></td></tr>`);

export function homePage(v: View, h: Home, now: Date, people: PersonTeam[] = []): Raw {
  const a = h.att; const t = h.tasks; const c = h.coll; const names = (xs: { name: string }[], max = 12): string => xs.slice(0, max).map((x) => x.name).join(', ') + (xs.length > max ? ` and ${xs.length - max} more` : '');
  return page(v, { title: greeting(now, v.user.full_name), navTab: 'home', wide: true, subtitle: html`${todayLine(now)} · today across the company${when(!h.working, () => html` · ${pill('Not a working day', 'ink')}`)}`,
    actions: html`<a class="btn" href="/overview">${icon('chart', 16)} Company overview</a><a class="btn" href="/my-day">My day</a>`,
    body: html`<div class="kpis hm-kpis">
        <a class="kpi" href="/attendance"><span class="kpi-label">At work today</span><b class="kpi-value num">${a.inn}<span class="hm-of"> of ${a.heads}</span></b><span class="kpi-sub">${a.leave ? `${a.leave} on leave · ` : ''}${a.notIn ? `${a.notIn} not in yet` : 'everyone accounted for'}</span></a>
        <a class="kpi" href="/dsr"><span class="kpi-label">Today's tasks done</span><b class="kpi-value num">${t.lines ? html`${t.done}<span class="hm-of"> of ${t.lines}</span>` : html`<span class="hm-none">Nothing planned</span>`}</b><span class="kpi-sub">${t.lines ? `${pct(t.done, t.lines)}% across ${t.rows.length} teams` : 'No team has planned today yet'}</span></a>
        <a class="kpi" href="/reports/dsr-by-day"><span class="kpi-label">Collected today</span><b class="kpi-value num">${c.any ? inr(c.got) : html`<span class="hm-none">Nothing planned</span>`}</b><span class="kpi-sub">${c.any ? `of ${inr(c.expected)} expected` : `${inr(c.month)} this month`}</span></a>
        ${h.cards.filter((x) => x.code === 'SAL').map((x) => html`<a class="kpi" href="${x.href}"><span class="kpi-label">Sales won today</span><b class="kpi-value num">${x.facts[0].value}</b><span class="kpi-sub">${x.facts[1].value} this month</span></a>`)}
        ${h.cards.filter((x) => x.code === 'SUP').map((x) => html`<a class="kpi" href="${x.href}"><span class="kpi-label">Tickets open</span><b class="kpi-value num">${x.facts[2].value}</b><span class="kpi-sub ${x.facts[3].value !== '0' ? 'hm-crit' : ''}">${x.facts[3].value} past the promised time</span></a>`)}
        <a class="kpi" href="/approvals"><span class="kpi-label">Waiting for your approval</span><b class="kpi-value num" style="${v.approvalsPending ? 'color:var(--warn)' : ''}">${v.approvalsPending}</b><span class="kpi-sub">${v.approvalsPending ? 'Open approvals' : 'Nothing waiting'}</span></a>
      </div>
      <div class="hm-two">
        <section class="card"><div class="card-head"><h2>Attendance today</h2><a class="small" href="/attendance">Open attendance</a></div>
          <div class="table-wrap"><table class="hm-t"><thead><tr><th>Team</th><th class="num">In</th><th class="num">On leave</th><th class="num">Not in</th><th></th></tr></thead><tbody>${a.rows.map(attRow)}</tbody>
            <tfoot><tr><td><b>Everyone</b></td><td class="num"><b>${a.inn}</b><span class="muted"> / ${a.heads}</span></td><td class="num"><b>${a.leave || ''}</b></td><td class="num"><b>${a.notIn || ''}</b></td><td></td></tr></tfoot></table></div>
          ${when(a.missing.length, () => html`<p class="small hm-names"><b>Not in yet:</b> ${names(a.missing)}</p>`)}${when(a.onLeave.length, () => html`<p class="small hm-names"><b>On leave:</b> ${names(a.onLeave)}</p>`)}
          ${when(a.out > 0, () => html`<p class="xs muted" style="margin:6px 0 0">${a.out} ${a.out === 1 ? 'has' : 'have'} checked out for the day.</p>`)}</section>
        <section class="card"><div class="card-head"><h2>Today's tasks</h2><a class="small" href="/dsr">Open daily review</a></div>
          ${t.rows.length ? html`<div class="table-wrap"><table class="hm-t"><thead><tr><th>Team</th><th class="num">Planned</th><th class="num">Done</th><th class="num">Partly</th><th class="num">Not done</th><th></th></tr></thead><tbody>${t.rows.map(taskRow)}</tbody></table></div>
            ${when(t.idle > 0, () => html`<p class="small hm-names"><b>${t.idle}</b> ${t.idle === 1 ? 'person has' : 'people have'} nothing planned or logged for today. <a href="/reports/dsr-by-person">See who</a></p>`)}`
            : html`<p class="small muted" style="margin-top:8px">No team holds a daily review yet. Turn it on under Daily review.</p>`}</section>
      </div>
      <section class="card"><div class="card-head"><h2>Collections today</h2><span class="small muted">${inr(c.month)} collected this month${c.target ? ` of ${inr(c.target)} target` : ''} · <a href="/reports/dsr-by-day">Report</a></span></div>
        ${c.any ? html`<div class="hm-coll"><div><span class="kpi-label">Expected today</span><b class="num">${inr(c.expected)}</b></div><div><span class="kpi-label">Received so far</span><b class="num" style="color:var(--good)">${inr(c.got)}</b></div><div><span class="kpi-label">Still to come</span><b class="num">${inr(Math.max(0, c.expected - c.got))}</b></div><div class="hm-collbar">${bar([{ n: c.got, cls: 'hm-good', label: 'Received' }, { n: Math.max(0, c.expected - c.got), cls: 'hm-wait', label: 'Still to come' }], Math.max(c.expected, c.got))}</div></div>
          <div class="table-wrap"><table class="hm-t"><thead><tr><th>Customer</th><th>For</th><th>By</th><th class="num">Expected</th><th class="num">Received</th></tr></thead><tbody>${c.lines.map((l) => html`<tr><td><b>${l.customer || '—'}</b></td><td>${l.title}</td><td>${l.who}</td><td class="num">${l.expected != null ? inr(l.expected) : ''}</td><td class="num">${l.got != null ? inr(l.got) : html`<span class="muted">Not yet</span>`}</td></tr>`)}</tbody></table></div>`
          : html`<p class="small muted" style="margin-top:8px">No collection is planned for today in the Sales daily review.</p>`}</section>
      ${people.map((t) => html`<section class="card"><div class="card-head"><h2>${t.team}: each person against their target this month</h2><span class="small">${when(t.code === 'SAL', () => html`<a href="/reports/sales-target-collected">Collected by day, week and 3 months</a> · `)}<a href="/targets#people-${t.code}">Set targets</a></span></div>
        <div class="table-wrap"><table class="hm-t"><thead><tr><th>Person</th>${t.measures.map((m) => html`<th class="num">${m.name}</th><th class="num">Target</th><th></th>`)}</tr></thead><tbody>
        ${t.rows.filter((r) => r.cells.some((c) => c.target)).map((r) => html`<tr><td><span class="row" style="gap:8px;flex-wrap:nowrap">${avatar(r.name, r.id)}<b>${r.name}</b></span></td>${r.cells.map((c) => (c.target ? html`<td class="num">${fmt(c.unit, c.actual)}</td><td class="num muted">${fmt(c.unit, c.target.value)}</td><td class="hm-barcell"><span class="row" style="gap:8px;flex-wrap:nowrap">${bar([{ n: Math.min(c.actual, c.target.value), cls: 'hm-good', label: 'Achieved' }, { n: Math.max(0, c.target.value - c.actual), cls: 'hm-wait', label: 'To go' }], Math.max(c.target.value, 1))}<span class="small ${(c.pct || 0) >= 100 ? 'hm-good' : ''}" style="min-width:38px;text-align:right">${c.pct}%</span></span></td>` : html`<td class="num">${fmt(c.unit, c.actual)}</td><td class="muted small" colspan="2">No target</td>`))}</tr>`)}
        </tbody></table></div></section>`)}
      <div class="hm-cards">${h.cards.map((x) => html`<section class="card hm-card"><div class="card-head"><h2>${x.name}</h2><a class="small" href="${x.href}">Open</a></div>
        ${x.empty ? html`<p class="small muted">${x.empty}</p>` : html`<dl class="hm-facts">${x.facts.map((f) => html`<div><dt>${f.label}</dt><dd class="${f.tone ? `hm-${f.tone}` : ''}">${f.value}</dd></div>`)}</dl>`}</section>`)}</div>
      <p class="xs muted">Figures are for today and are worked out when the page opens. Tasks and collections come from each team's daily review. For the month and targets, open the Company overview.</p>` });
}
