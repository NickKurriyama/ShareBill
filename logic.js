// Tính phần chia – thuần hàm, dùng chung cho kiểm tra phía server.
// mode: equal | amount | pct | item. Tổng các phần luôn bằng tổng bill; phần lẻ làm tròn dồn cho người trả.
function calc(b) {
  const m = b.mem, P = b.payer; let tot = b.total, sh = {}, er = '';
  if ((b.mode === 'equal' || b.mode === 'pct') && tot > 0) tot = Math.round(tot * (1 + (b.vat || 0) / 100)) + (b.fee || 0) - (b.disc || 0);
  if (!m.length) return { sh, tot: 0, er: 'Chọn thành viên' };
  if (b.mode === 'item') {
    const sub = b.items.reduce((a, i) => a + i.q * i.p, 0);
    if (!sub) return { sh, tot: 0, er: 'Thêm ít nhất 1 món' };
    const tx = Math.round(sub * (b.vat || 0) / 100);
    tot = sub + tx + b.fee - b.disc; m.forEach(u => sh[u] = 0); let un = 0;
    b.items.forEach(i => { const w = i.who.filter(u => m.includes(u)); if (!w.length) { un++; return; } w.forEach(u => sh[u] += i.q * i.p / w.length); });
    if (un) er = 'Có món chưa gán người';
    const adj = tx + b.fee - b.disc; m.forEach(u => sh[u] += adj * sh[u] / sub);
  } else if (b.mode === 'equal') m.forEach(u => sh[u] = tot / m.length);
  else if (b.mode === 'amount') {
    m.forEach(u => sh[u] = +b.vals[u] || 0); const s = m.reduce((a, u) => a + sh[u], 0);
    if (Math.round(s) !== tot) er = `Tổng các phần ${s} lệch ${tot - s} so với tổng bill`;
  } else {
    m.forEach(u => sh[u] = tot * (+b.vals[u] || 0) / 100); const s = m.reduce((a, u) => a + (+b.vals[u] || 0), 0);
    if (Math.abs(s - 100) > .001) er = `Tổng % là ${s}, phải bằng 100`;
  }
  if (!(tot > 0)) er = er || 'Nhập tổng tiền';
  m.forEach(u => sh[u] = Math.floor(sh[u]));
  const rem = tot - m.reduce((a, u) => a + sh[u], 0); sh[m.includes(P) ? P : m[0]] += rem;
  return { sh, tot, er };
}
module.exports = { calc };
