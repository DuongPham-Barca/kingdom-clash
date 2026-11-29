# API operator và dashboard

Server Rust là nguồn trạng thái trận. Dashboard Next.js chỉ đọc snapshot và lịch sử; nút pause/resume gửi lệnh tới Rust.

## Luồng

1. Trình duyệt truy cập Next.js tại `127.0.0.1:3001` bằng Basic Auth (`operator` + `KC_DASHBOARD_PASSWORD`). Proxy Next kiểm tra mật khẩu cho trang và API.
2. Route handler Next gọi Rust tại `KC_SERVER_URL`, gắn `KC_ADMIN_TOKEN` từ biến môi trường server. Token không xuất hiện trong JavaScript phía trình duyệt.
3. Rust kiểm tra Bearer token bằng so sánh hằng thời gian. Không đặt token thì mọi `/api/admin/*` trả 401.
4. `GET /api/admin/overview` trả snapshot hiện tại, nguồn `mock/simulator`, chế độ lưu trữ. `GET /api/admin/history` trả 20 trận, 50 sự kiện và 30 thao tác gần nhất; cần PostgreSQL.
5. `POST /api/admin/pause` và `resume` ghi `matches.paused` và `operator_actions` trong cùng transaction trước khi thay đổi RAM. Khi restart, server phát lại trận và nạp trạng thái pause.

Route `/api/dev/events` vẫn dùng cho mô phỏng khi `KC_DEV_MODE=true`; không mang token admin. Hai route `/api/dev/pause` và `/api/dev/resume` đã bị xóa. Dashboard không hiển thị số viewer, bitrate hoặc quà TikTok thật khi chưa có adapter nguồn đã xác minh.

## Giới hạn

- Basic Auth phù hợp cho bản local/dev. Nếu truy cập từ mạng khác, đặt HTTPS và lớp kiểm soát truy cập ở reverse proxy, tắt `KC_DEV_MODE`.
- Chưa có phân quyền nhiều operator, danh tính người bấm hoặc rate limit. `operator_actions` ghi thao tác và thời điểm nhưng không ghi cá nhân.
- Dữ liệu sự kiện hiện chứa `actor_key` và giữ vô thời hạn; cần chính sách lưu/xóa trước khi triển khai thật.
- Một database chỉ chạy một Rust server. Không có khóa chống hai tiến trình đồng thời.
