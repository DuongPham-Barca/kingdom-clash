# Review — đổi cổng PostgreSQL và khởi động Compose

**Ngày:** 29/11/2026
**Phạm vi:** Cấu hình Docker Compose của dự án; không thay đổi logic Rust hoặc Phaser.

## Đã thay đổi

- `docker-compose.yml`: cổng host của PostgreSQL từ `15435` sang `25435`; cổng trong container vẫn là `5432`.
- `.env.example`, `README.md`, `docs/DATABASE.md`: cập nhật URL kết nối mẫu sang `localhost:25435`.
- Không sửa review của các đợt trước; file này ghi lại đợt cấu hình theo rule trong `AGENTS.md`.

## Flow kết nối

```text
server Rust trên máy/WSL
  → postgres://kingdom:...@localhost:25435/kingdom_clash
  → Docker host 127.0.0.1:25435
  → container kingdom-clash-db-1:5432
  → named volume kingdom_pgdata
```

## Kiểm chứng

- Đã kiểm tra `127.0.0.1:25435` có thể bind trước khi đổi.
- `docker compose up -d db` chạy thành công; container báo **healthy** và ánh xạ `127.0.0.1:25435->5432/tcp`.
- Kết nối TCP tới `127.0.0.1:25435` thành công.
- Truy vấn PostgreSQL trả về 2 trận đã lưu, xác nhận named volume cũ được giữ lại.

## Cách dùng và giới hạn

```bash
docker compose up -d db
KC_DATABASE_URL=postgres://kingdom:kingdom_dev@localhost:25435/kingdom_clash KC_DEV_MODE=true cargo run -p kingdom-server
```

Compose hiện định nghĩa **database**; server Rust và trang Phaser vẫn chạy bằng lệnh trong `README.md`. Không dùng thông tin đăng nhập dev này khi triển khai công khai.
