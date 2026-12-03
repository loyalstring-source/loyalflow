// My jobs: the one screen for people on the production floor. Big cards, one big button, English and Hindi together.
import { html, when, type Raw } from '../../lib/html.ts';
import { page, type View } from '../layout.ts';
import { button, empty } from '../components.ts';
import { fmtDate } from '../../lib/time.ts';
import type { WorkOrder } from '../../modules/production/service.ts';

export interface JobsData { today: string; mine: WorkOrder[]; passed: WorkOrder[]; free: WorkOrder[]; next: 'qc' | 'packed'; lead: string }
const due = (w: WorkOrder, today: string): Raw => {
  if (!w.promised_date) return html``;
  const days = Math.round((new Date(`${w.promised_date}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86_400_000);
  if (days < 0) return html`<span class="job-due job-late">Late by ${-days} ${days === -1 ? 'day' : 'days'} · ${-days} दिन देर</span>`;
  if (days === 0) return html`<span class="job-due job-today">Today · आज देना है</span>`;
  return html`<span class="job-due">By ${fmtDate(w.promised_date)}${when(days === 1, ' · कल')}</span>`;
};
const card = (w: WorkOrder, today: string, actions: Raw, cls = ''): Raw => html`<article class="job ${cls}" id="${w.id}">
  <div class="job-top"><span class="job-id">${w.id}</span>${due(w, today)}</div>
  <h2 class="job-what">${w.product}</h2>
  <p class="job-meta"><b>${w.qty}</b> ${w.qty === 1 ? 'piece · नग' : 'pieces · नग'}${when(w.customer_name, () => html` · ${w.customer_name}`)}</p>
  ${when(w.notes, () => html`<p class="job-note">${w.notes.split('\n').slice(-2).join(' · ')}</p>`)}
  <div class="job-actions">${actions}</div></article>`;

export function myJobsPage(v: View, d: JobsData): Raw {
  const doing = d.mine.filter((w) => w.stage === 'in_production'); const todo = d.mine.filter((w) => w.stage === 'queued');
  const problem = (w: WorkOrder): Raw => button('Problem · दिक्कत है', { post: `/my-jobs/${w.id}/problem`, prompt: 'What is the problem? क्या दिक्कत है?', promptKey: 'note', cls: 'job-btn job-btn-quiet' });
  return page(v, { title: 'My jobs · मेरा काम', navTab: 'production', noRail: true, subtitle: `${doing.length} in hand · ${todo.length} to start`,
    body: html`<div class="jobs">
      ${when(doing.length, () => html`<h3 class="jobs-head">Working on now · अभी चल रहा है</h3>${doing.map((w) => card(w, d.today, html`${button('Done · हो गया', { post: `/my-jobs/${w.id}/done`, kind: 'good', icon: 'check', cls: 'job-btn', confirm: `${w.id}: finished? काम पूरा हो गया?` })}${problem(w)}`, 'job-on'))}`)}
      ${when(todo.length, () => html`<h3 class="jobs-head">To start · शुरू करना है</h3>${todo.map((w) => card(w, d.today, html`${button('Start · शुरू करें', { post: `/my-jobs/${w.id}/start`, kind: 'primary', cls: 'job-btn' })}${problem(w)}`))}`)}
      ${when(!d.mine.length, () => html`<section class="card">${empty(d.free.length ? 'No job is in your name. Take one from the list below. · नीचे से काम चुनें।' : `No job is in your name. Ask ${d.lead || 'your team lead'}. · अभी कोई काम नहीं है।`, '👍')}</section>`)}
      ${when(d.free.length, () => html`<h3 class="jobs-head">Free jobs · खाली काम</h3>${d.free.map((w) => card(w, d.today, button('I will do this · मैं करूँगा', { post: `/my-jobs/${w.id}/take`, cls: 'job-btn', confirm: `${w.id}: take this job? यह काम लेना है?` }), 'job-free'))}`)}
      ${when(d.passed.length, () => html`<h3 class="jobs-head">Finished by me, with ${d.lead || 'the team lead'} now · मेरा काम पूरा</h3><section class="card"><div class="list">${d.passed.map((w) => html`<div class="list-row"><span style="flex:1;min-width:0"><b>${w.product}</b> <span class="small muted">· ${w.qty} · ${w.id}</span></span><span class="small muted">${w.stage === 'qc' ? 'Being checked · जाँच में' : 'Packed · पैक हो गया'}</span></div>`)}</div></section>`)}
    </div>` });
}
