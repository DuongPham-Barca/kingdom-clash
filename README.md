# KINGDOM CLASH

Codebase bản đầu cho game LIVE 2 phe, 3 tuyến. Engine và server viết bằng Rust; màn hình game dùng Phaser 3 + TypeScript. Hiện dùng sự kiện mô phỏng, chưa kết nối TikTok LIVE thật. Xem [kiến trúc](docs/ARCHITECTURE.md) và [lịch sử triển khai](review/).

## Chạy thử trên WSL

Cần Rust stable, Node.js và pnpm. Mở hai terminal tại thư mục dự án:

```bash
cargo test --workspace
KC_DEV_MODE=true cargo run -p kingdom-server
```

```bash
pnpm install
pnpm dev:game
```

Mở `http://localhost:5173`. Nút mô phỏng trên trang game gửi sự kiện vào server ở `http://localhost:3000`. API mẫu:

```bash
curl -X POST http://localhost:3000/api/dev/events \
  -H 'content-type: application/json' \
  -d '{"event_id":"demo-1","user_id":"viewer-1","kind":"comment","comment":"#red"}'
```

`KC_DEV_MODE=false` tắt endpoint mô phỏng. Không bật endpoint này trên server công khai. Phiên bản hiện tại giữ trận và khóa chống trùng trong RAM; migration PostgreSQL đã được phác thảo nhưng chưa kết nối database, nên khởi động lại sẽ tạo trận mới. Không dùng bản này để đối soát quà thật.
