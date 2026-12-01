// Sample Pre-sales leads for the demo: one imported list, shared out, with some calls, collateral, a demo and a handover.
import type { App } from '../app.ts';
import { getEmployee, type Employee } from '../modules/people/model.ts';
import { localDateString, addDays } from '../lib/time.ts';
import * as ps from '../modules/presales/service.ts';

export function seedDemoLeads(app: App, now = new Date()): void {
  const { db } = app; if (db.get('SELECT 1 AS x FROM leads LIMIT 1')) return;
  const callers = db.all<Employee>("SELECT e.* FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'PRE' AND e.status = 'active' ORDER BY e.id");
  const bdm = db.get<Employee>("SELECT e.* FROM employees e JOIN departments d ON d.id = e.department_id WHERE d.code = 'SAL' AND e.status = 'active' AND e.functional_role = 'ic' ORDER BY e.id LIMIT 1"); const lead = getEmployee(db, 'LS002');
  if (!callers.length || !bdm || !lead) return;
  const CITY: [string, string, string][] = [['Surat', 'Gujarat', 'Gujarati'], ['Ahmedabad', 'Gujarat', 'Gujarati'], ['Pune', 'Maharashtra', 'Marathi'], ['Nashik', 'Maharashtra', 'Marathi'], ['Jaipur', 'Rajasthan', 'Hindi'], ['Indore', 'Madhya Pradesh', 'Hindi'], ['Coimbatore', 'Tamil Nadu', 'Tamil'], ['Hyderabad', 'Telangana', 'Telugu']];
  const SHOP = ['Shree Ganesh Jewellers', 'Ambika Gold House', 'Rajlaxmi Ornaments', 'New Mahalaxmi Jewellers', 'Sona Chandi Bhandar', 'Kalyan Gems', 'Tirupati Jewels', 'Navratna Gold Palace', 'Suvarna Kala Mandir', 'Padmavati Jewellers', 'Om Sai Gold', 'Royal Diamonds', 'Anmol Ratna', 'Shubh Laxmi Jewels', 'Vaibhav Gold Art', 'Kohinoor Jewels'];
  const PERSON = ['Ramesh Shah', 'Kiran Patel', 'Sunil Joshi', 'Mahesh Soni', 'Deepak Agarwal', 'Vijay Mehta', 'Anil Jain', 'Sanjay Verma', 'Prakash Rao', 'Suresh Iyer', 'Nitin Kulkarni', 'Hemant Desai'];
  const rows = [['Business name', 'Contact person', 'Phone', 'City', 'State', 'Language', 'Kind of business', 'Source', 'Interested in'].join(',')];
  for (let i = 0; i < 48; i++) { const c = CITY[i % CITY.length]; rows.push([`${SHOP[i % SHOP.length]}${i >= SHOP.length ? ` ${c[0]}` : ''}`, PERSON[i % PERSON.length], `98${String(20000000 + i * 7919).padStart(8, '0')}`, c[0], c[1], c[2], i % 3 ? 'Retail jeweller' : 'Jewellery manufacturer', i % 4 === 0 ? 'Exhibition list' : i % 4 === 1 ? 'IndiaMART' : 'Trade directory', i % 2 ? 'RFID jewellery tags' : 'Stock audit reader'].join(',')); }
  const res = ps.importLeads(app, lead, 'jewellers-west-and-south.csv', Buffer.from(rows.join('\n'), 'utf8'));
  // 36 shared out evenly, 12 left for the demo of the sharing-out screen.
  const ids = db.all<{ id: string }>('SELECT id FROM leads WHERE batch_id = ? ORDER BY id', [res.batchId]).map((r) => r.id);
  callers.forEach((c, k) => ps.reassign(app, lead, ids.slice(0, 36).filter((_, i) => i % callers.length === k), c.id));
  ps.saveCollateral(app, lead, { title: 'Sparkle RFID brochure', url: 'https://www.sparklerfid.com/brochure' });
  ps.saveCollateral(app, lead, { title: 'How RFID stock counting works (video)', url: 'https://www.sparklerfid.com/demo-video' });
  const col = ps.listCollateral(app).map((c) => c.id); const day = (n: number): string => localDateString(addDays(now, n));
  const stamp = (id: string, daysAgo: number): void => { const at = addDays(now, -daysAgo).toISOString(); db.run('UPDATE lead_events SET at = ? WHERE lead_id = ? AND kind <> ?', [at, id, 'assign']); db.run('UPDATE leads SET last_call_at = CASE WHEN last_call_at IS NULL THEN NULL ELSE ? END WHERE id = ?', [at, id]); };
  callers.forEach((c, k) => {
    const mine = ids.slice(0, 36).filter((_, i) => i % callers.length === k);
    const plan: [ps.Outcome, string, number | null][] = [['interested', 'Wants to see how it works on 22k chains', 2], ['interested', 'Owner asked for price for 5,000 tags', 0], ['call_back', 'In a meeting, call after 4 pm', 0], ['no_answer', '', 1], ['not_interested', 'Already uses a barcode system', null], ['interested', 'Has two shops, wants a demo', 3], ['busy', '', 0], ['call_back', 'Son handles purchases, call him', 1], ['wrong_number', '', null], ['interested', 'Asked for brochure on WhatsApp', 2]];
    plan.forEach(([o, remark, next], i) => { const id = mine[i]; if (!id) return; ps.logCall(app, c, id, { outcome: o, remark, next: next === null ? '' : day(next) }); });
    if (mine[0]) { ps.sendCollateral(app, c, mine[0], col); ps.planDemo(app, c, mine[0], { mode: 'online', at: `${day(1)}T11:30`, remark: 'Google Meet, owner and store manager' }); }
    if (mine[1]) ps.sendCollateral(app, c, mine[1], col.slice(0, 1));
    if (mine[5]) { ps.sendCollateral(app, c, mine[5], col); ps.planDemo(app, c, mine[5], { mode: 'offline', at: `${day(0)}T15:00`, remark: 'At their shop' }); db.run('UPDATE leads SET demo_at = ? WHERE id = ?', [addDays(now, -1).toISOString(), mine[5]]); ps.demoDone(app, c, mine[5], { remark: 'Liked the tray reader. Wants a quote for both shops.', next: day(1) }); }
    if (mine[9] && k === 0) { ps.sendCollateral(app, c, mine[9], col); ps.handToSales(app, c, mine[9], { toId: bdm.id, note: 'Ready to talk price. Best time is after 6 pm.', value: 240000, title: 'RFID tags and one handheld reader' }); }
    mine.slice(0, 10).forEach((id, i) => stamp(id, i % 3));
  });
}
