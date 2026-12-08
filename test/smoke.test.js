process.env.DB_FILE = ':memory:';
process.env.DEMO_MODE = '1';
const test = require('node:test'), assert = require('node:assert');
const app = require('../server');
let base, srv;
test.before(() => new Promise(r => { srv = app.listen(0, () => { base = 'http://127.0.0.1:' + srv.address().port; r(); }); }));
test.after(() => srv.close());
const call = async (m, p, tok, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const reg = async (name, phone) => { const r = await call('POST', '/auth/register', null, { name, phone, password: '123456', bank: '970422', acc: '123456789' }); assert.equal(r.s, 200); return r.j.token; };

test('luồng chính: nhóm → bill → từ chối → sửa → đồng ý → trả một phần → xác nhận', async () => {
  const A = await reg('An', '0911111111'), B = await reg('Bình', '0922222222'), C = await reg('Chi', '0933333333');
  assert.equal((await call('POST', '/auth/register', null, { name: 'x', phone: '0911111111', password: '123456' })).s, 409);
  assert.equal((await call('GET', '/state')).s, 401);
  assert.equal((await call('POST', '/friends/request', A, { phone: '0999999999' })).s, 400);
  await call('POST', '/friends/request', A, { phone: '0922222222' });
  let sb = (await call('GET', '/state', B)).j; const aid = sb.reqs[0];
  await call('POST', `/friends/${aid}/accept`, B);
  await call('POST', '/friends/request', A, { phone: '0933333333' });
  const sc = (await call('GET', '/state', C)).j; await call('POST', `/friends/${sc.reqs[0]}/accept`, C);
  const sa = (await call('GET', '/state', A)).j, bid_ = sa.friends.find(f => sa.users[f].n === 'Bình'), cid = sa.friends.find(f => sa.users[f].n === 'Chi');
  const g = (await call('POST', '/groups', A, { name: 'Test', members: [bid_, cid] })).j.id;
  // sai tổng -> báo lỗi
  const bad = await call('POST', '/bills', A, { gid: g, name: 'x', date: '2026-12-07', payer: aid, mode: 'amount', total: 100000, vals: { [aid]: 1000, [bid_]: 1000, [cid]: 1000 }, mem: [aid, bid_, cid] });
  assert.equal(bad.s, 400);
  // chia đều 100000/3: phần lẻ dồn cho người trả
  const r = await call('POST', '/bills', A, { gid: g, name: 'Lẩu', date: '2026-12-07', payer: aid, mode: 'equal', total: 100000, mem: [aid, bid_, cid] });
  const bill = r.j.id; let st = (await call('GET', '/state', B)).j; let b = st.bills.find(x => x.id === bill);
  assert.equal(Object.values(b.sh).reduce((x, y) => x + y, 0), 100000); assert.equal(b.sh[aid], 33334);
  // từ chối cần lý do
  assert.equal((await call('POST', `/bills/${bill}/respond`, B, { ok: false })).s, 400);
  assert.equal((await call('POST', `/bills/${bill}/respond`, B, { ok: false, reason: 'Mình không ăn' })).s, 200);
  assert.equal((await call('POST', `/bills/${bill}/respond`, C, { ok: true })).s, 200);
  // người ngoài quyền không sửa được
  assert.equal((await call('POST', `/bills/${bill}/fix`, C, { uid: bid_, action: 'out' })).s, 403);
  assert.equal((await call('POST', `/bills/${bill}/fix`, A, { uid: bid_, action: 'edit', value: 10000 })).s, 200);
  assert.equal((await call('POST', `/bills/${bill}/respond`, B, { ok: true })).s, 200);
  b = (await call('GET', '/state', A)).j.bills.find(x => x.id === bill); assert.equal(b.sh[bid_], 10000); assert.equal(b.sh[aid], 33334 + 23333);
  // trả một phần, vượt mức bị chặn
  assert.equal((await call('POST', `/bills/${bill}/pay`, B, { amount: 99999 })).s, 400);
  assert.equal((await call('POST', `/bills/${bill}/pay`, B, { amount: 4000 })).s, 200);
  const pid = (await call('GET', '/state', A)).j.bills.find(x => x.id === bill).pays[0].id;
  assert.equal((await call('POST', `/bills/${bill}/payments/${pid}/confirm`, B)).s, 403);
  assert.equal((await call('POST', `/bills/${bill}/payments/${pid}/confirm`, A)).s, 200);
  // không xóa được thành viên còn nợ; không hủy được bill đã có thanh toán
  assert.equal((await call('DELETE', `/groups/${g}/members/${bid_}`, A)).s, 400);
  assert.equal((await call('POST', `/bills/${bill}/cancel`, A)).s, 400);
  // nhắc nợ: tối đa 1 lần/ngày
  assert.equal((await call('POST', `/bills/${bill}/remind`, A, { uid: cid })).s, 200);
  assert.equal((await call('POST', `/bills/${bill}/remind`, A, { uid: cid })).s, 400);
  // CSV
  const csv = await fetch(base + '/api/export/bills.csv', { headers: { Authorization: 'Bearer ' + A } }); assert.match(await csv.text(), /Lẩu/);
});

test('tự xác nhận khi quá hạn (demo fast-forward) và đề xuất thành viên cần trưởng nhóm duyệt', async () => {
  const A = await reg('Dũng', '0944444444'), B = await reg('Em', '0955555555'), C = await reg('Phúc', '0966666666');
  for (const [t, p] of [[A, '0955555555'], [A, '0966666666']]) await call('POST', '/friends/request', A, { phone: p });
  await call('POST', `/friends/${(await call('GET', '/state', B)).j.reqs[0]}/accept`, B); await call('POST', `/friends/${(await call('GET', '/state', C)).j.reqs[0]}/accept`, C);
  const s = (await call('GET', '/state', A)).j, bid_ = s.friends.find(f => s.users[f].n === 'Em'), cid = s.friends.find(f => s.users[f].n === 'Phúc');
  const g = (await call('POST', '/groups', A, { name: 'G2', members: [bid_] })).j.id;
  // B (thành viên) kết bạn với C rồi đề xuất C
  await call('POST', '/friends/request', B, { phone: '0966666666' }); await call('POST', `/friends/${(await call('GET', '/state', C)).j.reqs.find(x => x === bid_)}/accept`, C);
  const pr = await call('POST', `/groups/${g}/members`, B, { userId: (await call('GET', '/state', B)).j.friends.find(f => f === cid) });
  assert.match(pr.j.msg, /chờ trưởng nhóm/);
  const prop = (await call('GET', '/state', A)).j.groups[0].prop[0]; assert.ok(prop);
  assert.equal((await call('POST', `/groups/${g}/proposals/${prop.id}`, B, { approve: true })).s, 403);
  assert.equal((await call('POST', `/groups/${g}/proposals/${prop.id}`, A, { approve: true })).s, 200);
  const me = (await call('GET', '/state', A)).j.users; const aid = (await call('GET', '/state', A)).j.cur;
  const bill = (await call('POST', '/bills', A, { gid: g, name: 'Cafe', date: '2026-12-07', payer: aid, mode: 'equal', total: 90000, mem: [aid, bid_, cid] })).j.id;
  await call('POST', `/bills/${bill}/fast-forward`, A);
  const b = (await call('GET', '/state', B)).j.bills.find(x => x.id === bill);
  assert.equal(b.resp[bid_].s, 'ok'); assert.equal(b.resp[bid_].auto, 1);
});
