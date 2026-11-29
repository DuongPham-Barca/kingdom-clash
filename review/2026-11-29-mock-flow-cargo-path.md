# Review — Tìm Cargo khi chạy test Phase 4A

`pnpm test:mock-flow` báo `spawnSync cargo ENOENT` trong WSL khi Cargo đã được cài qua rustup nhưng thư mục `~/.cargo/bin` chưa nằm trong `PATH`. Lần chạy trước đó đã nạp `~/.cargo/env` thủ công nên bỏ sót trường hợp này.

Trong `apps/game/scripts/mock-gift-flow.mjs`, kịch bản truyền `PATH` hiện tại cho tiến trình Cargo và thêm thư mục `bin` của `CARGO_HOME`. Khi `CARGO_HOME` chưa được đặt, kịch bản dùng `~/.cargo/bin`. Nếu không tìm được Cargo, thông báo lỗi ghi rõ hai nơi đã tìm. Thay đổi chỉ áp dụng cho tiến trình build của test.

Đã chạy `node --check` và sau đó chạy đúng `pnpm test:mock-flow` trong WSL với `cargo` vắng mặt trong `PATH` ban đầu. Toàn bộ kịch bản pass, gồm chọn phe, gọi lính, chống trùng qua restart và kết nối lại Socket.IO. Khi chạy lại cần PostgreSQL Compose đang hoạt động và một bản Rust đã cài trong WSL.
