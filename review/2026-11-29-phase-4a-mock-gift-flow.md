# Review — Phase 4A, test bình luận chọn phe và quà gọi lính

Ngày 2026-11-29

## Thay đổi

- `apps/game/scripts/mock-gift-flow.mjs` chạy kịch bản tích hợp qua HTTP và Socket.IO. Script dùng `socket.io-client` đã có trong game và các API có sẵn của Node.js.
- `package.json` và `apps/game/package.json` thêm lệnh `pnpm test:mock-flow`. `README.md` ghi cách chạy trên WSL.
- `apps/server/src/main.rs` in địa chỉ server thực tế sau khi bind. Test dùng cổng `0` để hệ điều hành chọn cổng trống, sau đó đọc cổng đó để tạo kết nối và khởi động lại cùng địa chỉ.

## Luồng và cách chạy

Script tạo database tạm `kc_mock_flow_*` trong dịch vụ PostgreSQL của Docker Compose rồi chạy một Rust server riêng với token sinh cho lần test. Nó tạm dừng trận riêng để giữ nguyên số quân nền trong lúc đếm lính mới. Sự kiện đi qua API mock vào Rust và PostgreSQL. Client đọc snapshot qua Socket.IO và lấy lịch sử từ API mà dashboard sử dụng. Khi kịch bản kết thúc, script dừng Rust test và xóa database tạm.

```bash
docker compose up -d --wait db
pnpm test:mock-flow
```

## Kết quả kiểm thử

- `pnpm test:mock-flow` pass với PostgreSQL trong Docker Compose. `#red` và `#blue` chọn đúng phe. Quà trước khi chọn phe và quà chưa cấu hình bị bỏ qua.
- Quà có số lượng `2` tạo đúng hai lính đỏ. Quà có số lượng `1` tạo đúng một lính xanh. Cả ba lính đều ở trung lộ. Snapshot client nhận qua Socket.IO khớp dữ liệu HTTP.
- Quà gửi lại giữ nguyên trạng thái trận cả trước và sau khi khởi động lại Rust. Cùng client Socket.IO tự nối lại và nhận trạng thái đã khôi phục. Người chơi đỏ gửi quà mới thành công bằng phe đã lưu.
- API lịch sử trả đúng bảy sự kiện. PostgreSQL còn `0` database tạm của kịch bản sau khi test. Rust dev ở cổng 3000 vẫn trả health thành công.
- `node --check`, `cargo fmt --all -- --check` và `git diff --check` đều pass.

## Phạm vi còn lại

Kịch bản xác nhận dữ liệu đi tới client và API lịch sử operator. Phần kiểm tra bằng mắt trên OBS 1080×1920, giao diện dashboard và sự kiện TikTok LIVE thật nằm ngoài lần test này. Nếu test bị dừng cưỡng bức trước khi chạy phần dọn dẹp, database tạm mang tiền tố `kc_mock_flow_` có thể còn trong PostgreSQL.
