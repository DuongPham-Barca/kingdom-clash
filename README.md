# KINGDOM CLASH

Codebase bản đầu cho game LIVE 2 phe, 3 tuyến. Engine và server viết bằng Rust; màn hình game dùng Phaser 3 + TypeScript. Hiện dùng sự kiện mô phỏng, chưa kết nối TikTok LIVE thật. PostgreSQL lưu sự kiện, lệnh và kết quả; server có thể phát lại trận khi khởi động lại. Xem [kiến trúc](docs/ARCHITECTURE.md), [luật chơi v1](docs/GAME_RULES.md), [hợp đồng sự kiện v1](docs/EVENT_CONTRACT.md), [database](docs/DATABASE.md) và [lịch sử triển khai](review/).

## Chạy thử trên WSL

Cần Rust stable, Node.js, pnpm và Docker. Mở hai terminal tại thư mục dự án:

```bash
cargo test --workspace
docker compose up -d db
KC_DATABASE_URL=postgres://kingdom:kingdom_dev@localhost:25435/kingdom_clash KC_DEV_MODE=true cargo run -p kingdom-server
```

```bash
pnpm install
pnpm dev:game
```

Mở `http://localhost:5173`. Nút mô phỏng trên trang game gửi sự kiện vào server ở `http://localhost:3000`. API mẫu:

```bash
curl -X POST http://localhost:3000/api/dev/events \
  -H 'content-type: application/json' \
  -d '{"version":1,"event_id":"demo-1","user_id":"viewer-1","kind":"comment","comment":"#red"}'
```

## Dashboard operator

Đặt `KC_ADMIN_TOKEN` (ít nhất 32 ký tự) cho server Rust và dashboard, đồng thời đặt `KC_DASHBOARD_PASSWORD` (ít nhất 16 ký tự) cho dashboard. Có thể tạo secret dev bằng `openssl rand -hex 32`; giữ chúng ngoài Git. Chạy server như trên với biến token, rồi chạy `pnpm dev:dashboard` ở terminal thứ ba. Mở `http://127.0.0.1:3001`, đăng nhập Basic Auth với tên `operator` và mật khẩu vừa đặt. Dashboard gọi Rust qua `KC_SERVER_URL` mặc định `http://127.0.0.1:3000`; token admin chỉ dùng ở phía server Next.js.

Dashboard đọc trạng thái trận, 20 trận và 50 sự kiện gần nhất, xem nhật ký pause/resume và gửi lệnh tạm dừng/tiếp tục. Lệnh được lưu trong PostgreSQL trước khi thay đổi RAM; trạng thái pause được khôi phục sau restart. `/api/admin/*` trả 401 khi thiếu/sai bearer token. `/api/dev/pause` và `/api/dev/resume` đã bị bỏ; sự kiện mô phỏng vẫn chỉ bật khi `KC_DEV_MODE=true`. Dashboard hiển thị đúng nguồn `mock`; chưa có số liệu TikTok LIVE thật.
Chi tiết bảo vệ route và luồng điều khiển ở [docs/OPERATOR_API.md](docs/OPERATOR_API.md).

API admin: `GET /api/admin/overview`, `GET /api/admin/history`, `POST /api/admin/pause`, `POST /api/admin/resume`. Trong dev có thể thử bằng `curl -H "Authorization: Bearer $KC_ADMIN_TOKEN" http://127.0.0.1:3000/api/admin/overview`.

Màn hình game hỗ trợ khung 9:16 cho OBS ở `http://localhost:5173/?obs=1`; preview trong dashboard cần server Vite đang chạy. Không đưa dashboard hoặc endpoint dev ra mạng công khai khi chưa cấu hình HTTPS và kiểm soát truy cập ở reverse proxy.

`KC_DEV_MODE=false` tắt endpoint mô phỏng và yêu cầu `KC_DATABASE_URL`. Không bật endpoint dev trên server công khai. Nếu bật dev mà không đặt `KC_DATABASE_URL`, server chạy chế độ RAM tạm thời và không khôi phục sau restart.

## Test tự động luồng bình luận và quà mẫu

Chạy ở gốc repo trong WSL sau `pnpm install`:

```bash
docker compose up -d --wait db
pnpm test:mock-flow
```

Kịch bản tạo database tạm trong PostgreSQL của Compose và chạy một Rust server trên cổng riêng. Nó kiểm tra `#red` và `#blue`, số lính mỗi quà tạo ở trung lộ, lịch sử operator, quà trùng và kết nối lại Socket.IO sau restart. Kịch bản tự dọn tiến trình và database tạm khi kết thúc. Có thể chạy trong lúc game và dashboard dev đang mở.

Database dev dùng cổng `25435` để tránh xung đột với dịch vụ PostgreSQL khác. Migration chạy tự động khi server khởi động. Để kiểm tra lưu kết quả nhanh, thêm `KC_DEV_MATCH_TICKS=20` vào lệnh chạy trên **database test riêng**; luật của trận được lưu trong database và được dùng lại khi phát lại. Xem giới hạn và cách khôi phục trong [docs/DATABASE.md](docs/DATABASE.md).
