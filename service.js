// Nghiệp vụ ChiaBill: mọi kiểm tra quyền và quy tắc được thực thi ở server.
const crypto = require('crypto');
const db = require('./db');
const { calc } = require('./logic');

const id = () => crypto.randomBytes(5).toString('hex');
const now = () => Date.now();
const all = (s, ...p) => db.prepare(s).all(...p);
const one = (s, ...p) => db.prepare(s).get(...p);
const run = (s, ...p) => db.prepare(s).run(...p);
const fail = (m, c = 400) => { const e = new Error(m); e.status = c; throw e; };
const tx = f => (...a) => db.transaction(() => f(...a))();
const fmt = n => Math.round(n).toLocaleString('vi-VN') + '₫';
const nameOf = u => one('SELECT name FROM users WHERE id=?', u)?.name || '?';
const STATUS = { draft: 'Nháp', wait: 'Chờ xác nhận', dispute: 'Có tranh chấp', pay: 'Chờ thanh toán', done: 'Hoàn tất', cancel: 'Đã hủy' };

const log = (bid, uid, text) => run('INSERT INTO bill_log(bill_id,user_id,text,at) VALUES(?,?,?,?)', bid, uid, text, now());
function notify(users, text, link) {
  [...new Set(users)].forEach(u => {
    const r = one('SELECT is_guest FROM users WHERE id=?', u);
    if (r && !r.is_guest) run('INSERT INTO notifications(id,user_id,text,link,read,at) VALUES(?,?,?,?,0,?)', id(), u, text, link || '', now());
  });
}

/* ---------- users ---------- */
function createUser({ name, phone, hash, bank, acc, guest, by }) {
  const u = id();
  run('INSERT INTO users(id,name,phone,pass_hash,bank,acc,is_guest,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
    u, name, phone || null, hash || null, bank || null, acc || null, guest ? 1 : 0, by || null, now());
  return u;
}
const BANKS = ['970436', '970422', '970407', '970416', '970418', '970415'];
function updateProfile(uid, d) {
  const name = String(d.name || '').trim(), phone = String(d.phone || '').replace(/\s/g, ''), acc = String(d.acc || '').trim();
  if (!name) fail('Nhập họ tên');
  if (!/^0\d{9}$/.test(phone)) fail('Số điện thoại gồm 10 số, bắt đầu bằng 0');
  if (acc && !/^\d{6,19}$/.test(acc)) fail('Số tài khoản gồm 6–19 chữ số');
  if (one('SELECT 1 FROM users WHERE phone=? AND id<>?', phone, uid)) fail('Số điện thoại đã được dùng');
  run('UPDATE users SET name=?,phone=?,bank=?,acc=? WHERE id=?', name, phone, BANKS.includes(d.bank) ? d.bank : null, acc || null, uid);
}

/* ---------- friends ---------- */
const areFriends = (a, b) => !!one("SELECT 1 FROM friendships WHERE status='accepted' AND ((a=? AND b=?) OR (a=? AND b=?))", a, b, b, a);
const requestFriend = tx((uid, phone) => {
  const t = one('SELECT id FROM users WHERE phone=? AND is_guest=0', String(phone || '').replace(/\s/g, ''));
  if (!t) fail('Số điện thoại chưa có tài khoản ChiaBill');
  if (t.id === uid) fail('Không thể kết bạn với chính mình');
  const ex = one('SELECT * FROM friendships WHERE (a=? AND b=?) OR (a=? AND b=?)', uid, t.id, t.id, uid);
  if (ex?.status === 'accepted') fail('Hai bạn đã là bạn bè');
  if (ex && ex.a === uid) fail('Bạn đã gửi lời mời trước đó');
  if (ex) { run("UPDATE friendships SET status='accepted' WHERE a=? AND b=?", t.id, uid); return { msg: 'Đã kết bạn' }; }
  run("INSERT INTO friendships VALUES(?,?, 'pending', ?)", uid, t.id, now());
  notify([t.id], `${nameOf(uid)} gửi lời mời kết bạn.`, 'friends');
  return { msg: 'Đã gửi lời mời kết bạn' };
});
const respondFriend = tx((uid, from, accept) => {
  if (!one("SELECT 1 FROM friendships WHERE a=? AND b=? AND status='pending'", from, uid)) fail('Không có lời mời này', 404);
  if (accept) { run("UPDATE friendships SET status='accepted' WHERE a=? AND b=?", from, uid); notify([from], `${nameOf(uid)} đã chấp nhận lời mời kết bạn.`, 'friends'); }
  else run('DELETE FROM friendships WHERE a=? AND b=?', from, uid);
});
const linkFriend = tx((uid, other) => {   // kết bạn qua mã QR / link mời
  if (other === uid) return;
  const o = one('SELECT id FROM users WHERE id=? AND is_guest=0', other); if (!o) fail('Link mời không hợp lệ', 404);
  run('DELETE FROM friendships WHERE (a=? AND b=?) OR (a=? AND b=?)', uid, other, other, uid);
  run("INSERT INTO friendships VALUES(?,?, 'accepted', ?)", other, uid, now());
  notify([other], `${nameOf(uid)} đã kết bạn với bạn qua mã QR/link.`, 'friends');
});

/* ---------- groups ---------- */
const isMember = (g, u) => !!one('SELECT 1 FROM group_members WHERE group_id=? AND user_id=?', g, u);
const isAdmin = (g, u) => !!one("SELECT 1 FROM group_members WHERE group_id=? AND user_id=? AND role='admin'", g, u);
function needMember(g, u) {
  const G = one('SELECT * FROM ugroups WHERE id=?', g);
  if (!G) fail('Không tìm thấy nhóm', 404);
  if (!isMember(g, u)) fail('Bạn không thuộc nhóm này', 403);
  return G;
}
function needAdmin(g, u) { const G = needMember(g, u); if (!isAdmin(g, u)) fail('Chỉ trưởng nhóm mới có quyền này', 403); return G; }
const needOpen = G => { if (!G.open) fail('Nhóm đã đóng'); };

const createGroup = tx((uid, name, members = []) => {
  name = String(name || '').trim(); if (!name) fail('Nhập tên nhóm');
  const g = id();
  run('INSERT INTO ugroups(id,name,hrs,open,created_by,created_at) VALUES(?,?,24,1,?,?)', g, name.slice(0, 80), uid, now());
  run("INSERT INTO group_members VALUES(?,?, 'admin', ?)", g, uid, now());
  [...new Set(members)].forEach(m => { if (m !== uid && areFriends(uid, m)) run("INSERT INTO group_members VALUES(?,?, 'member', ?)", g, m, now()); });
  return g;
});
const joinGroup = tx((uid, g) => {   // tham gia qua link mời
  const G = one('SELECT * FROM ugroups WHERE id=?', g); if (!G) fail('Link mời không hợp lệ', 404); needOpen(G);
  if (!isMember(g, uid)) {
    run("INSERT INTO group_members VALUES(?,?, 'member', ?)", g, uid, now());
    notify(all("SELECT user_id FROM group_members WHERE group_id=? AND role='admin'", g).map(r => r.user_id), `${nameOf(uid)} đã tham gia nhóm “${G.name}” qua link mời.`, 'group-' + g);
  }
});
const addMember = tx((uid, g, userId) => {
  const G = needMember(g, uid); needOpen(G);
  if (isMember(g, userId)) fail('Người này đã ở trong nhóm');
  if (!areFriends(uid, userId)) fail('Chỉ thêm được bạn bè có tài khoản');
  if (isAdmin(g, uid)) {
    run("INSERT INTO group_members VALUES(?,?, 'member', ?)", g, userId, now());
    notify([userId], `Bạn được thêm vào nhóm “${G.name}”.`, 'group-' + g);
    return { msg: 'Đã thêm vào nhóm' };
  }
  if (one("SELECT 1 FROM group_proposals WHERE group_id=? AND user_id=? AND status='pending'", g, userId)) fail('Đã có đề xuất cho người này');
  run("INSERT INTO group_proposals VALUES(?,?,?,?, 'pending', ?)", id(), g, userId, uid, now());
  notify(all("SELECT user_id FROM group_members WHERE group_id=? AND role='admin'", g).map(r => r.user_id), `${nameOf(uid)} đề xuất thêm ${nameOf(userId)} vào “${G.name}”.`, 'group-' + g);
  return { msg: 'Đã gửi đề xuất, chờ trưởng nhóm duyệt' };
});
const addGuest = tx((uid, g, name) => {
  const G = needMember(g, uid); needOpen(G);
  name = String(name || '').trim(); if (!name) fail('Nhập tên khách');
  const k = createUser({ name: name.slice(0, 60), guest: true, by: uid });
  run("INSERT INTO group_members VALUES(?,?, 'member', ?)", g, k, now());
});
const decideProposal = tx((uid, g, pid, approve) => {
  const G = needAdmin(g, uid);
  const p = one("SELECT * FROM group_proposals WHERE id=? AND group_id=? AND status='pending'", pid, g); if (!p) fail('Không có đề xuất này', 404);
  run('UPDATE group_proposals SET status=? WHERE id=?', approve ? 'approved' : 'rejected', pid);
  if (approve && !isMember(g, p.user_id)) run("INSERT INTO group_members VALUES(?,?, 'member', ?)", g, p.user_id, now());
  notify([p.proposed_by, p.user_id], `${nameOf(p.user_id)} ${approve ? 'đã được duyệt vào' : 'bị từ chối vào'} nhóm “${G.name}”.`, 'group-' + g);
});
const setRole = tx((uid, g, target, role) => {
  needAdmin(g, uid);
  if (!isMember(g, target)) fail('Người này không ở trong nhóm', 404);
  if (one('SELECT is_guest FROM users WHERE id=?', target).is_guest) fail('Khách không thể làm trưởng nhóm');
  if (role !== 'admin' && role !== 'member') fail('Vai trò không hợp lệ');
  if (role === 'member' && isAdmin(g, target) && one("SELECT COUNT(*) c FROM group_members WHERE group_id=? AND role='admin'", g).c <= 1) fail('Nhóm cần ít nhất 1 trưởng nhóm');
  run('UPDATE group_members SET role=? WHERE group_id=? AND user_id=?', role, g, target);
});
const setHrs = tx((uid, g, hrs) => { needAdmin(g, uid); if (![12, 24, 48, 72].includes(+hrs)) fail('Hạn phản hồi không hợp lệ'); run('UPDATE ugroups SET hrs=? WHERE id=?', +hrs, g); });
const removeMember = tx((uid, g, target) => {
  needAdmin(g, uid);
  if (target === uid) fail('Hãy dùng chức năng rời nhóm');
  if (!isMember(g, target)) fail('Người này không ở trong nhóm', 404);
  if ((groupBal(g)[target] || 0) !== 0) fail('Chỉ xóa được khi công nợ bằng 0 ₫');
  run('DELETE FROM group_members WHERE group_id=? AND user_id=?', g, target);
});
const leaveGroup = tx((uid, g) => {
  needMember(g, uid);
  if ((groupBal(g)[uid] || 0) !== 0) fail('Bạn còn công nợ trong nhóm, hãy tất toán trước khi rời');
  if (isAdmin(g, uid) && one("SELECT COUNT(*) c FROM group_members WHERE group_id=? AND role='admin'", g).c <= 1) {
    const next = one('SELECT m.user_id FROM group_members m JOIN users u ON u.id=m.user_id WHERE m.group_id=? AND m.user_id<>? AND u.is_guest=0 ORDER BY m.joined_at LIMIT 1', g, uid);
    if (next) run("UPDATE group_members SET role='admin' WHERE group_id=? AND user_id=?", g, next.user_id);
    else run('UPDATE ugroups SET open=0 WHERE id=?', g);
  }
  run('DELETE FROM group_members WHERE group_id=? AND user_id=?', g, uid);
});
const closeGroup = tx((uid, g) => {
  needAdmin(g, uid);
  if (all("SELECT id FROM bills WHERE group_id=? AND status='open'", g).some(b => statusOf(b.id) !== 'done')) fail('Còn bill chưa hoàn tất');
  run('UPDATE ugroups SET open=0 WHERE id=?', g);
});

/* ---------- bills ---------- */
function owedOf(b, s) {
  if (s.user_id === b.payer_id || s.resp === 'out') return 0;
  const paid = one("SELECT COALESCE(SUM(amount),0) a FROM payments WHERE bill_id=? AND user_id=? AND status='ok'", b.id, s.user_id).a;
  return Math.max(0, s.amount - paid);
}
function statusOf(bid) {
  const b = one('SELECT * FROM bills WHERE id=?', bid);
  if (b.status !== 'open') return b.status;
  const sh = all('SELECT * FROM bill_shares WHERE bill_id=?', bid);
  if (sh.some(s => s.resp === 'rej')) return 'dispute';
  if (sh.some(s => s.resp === 'pending')) return 'wait';
  return sh.every(s => owedOf(b, s) <= 0) ? 'done' : 'pay';
}
function groupBal(gid) {   // dương: được nợ, âm: đang nợ
  const bal = {};
  all("SELECT * FROM bills WHERE group_id=? AND status='open'", gid).forEach(b => all('SELECT * FROM bill_shares WHERE bill_id=?', b.id).forEach(s => {
    if (s.resp === 'rej') return;
    const o = owedOf(b, s); if (o > 0) { bal[s.user_id] = (bal[s.user_id] || 0) - o; bal[b.payer_id] = (bal[b.payer_id] || 0) + o; }
  }));
  return bal;
}
function getBill(bid, uid) {
  const b = one('SELECT * FROM bills WHERE id=?', bid); if (!b) fail('Không tìm thấy bill', 404);
  if (!isMember(b.group_id, uid)) fail('Bạn không thuộc nhóm của bill này', 403);
  if (b.status === 'draft' && b.created_by !== uid) fail('Không tìm thấy bill', 404);
  return b;
}
function openBill(b) {   // gửi bill cho thành viên xác nhận
  const G = one('SELECT * FROM ugroups WHERE id=?', b.group_id);
  run("UPDATE bills SET status='open', deadline=? WHERE id=?", now() + G.hrs * 36e5, b.id);
  all('SELECT s.*, u.is_guest FROM bill_shares s JOIN users u ON u.id=s.user_id WHERE s.bill_id=?', b.id).forEach(s => {
    const auto = s.user_id === b.payer_id || s.user_id === b.created_by || s.is_guest;
    run('UPDATE bill_shares SET resp=?, auto=0 WHERE bill_id=? AND user_id=?', auto ? 'ok' : 'pending', b.id, s.user_id);
    if (!auto) notify([s.user_id], `Bill mới “${b.name}”: phần của bạn ${fmt(s.amount)}. Vui lòng xác nhận.`, 'bill-' + b.id);
  });
}
const createBill = tx((uid, d) => {
  const G = needMember(d.gid, uid); needOpen(G);
  const mem = [...new Set(d.mem || [])];
  mem.forEach(m => { if (!isMember(d.gid, m)) fail('Thành viên không thuộc nhóm'); });
  if (!isMember(d.gid, d.payer)) fail('Người trả phải thuộc nhóm');
  if (!['equal', 'amount', 'pct', 'item'].includes(d.mode)) fail('Cách chia không hợp lệ');
  const name = String(d.name || '').trim(); if (!name) fail('Nhập tên khoản chi');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date || '')) fail('Ngày không hợp lệ');
  const items = (d.items || []).map(i => ({ n: String(i.n || '').slice(0, 100), q: Math.max(1, Math.round(+i.q || 1)), p: Math.max(0, Math.round(+i.p || 0)), who: Array.isArray(i.who) ? i.who.filter(w => mem.includes(w)) : [] }));
  const b = { mode: d.mode, mem, payer: d.payer, total: Math.round(+d.total || 0), vals: d.vals || {}, items, vat: Math.max(0, +d.vat || 0), fee: Math.max(0, Math.round(+d.fee || 0)), disc: Math.max(0, Math.round(+d.disc || 0)) };
  const c = calc(b); if (c.er) fail(c.er);
  const bid = id();
  run("INSERT INTO bills VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?, 'draft', 0, 0, ?)", bid, d.gid, name.slice(0, 120), String(d.note || '').slice(0, 200), d.date, d.payer, uid, d.mode, c.tot,
    d.mode === 'amount' ? 0 : b.vat, d.mode === 'amount' ? 0 : b.fee, d.mode === 'amount' ? 0 : b.disc, typeof d.img === 'string' && d.img.length < 4e5 ? d.img : '', now());
  mem.forEach(u => run('INSERT INTO bill_shares(bill_id,user_id,amount) VALUES(?,?,?)', bid, u, c.sh[u]));
  if (d.mode === 'item') items.forEach(i => run('INSERT INTO bill_items VALUES(?,?,?,?,?,?)', id(), bid, i.n, i.q, i.p, JSON.stringify(i.who)));
  if (d.draft) log(bid, uid, 'Tạo bản nháp');
  else { log(bid, uid, 'Tạo bill'); openBill(one('SELECT * FROM bills WHERE id=?', bid)); }
  return bid;
});
const sendBill = tx((uid, bid) => {
  const b = getBill(bid, uid); if (b.created_by !== uid) fail('Chỉ người tạo bill mới được gửi', 403);
  if (b.status !== 'draft') fail('Bill đã được gửi'); openBill(b); log(bid, uid, 'Gửi xác nhận cho thành viên');
});
const respond = tx((uid, bid, ok, reason) => {
  const b = getBill(bid, uid); if (b.status !== 'open') fail('Bill không còn ở trạng thái xác nhận');
  const s = one('SELECT * FROM bill_shares WHERE bill_id=? AND user_id=?', bid, uid);
  if (!s || s.resp !== 'pending') fail('Phần chia này không cần bạn xác nhận');
  reason = String(reason || '').trim(); if (!ok && !reason) fail('Cần nhập lý do từ chối');
  run('UPDATE bill_shares SET resp=?, reason=?, auto=0 WHERE bill_id=? AND user_id=?', ok ? 'ok' : 'rej', ok ? null : reason.slice(0, 300), bid, uid);
  log(bid, uid, ok ? 'Đồng ý phần của mình' : 'Từ chối: ' + reason);
  notify([b.created_by, b.payer_id].filter(x => x !== uid), `${nameOf(uid)} ${ok ? 'đã đồng ý' : 'từ chối'} bill “${b.name}”`, 'bill-' + bid);
});
const cancelBill = tx((uid, bid) => {
  const b = getBill(bid, uid); if (b.created_by !== uid) fail('Chỉ người tạo mới được hủy bill', 403);
  if (b.status === 'cancel') fail('Bill đã hủy');
  if (one('SELECT 1 FROM payments WHERE bill_id=?', bid)) fail('Bill đã có người thanh toán, không thể hủy');
  if (statusOf(bid) === 'done') fail('Bill đã hoàn tất');
  run("UPDATE bills SET status='cancel' WHERE id=?", bid); log(bid, uid, 'Hủy bill');
  notify(all('SELECT user_id FROM bill_shares WHERE bill_id=?', bid).map(r => r.user_id).filter(x => x !== uid), `Bill “${b.name}” đã bị hủy.`, 'bill-' + bid);
});
const fixShare = tx((uid, bid, target, action, value) => {
  const b = getBill(bid, uid); if (b.status !== 'open') fail('Bill không ở trạng thái xử lý');
  const s = one('SELECT * FROM bill_shares WHERE bill_id=? AND user_id=?', bid, target);
  if (!s || s.resp !== 'rej') fail('Phần này không có tranh chấp');
  const final = b.rounds >= 2;
  if (final ? !isAdmin(b.group_id, uid) : b.created_by !== uid) fail(final ? 'Đã hết 2 vòng, chỉ trưởng nhóm được quyết định' : 'Chỉ người tạo bill được xử lý tranh chấp', 403);
  const tn = nameOf(target);
  if (action === 'out' || action === 'lo') { run("UPDATE bill_shares SET resp='out' WHERE bill_id=? AND user_id=?", bid, target); log(bid, uid, `Loại ${tn} khỏi bill`); return; }
  if (action === 'lk') {
    if (!final) fail('Chỉ chốt giữ nguyên sau 2 vòng');
    run("UPDATE bill_shares SET resp='ok' WHERE bill_id=? AND user_id=?", bid, target); log(bid, uid, `Trưởng nhóm chốt giữ nguyên phần của ${tn}`); return;
  }
  if (final) fail('Đã hết 2 vòng, trưởng nhóm cần chốt giữ nguyên hoặc loại');
  const hrs = one('SELECT hrs FROM ugroups WHERE id=?', b.group_id).hrs;
  if (action === 'keep') {
    const note = String(value || '').trim(); if (!note) fail('Nhập ghi chú giải thích');
    run("UPDATE bill_shares SET resp='pending', note=? WHERE bill_id=? AND user_id=?", note.slice(0, 300), bid, target);
    log(bid, uid, `Giữ nguyên phần của ${tn}: ${note}`);
  } else if (action === 'edit') {
    const x = Math.round(+value); if (!(x >= 0)) fail('Số tiền không hợp lệ');
    const diff = s.amount - x, ps = one('SELECT * FROM bill_shares WHERE bill_id=? AND user_id=?', bid, b.payer_id);
    if ((ps ? ps.amount : 0) + diff < 0) fail('Số tiền không hợp lệ');
    run('UPDATE bill_shares SET amount=?, resp=\'pending\', note=\'Đã sửa phần chia\' WHERE bill_id=? AND user_id=?', x, bid, target);
    if (ps) run('UPDATE bill_shares SET amount=amount+? WHERE bill_id=? AND user_id=?', diff, bid, b.payer_id);
    else run("INSERT INTO bill_shares(bill_id,user_id,amount,resp) VALUES(?,?,?, 'ok')", bid, b.payer_id, diff);
    log(bid, uid, `Sửa phần của ${tn} thành ${fmt(x)} (chênh lệch chuyển cho người trả)`);
  } else fail('Thao tác không hợp lệ');
  run('UPDATE bills SET rounds=rounds+1, deadline=? WHERE id=?', now() + hrs * 36e5, bid);
  notify([target], `Bill “${b.name}” được gửi lại để bạn xác nhận.`, 'bill-' + bid);
});
const pay = tx((uid, bid, amount) => {
  const b = getBill(bid, uid); if (b.status !== 'open') fail('Bill không ở trạng thái thanh toán');
  const s = one('SELECT * FROM bill_shares WHERE bill_id=? AND user_id=?', bid, uid);
  if (!s || !['ok'].includes(s.resp) || uid === b.payer_id) fail('Bạn không có khoản cần trả trong bill này');
  const sent = one("SELECT COALESCE(SUM(amount),0) a FROM payments WHERE bill_id=? AND user_id=? AND status='sent'", bid, uid).a;
  const remain = owedOf(b, s) - sent, a = Math.round(+amount);
  if (!(a > 0)) fail('Số tiền không hợp lệ'); if (a > remain) fail('Số tiền vượt quá phần còn phải trả (' + fmt(remain) + ')');
  run("INSERT INTO payments VALUES(?,?,?,?, 'sent', 0, ?)", id(), bid, uid, a, now());
  log(bid, uid, `Báo đã trả ${fmt(a)}`);
  notify([b.payer_id], `${nameOf(uid)} báo đã trả ${fmt(a)} cho “${b.name}”. Vui lòng xác nhận đã nhận.`, 'bill-' + bid);
});
const confirmPayment = tx((uid, bid, pid) => {
  const b = getBill(bid, uid); if (b.payer_id !== uid) fail('Chỉ người nhận tiền mới xác nhận được', 403);
  const p = one("SELECT * FROM payments WHERE id=? AND bill_id=? AND status='sent'", pid, bid); if (!p) fail('Không có khoản chờ xác nhận', 404);
  run("UPDATE payments SET status='ok' WHERE id=?", pid);
  log(bid, uid, `Xác nhận đã nhận ${fmt(p.amount)} từ ${nameOf(p.user_id)}`);
  notify([p.user_id], `${nameOf(uid)} đã nhận ${fmt(p.amount)} của bạn.`, 'bill-' + bid);
});
const remind = tx((uid, bid, target) => {
  const b = getBill(bid, uid); if (b.payer_id !== uid) fail('Chỉ người trả hộ mới nhắc nợ được', 403);
  const s = one('SELECT * FROM bill_shares WHERE bill_id=? AND user_id=?', bid, target);
  if (!s || (s.resp !== 'pending' && owedOf(b, s) <= 0)) fail('Người này không cần nhắc');
  const r = one('SELECT * FROM reminders WHERE from_id=? AND to_id=?', uid, target);
  if (r && r.count >= 3) fail('Đã nhắc 3 lần, hệ thống dừng nhắc');
  if (r && now() - r.last_at < 864e5) fail('Chỉ được nhắc tối đa 1 lần/ngày');
  run('INSERT INTO reminders VALUES(?,?,1,?) ON CONFLICT(from_id,to_id) DO UPDATE SET count=count+1,last_at=excluded.last_at', uid, target, now());
  notify([target], `${nameOf(uid)} nhắc bạn xử lý bill “${b.name}”.`, 'bill-' + bid);
});

/* ---------- tác vụ định kỳ: tự xác nhận khi quá hạn ---------- */
const tick = tx(() => {
  const n = now();
  all("SELECT s.bill_id,s.user_id,b.name,b.created_by FROM bill_shares s JOIN bills b ON b.id=s.bill_id WHERE b.status='open' AND s.resp='pending' AND b.deadline<?", n).forEach(r => {
    run("UPDATE bill_shares SET resp='ok', auto=1 WHERE bill_id=? AND user_id=?", r.bill_id, r.user_id);
    log(r.bill_id, 'system', `Tự xác nhận phần của ${nameOf(r.user_id)} (hết hạn phản hồi)`);
    notify([r.user_id, r.created_by], `Phần của ${nameOf(r.user_id)} trong “${r.name}” đã được tự xác nhận.`, 'bill-' + r.bill_id);
  });
  all("SELECT p.*,b.name,b.payer_id FROM payments p JOIN bills b ON b.id=p.bill_id WHERE p.status='sent' AND p.created_at<?", n - 864e5).forEach(p => {
    run("UPDATE payments SET status='ok', auto=1 WHERE id=?", p.id);
    log(p.bill_id, 'system', `Tự xác nhận đã nhận ${fmt(p.amount)} từ ${nameOf(p.user_id)}`);
    notify([p.user_id, p.payer_id], `Khoản ${fmt(p.amount)} cho “${p.name}” đã được tự xác nhận đã nhận.`, 'bill-' + p.bill_id);
  });
});
const fastForward = tx((uid, bid) => {   // chỉ dùng khi DEMO_MODE=1
  getBill(bid, uid); run('UPDATE bills SET deadline=1 WHERE id=?', bid); run("UPDATE payments SET created_at=1 WHERE bill_id=? AND status='sent'", bid); tick();
});

/* ---------- trạng thái trả về cho giao diện ---------- */
function billShape(b) {
  const shares = all('SELECT * FROM bill_shares WHERE bill_id=? ORDER BY rowid', b.id), sh = {}, resp = {};
  shares.forEach(s => { sh[s.user_id] = s.amount; if (s.resp) resp[s.user_id] = { s: s.resp, ...(s.auto ? { auto: 1 } : {}), ...(s.reason ? { reason: s.reason } : {}), ...(s.note ? { note: s.note } : {}) }; });
  return {
    id: b.id, gid: b.group_id, n: b.name, note: b.note || '', date: b.date, payer: b.payer_id, by: b.created_by, mode: b.mode, tot: b.total, sh,
    items: all('SELECT * FROM bill_items WHERE bill_id=? ORDER BY rowid', b.id).map(i => ({ n: i.name, q: i.qty, p: i.price, who: JSON.parse(i.who) })),
    vat: b.vat, fee: b.fee, disc: b.disc, mem: shares.map(s => s.user_id), img: b.img || '', st: b.status, rd: b.rounds, dl: b.deadline, resp,
    pays: all('SELECT * FROM payments WHERE bill_id=? ORDER BY created_at', b.id).map(p => ({ id: p.id, u: p.user_id, a: p.amount, st: p.status, t: p.created_at, ...(p.auto ? { auto: 1 } : {}) })),
    log: all('SELECT * FROM bill_log WHERE bill_id=? ORDER BY id', b.id).map(l => ({ t: l.at, by: l.user_id || 'system', x: l.text })),
  };
}
function stateFor(uid) {
  tick();
  const gs = all('SELECT g.* FROM ugroups g JOIN group_members m ON m.group_id=g.id WHERE m.user_id=? ORDER BY g.created_at DESC', uid);
  const gids = gs.map(g => g.id), ph = () => gids.map(() => '?').join(',') || "''";
  const groups = gs.map(g => {
    const ms = all('SELECT * FROM group_members WHERE group_id=? ORDER BY joined_at', g.id), adm = ms.filter(m => m.role === 'admin').map(m => m.user_id);
    return { id: g.id, n: g.name, m: ms.map(m => m.user_id), lead: adm[0] || '', adm, hrs: g.hrs, open: g.open,
      prop: all("SELECT * FROM group_proposals WHERE group_id=? AND status='pending' ORDER BY created_at", g.id).map(p => ({ id: p.id, u: p.user_id, by: p.proposed_by })) };
  });
  const bills = gids.length ? all(`SELECT * FROM bills WHERE group_id IN (${ph()}) AND (status<>'draft' OR created_by=?) ORDER BY created_at DESC`, ...gids, uid).map(billShape) : [];
  const fr = all("SELECT * FROM friendships WHERE a=? OR b=?", uid, uid);
  const friends = fr.filter(f => f.status === 'accepted').map(f => f.a === uid ? f.b : f.a);
  const reqs = fr.filter(f => f.status === 'pending' && f.b === uid).map(f => f.a);
  const ids = new Set([uid, 'system', ...friends, ...reqs]);
  groups.forEach(g => { g.m.forEach(x => ids.add(x)); g.prop.forEach(p => { ids.add(p.u); ids.add(p.by); }); });
  bills.forEach(b => { ids.add(b.payer); ids.add(b.by); });
  const users = {};
  all(`SELECT id,name,phone,bank,acc,is_guest FROM users WHERE id IN (${[...ids].map(() => '?').join(',')})`, ...ids).forEach(u => {
    users[u.id] = { n: u.name, bank: u.bank || '', acc: u.acc || '', ...(u.is_guest ? { g: 1 } : {}), ...(u.id === uid || friends.includes(u.id) || reqs.includes(u.id) ? { ph: u.phone || '' } : {}) };
  });
  const notes = all('SELECT * FROM notifications WHERE user_id=? ORDER BY at DESC LIMIT 100', uid).map(n => ({ id: n.id, to: uid, t: n.at, x: n.text, l: n.link, r: n.read }));
  return { cur: uid, users, friends, reqs, groups, bills, notes, demo: process.env.DEMO_MODE === '1' };
}
const markRead = uid => run('UPDATE notifications SET read=1 WHERE user_id=?', uid);
function exportCsv(uid) {   // BOM để Excel đọc đúng tiếng Việt
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const rows = stateFor(uid).bills.filter(b => b.mem.includes(uid) && b.st !== 'draft');
  const st = b => b.st === 'cancel' ? 'cancel' : statusOf(b.id);
  const head = ['Ngày', 'Bill', 'Nhóm', 'Người trả', 'Tổng tiền', 'Phần của tôi', 'Trạng thái'];
  const gname = Object.fromEntries(all('SELECT id,name FROM ugroups').map(g => [g.id, g.name]));
  return '\ufeff' + [head.map(q).join(',')].concat(rows.map(b => [b.date, b.n, gname[b.gid], nameOf(b.payer), b.tot, b.sh[uid] || 0, STATUS[st(b)]].map(q).join(','))).join('\r\n');
}

module.exports = { db, fail, createUser, updateProfile, requestFriend, respondFriend, linkFriend, createGroup, joinGroup, addMember, addGuest, decideProposal, setRole, setHrs,
  removeMember, leaveGroup, closeGroup, createBill, sendBill, respond, cancelBill, fixShare, pay, confirmPayment, remind, tick, fastForward, stateFor, markRead, exportCsv, statusOf, groupBal };
