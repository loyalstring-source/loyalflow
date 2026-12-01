// The Wins wall, and the strip that shows the latest wins on the home page.
import { html, when, type Raw } from '../../lib/html.ts';
import { page, type View } from '../layout.ts';
import { avatar } from '../components.ts';
import type { Wall, Win } from '../../modules/wins/service.ts';

const MARK: Record<Win['kind'], string> = { deal: '🎉', full: '✅', birthday: '🎂', anniversary: '🌟' };
const who = (w: Win): string => (w.cheers === 0 ? 'Be the first to congratulate' : w.cheeredBy.join(', ') + (w.cheers > w.cheeredBy.length ? ` and ${w.cheers - w.cheeredBy.length} more` : '') + ' congratulated');
const dayName = (day: string, today: string): string => { const d = new Date(`${day}T06:00:00Z`); const gap = Math.round((new Date(`${today}T06:00:00Z`).getTime() - d.getTime()) / 86_400_000); return gap === 1 ? 'Yesterday' : d.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }); };

function card(w: Win, i: number): Raw {
  return html`<article class="win win-${w.kind}" style="--i:${i}">
    <div class="win-face">${avatar(w.name, w.employeeId, 'lg')}<span class="win-mark" aria-hidden="true">${MARK[w.kind]}</span></div>
    <a class="win-name" href="/people/${w.employeeId}">${w.name}</a><span class="win-role">${w.team || w.designation}</span>
    <p class="win-what">${w.headline}</p><span class="win-when">${w.detail}</span>
    ${w.mine ? html`<span class="win-mine">${w.cheers ? `${w.cheers} ${w.cheers === 1 ? 'person' : 'people'} congratulated you` : 'This one is yours. Well done.'}</span>`
      : html`<button type="button" class="btn btn-sm win-cheer ${w.cheered ? 'is-on' : ''}" data-cheer="${w.key}" ${w.cheered ? 'disabled' : ''}><span aria-hidden="true">👏</span> <span data-cheer-label>${w.cheered ? 'Congratulated' : 'Congratulate'}</span></button>
        <span class="win-by" data-cheer-by>${who(w)}</span>`}
  </article>`;
}
const section = (title: string, sub: string, wins: Win[], emptyText: string): Raw => html`<section class="card wins-sec"><div class="card-head"><h2>${title}</h2><span class="small muted">${sub}</span></div>
  ${wins.length ? html`<div class="wins-grid">${wins.map(card)}</div>` : html`<p class="wins-none">${emptyText}</p>`}</section>`;

export function winsPage(v: View, w: Wall): Raw {
  const total = w.deals.length + w.full.length + w.people.length;
  return page(v, {
    title: 'Wins', navTab: 'wins', subtitle: 'Deals won, people who finished everything they planned, birthdays and work anniversaries. Everyone can see this page and congratulate.',
    body: html`<div class="wins" data-win-key="${w.latestKey}" data-wins-page>
      ${when(w.people.length, () => section('Today', 'Birthdays and work anniversaries', w.people, ''))}
      ${section('Deals won', 'Last 14 days', w.deals, 'No deals closed in the last 14 days. The next one will show here the moment it is marked Won, and everyone will be told.')}
      ${section('Finished everything they planned', w.fullDay ? dayName(w.fullDay, w.today) : 'Daily review', w.full, w.fullDay ? (w.fullWaiting ? `The daily review for ${dayName(w.fullDay, w.today).toLowerCase()} is still waiting for ${w.fullWaiting} ${w.fullWaiting === 1 ? 'person' : 'people'} to be reviewed. People appear here once their lead confirms every planned task as Done.` : 'Nobody finished every planned task on the last reviewed day.') : 'This fills in once teams plan their day in Daily review and the lead confirms the tasks as Done.')}
      ${when(w.upcoming.length, () => html`<section class="card wins-sec"><div class="card-head"><h2>Coming up this week</h2></div><ul class="list" style="margin-top:6px">${w.upcoming.map((u) => html`<li>${avatar(u.name, u.employeeId)}<span style="flex:1"><b style="font-size:13px">${u.name}</b><br><span class="xs muted">${u.detail}</span></span><span class="small muted">${dayName(u.day, w.today) === 'Yesterday' ? '' : new Date(`${u.day}T06:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}</span></li>`)}</ul></section>`)}
      ${when(!total, () => html`<p class="small muted" style="text-align:center;margin-top:4px">Nothing to celebrate just yet. It will not stay that way for long.</p>`)}
    </div>`
  });
}

