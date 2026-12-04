// Leave under the Attendance and Leave Policy: the request form, a person's leave book, HR's rules and the year end.
import { html, when, type Raw } from '../../lib/html.ts';
import { page, modal, type View } from '../layout.ts';
import { pill, empty, field, input, textarea, select, button, notice, chips, table, who } from '../components.ts';
import { fmtDate, fmtTime, fmtSeconds } from '../../lib/time.ts';
import type { Office, PunchDetail } from '../../modules/hr/punch.ts';
import { attendanceTabs } from './attendance-extra.ts';
import { ACTION_LABEL, type BoardRow, type Standing } from '../../modules/hr/discipline.ts';
import type { Policy, AckRow } from '../../modules/hr/policies.ts';
import type { AttendanceRules } from '../../modules/hr/attendance-rules.ts';
import { TYPE_LABEL, typeLabel, flagList, FLAG_TEXT, dayWord, type LeaveBook, type LeavePolicy, type Balance, type YearEndRow, type LeaveRow } from '../../modules/hr/leave.ts';

export interface LeaveForm { policy: LeavePolicy; live: boolean; today: string; balances: Balance[]; onProbation: boolean; probationEnds: string; oldTypes: { code: string; label: string; left: number }[]; preset: string }
const n = (x: number): string => String(Math.round(x * 2) / 2);
const statusPill = (s: string): Raw => pill(s === 'approved' ? 'Approved' : s === 'declined' ? 'Declined' : s === 'cancelled' ? 'Cancelled' : s === 'manager_approved' ? 'With HR' : 'Waiting', s === 'approved' ? 'good' : s === 'declined' ? 'crit' : s === 'cancelled' ? 'ink' : 'warn');

export function leaveModal(v: View, d: LeaveForm): Raw {
  const el = d.balances.find((b) => b.type === 'EL'); const sl = d.balances.find((b) => b.type === 'SLCL'); const wfh = d.preset === 'WFH';
  const opts = wfh ? [{ value: 'WFH', label: 'Work from home' }] : [
    { value: 'EL', label: `Earned leave · ${n(Math.max(0, el?.left || 0))} left` }, { value: 'SLCL', label: `Sick or casual · ${n(Math.max(0, sl?.left || 0))} left` }, { value: 'LWP', label: 'Without pay' }, { value: 'ML', label: 'Maternity' },
    ...(!d.live ? d.oldTypes.map((t) => ({ value: t.code, label: `${t.label} · ${n(t.left)} left (dates before ${fmtDate(d.policy.startsOn)})` })) : [])];
  return modal({ title: wfh ? 'Ask to work from home' : 'Request leave', body: html`<form class="form" data-ajax action="/leave">
    ${chips('type', opts, wfh ? 'WFH' : d.onProbation ? 'LWP' : d.live ? 'EL' : (d.oldTypes[0]?.code || 'EL'))}
    ${when(!d.live && !wfh, () => html`<p class="small muted" style="margin:0">The new leave rules start on ${fmtDate(d.policy.startsOn)}. For dates before that, use the current types at the end of the list.</p>`)}
    ${when(d.onProbation && !wfh, () => notice('warn', html`You are on probation until <b>${fmtDate(d.probationEnds)}</b>. Paid leave starts after that; until then time off is without pay.`))}
    <div class="grid grid-3">${field('From', input('from', { type: 'date', required: true }))}${field('To', input('to', { type: 'date' }), 'Leave empty for one day.')}${field('Day', select('half', [{ value: '', label: 'Full days' }, { value: 'first', label: 'Half day: first half' }, { value: 'second', label: 'Half day: second half' }]))}</div>
    ${field('Reason', textarea('reason', { rows: 2, placeholder: wfh ? 'Why you need to work from home on these days' : 'It helps your manager plan' , required: wfh }))}
    ${when(!wfh, () => html`<label class="row" style="gap:8px;align-items:center"><input type="checkbox" name="lwpOk"> <span>If I do not have enough balance, take the rest without pay.</span></label>`)}
    <div class="row between" style="gap:10px;flex-wrap:wrap"><span class="small muted" style="flex:1;min-width:220px">${wfh ? 'Decided by the COO or the CEO. An approved day counts as worked; stay reachable in working hours.' : `Week offs and holidays are not counted. Earned leave: ask ${d.policy.elNoticeDays} days ahead. Your manager approves first, then HR.`}</span><button class="btn btn-primary" type="submit">Send request</button></div></form>` });
}

export function leavePage(v: View, d: { person: { id: string; name: string } ; mine: boolean; canManage: boolean; book: LeaveBook; policy: LeavePolicy; years: number[] }): Raw {
  const b = d.book; const el = b.balances.find((x) => x.type === 'EL')!; const sl = b.balances.find((x) => x.type === 'SLCL')!;
  const box = (value: string, label: string, sub: string): Raw => html`<div class="leave-tile"><b>${value}</b><span>${label}</span><span class="small muted">${sub}</span></div>`;
  const tile = (x: Balance, sub: string): Raw => box(n(Math.max(0, x.left)), `${x.label} left`, sub);
  const rowActions = (r: LeaveRow): Raw => html`${when(r.doc_name, () => html`<a class="btn btn-sm" href="/leave/${r.id}/paper" target="_blank" rel="noopener">Certificate</a>`)}
    ${when((d.mine || d.canManage) && r.doc_asked && !r.doc_name && r.status !== 'cancelled' && r.status !== 'declined', () => html`<form data-ajax action="/leave/${r.id}/paper" style="display:inline-flex;gap:6px;align-items:center"><input type="file" name="file" accept=".pdf,.png,.jpg,.jpeg" required style="max-width:190px;font-size:12px">${button('Attach certificate', { type: 'submit', size: 'sm' })}</form>`)}
    ${when(d.canManage && !r.doc_asked && !r.doc_name && r.type === 'SLCL' && ['pending', 'manager_approved', 'approved'].includes(r.status), () => button('Ask for certificate', { post: `/leave/${r.id}/ask-paper`, size: 'sm', kind: 'ghost' }))}
    ${when(['pending', 'manager_approved', 'approved'].includes(r.status) && (d.canManage || (d.mine && (r.status !== 'approved' || r.from_date > b.today))), () => button('Cancel', { post: `/leave/${r.id}/cancel`, size: 'sm', kind: 'ghost', confirm: 'Cancel this request? The days go back to the balance.' }))}`;
  return page(v, { title: d.mine ? 'My leave' : `Leave: ${d.person.name}`, navTab: 'leave', subtitle: `${b.year} · the leave year is the calendar year`,
    actions: html`${when(d.years.length > 1, () => html`${d.years.map((y) => html`<a class="chip ${y === b.year ? 'on' : ''}" href="/leave?year=${y}${d.mine ? '' : `&person=${d.person.id}`}">${y}</a>`)}`)}${when(d.canManage, () => html`${button('Leave rules', { href: '/leave/rules', kind: 'ghost' })}${button('Year end', { href: '/leave/year-end', kind: 'ghost' })}`)}${when(d.mine, () => html`${button('Work from home', { modal: '/approvals/leave/new?type=WFH' })}${button('Request leave', { modal: '/approvals/leave/new', kind: 'primary', icon: 'plus' })}`)}`,
    body: html`
      ${when(!b.active, () => notice('accent', html`The new leave rules start on <b>${fmtDate(d.policy.startsOn)}</b>. Until then your current leave types and balances apply; they are on the <a href="/approvals">Approvals</a> page.`))}
      ${when(b.active && b.onProbation, () => notice('warn', html`On probation until <b>${fmtDate(b.probationEnds)}</b>. Earned leave and sick or casual leave start after that. Time off before then is without pay.`))}
      ${when(b.active, () => html`<section class="card"><div class="grid grid-4">${tile(el, `${n(el.credited + el.adjusted)} credited so far, ${n(el.used)} used. ${n(d.policy.elPerMonth)} more at each month ${d.policy.elCreditOn}.`)}${tile(sl, `${n(sl.credited + sl.adjusted)} for the year, ${n(sl.used)} used.`)}
        ${box(n(b.unpaidDays), 'Days without pay', 'Approved this year.')}${box(n(b.wfhDays), 'Work-from-home days', 'Approved this year.')}</div></section>`)}
      <section class="card"><div class="card-head"><h2>Requests</h2><span class="small muted">${b.rows.length}</span></div>
        ${b.rows.length ? html`<div class="list">${b.rows.map((r) => html`<div class="list-row" style="align-items:center;flex-wrap:wrap;gap:8px"><span style="flex:1;min-width:230px"><b>${typeLabel(r.type)}</b> ${statusPill(r.status)} ${flagList(r.flags).filter((f) => f !== 'medical').map(() => pill('Exception', 'warn')).slice(0, 1)}
            <span class="small muted" style="display:block">${fmtDate(r.from_date)}${r.to_date !== r.from_date ? html` to ${fmtDate(r.to_date)}` : ''} · ${dayWord(r.days)}${when(r.half, () => html` (${r.half} half)`)}${when(r.lwp_days > 0, () => html` · ${dayWord(r.lwp_days)} without pay`)}${when(r.reason, () => html` · ${r.reason}`)}</span>
            ${when(flagList(r.flags).length, () => html`<span class="small muted" style="display:block">${flagList(r.flags).map((f) => FLAG_TEXT[f]).join('. ')}.</span>`)}${when(r.doc_asked && !r.doc_name, () => html`<span class="small c-crit" style="display:block">HR has asked for a medical certificate.</span>`)}
            ${when(r.status === 'declined' && (r.hr_note || r.manager_note), () => html`<span class="small" style="display:block">Reason: ${r.hr_note || r.manager_note}</span>`)}</span>
          <span class="row" style="gap:6px;flex-wrap:wrap">${rowActions(r)}</span></div>`)}</div>` : empty(d.mine ? 'No leave asked for this year.' : 'No leave this year.', '🌴')}</section>
      ${when(b.active, () => html`<section class="card"><div class="card-head"><h2>Leave book</h2><span class="small muted">What was credited, and corrections by HR</span></div>
        ${b.credits.length || b.adjustments.length ? table(['Date', 'What', 'Days', 'Status'], [...b.credits.map((c) => [fmtDate(c.date), c.what, `+${n(c.days)}`, c.date <= b.today ? pill('Credited', 'good') : pill('Due', 'ink')]), ...b.adjustments.map((a) => [fmtDate(a.created_at), html`Correction to ${typeLabel(a.type).toLowerCase()} by ${a.by_name || 'HR'}: ${a.note}`, `${a.days > 0 ? '+' : ''}${n(a.days)}`, pill('Correction', 'accent')])]) : html`<p class="small muted" style="margin:8px 0 0">Nothing is credited this year${b.onProbation ? ' while on probation' : ''}.</p>`}
        ${when(d.canManage, () => html`<form class="row" data-ajax action="/leave/adjust" style="gap:8px;flex-wrap:wrap;margin-top:12px;align-items:flex-end"><input type="hidden" name="person" value="${d.person.id}"><input type="hidden" name="year" value="${b.year}">
          ${field('Correct a balance', select('type', [{ value: 'EL', label: 'Earned leave' }, { value: 'SLCL', label: 'Sick or casual leave' }]))}${field('Days (+ or -)', input('days', { type: 'number', step: 0.5, required: true, placeholder: '1.5 or -2' }))}<span style="flex:1;min-width:200px">${field('Why', input('note', { required: true, placeholder: 'For example: opening balance agreed with the COO' }))}</span>${button('Save correction', { type: 'submit', size: 'sm' })}</form>`)}</section>`)}
      <p class="small muted">Unused earned leave is paid out after 31 December, and every balance starts fresh on 1 January. Sick or casual leave is not carried forward.</p>` });
}

export function leaveRulesPage(v: View, p: LeavePolicy): Raw {
  return page(v, { title: 'Leave rules', navTab: 'leave', subtitle: 'As set in the Attendance and Leave Policy HR-AL-001. A change applies to requests sent after it.', actions: button('Back', { href: '/leave', kind: 'ghost' }),
    body: html`<section class="card"><form class="form" data-ajax action="/leave/rules">
      <div class="grid grid-3">${field('Policy starts on', input('startsOn', { type: 'date', value: p.startsOn, required: true }), 'Leave before this date keeps the old types.')}${field('Earned leave a month', input('elPerMonth', { type: 'number', step: 0.5, min: 0, max: 5, value: p.elPerMonth }), `${n(p.elPerMonth * 12)} a year.`)}${field('Credited on', select('elCreditOn', [{ value: 'end', label: 'The last day of each month', selected: p.elCreditOn === 'end' }, { value: 'start', label: 'The first day of each month', selected: p.elCreditOn === 'start' }]), 'With the last day, nobody has earned leave in January.')}</div>
      <div class="grid grid-3">${field('Sick or casual leave a year', input('slclPerYear', { type: 'number', step: 0.5, min: 0, max: 30, value: p.slclPerYear }))}${field('Probation (months)', input('probationMonths', { type: 'number', min: 0, max: 24, value: p.probationMonths }), 'No paid leave during probation. A date on the person’s record overrides this.')}${field('Notice for earned leave (days)', input('elNoticeDays', { type: 'number', min: 0, max: 60, value: p.elNoticeDays }))}</div>
      <div class="grid grid-3">${field('Earned leave days in a row', input('elMaxRun', { type: 'number', min: 1, max: 60, value: p.elMaxRun }), 'More than this is marked as an exception.')}${field('Sick or casual days in a row', input('slclMaxRun', { type: 'number', min: 1, max: 30, value: p.slclMaxRun }), 'More than this is marked as an exception.')}${field('Certificate after (working days)', input('medicalAfterDays', { type: 'number', min: 0, max: 30, value: p.medicalAfterDays }), 'HR may ask for a medical certificate for longer sick leave.')}</div>
      <div class="row" style="justify-content:flex-end">${button('Save', { type: 'submit', kind: 'primary' })}</div></form></section>
      <p class="small muted">Late coming, half days and warnings are under Attendance, Rules. Holidays are under Attendance, Holidays. Work from home is always decided by the COO or the CEO.</p>` });
}

export function leaveYearEndPage(v: View, d: { year: number; rows: YearEndRow[]; years: number[]; startsOn: string }): Raw {
  const total = d.rows.reduce((s, r) => s + r.unused, 0);
  return page(v, { title: 'Year end: earned leave to pay out', navTab: 'leave', subtitle: `Unused earned leave at 31 December ${d.year}. Every balance starts fresh on 1 January.`,
    actions: html`${d.years.map((y) => html`<a class="chip ${y === d.year ? 'on' : ''}" href="/leave/year-end?year=${y}">${y}</a>`)}${button('Back', { href: '/leave', kind: 'ghost' })}`,
    body: html`${when(`${d.year}-12-31` < d.startsOn, () => notice('accent', html`The policy starts on ${fmtDate(d.startsOn)}, so there is no earned leave under it for ${d.year}. Balances under the old leave types for ${d.year} are on each person's page and should be checked by HR before anything is paid.`))}
      <section class="card"><div class="card-head"><h2>${n(total)} days across ${d.rows.filter((r) => r.unused > 0).length} people</h2><span class="small muted">Days only. The amount per day is set in payroll with your accountant.</span></div>
        ${d.rows.length ? table(['Person', 'Team', 'Credited', 'Corrections', 'Used', 'Unused, to pay'], d.rows.map((r) => [html`<a href="/leave?person=${r.id}&year=${d.year}" style="text-decoration:none">${who(r.name, r.id)}</a>`, r.department, n(r.credited), r.adjusted ? n(r.adjusted) : '', n(r.used), html`<b>${n(r.unused)}</b>`])) : empty('Nobody on record.', '📄')}</section>` });
}

// ---------- late coming, warnings and the two-week plan ----------

const stage = (s: Standing): Raw => s.openDap ? pill(`On a plan until ${fmtDate(s.openDap.dap_to)}`, 'crit') : s.last ? pill(`${ACTION_LABEL[s.last.kind]}${s.last.kind === 'dap' ? (s.last.outcome === 'improved' ? ': improved' : ': not improved') : ''} · ${fmtDate(s.last.issued_on)}`, s.last.kind === 'dap' && s.last.outcome === 'improved' ? 'good' : 'warn') : html`<span class="muted">None</span>`;
export function latePage(v: View, d: { rows: BoardRow[]; own?: boolean; canRecord: boolean; canManage: boolean; rules: AttendanceRules; live: boolean; startsOn: string; month: string }): Raw {
  const r = d.rules;
  const act = (x: BoardRow): Raw => {
    const s = x.s; if (!d.canRecord) return s.due ? pill(s.due === 'management' ? 'Decision due' : `${ACTION_LABEL[s.due]} due`, 'crit') : html``;
    if (s.openDap) return html`<span class="row" style="gap:6px">${button('Improved', { post: `/attendance/late/plan/${s.openDap.id}`, body: { outcome: 'improved' }, size: 'sm', kind: 'good', confirm: `Record that ${x.e.full_name}'s attendance improved and close the plan?` })}${button('Not improved', { post: `/attendance/late/plan/${s.openDap.id}`, body: { outcome: 'not_improved' }, size: 'sm', prompt: 'What happened during the plan?', promptKey: 'note' })}</span>`;
    if (s.due === 'management') return pill('For Management to decide', 'crit');
    const next = !s.last ? 'warning1' : s.last.kind === 'warning1' ? 'warning2' : 'dap';
    return button(`Record ${ACTION_LABEL[next]}`, { post: `/attendance/late/${x.e.id}`, body: { kind: next }, size: 'sm', kind: s.due ? 'primary' : 'ghost', prompt: next === 'dap' ? 'What is expected during the two-week plan?' : 'What was said to the person?', promptKey: 'note' });
  };
  return page(v, { title: 'Late coming and warnings', navTab: 'attendance', wide: true, subtitle: d.own ? `${d.month} · your own record. HR, the COO, the CEO and your manager see it too.` : `${d.month} · seen by HR, the COO, the CEO and each person's manager`,
    body: html`${attendanceTabs('late', d.canManage)}
      ${when(!d.live, () => notice('accent', html`This starts with the Attendance and Leave Policy on <b>${fmtDate(d.startsOn)}</b>. Until then the current late rule applies and nothing is counted here.`))}
      <section class="card"><p class="small" style="margin:0">The rule: arriving more than ${r.lateGraceMinutes} ${r.lateGraceMinutes === 1 ? 'minute' : 'minutes'} after the shift starts is a late arrival. The first <b>${r.lateAllowedPerMonth}</b> in a month, each up to <b>${r.lateMaxMinutes} minutes</b>, are excused. Any after that is a <b>violation</b>, with no cut in pay. Arriving more than ${r.lateMaxMinutes} minutes late is a violation and a <b>half day</b>.
        After every <b>${r.warnAfter} violations</b> the next step is due: Warning 1, Warning 2, then a two-week Disciplinary Action Plan. LoyalFlow counts and reminds; HR, the COO or the CEO records each step after speaking to the person.</p></section>
      <section class="card"><div class="card-head"><h2>${d.own ? 'My record' : 'People'}</h2><span class="small muted">${d.rows.filter((x) => x.s.due).length} with a step due</span></div>
        ${d.rows.length ? table(['Person', 'Team', 'Late this month', 'Violations this month', 'Since the last step', 'Last step', ''], d.rows.map((x) => [html`<a href="/attendance?employee=${x.e.id}" style="text-decoration:none">${who(x.e.full_name, x.e.id)}</a>`, x.e.dept, html`${x.s.monthLate} <span class="small muted">(${x.s.excused} excused)</span>`, x.s.monthViolations || '', html`<b class="${x.s.since >= x.s.warnAfter ? 'c-crit' : ''}">${x.s.since}</b> <span class="small muted">of ${x.s.warnAfter}</span>`, stage(x.s), act(x)]))
          : empty(d.live ? (d.own ? 'You have not been late this month, and no warning is on record this year.' : 'Nobody has been late this month, and no warning is on record this year.') : 'Nothing to show yet.', '👍')}</section>
      ${when(d.rows.some((x) => x.s.actions.length), () => html`<section class="card"><div class="card-head"><h2>On record this year</h2></div><div class="list">${d.rows.flatMap((x) => x.s.actions.map((a) => html`<div class="list-row" style="display:block"><b>${x.e.full_name}</b> · ${ACTION_LABEL[a.kind]} <span class="small muted">· ${fmtDate(a.issued_on)} by ${a.issued_by_name || 'HR'}${when(a.dap_to, () => html` · plan until ${fmtDate(a.dap_to)}`)}${when(a.outcome, () => html` · ${a.outcome === 'improved' ? 'improved' : 'not improved'}`)}</span><div class="small" style="white-space:pre-wrap">${a.note}</div></div>`))}</div></section>`)}
      <p class="small muted">Any step beyond the plan, including ending employment, is decided by Management after due process and as the law requires. It is not recorded or decided here.</p>` });
}

// ---------- policies to read and accept ----------
export function policiesPage(v: View, d: { list: Policy[]; canManage: boolean; accepted: (p: Policy) => boolean }): Raw {
  return page(v, { title: 'Company policies', navTab: 'policies', subtitle: 'Read each one and press the button at the end.', actions: when(d.canManage, () => button('Add a policy', { href: '/policies/new', kind: 'primary', icon: 'plus' })),
    body: html`<section class="card">${d.list.length ? html`<div class="list">${d.list.map((p) => html`<a class="list-row" href="/policies/${p.id}"><span style="flex:1"><b style="display:block">${p.title}</b><span class="small muted">Version ${p.version} · updated ${fmtDate(p.updated_at)}</span></span>${d.accepted(p) ? pill('Accepted', 'good') : pill('Please read and accept', 'crit')}</a>`)}</div>` : empty(d.canManage ? 'No policy yet. Add the Attendance and Leave Policy first.' : 'No policy has been published yet.', '📄')}</section>` });
}
export function policyPage(v: View, d: { p: Policy; ok: boolean; canManage: boolean; acks: AckRow[] }): Raw {
  const p = d.p; const done = d.acks.filter((a) => a.current).length;
  return page(v, { title: p.title, navTab: 'policies', subtitle: `Version ${p.version}`, actions: html`${button('All policies', { href: '/policies', kind: 'ghost' })}${when(d.canManage, () => html`${button('Edit', { href: `/policies/${p.id}/edit` })}${button('Withdraw', { post: `/policies/${p.id}/retire`, kind: 'ghost', confirm: 'Withdraw this policy? People will no longer be asked to accept it.' })}`)}`,
    body: html`<section class="card">${when(p.file_path, () => html`<p style="margin:0 0 12px"><a class="btn" href="/policies/${p.id}/file" target="_blank" rel="noopener">Open the signed copy (PDF)</a></p>`)}${when(p.body, () => html`<div class="kb-text">${p.body}</div>`)}</section>
      <section class="card">${d.ok ? html`<p style="margin:0">${pill('Accepted', 'good')} You accepted version ${p.version} on ${fmtDate(p.accepted_at)}.</p>` : html`<div class="row between" style="gap:12px;flex-wrap:wrap"><span>${p.accepted_at ? html`This policy has changed since you accepted version ${p.accepted_version}. ` : ''}By pressing the button you confirm: <b>I have read and understood this policy.</b></span>${button('I have read and understood', { post: `/policies/${p.id}/accept`, kind: 'primary' })}</div>`}</section>
      ${when(d.canManage, () => html`<section class="card"><div class="card-head"><h2>Who has accepted</h2><span class="small muted">${done} of ${d.acks.length}</span></div>${table(['Person', 'Team', 'Accepted'], d.acks.map((a) => [who(a.name, a.id), a.department, a.current ? fmtDate(a.at) : a.at ? pill('Accepted an older version', 'warn') : pill('Not yet', 'crit')]))}</section>`)}` });
}
export function policyFormPage(v: View, p: Policy | null): Raw {
  return page(v, { title: p ? 'Edit the policy' : 'Add a policy', navTab: 'policies', actions: button('Cancel', { href: p ? `/policies/${p.id}` : '/policies', kind: 'ghost' }),
    body: html`<section class="card"><form class="form" data-ajax action="/policies/save">${when(p, () => html`<input type="hidden" name="id" value="${p!.id}">`)}
      <div class="grid grid-2">${field('Name', input('title', { value: p?.title || '', required: true, placeholder: 'Attendance and Leave Policy' }))}${field('Version', input('version', { value: p?.version || '1.0', required: true }), 'Change the version when the policy changes. Everyone is then asked to accept again.')}</div>
      ${field(p?.file_path ? `PDF (now: ${p.file_name}). Choose another to replace it` : 'PDF of the policy', html`<input class="input" type="file" name="file" accept=".pdf" style="padding:8px">`, 'The approved copy, up to 10 MB.')}
      ${field('Text of the policy', textarea('body', { value: p?.body || '', rows: 16, placeholder: 'Paste the policy here so it can be read on a phone. Optional if the PDF is attached.' }))}
      <div class="row" style="justify-content:flex-end">${button('Save', { type: 'submit', kind: 'primary' })}</div></form></section>` });
}

// ---------- punching with a photo and the position; office fences ----------

export function punchModal(d: { kind: 'in' | 'out'; needPhoto: boolean; needLocation: boolean; fences: number; keepDays: number }): Raw {
  const word = d.kind === 'in' ? 'in' : 'out';
  return modal({ title: d.kind === 'in' ? 'Punch in' : 'Punch out', body: html`<form class="form" data-ajax data-gps="${d.needLocation ? 'required' : 'optional'}" action="/attendance/check-${word}" data-punch-form>
    <input type="hidden" name="photo" value="">
    ${when(d.needPhoto, () => html`<div class="punch-cam" data-camera><video autoplay playsinline muted></video><p class="small muted punch-cam-note" data-camera-note>Starting the camera…</p></div>
      <div data-camera-fallback hidden>${field('Take a photo of yourself', html`<input class="input" type="file" name="photoFile" accept="image/*" capture="user" style="padding:8px">`, 'The camera could not be opened here, so take the photo with this button.')}</div>`)}
    <p class="small" data-gps-status style="margin:0">${d.needLocation ? 'Finding where you are…' : ''}</p>
    <div class="row between" style="gap:10px;flex-wrap:wrap"><span class="small muted" style="flex:1;min-width:200px">${d.needPhoto ? 'Your photo' : ''}${d.needPhoto && d.needLocation ? ' and ' : ''}${d.needLocation ? `${d.needPhoto ? 'position' : 'Your position'}` : ''}${d.needPhoto || d.needLocation ? ` ${d.needPhoto && d.needLocation ? 'are' : 'is'} saved with this punch. HR and your manager can see them.` : ''}${when(d.needPhoto, () => html` Photos are deleted after ${d.keepDays} days.`)}${when(d.needLocation && !d.fences, ' No office location is set yet, so the punch is saved without "onsite" or "remote".')}</span>
      <button class="btn btn-primary" type="button" data-punch>${d.needPhoto ? `Take photo and punch ${word}` : `Punch ${word}`}</button></div></form>` });
}
const modePill = (m: string): Raw => (m === 'onsite' ? pill('Work onsite', 'good') : m === 'remote' ? pill('Remote', 'accent') : html``);
export function punchDetailModal(d: { name: string; employeeId: string; p: PunchDetail; siteName: (id: string) => string; door?: { breaks: { out: string; back: string; seconds: number }[]; outNow: string | null; lunchMinutes: number } | null }): Raw {
  const p = d.p; const side = (label: string, at: string | null, kind: 'in' | 'out', lat: number | null, lng: number | null, acc: number | null, photo: string, mode: string, site: string, dist: number | null): Raw => html`<div class="punch-side"><h3 style="margin:0 0 6px">${label} ${at ? fmtTime(at) : 'not punched'}</h3>
    ${photo ? html`<img src="/attendance/punch-photo/${d.employeeId}/${p.date}/${kind}" alt="Photo at punch ${kind}" loading="lazy">` : html`<div class="punch-nophoto small muted">${p.source === 'machine' ? 'Punched on the office machine' : at ? 'No photo kept' : ''}</div>`}
    <p class="small" style="margin:6px 0 0">${modePill(mode)} ${mode === 'onsite' ? d.siteName(site) : mode === 'remote' && dist != null ? `${dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${dist} m`} from the nearest office` : ''}</p>
    ${when(lat != null && lng != null, () => html`<p class="small muted" style="margin:2px 0 0"><a href="https://www.google.com/maps?q=${lat},${lng}" target="_blank" rel="noopener">Open on the map</a>${when(acc != null, () => html` · accurate to about ${Math.round(acc!)} m`)}</p>`)}</div>`;
  return modal({ title: `${d.name} · ${fmtDate(p.date)}`, body: html`<p class="small" style="margin:0 0 10px">Day counted as: ${p.work_mode ? modePill(p.work_mode) : html`<span class="muted">not recorded</span>`}${when(p.source === 'machine', ' · times from the office machine')}</p>
    <div class="grid grid-2">${side('In', p.check_in, 'in', p.in_lat, p.in_lng, p.in_acc, p.in_photo, p.in_mode || (p.source === 'machine' ? 'onsite' : ''), p.in_site, p.in_dist)}${side('Out', p.check_out, 'out', p.out_lat, p.out_lng, p.out_acc, p.out_photo, p.out_mode, p.out_site, p.out_dist)}</div>
    ${when(d.door && (d.door.breaks.length || d.door.outNow), () => { const total = d.door!.breaks.reduce((n, b) => n + b.seconds, 0); return html`<h3 style="margin:14px 0 6px">Breaks through the door</h3>
      <ul class="list">${d.door!.breaks.map((b) => html`<li style="display:flex;justify-content:space-between;gap:10px"><span>Out ${fmtTime(b.out)} · back ${fmtTime(b.back)}</span><b>${fmtSeconds(b.seconds)}</b></li>`)}${when(d.door!.outNow, () => html`<li><span>Out ${fmtTime(d.door!.outNow)} · not back in yet</span></li>`)}</ul>
      <p class="small muted" style="margin:6px 0 0">${d.door!.breaks.length} ${d.door!.breaks.length === 1 ? 'break' : 'breaks'}, ${fmtSeconds(total)} in all.${d.door!.lunchMinutes && total > d.door!.lunchMinutes * 60 ? ` That is ${fmtSeconds(total - d.door!.lunchMinutes * 60)} more than the ${d.door!.lunchMinutes} minutes allowed for lunch.` : ''}</p>`; })}` });
}
export function officesPage(v: View, d: { offices: Office[]; rules: AttendanceRules }): Raw {
  const set = d.offices.filter((o) => o.lat != null).length;
  return page(v, { title: 'Office locations', navTab: 'attendance', subtitle: 'A punch inside an office fence is "Work onsite". Outside every fence it is "Remote".',
    body: html`${attendanceTabs('offices', true)}
      ${when(!set, () => notice('warn', html`<b>No office has a position yet.</b> Until one does, punches are saved without "onsite" or "remote". Stand in the office, open this page on your phone and press "Use where I am now", or copy the position from Google Maps.`))}
      ${d.offices.map((o) => html`<section class="card"><form class="form" data-ajax action="/attendance/offices"><input type="hidden" name="id" value="${o.id}">
        <div class="row between" style="gap:8px;flex-wrap:wrap"><h2 style="margin:0">${o.name}</h2>${o.lat != null ? html`<span>${pill('Fence set', 'good')} <a class="small" href="https://www.google.com/maps?q=${o.lat},${o.lng}" target="_blank" rel="noopener">Check on the map</a></span>` : pill('No position yet', 'warn')}</div>
        <div class="grid grid-3">${field('Name', input('name', { value: o.name, required: true }))}${field('City', input('city', { value: o.city }))}${field('Address', input('address', { value: o.address }))}</div>
        <div class="grid grid-3">${field('Position: latitude', input('lat', { value: o.lat ?? '', placeholder: '18.5204 or paste "18.5204, 73.8567"' }), 'In Google Maps, right-click the building and click the numbers to copy them.')}${field('Longitude', input('lng', { value: o.lng ?? '', placeholder: '73.8567' }))}${field('Fence (metres from that point)', input('radius', { type: 'number', min: 30, max: 2000, value: o.radius_m }), '100 to 200 suits most offices. Larger for a campus.')}</div>
        <div class="row" style="justify-content:flex-end;gap:8px"><button class="btn" type="button" data-fill-gps>Use where I am now</button>${button('Save', { type: 'submit', kind: 'primary' })}</div></form></section>`)}
      <section class="card"><h2>Add an office</h2><form class="form" data-ajax action="/attendance/offices" style="margin-top:8px">
        <div class="grid grid-3">${field('Name', input('name', { required: true, placeholder: 'For example: Mumbai office' }))}${field('City', input('city', {}))}${field('Address', input('address', {}))}</div>
        <div class="grid grid-3">${field('Position: latitude', input('lat', { placeholder: '19.0760 or paste both numbers' }))}${field('Longitude', input('lng', {}))}${field('Fence (metres)', input('radius', { type: 'number', min: 30, max: 2000, value: 150 }))}</div>
        <div class="row" style="justify-content:flex-end;gap:8px"><button class="btn" type="button" data-fill-gps>Use where I am now</button>${button('Add office', { type: 'submit', kind: 'primary' })}</div></form></section>
      <section class="card"><h2>Punching from LoyalFlow</h2><form class="form" data-ajax action="/attendance/punch-rules" style="margin-top:8px">
        <label class="row" style="gap:8px;align-items:center"><input type="checkbox" name="punchPhoto" ${when(d.rules.punchPhoto, 'checked')}> <span>A photo must be taken with every punch from a phone or computer</span></label>
        <label class="row" style="gap:8px;align-items:center"><input type="checkbox" name="punchLocation" ${when(d.rules.punchLocation, 'checked')}> <span>The position must be given with every punch from a phone or computer</span></label>
        ${field('Delete punch photos after (days)', input('photoKeepDays', { type: 'number', min: 7, max: 730, value: d.rules.photoKeepDays }), 'The punch, its time and its place are kept. Only the photo is deleted.')}
        <div class="row between" style="gap:10px;flex-wrap:wrap"><span class="small muted" style="flex:1;min-width:220px">A punch on the office machine needs neither, and always counts as onsite. Photos and positions are personal data: tell staff in the attendance policy that they are recorded and who sees them.</span>${button('Save', { type: 'submit', kind: 'primary' })}</div></form></section>` });
}
