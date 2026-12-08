// Tạo dữ liệu mẫu: node seed.js  (mật khẩu mọi tài khoản: 123456)
const bcrypt = require('bcryptjs');
const S = require('./service');
const hash = bcrypt.hashSync('123456', 10);
const mk = (name, phone, bank, acc) => S.createUser({ name, phone, hash, bank, acc });
if (S.db.prepare("SELECT 1 FROM users WHERE phone='0900000001'").get()) { console.log('Dữ liệu mẫu đã có.'); process.exit(0); }
const a = mk('Thảo Nguyên', '0900000001', '970407', '19036888999012'), b = mk('Minh Anh', '0900000002', '970422', '0918223411'),
  c = mk('Quốc Bảo', '0900000003', '970436', '1029384756'), d = mk('Hà Linh', '0900000004', '970416', '22881902');
[b, c, d].forEach(x => S.db.prepare("INSERT INTO friendships VALUES(?,?, 'accepted', ?)").run(x, a, Date.now()));
const g = S.createGroup(a, 'Team Đà Lạt 4N3Đ', [b, c, d]);
const today = new Date().toISOString().slice(0, 10);
S.createBill(b, { gid: g, name: 'Lẩu Manwah', note: 'Ăn tối thứ 6', date: today, payer: b, mode: 'equal', total: 1140000, mem: [a, b, c, d] });
S.createBill(a, { gid: g, name: 'Homestay Đồi Thông', date: today, payer: a, mode: 'equal', total: 2750000, mem: [a, b, c], vat: 0 });
console.log('Đã tạo dữ liệu mẫu. Đăng nhập: 0900000001 / 123456 (hoặc ...02, ...03, ...04)');
