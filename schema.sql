-- ChiaBill – lược đồ dữ liệu (SQLite). Tiền lưu dạng số nguyên VND, thời gian là epoch ms.
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT UNIQUE, pass_hash TEXT,
  bank TEXT, acc TEXT, is_guest INTEGER NOT NULL DEFAULT 0, created_by TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS friendships (
  a TEXT NOT NULL REFERENCES users(id), b TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK(status IN ('pending','accepted')), created_at INTEGER, PRIMARY KEY(a,b));
CREATE TABLE IF NOT EXISTS ugroups (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, hrs INTEGER NOT NULL DEFAULT 24, open INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES users(id), created_at INTEGER);
CREATE TABLE IF NOT EXISTS group_members (
  group_id TEXT NOT NULL REFERENCES ugroups(id), user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK(role IN ('admin','member')), joined_at INTEGER, PRIMARY KEY(group_id,user_id));
CREATE TABLE IF NOT EXISTS group_proposals (
  id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES ugroups(id), user_id TEXT NOT NULL REFERENCES users(id),
  proposed_by TEXT NOT NULL REFERENCES users(id), status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER);
CREATE TABLE IF NOT EXISTS bills (
  id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES ugroups(id), name TEXT NOT NULL, note TEXT, date TEXT NOT NULL,
  payer_id TEXT NOT NULL REFERENCES users(id), created_by TEXT NOT NULL REFERENCES users(id),
  mode TEXT NOT NULL, total INTEGER NOT NULL, vat REAL DEFAULT 0, fee INTEGER DEFAULT 0, disc INTEGER DEFAULT 0, img TEXT,
  status TEXT NOT NULL CHECK(status IN ('draft','open','cancel')), rounds INTEGER NOT NULL DEFAULT 0,
  deadline INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS bill_items (
  id TEXT PRIMARY KEY, bill_id TEXT NOT NULL REFERENCES bills(id), name TEXT, qty INTEGER, price INTEGER, who TEXT);
CREATE TABLE IF NOT EXISTS bill_shares (
  bill_id TEXT NOT NULL REFERENCES bills(id), user_id TEXT NOT NULL REFERENCES users(id), amount INTEGER NOT NULL,
  resp TEXT CHECK(resp IN ('ok','pending','rej','out')), auto INTEGER DEFAULT 0, reason TEXT, note TEXT,
  PRIMARY KEY(bill_id,user_id));
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY, bill_id TEXT NOT NULL REFERENCES bills(id), user_id TEXT NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('sent','ok')), auto INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS bill_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, bill_id TEXT NOT NULL REFERENCES bills(id), user_id TEXT, text TEXT NOT NULL, at INTEGER);
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), text TEXT NOT NULL, link TEXT, read INTEGER NOT NULL DEFAULT 0, at INTEGER);
CREATE TABLE IF NOT EXISTS reminders (
  from_id TEXT NOT NULL, to_id TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, last_at INTEGER, PRIMARY KEY(from_id,to_id));
CREATE INDEX IF NOT EXISTS ix_bills_group ON bills(group_id);
CREATE INDEX IF NOT EXISTS ix_pay_bill ON payments(bill_id);
CREATE INDEX IF NOT EXISTS ix_notif_user ON notifications(user_id,at);
INSERT OR IGNORE INTO users(id,name,is_guest) VALUES('system','Hệ thống',1);
