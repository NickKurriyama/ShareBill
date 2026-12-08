# ChiaBill – chia tiền nhóm (Express + SQLite)

Web app chia bill nhóm: tạo nhóm, chia bill (đều / số tiền / % / theo món), xác minh minh bạch,
thanh toán VietQR, công nợ & báo cáo. Dữ liệu lưu tập trung ở server (SQLite), đăng nhập bằng JWT.

## Chạy nhanh
```bash
npm install
cp .env.example .env        # rồi đặt JWT_SECRET (hoặc export JWT_SECRET=...)
npm run seed                # (tùy chọn) tạo dữ liệu mẫu, mật khẩu 123456
npm start                   # http://localhost:3000
npm test                    # chạy bộ test API
```
Tài khoản mẫu sau `npm run seed`: `0900000001` (trưởng nhóm), `0900000002`, `0900000003`, `0900000004` – mật khẩu `123456`.
Mở 2–3 trình duyệt/ẩn danh, đăng nhập các tài khoản khác nhau để thử luồng nhiều người (giao diện tự cập nhật mỗi 5 giây).

Docker: `docker build -t chiabill . && docker run -p 3000:3000 -e JWT_SECRET=... -v cbdata:/app/data chiabill`

## Cấu trúc
```
server.js     Express: đăng ký/đăng nhập, định tuyến REST, phục vụ giao diện, tác vụ định kỳ
service.js    Nghiệp vụ + kiểm tra quyền (nhóm, bill, xác minh, thanh toán, công nợ, tự xác nhận)
logic.js      Thuật toán chia tiền (làm tròn: phần lẻ dồn cho người trả)
db.js, schema.sql   Kết nối & lược đồ SQLite
seed.js       Dữ liệu mẫu
public/index.html   Giao diện (SPA thuần JS, gọi API /api/*)
test/smoke.test.js  Test luồng chính bằng node:test
```

## Quy tắc nghiệp vụ được server thực thi
- Chỉ người có tài khoản mới tham gia nhóm/kết bạn; "khách" do thành viên thêm, tự động xác nhận.
- Thành viên thường chỉ **đề xuất** thêm người, trưởng nhóm duyệt; trưởng nhóm đổi vai trò, nhóm luôn còn ≥1 trưởng nhóm.
- **Xóa/rời nhóm chỉ khi công nợ = 0 ₫.**
- Tổng các phần chia luôn bằng tổng bill; sai thì từ chối tạo bill.
- Từ chối phần chia bắt buộc có lý do. Người tạo sửa/giữ nguyên/loại tối đa **2 vòng**, sau đó **trưởng nhóm chốt**.
- Quá hạn phản hồi (12–72 giờ, mặc định 24) → **tự xác nhận**; người nhận không bấm “Đã nhận” sau 24 giờ → tự xác nhận.
- Trả một phần được; không hủy bill đã có thanh toán; nhắc nợ tối đa 1 lần/ngày và 3 lần.
- Hệ thống chỉ ghi nhận công nợ, **không giữ tiền**; mã VietQR tạo theo tài khoản người nhận.
- Mọi thay đổi trên bill được ghi nhật ký (`bill_log`).

## API (tiền tố /api, cần `Authorization: Bearer <token>` trừ auth)
| Nhóm | Endpoint |
|---|---|
| Auth | `POST /auth/register`, `POST /auth/login` |
| Trạng thái | `GET /state`, `POST /profile`, `POST /notifications/read`, `GET /export/bills.csv` |
| Bạn bè | `POST /friends/request`, `/friends/:id/accept`, `/friends/:id/decline`, `/friends/:id/link` |
| Nhóm | `POST /groups`, `/groups/:id/join`, `/members`, `/guests`, `/proposals/:pid`, `/leave`, `/close`; `PATCH /groups/:id`, `/groups/:id/members/:uid`; `DELETE /groups/:id/members/:uid` |
| Bill | `POST /bills`, `/bills/:id/send`, `/respond`, `/cancel`, `/fix`, `/pay`, `/payments/:pid/confirm`, `/remind` |

## Cơ sở dữ liệu
`users`, `friendships`, `ugroups`, `group_members`, `group_proposals`, `bills`, `bill_items`, `bill_shares`,
`payments`, `bill_log`, `notifications`, `reminders` (xem `schema.sql`). Tiền là số nguyên VND, thời gian là epoch ms.
Muốn chuyển sang PostgreSQL: giữ nguyên `schema.sql` (đổi kiểu cho phù hợp) và thay các hàm `all/one/run` trong `service.js` bằng driver `pg`.

## Triển khai thật cần thêm
HTTPS (reverse proxy), `JWT_SECRET` mạnh, sao lưu file DB, OTP SMS thật (hiện đăng nhập bằng mật khẩu),
đẩy thông báo (push/email), xác minh giao dịch ngân hàng tự động nếu cần (hiện người nhận tự bấm “Đã nhận”).
