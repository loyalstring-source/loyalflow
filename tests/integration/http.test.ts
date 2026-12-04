import { test, describe, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, COO, SUPPORT_IC, SUPPORT_LEAD, BDM, PRODUCTION_LEAD, HR, DEV_LEAD, PASSWORD, type TestServer } from '../helpers.ts';
import { listTickets } from '../../src/modules/desk/service.ts';

let srv: TestServer;
before(async () => { srv = await startServer({ demo: true }); });
after(async () => { await srv.close(); });

test('unauthenticated requests redirect to login; JSON callers get 401', async () => {
  const c = new Client(srv.base);
  const r = await c.get('/');
  assert.equal(r.status, 303);
  assert.match(r.headers.get('location') || '', /^\/login\?next=/);
  const j = await c.get('/api/v1/me', { accept: 'application/json' });
  assert.equal(j.status, 401);
  const h = await c.get('/health');
  assert.equal(h.status, 200);
  const s = await c.get('/static/app.css');
  assert.equal(s.status, 200);
  assert.match(s.headers.get('content-type') || '', /text\/css/);
  const t = await c.get('/static/../package.json');
  assert.notEqual(t.status, 200, 'no path traversal');
});

test('login sets a session cookie, wrong passwords lock the account after five attempts', async () => {
  const c = new Client(srv.base);
  const bad = await c.postForm('/login', { email: COO, password: 'nope' });
  assert.equal(bad.status, 400, 'missing CSRF is rejected');
  const ok = await c.login(COO);
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get('location'), '/');
  assert.ok(c.cookies.has('lf_session'));
  const home = await c.get('/');
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Good (morning|afternoon|evening), Sridhar/);

  const l = new Client(srv.base);
  for (let i = 0; i < 5; i++) { const r = await l.login(HR, 'wrong-password-1'); assert.equal(r.status, 401); }
  const locked = await l.login(HR, PASSWORD);
  assert.equal(locked.status, 401);
  assert.match(await locked.text(), /Too many attempts/);
  srv.app.db.run('UPDATE employees SET failed_logins = 0, locked_until = NULL WHERE email = ?', [HR]);
});

test('state-changing requests need CSRF for cookie sessions; JSON with the custom header is accepted', async () => {
  const c = new Client(srv.base);
  await c.login(SUPPORT_LEAD);
  const noCsrf = await fetch(srv.base + '/tickets', { method: 'POST', headers: { 'content-type': 'application/json', cookie: `lf_session=${c.cookies.get('lf_session')}` }, body: JSON.stringify({ subject: 'x' }) });
  assert.equal(noCsrf.status, 403);
  const crossOrigin = await fetch(srv.base + '/tickets', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'LoyalFlow', origin: 'https://evil.example', cookie: `lf_session=${c.cookies.get('lf_session')}` }, body: JSON.stringify({ subject: 'x' }) });
  assert.equal(crossOrigin.status, 403);
  const created = await c.postJson('/tickets', { subject: 'CSRF-ok ticket', priority: 'P3', channel: 'email' });
  assert.equal(created.status, 200);
  assert.equal(created.json.ok, true);
  assert.match(created.json.toast.title, /T-\d+ created/);
  const csrf = await c.csrf();
  const form = await c.postForm('/tickets', { _csrf: csrf, subject: 'Form ticket', priority: 'P4', channel: 'phone' });
  assert.equal(form.status, 303, 'plain forms redirect');
  assert.ok(listTickets(srv.app, { q: 'Form ticket' }).length === 1);
});

test('the JSON API works with a bearer token and never needs CSRF', async () => {
  const login = await fetch(srv.base + '/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: SUPPORT_IC, password: PASSWORD }) });
  const body = await login.json() as { ok: boolean; token: string; user: { id: string; permissions: string[] } };
  assert.equal(body.ok, true);
  assert.ok(body.token.length > 20);
  assert.ok(body.user.permissions.includes('desk.write'));
  const headers = { authorization: `Bearer ${body.token}`, accept: 'application/json', 'content-type': 'application/json' };
  const me = await (await fetch(srv.base + '/api/v1/me', { headers })).json() as { user: { id: string } };
  assert.equal(me.user.id, body.user.id);
  const today = await (await fetch(srv.base + '/api/v1/today', { headers })).json() as { ok: boolean; tickets: unknown[]; sops: unknown[] };
  assert.equal(today.ok, true);
  assert.ok(Array.isArray(today.tickets));
  const checkin = await (await fetch(srv.base + '/attendance/check-in', { method: 'POST', headers, body: JSON.stringify({ lat: 18.5, lng: 73.8, photo: `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(700, 7)]).toString('base64')}` }) })).json() as { ok: boolean; toast: { title: string } };
  assert.equal(checkin.ok, true);
  assert.equal(checkin.toast.title, 'Checked in');
  const kpi = await fetch(srv.base + '/api/v1/kpi/company', { headers });
  assert.equal(kpi.status, 403, 'ICs cannot see the company page');
  const bad = await fetch(srv.base + '/api/v1/me', { headers: { authorization: 'Bearer nonsense' } });
  assert.equal(bad.status, 401);
});

test('every page renders for every kind of user', async () => {
  const pages = ['/', '/analytics', '/desk', '/dev', '/pipeline', '/production', '/sops', '/sops?tab=library', '/approvals', '/approvals?tab=mine', '/tasks', '/people', '/me', '/notifications', '/customers', '/search?q=omkar', '/kpi/sop_compliance'];
  const managerPages = ['/company', '/kpi/bookings_mtd', '/sops?tab=people', '/exports/company.xlsx', '/exports/tickets.xlsx', '/exports/pipeline.xlsx', '/exports/production.xlsx', '/exports/analytics.xlsx'];
  const adminPages = ['/settings', '/settings?section=sla', '/settings?section=shifts', '/settings?section=approvals', '/settings?section=ops', '/settings?section=system', '/settings/targets', '/exports/company.pptx', '/exports/attendance.xlsx', '/exports/people.xlsx'];
  for (const [email, kind] of [[COO, 'admin'], [SUPPORT_LEAD, 'manager'], [SUPPORT_IC, 'ic'], [BDM, 'ic'], [PRODUCTION_LEAD, 'manager'], [DEV_LEAD, 'manager'], [HR, 'ic']] as const) {
    const c = new Client(srv.base);
    const r = await c.login(email);
    assert.equal(r.status, 303, `${email} logs in`);
    // HR is limited to the people side and the company KPIs; the HR access test in hire.test.ts covers what is closed to them.
    const hrClosed = ['/analytics', '/desk', '/dev', '/pipeline', '/production', '/customers'];
    const list = [...pages, ...(kind !== 'ic' ? managerPages : []), ...(kind === 'admin' ? adminPages : [])].filter((p) => email !== HR || !hrClosed.includes(p));
    for (const p of list) {
      const res = await c.get(p);
      assert.equal(res.status, 200, `${email} GET ${p} → ${res.status}`);
    }
    if (kind === 'ic') {
      assert.equal((await c.get('/company')).status, email === HR ? 200 : 403);
      assert.equal((await c.get('/settings')).status, 403);
      assert.equal((await c.get('/exports/company.xlsx')).status, 403);
    }
    assert.equal((await c.get('/no-such-page')).status, 404);
  }
});

test('drawers return fragments; first-login users are forced to change their password', async () => {
  const c = new Client(srv.base);
  await c.login(SUPPORT_LEAD);
  const t = listTickets(srv.app, { status: 'open' })[0];
  const frag = await c.get(`/tickets/${t.id}?partial=1`);
  const html = await frag.text();
  assert.ok(html.startsWith('<div class="drawer-head">'), 'fragment, not a full page');
  assert.ok(!html.includes('<html'));
  const full = await (await c.get(`/tickets/${t.id}`)).text();
  assert.ok(full.includes('<html'));

  srv.app.db.run('UPDATE employees SET must_change_password = 1 WHERE email = ?', [BDM]);
  const b = new Client(srv.base);
  const r = await b.login(BDM);
  assert.equal(r.headers.get('location'), '/change-password');
  assert.equal((await b.get('/pipeline')).status, 303);
  const page = await b.get('/change-password');
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await page.text())?.[1] || '';
  const weak = await b.postForm('/change-password', { _csrf: csrf, password: 'short', password2: 'short' });
  assert.equal(weak.status, 400);
  const good = await b.postForm('/change-password', { _csrf: csrf, password: 'Brand-New-Pass-77', password2: 'Brand-New-Pass-77' });
  assert.equal(good.status, 303);
  assert.equal((await b.get('/pipeline')).status, 200);
  const again = new Client(srv.base);
  assert.equal((await again.login(BDM, 'Brand-New-Pass-77')).status, 303);
});

test('password reset by email link works once', async () => {
  const c = new Client(srv.base);
  const page = await c.get('/forgot-password');
  const csrf = /name="_csrf" value="([^"]+)"/.exec(await page.text())?.[1] || '';
  const sent = await c.postForm('/forgot-password', { _csrf: csrf, email: HR });
  const html = await sent.text();
  const token = /reset-password\?token=([A-Za-z0-9_-]+)/.exec(html)?.[1];
  assert.ok(token, 'demo mode shows the reset link');
  const resetPage = await c.get(`/reset-password?token=${token}`);
  const csrf2 = /name="_csrf" value="([^"]+)"/.exec(await resetPage.text())?.[1] || '';
  const done = await c.postForm('/reset-password', { _csrf: csrf2, token: token!, password: 'Reset-Pass-2026x', password2: 'Reset-Pass-2026x' });
  assert.equal(done.status, 303);
  const twice = await c.postForm('/reset-password', { _csrf: csrf2, token: token!, password: 'Another-Pass-2026x', password2: 'Another-Pass-2026x' });
  assert.equal(twice.status, 400, 'token cannot be reused');
  assert.equal((await new Client(srv.base).login(HR, 'Reset-Pass-2026x')).status, 303);
});

describe('compression and caching', () => {
  test('pages and static text are gzipped when the browser accepts it, and static files can be revalidated', async () => {
    const s2 = await startServer();
    try {
      const plain = await fetch(`${s2.base}/static/theme.css?v=1`, { headers: { 'accept-encoding': 'identity' } });
      assert.equal(plain.headers.get('content-encoding'), null); assert.match(plain.headers.get('cache-control') || '', /immutable/);
      const etag = plain.headers.get('etag')!; assert.ok(etag); const css = await plain.text();
      const zipped = await fetch(`${s2.base}/static/theme.css?v=1`, { headers: { 'accept-encoding': 'gzip' } });
      assert.equal(zipped.headers.get('content-encoding'), 'gzip'); assert.equal(await zipped.text(), css, 'the same file after unzipping');
      assert.equal((await fetch(`${s2.base}/static/theme.css?v=1`, { headers: { 'if-none-match': etag } })).status, 304);
      assert.doesNotMatch((await fetch(`${s2.base}/static/theme.css`)).headers.get('cache-control') || '', /immutable/, 'without a version stamp the file is kept for a day only');
      assert.equal((await fetch(`${s2.base}/sw.js`)).headers.get('cache-control'), 'no-cache');
      const login = await fetch(`${s2.base}/login`, { headers: { 'accept-encoding': 'gzip' } });
      assert.equal(login.headers.get('content-encoding'), 'gzip'); assert.ok((await login.text()).includes('<form'));
      const png = await fetch(`${s2.base}/static/ls-mark.png`, { headers: { 'accept-encoding': 'gzip' } }); assert.equal(png.headers.get('content-encoding'), null, 'images are already compressed');
    } finally { await s2.close(); }
  });
});

describe('sign-in links for new people', () => {
  test('with no mail service the administrator is given the link instead of being told it was emailed', async () => {
    const s2 = await startServer();
    try {
      const coo = new Client(s2.base); await coo.login(COO); const ic = new Client(s2.base); await ic.login(SUPPORT_IC);
      const target = s2.app.db.get<{ id: string; email: string }>("SELECT id, email FROM employees WHERE status = 'active' AND is_admin = 0 ORDER BY id DESC LIMIT 1")!;
      assert.equal((await ic.postJson(`/people/${target.id}/sign-in-link`, {})).status, 403);
      const res = await coo.postJson(`/people/${target.id}/sign-in-link`, {}); assert.equal(res.status, 200);
      const url: string = res.json.link.url; assert.match(url, /\/reset-password\?token=[\w-]+$/); assert.equal(res.json.link.valid, '24 hours');
      const exp = s2.app.db.get<{ expires_at: string }>('SELECT expires_at FROM password_resets WHERE employee_id = ? ORDER BY rowid DESC LIMIT 1', [target.id])!;
      assert.ok(new Date(exp.expires_at).getTime() - Date.now() > 23 * 3_600_000, 'a hand-delivered link lasts a day');
      // The link works: the person sets a password and signs in.
      const anon = new Client(s2.base); const page = await anon.get(new URL(url).pathname + new URL(url).search); const csrf = /name="_csrf" value="([^"]+)"/.exec(await page.text())![1];
      const set = await anon.postForm('/reset-password', { _csrf: csrf, token: new URL(url).searchParams.get('token')!, password: 'Intern-Pass-2026x', password2: 'Intern-Pass-2026x' }); assert.ok(set.status < 400);
      const fresh = new Client(s2.base); await fresh.login(target.email, 'Intern-Pass-2026x'); assert.equal((await fresh.get('/people')).status, 200, 'signed in with the new password');
      // "Reset password" with no mail service also hands over the link rather than claiming an email went out.
      const reset = await coo.postJson(`/people/${target.id}/reset-password`, {}); assert.equal(reset.status, 200); assert.ok(reset.json.link?.url && /not emailed/.test(reset.json.link.note));
      const forgot = new Client(s2.base); const fp = await forgot.get('/forgot-password'); const c2 = /name="_csrf" value="([^"]+)"/.exec(await fp.text())![1];
      const after = await (await forgot.postForm('/forgot-password', { _csrf: c2, email: 'nobody@loyalstring.com' })).text(); assert.ok(/ask HR or your administrator/.test(after) || /open the reset link|on its way/.test(after));
    } finally { await s2.close(); }
  });
});

describe('temporary password set by an administrator', () => {
  test('the person signs in with it, must choose their own, and administrators are protected', async () => {
    const s2 = await startServer();
    try {
      const coo = new Client(s2.base); await coo.login(COO); const ic = new Client(s2.base); await ic.login(SUPPORT_IC);
      const target = s2.app.db.get<{ id: string; email: string }>("SELECT id, email FROM employees WHERE status = 'active' AND is_admin = 0 AND email <> ? ORDER BY id DESC LIMIT 1", [SUPPORT_IC])!;
      const cooRow = s2.app.db.get<{ id: string }>('SELECT id FROM employees WHERE email = ?', [COO])!; const other = s2.app.db.get<{ id: string }>('SELECT id FROM employees WHERE is_admin = 1 AND id <> ? LIMIT 1', [cooRow.id])!;
      assert.equal((await ic.postJson(`/people/${target.id}/set-password`, { password: 'Mango@4821kQ' })).status, 403, 'only administrators');
      const modal = await (await coo.get(`/people/${target.id}/set-password`)).text(); const suggested = /name="password"[^>]*value="([^"]+)"/.exec(modal)![1]; assert.ok(suggested.length >= 10);
      assert.equal((await coo.postJson(`/people/${target.id}/set-password`, { password: 'short1' })).status, 400);
      assert.equal((await coo.postJson(`/people/${cooRow.id}/set-password`, { password: 'Mango@4821kQ' })).status, 400, 'not your own');
      assert.equal((await coo.postJson(`/people/${other.id}/set-password`, { password: 'Mango@4821kQ' })).status, 400, 'not another administrator');
      assert.equal((await coo.postJson(`/people/${target.id}/set-password`, { password: suggested })).status, 200);
      assert.equal(s2.app.db.get<{ m: number }>('SELECT must_change_password AS m FROM employees WHERE id = ?', [target.id])!.m, 1);
      const person = new Client(s2.base); await person.login(target.email, suggested);
      const land = await person.get('/today'); assert.ok(land.status >= 300 && land.status < 400 && /change-password/.test(land.headers.get('location') || ''), 'they are sent to choose their own password');
    } finally { await s2.close(); }
  });
});

describe('people who have left (30 Nov 2026)', () => {
  test('the real master no longer has them, and an existing system marks them inactive without losing their records', async () => {
    const { MIGRATIONS } = await import('../../src/db/migrations.ts'); const { EMPLOYEES } = await import('../../src/db/seed-master.ts'); const { login } = await import('../../src/lib/auth.ts');
    assert.equal(EMPLOYEES.length, 40); for (const gone of ['Amruta Junnarkar', 'Tirupati Jadhav', 'Rahul Pund', 'Sanpreet Singh']) assert.ok(!EMPLOYEES.some((r) => r[1] === gone), gone);
    assert.ok(EMPLOYEES.some((r) => r[1] === 'Rahul Thakare'), 'the CEO shares a first name and stays');
    const s2 = await startServer({ demo: false });
    try {
      const db = s2.app.db; assert.equal(db.get<{ n: number }>("SELECT count(*) AS n FROM employees WHERE id IN ('LS003','LS004','LS005','LS034')")!.n, 0, 'a new system starts without them');
      // An existing system: the four are there and active, one is signed in, and HR requests go to Amruta.
      const hash = db.get<{ h: string }>("SELECT password_hash AS h FROM employees WHERE id = 'LS002'")!.h; const at = new Date().toISOString();
      for (const [id, name] of [['LS003', 'Amruta Junnarkar'], ['LS004', 'Tirupati Jadhav'], ['LS005', 'Rahul Pund'], ['LS034', 'Sanpreet Singh']]) db.run(`INSERT INTO employees (id, full_name, email, password_hash, must_change_password, designation, department_id, sub_team, site_id, functional_role, reporting_manager_id, shift_code, employment_type, status, is_admin, created_at, updated_at)
        VALUES (?, ?, ?, ?, 0, 'Was here', 'HR', '', 'HO', 'ic', 'LS002', 'GEN', 'Full-time', 'active', ?, ?, ?)`, [id, name, `${name.toLowerCase().replace(' ', '.')}@loyalstring.com`, hash, id === 'LS003' ? 1 : 0, at, at]);
      db.run("UPDATE settings SET value = json_set(value, '$.hrOwnerId', 'LS003') WHERE key = 'company'");
      const amruta = new Client(s2.base); await amruta.login('amruta.junnarkar@loyalstring.com'); assert.equal((await amruta.get('/people')).status, 200);
      db.run("INSERT INTO tasks (id, title, assignee_id, created_by, status, created_at, updated_at) VALUES ('T-LEFT', 'Old work by someone who left', 'LS034', 'LS002', 'done', ?, ?)", [at, at]);
      const before = db.get<{ n: number }>("SELECT count(*) AS n FROM employees WHERE status = 'active'")!.n;
      db.raw.exec(MIGRATIONS.find((m) => m.id === '0025_leavers_nov_2026')!.sql);
      assert.equal(db.get<{ n: number }>("SELECT count(*) AS n FROM employees WHERE status = 'active'")!.n, before - 4);
      assert.deepEqual(db.all<{ status: string; is_admin: number }>("SELECT status, is_admin FROM employees WHERE id IN ('LS003','LS004','LS005','LS034')").map((r) => `${r.status}${r.is_admin}`), ['inactive0', 'inactive0', 'inactive0', 'inactive0']);
      assert.ok((await amruta.get('/people')).status !== 200, 'she is signed out at once'); assert.equal(login(s2.app, 'amruta.junnarkar@loyalstring.com', PASSWORD, 'web').ok, false, 'and cannot sign in again');
      assert.equal(db.get<{ v: string }>("SELECT json_extract(value, '$.hrOwnerId') AS v FROM settings WHERE key = 'company'")!.v, 'LS002', 'HR requests now go to the COO');
      assert.equal(db.get<{ a: string }>("SELECT assignee_id AS a FROM tasks WHERE id = 'T-LEFT'")!.a, 'LS034', 'their past work stays on record');
      assert.equal(db.get<{ n: string }>("SELECT full_name AS n FROM employees WHERE id = 'LS034'")!.n, 'Sanpreet Singh', 'the person stays on record');
    } finally { await s2.close(); }
  });
});

describe('profile photos', () => {
  test('a person sets their own photo; it shows on avatars and in reports; others cannot change it', async () => {
    const s2 = await startServer();
    try {
      const ic = new Client(s2.base); await ic.login(SUPPORT_IC); const coo = new Client(s2.base); await coo.login(COO); const lead = new Client(s2.base); await lead.login(SUPPORT_LEAD);
      const me = s2.app.db.get<{ id: string; full_name: string }>('SELECT id, full_name FROM employees WHERE email = ?', [SUPPORT_IC])!;
      const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7)]).toString('base64');
      assert.equal((await ic.get(`/people/${me.id}/photo`)).status, 404); assert.match(await (await ic.get(`/people/${me.id}`)).text(), /Add photo/);
      assert.equal((await ic.postJson(`/people/${me.id}/photo`, { photo: Buffer.from('<script>alert(1)</script>').toString('base64') })).status, 400, 'only real pictures');
      assert.equal((await ic.postJson(`/people/${me.id}/photo`, { photo: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1_600_000)]).toString('base64') })).status, 400, 'not too large');
      assert.equal((await lead.postJson(`/people/${me.id}/photo`, { photo: jpg })).status, 403, 'a team lead cannot change someone else’s photo');
      assert.equal((await ic.postJson(`/people/${me.id}/photo`, { photo: `data:image/jpeg;base64,${jpg}` })).status, 200);
      const pic = await lead.get(`/people/${me.id}/photo`); assert.equal(pic.status, 200); assert.equal(pic.headers.get('content-type'), 'image/jpeg'); assert.match(pic.headers.get('cache-control') || '', /private/); assert.equal((await pic.arrayBuffer()).byteLength, 404);
      assert.equal((await new Client(s2.base).get(`/people/${me.id}/photo`)).status !== 200, true, 'not without signing in');
      // It now shows beside the name: on the profile, in the people list, the top bar, and in a report that names the person.
      const tag = new RegExp(`<img src="/people/${me.id}/photo\\?v=[0-9a-z]+"`);
      assert.match(await (await ic.get(`/people/${me.id}`)).text(), tag); assert.match(await (await coo.get('/people')).text(), tag); assert.match(await (await ic.get('/today')).text(), tag);
      const rep = await (await coo.get('/reports/support-by-person?range=this_year')).text(); assert.ok(rep.includes(me.full_name)); assert.match(rep, new RegExp(`class="cell-face">[^]*?/people/${me.id}/photo`));
      // An administrator can replace it; the person can remove it; the file is cleaned up.
      assert.equal((await coo.postJson(`/people/${me.id}/photo`, { photo: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(50)]).toString('base64') })).status, 200);
      assert.equal((await ic.get(`/people/${me.id}/photo`)).headers.get('content-type'), 'image/png');
      assert.equal((await ic.postJson(`/people/${me.id}/photo/remove`, {})).status, 200); assert.equal((await ic.get(`/people/${me.id}/photo`)).status, 404);
      assert.ok(!tag.test(await (await coo.get('/people')).text()), 'back to initials');
      const { readdirSync, existsSync } = await import('node:fs'); const { join } = await import('node:path'); const d = join(s2.app.cfg.dataDir, 'vault', 'photos'); assert.equal(existsSync(d) ? readdirSync(d).length : 0, 0);
    } finally { await s2.close(); }
  });
});

test('pages and redirects are never stored by a cache, and a stale sign-in cookie is cleared instead of looping', async () => {
  const { startServer, Client, COO } = await import('../helpers.ts');
  const s2 = await startServer();
  try {
    const raw = (path: string, cookie = '') => fetch(s2.base + path, { redirect: 'manual', headers: cookie ? { cookie } : {} });
    const r1 = await raw('/'); assert.equal(r1.status, 303); assert.match(r1.headers.get('cache-control') || '', /no-store/); assert.equal(r1.headers.get('cdn-cache-control'), 'no-store');
    const login = await raw('/login'); assert.equal(login.status, 200); assert.match(login.headers.get('cache-control') || '', /no-store/);
    // A cookie this server has never issued: sent to sign-in, and told to drop the cookie.
    const stale = await raw('/', 'lf_session=not-a-real-session'); assert.equal(stale.status, 303);
    const name = (stale.headers.get('set-cookie') || '').split('=')[0]; assert.ok(name.length > 0 && /Max-Age=0/i.test(stale.headers.get('set-cookie') || ''), 'the unknown cookie is cleared');
    assert.equal((await raw('/login', `${name}=not-a-real-session`)).status, 200, 'the sign-in page shows; it does not bounce back');
    const st = await raw('/static/app.css'); assert.match(st.headers.get('cache-control') || '', /max-age|immutable/);
    const c = new Client(s2.base); await c.login(COO); const page = await c.get('/'); assert.match(page.headers.get('cache-control') || '', /no-store/);
    const h = await (await raw('/health')).json() as { version: string; instance: string }; assert.match(h.version, /^\d+\.\d+\.\d+$/); assert.ok(h.instance.length > 3);
  } finally { await s2.close(); }
});
