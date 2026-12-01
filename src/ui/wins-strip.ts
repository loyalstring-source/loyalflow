// The strip of latest wins shown at the top of the home page.
import { html, type Raw } from '../lib/html.ts';
import { avatar } from './components.ts';
import type { Wall } from '../modules/wins/service.ts';

/** The strip on the home page. Empty when there is nothing new, so it never shows a blank box. */
export function winsStrip(w: Wall): Raw {
  const all = [...w.people, ...w.deals.slice(0, 3), ...w.full];
  if (!all.length) return html``;
  const bits: string[] = [];
  if (w.deals[0]) bits.push(`${w.deals[0].name.split(' ')[0]} ${w.deals[0].headline.charAt(0).toLowerCase()}${w.deals[0].headline.slice(1)}`);
  if (w.full.length) bits.push(`${w.full.length} ${w.full.length === 1 ? 'person' : 'people'} finished everything planned`);
  for (const p of w.people.slice(0, 2)) bits.push(p.kind === 'birthday' ? `${p.name.split(' ')[0]}'s birthday today` : `${p.name.split(' ')[0]}: ${p.headline}`);
  const faces = [...new Map(all.map((x) => [x.employeeId, x])).values()].slice(0, 5);
  return html`<a class="wins-strip" href="/wins" data-win-key="${w.latestKey}"><span class="wins-strip-mark" aria-hidden="true">🎉</span><span class="wins-faces">${faces.map((f) => avatar(f.name, f.employeeId))}</span><span class="wins-strip-text">${bits.join(' · ')}</span><span class="wins-strip-go">Celebrate</span></a>`;
}
