# Review — Operator API, dashboard và màn trận 9:16

Ngày: 2026-11-29. Phạm vi: triển khai phase điều khiển và quan sát trận trên codebase hiện có. Nguồn sự kiện vẫn là mock.

## Đã code

- `apps/server/src/main.rs`: thêm `GET /api/admin/overview`, `GET /api/admin/history`, `POST /api/admin/pause`, `POST /api/admin/resume`. Bearer token `KC_ADMIN_TOKEN` tối thiểu 32 ký tự, so sánh hằng thời gian. Không cấu hình token thì admin API trả 401. Xóa các route pause/resume dev không xác thực; giữ `/api/dev/events` khi `KC_DEV_MODE=true`.
- `apps/server/src/persistence.rs` và migration `db/migrations/0004_operator_controls.sql`: thêm `matches.paused`, bảng `operator_actions`, query lịch sử. Pause/resume ghi DB trong transaction trước khi cập nhật RAM. Lúc khởi động lại, server replay trận rồi nạp trạng thái pause.
- `apps/dashboard/`: app Next.js 16.4.6 dùng Basic Auth riêng (`operator` + `KC_DASHBOARD_PASSWORD`), route handler server-side chuyển tiếp tới Rust với `KC_ADMIN_TOKEN`; token không nằm trong bundle trình duyệt. Giao diện đọc HP, thời gian, quân, lịch sử trận/sự kiện/thao tác; hai nút pause/resume; OBS preview. Request điều khiển kiểm tra Origin và Host.
- `apps/game/index.html`, `apps/game/src/style.css`, `apps/game/src/main.ts`: đổi chữ, ba tên tuyến và bảng màu của màn trận 9:16 theo preview Figma Make: obsidian, đỏ, xanh, vàng, font Bevan/Inter. Phaser vẫn render đơn vị và diễn biến từ snapshot Rust.
- `package.json`, `pnpm-workspace.yaml`, lockfile, `README.md`, `.env.example`, `docs/DATABASE.md`, `docs/OPERATOR_API.md`: bổ sung lệnh chạy dashboard, cấu hình secret, hợp đồng operator và giải thích migration.

## Luồng dữ liệu

`mock EventInput → Rust kiểm tra và ghi ingested_events/match_commands → game-core áp dụng → snapshot HTTP/Socket.IO → Phaser + dashboard`. Dashboard lấy dữ liệu qua `browser → Next Basic Auth → route handler Next (gắn Bearer server-side) → Rust admin API → PostgreSQL`. Lệnh điều khiển đi ngược về Rust; Rust ghi `matches.paused` và `operator_actions`, sau đó mới đổi trạng thái trong RAM.

## Cách chạy

Chạy PostgreSQL qua `docker compose up -d db`. Đặt cùng `KC_ADMIN_TOKEN` trên server Rust và Next; đặt thêm `KC_DASHBOARD_PASSWORD` trên Next. Chạy Rust với `KC_DATABASE_URL`, game với `pnpm dev:game`, dashboard với `pnpm dev:dashboard`. Dashboard mở tại `http://127.0.0.1:3001`, tài khoản `operator`. Xem `README.md` để biết lệnh đầy đủ.

## Kiểm thử thực tế

- `cargo test --workspace`: tất cả test Rust hiện có qua. Sau khi thêm auth test, `cargo test -p kingdom-server`: 5/5 qua.
- `cargo clippy --workspace --all-targets -- -D warnings`: qua.
- `pnpm build:game`, `pnpm build:dashboard`: qua, gồm TypeScript check. Game build có cảnh báo bundle Phaser lớn (~1.26 MB), chưa ảnh hưởng build.
- Test tích hợp trên database PostgreSQL riêng: thiếu/sai Bearer → 401; route dev pause cũ → 404; sự kiện mock xuất hiện trong lịch sử; pause giữ tick; restart vẫn pause; resume cho tick chạy tiếp. Qua.
- Test HTTP qua Next: thiếu Basic Auth → 401; đúng Basic Auth → 200; Origin lạ → 403; request pause hợp lệ đi tới Rust và overview phản ánh `paused=true`. Qua. Test đầu tiên phát hiện Next chuẩn hóa origin `localhost`; đã sửa bằng cách so Origin với Host request và chạy lại qua.
- Đã xem giao diện game và dashboard trong Chrome trên desktop. Nút “Tiếp tục trận” trên dashboard đổi trạng thái sang “Đang chạy” và thêm bản ghi audit. Preview OBS ban đầu làm chữ game xuống dòng ở iframe hẹp; đã đổi sang canvas 540×960 thu nhỏ, build lại và xác nhận hình 9:16 hiển thị đúng tỷ lệ.
- `git diff --check`: qua. Database test tạm đã xóa sau kiểm thử.

## Chưa làm và giới hạn

- Figma MCP cho file Make trả danh sách source/asset nhưng không trả screenshot hoặc nội dung asset. Đã xem preview trong trình duyệt và dùng màu, chữ, bố cục làm tham chiếu; chưa thể đưa ảnh battlefield gốc vào code nên đây chưa phải bản pixel-perfect.
- Đã kiểm tra bằng trình duyệt desktop; chưa kiểm tra breakpoint 390×844 và xuất OBS 1080×1920 trên máy chạy ứng dụng.
- Chưa có TikTok LIVE adapter, số viewer/bitrate, thống kê đóng góp thật, danh tính operator hoặc phân quyền nhiều người. Dashboard cố ý hiển thị nguồn mock và không bịa số liệu LIVE.
- Basic Auth hiện phục vụ local/dev. Trước khi truy cập qua mạng công khai cần HTTPS, reverse proxy, rate limit, kiểm soát quyền và chính sách lưu/xóa actor_key. Chỉ chạy một Rust server cho một database.
