# Review — Admin gọi lính

**Ngày** 01/12/2026

## Phạm vi và luồng

- Dashboard có form **Gọi lính** với Hỏa Quốc hoặc Thủy Quốc, một trong ba tuyến, bộ binh, cung thủ, thiết giáp hoặc tướng thường, và số lượng 1–20. Thông báo hiển thị số thực thêm theo trần quân của phe. Có thể gọi lính khi tạm dừng để dựng thế trận rồi bấm **Tiếp tục trận**.
- `spawn-form.tsx` gửi lệnh và ID yêu cầu tới Next.js `/api/control`. Route yêu cầu cùng origin, chạy sau Basic Auth và gắn admin token khi chuyển lệnh sang Rust. `operator_spawn.rs` kiểm tra vòng và dữ liệu, tính số chỗ còn trống và dùng `Command::Spawn` hiện có dưới khóa trận. Snapshot Socket.IO hiển thị lính ở đầu tuyến phía phe mình.
- `0006_operator_spawn.sql` cho phép lệnh có nguồn từ thao tác operator trong `match_commands`. `persistence.rs` ghi nhật ký và lệnh trong một giao dịch trước khi đổi trạng thái RAM. Phát lại dùng thứ tự tick và ID chung với các lệnh khác. Sự kiện của người xem và nhật ký operator có nguồn riêng. Gửi lại cùng mã và cùng nội dung trong trận đang mở nhận số lính đã xác nhận.
- Điều chỉnh `docs/OPERATOR_API.md` và `docs/DATABASE.md`. Dùng `NEXT_PUBLIC_KC_OBS_URL` để Admin trỏ vào màn quan sát đúng trận khi chạy các bản mock song song.

## Kiểm thử thực tế

| Kiểm tra | Kết quả |
| --- | --- |
| `pnpm test:mock-flow --admin-spawn` | Pass. Gọi lính đúng phe/tuyến/loại ở cả hai phía. Kiểm tra thiếu token, vài payload sai, vòng cũ, 0 hoặc thiếu chỗ, gửi lại đồng thời và dùng lại ID với nội dung khác. Sau restart PostgreSQL, ID lính và thứ tự của lệnh Admin cùng quà mẫu vẫn khớp. Nhật ký phân biệt hai nguồn. |
| `cargo test --workspace --offline` | Pass, 55 test Rust. |
| `pnpm test:mock-flow` và `pnpm test:mock-flow --flank --defended` | Pass hồi quy luồng quà chọn phe và tình huống giữ cổng. |
| `pnpm --filter @kingdom-clash/dashboard build` | Pass Next.js và TypeScript. |
| Chromium headless trên Admin `3100` và OBS `5174` | Pass. Form gọi 2 cung thủ Đỏ ở Cầu Đá và 3 thiết giáp Xanh ở Bến Sông khi pause. Đối chiếu được quân mới, số quân hiển thị và hai dòng nhật ký. Thử ở 390 px, sau đó tiếp tục trận thành công. |

Bản chạy local sử dụng PostgreSQL riêng `kc_admin_local`, Rust cổng `3002`, Admin `3100` và game `5174`. Admin dùng tài khoản `operator` và mật khẩu do `KC_DASHBOARD_PASSWORD` cấu hình. Chưa bật TikTok LIVE.
