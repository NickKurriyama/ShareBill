const express = require('express');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const path = require('path');
const S = require('./service');

const PORT = process.env.PORT || 3000;
let SECRET = process.env.JWT_SECRET;
if (!SECRET) { SECRET = 'dev-secret-change-me'; console.warn('[!] Chưa đặt JWT_SECRET, đang dùng khóa tạm cho môi trường dev.'); }

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => { res.set('X-Content-Type-Options', 'nosniff'); next(); });

const h = fn => (req, res, next) => { try { const r = fn(req, res); res.json(r === undefined ? { ok: true } : r); } catch (e) { next(e); } };
const sign = id => jwt.sign({ uid: id }, SECRET, { expiresIn: '7d' });
function auth(req, res, next) {
  const t = (req.headers.authorization || '').replace(/^Bearer /, '');
  try {
    const { uid } = jwt.verify(t, SECRET);
    if (!S.db.prepare('SELECT 1 FROM users WHERE id=? AND is_guest=0').get(uid)) throw 0;
    req.uid = uid; next();
  } catch { res.status(401).json({ error: 'Phiên đăng nhập hết hạn, vui lòng đăng nhập lại' }); }
}

/* ---- đăng ký / đăng nhập (giới hạn thử sai theo SĐT) ---- */
const tries = new Map();
const phoneOf = v => String(v || '').replace(/\s/g, '');
app.post('/api/auth/register', h(req => {
  const { name, password, bank, acc } = req.body, phone = phoneOf(req.body.phone);
  if (!String(name || '').trim()) S.fail('Vui lòng nhập họ tên');
  if (!/^0\d{9}$/.test(phone)) S.fail('Số điện thoại gồm 10 số, bắt đầu bằng 0');
  if (String(password || '').length < 6) S.fail('Mật khẩu tối thiểu 6 ký tự');
  if (acc && !/^\d{6,19}$/.test(String(acc))) S.fail('Số tài khoản gồm 6–19 chữ số');
  if (S.db.prepare('SELECT 1 FROM users WHERE phone=?').get(phone)) S.fail('Số điện thoại đã được đăng ký', 409);
  const id = S.createUser({ name: String(name).trim().slice(0, 60), phone, hash: bcrypt.hashSync(password, 10), bank, acc });
  return { token: sign(id) };
}));
app.post('/api/auth/login', h(req => {
  const phone = phoneOf(req.body.phone), t = tries.get(phone) || { n: 0, at: Date.now() };
  if (Date.now() - t.at > 10 * 6e4) { t.n = 0; t.at = Date.now(); }
  if (t.n >= 5) S.fail('Thử sai quá nhiều lần, vui lòng đợi 10 phút', 429);
  const u = S.db.prepare('SELECT * FROM users WHERE phone=? AND is_guest=0').get(phone);
  if (!u || !bcrypt.compareSync(String(req.body.password || ''), u.pass_hash)) { t.n++; tries.set(phone, t); S.fail('Sai số điện thoại hoặc mật khẩu', 401); }
  tries.delete(phone);
  return { token: sign(u.id) };
}));

/* ---- API cần đăng nhập ---- */
const api = express.Router();
api.use(auth);
api.get('/state', h(req => S.stateFor(req.uid)));
api.post('/profile', h(req => S.updateProfile(req.uid, req.body)));
api.post('/notifications/read', h(req => S.markRead(req.uid)));
api.get('/export/bills.csv', (req, res, next) => {
  try { res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="chiabill-bao-cao.csv"' }).send(S.exportCsv(req.uid)); } catch (e) { next(e); }
});
// bạn bè
api.post('/friends/request', h(req => S.requestFriend(req.uid, req.body.phone)));
api.post('/friends/:id/accept', h(req => S.respondFriend(req.uid, req.params.id, true)));
api.post('/friends/:id/decline', h(req => S.respondFriend(req.uid, req.params.id, false)));
api.post('/friends/:id/link', h(req => S.linkFriend(req.uid, req.params.id)));
// nhóm
api.post('/groups', h(req => ({ id: S.createGroup(req.uid, req.body.name, req.body.members) })));
api.post('/groups/:id/join', h(req => S.joinGroup(req.uid, req.params.id)));
api.post('/groups/:id/members', h(req => S.addMember(req.uid, req.params.id, req.body.userId)));
api.post('/groups/:id/guests', h(req => S.addGuest(req.uid, req.params.id, req.body.name)));
api.post('/groups/:id/proposals/:pid', h(req => S.decideProposal(req.uid, req.params.id, req.params.pid, !!req.body.approve)));
api.patch('/groups/:id/members/:uid', h(req => S.setRole(req.uid, req.params.id, req.params.uid, req.body.role)));
api.delete('/groups/:id/members/:uid', h(req => S.removeMember(req.uid, req.params.id, req.params.uid)));
api.patch('/groups/:id', h(req => S.setHrs(req.uid, req.params.id, req.body.hrs)));
api.post('/groups/:id/leave', h(req => S.leaveGroup(req.uid, req.params.id)));
api.post('/groups/:id/close', h(req => S.closeGroup(req.uid, req.params.id)));
// bill
api.post('/bills', h(req => ({ id: S.createBill(req.uid, req.body) })));
api.post('/bills/:id/send', h(req => S.sendBill(req.uid, req.params.id)));
api.post('/bills/:id/respond', h(req => S.respond(req.uid, req.params.id, !!req.body.ok, req.body.reason)));
api.post('/bills/:id/cancel', h(req => S.cancelBill(req.uid, req.params.id)));
api.post('/bills/:id/fix', h(req => S.fixShare(req.uid, req.params.id, req.body.uid, req.body.action, req.body.value)));
api.post('/bills/:id/pay', h(req => S.pay(req.uid, req.params.id, req.body.amount)));
api.post('/bills/:id/payments/:pid/confirm', h(req => S.confirmPayment(req.uid, req.params.id, req.params.pid)));
api.post('/bills/:id/remind', h(req => S.remind(req.uid, req.params.id, req.body.uid)));
if (process.env.DEMO_MODE === '1') api.post('/bills/:id/fast-forward', h(req => S.fastForward(req.uid, req.params.id)));
app.use('/api', api);
app.use('/api', (req, res) => res.status(404).json({ error: 'Không tìm thấy API' }));

app.use(express.static(path.join(__dirname, 'public')));
app.use((err, req, res, next) => {
  if (err.status) return res.status(err.status).json({ error: err.message });
  if (err instanceof SyntaxError) return res.status(400).json({ error: 'Dữ liệu gửi lên không hợp lệ' });
  console.error(err); res.status(500).json({ error: 'Lỗi máy chủ' });
});

if (require.main === module) {
  setInterval(() => { try { S.tick(); } catch (e) { console.error('tick', e); } }, 60e3);   // tự xác nhận quá hạn 24h
  app.listen(PORT, () => console.log(`ChiaBill chạy tại http://localhost:${PORT}`));
}
module.exports = app;
