// Breaks read from the doors: an Entry device and an Exit device.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, Client, type TestServer, emp, COO, HR, SUPPORT_IC, BDM } from '../helpers.ts';
import * as ar from '../../src/modules/hr/attendance-rules.ts';
import { monthSheet } from '../../src/modules/hr/attendance.ts';
import { dayOf } from '../../src/modules/work/service.ts';
import { runReport, getReport } from '../../src/modules/reports/engine.ts';

let s: TestServer; const DAY = '2026-12-02';
before(async () => { s = await startServer(); s.app.db.run('DELETE FROM attendance WHERE date = ?', [DAY]); s.app.db.run('DELETE FROM punches'); s.app.db.run('DELETE FROM work_sessions');
  const hr = emp(s.app, HR); ar.saveDevice(s.app, hr, { sn: 'DOORIN01', name: 'Entry door' }); ar.saveDevice(s.app, hr, { sn: 'DOOROUT1', name: 'Exit door' });
  s.app.db.run("UPDATE employees SET device_pin = '501' WHERE id = ?", [emp(s.app, SUPPORT_IC).id]); s.app.db.run("UPDATE employees SET device_pin = '502' WHERE id = ?", [emp(s.app, BDM).id]); });
after(async () => { await s.close(); });
const line = (pin: string, t: string): string => `${pin}\t${DAY} ${t}\t0\t1`;

describe('door breaks', () => {
  test('with one device for both, the day has in and out and no breaks', () => {
    const ic = emp(s.app, SUPPORT_IC);
    ar.ingestPunches(s.app, 'DOORIN01', [line('501', '09:01:00'), line('501', '14:05:00')].join('\n'), 'push');
    ar.ingestPunches(s.app, 'DOOROUT1', [line('501', '13:10:00'), line('501', '18:32:00')].join('\n'), 'push');
    const a = s.app.db.get<{ check_in: string; check_out: string; break_seconds: number; break_count: number }>('SELECT * FROM attendance WHERE employee_id = ? AND date = ?', [ic.id, DAY])!;
    assert.equal(a.break_count, 0); assert.ok(a.check_out);
  });
  test('only HR and management set the doors; setting them works the breaks out again', () => {
    const ic = emp(s.app, SUPPORT_IC); const hr = emp(s.app, HR);
    assert.throws(() => ar.setDeviceRole(s.app, ic, 'DOORIN01', 'in'), /Only HR/); assert.throws(() => ar.setDeviceRole(s.app, hr, 'DOORIN01', 'sideways'), /Choose Entry/);
    ar.setDeviceRole(s.app, hr, 'DOORIN01', 'in'); ar.setDeviceRole(s.app, hr, 'DOOROUT1', 'out');
    const a = s.app.db.get<{ check_in: string; check_out: string; break_seconds: number; break_count: number }>('SELECT * FROM attendance WHERE employee_id = ? AND date = ?', [ic.id, DAY])!;
    assert.equal(a.break_count, 1); assert.equal(a.break_seconds, 55 * 60, 'out 13:10, back 14:05');
    assert.equal(new Date(a.check_in).toISOString(), new Date(`${DAY}T09:01:00+05:30`).toISOString()); assert.equal(new Date(a.check_out).toISOString(), new Date(`${DAY}T18:32:00+05:30`).toISOString());
  });
  test('several breaks add up; two exits in a row count the later one; under a minute is ignored; a person back inside is not checked out', () => {
    const bdm = emp(s.app, BDM);
    ar.ingestPunches(s.app, 'DOORIN01', [line('502', '09:30:00'), line('502', '11:10:00'), line('502', '13:45:00'), line('502', '16:00:20')].join('\n'), 'push');
    ar.ingestPunches(s.app, 'DOOROUT1', [line('502', '11:00:00'), line('502', '12:50:00'), line('502', '13:00:00'), line('502', '16:00:00')].join('\n'), 'push');
    const d = ar.doorDay(s.app, bdm.id, DAY)!; assert.equal(d.breaks.length, 2); assert.deepEqual(d.breaks.map((b) => b.seconds), [600, 2700]); assert.equal(d.outNow, null); assert.equal(d.lastIsExit, false);
    const a = s.app.db.get<{ check_out: string | null; break_seconds: number; break_count: number }>('SELECT * FROM attendance WHERE employee_id = ? AND date = ?', [bdm.id, DAY])!;
    assert.equal(a.break_seconds, 3300); assert.equal(a.break_count, 2); assert.equal(a.check_out, null, 'the last punch was on the way in');
    ar.ingestPunches(s.app, 'DOOROUT1', line('502', '17:00:00'), 'push'); assert.equal(ar.doorDay(s.app, bdm.id, DAY)!.outNow !== null, true, 'out and not back: either a break in progress or gone for the day');
    assert.ok(s.app.db.get<{ check_out: string | null }>('SELECT check_out FROM attendance WHERE employee_id = ? AND date = ?', [bdm.id, DAY])!.check_out);
  });
  test('breaks show on the month sheet, the day details, the day totals and the report; tasks no longer offer a break', async () => {
    const ic = emp(s.app, SUPPORT_IC); const coo = emp(s.app, COO);
    const row = monthSheet(s.app, ic, '2026-12').rows.find((r) => r.date === DAY)!; assert.equal(row.breakCount, 1); assert.equal(row.breakSec, 3300);
    const day = dayOf(s.app, [{ id: ic.id, full_name: ic.full_name, designation: '', team: '' }], DAY)[0]; assert.equal(day.breaks, 1); assert.equal(day.breakSec, 3300);
    const c = new Client(s.base); await c.login(SUPPORT_IC);
    assert.match(await (await c.get(`/attendance?month=2026-12`)).text(), /55 min/);
    const detail = await (await c.get(`/attendance/punch-detail/${ic.id}/${DAY}`)).text(); assert.match(detail, /Breaks through the door/); assert.match(detail, /Out 13:10 · back 14:05/); assert.match(detail, /10 min more than the 45 minutes allowed/);
    assert.doesNotMatch(await (await c.get('/tasks')).text(), /Take a break/);
    const r = runReport(s.app, coo, getReport('att-breaks')!, { from: DAY, to: DAY }).result; const mine = r.rows.find((x) => (x[1] as { text: string }).text === ic.full_name)!;
    assert.equal(mine[3], 1); assert.equal(mine[4], 55); assert.equal(mine[5], 55); assert.equal(mine[6], 10); assert.equal(mine[7], '13:10 to 14:05');
    const h = new Client(s.base); await h.login(HR); assert.match(await (await h.get('/attendance/machine')).text(), /Doors and breaks/);
  });
});
