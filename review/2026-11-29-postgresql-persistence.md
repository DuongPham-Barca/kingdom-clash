# Review — PostgreSQL và khôi phục trận

**Ngày:** 29/11/2026
**Phạm vi:** Lưu sự kiện, hành động, tiến độ và kết quả của một trận; phát lại sau restart. Nguồn vào vẫn là sự kiện mô phỏng.

## 1. Đã code những gì

| Thành phần | File | Thay đổi |
| --- | --- | --- |
| Schema | `db/migrations/0001_initial.sql`, `0002_match_rules.sql` | Bảng `matches`, `ingested_events`, `match_commands`; khóa chống trùng, chỉ một trận active, `rules_json` cố định theo vòng. |
| Repository PostgreSQL | `apps/server/src/persistence.rs` | Kết nối/migrate bằng SQLx, ghi transaction sự kiện + hành động, cập nhật tiến độ/kết quả, tạo vòng mới, phát lại trận từ nhật ký. |
| Server | `apps/server/src/main.rs`, `apps/server/Cargo.toml`, `build.rs` | Luồng ghi trước khi áp dụng, khôi phục khi khởi động, `GET /health/ready`, tạm dừng tick nếu ghi DB lỗi; production yêu cầu `KC_DATABASE_URL`. |
| Màn game | `apps/game/src/main.ts` | HUD đọc `max_ticks` và `base_hp` của luật trong snapshot, thay vì cố định 1800 tick/1000 HP. |
| Môi trường dev | `docker-compose.yml`, `.env.example`, `.gitattributes` | PostgreSQL 17 ở cổng local `15435`; SQL dùng LF; biến kết nối và chế độ trận ngắn để kiểm tra. |
| Tài liệu | `README.md`, `docs/DATABASE.md` | Cách chạy, schema, quy tắc replay, giới hạn và việc còn lại. |

Không sửa hoặc ghi đè review đợt trước. Rule trong `AGENTS.md` tiếp tục áp dụng cho các đợt code sau.

## 2. Flow hiện tại

```text
POST /api/dev/events
  → validate EventInput
  → Runtime tính Action (chọn phe hoặc Command game)
  → PostgreSQL transaction:
       INSERT ingested_events UNIQUE(source, source_event_key)
       INSERT match_commands theo thứ tự
       COMMIT
  → áp dụng Action vào RAM/engine Rust
  → tick 100 ms; lưu tick/HP mỗi 10 tick hoặc lúc kết thúc
  → Socket.IO snapshot → Phaser
```

ID đã tồn tại trả `duplicate_event` và không áp dụng thêm. Transaction lỗi trả HTTP 503 `database_unavailable`; engine không nhận hành động đó. Bình luận chọn phe cũng được ghi thành action để quà sau restart vẫn biết người xem thuộc phe nào.

## 3. Khởi động lại và lưu kết quả

- Server tìm trận `active`, đọc `rules_json` của vòng đó, phát lại các action theo `(tick_no, id)` và chạy engine đến tick đã lưu. Lệnh đã commit nhưng tick chưa checkpoint vẫn được áp dụng khi khôi phục.
- Tiến độ tick/HP ghi mỗi 10 tick (khoảng 1 giây), kết quả ghi ngay khi trận kết thúc. Nếu không có trận active, server tạo vòng kế tiếp và giữ lại kết quả cũ.
- `KC_DEV_MATCH_TICKS` chỉ định thời lượng **vòng mới trong dev**. Vòng đang chạy luôn dùng bản luật đã lưu. UI nhận luật thực trong snapshot.
- Có thể chạy dev không đặt database URL để dùng RAM, nhưng server báo rõ dữ liệu sẽ mất khi restart. Khi `KC_DEV_MODE=false`, thiếu URL database sẽ làm server từ chối khởi động.

## 4. Kiểm chứng thực tế

| Kiểm tra | Kết quả |
| --- | --- |
| `cargo test --workspace` | 9 test qua. |
| `cargo clippy --workspace --all-targets -- -D warnings` | Qua, không cảnh báo. |
| `cargo fmt --all` | Đã format. |
| `pnpm build:game` | TypeScript + Vite build qua; vẫn có cảnh báo bundle Phaser lớn. |
| PostgreSQL + HTTP | Migration chạy; 2 sự kiện tạo 2 action trong DB, gửi lại cùng ID trả `duplicate_event`. |
| Restart server | Tick được khôi phục, ID quà cũ vẫn bị từ chối; quà mới từ cùng người xem được nhận mà không phải chọn phe lại. |
| Trận ngắn trên DB test | Với 20 tick, hai vòng đầu được lưu `finished / draw / tick 20`, vòng 3 tự mở; `rules_json.max_ticks=20`. |
| Quy tắc luật cố định | Khởi động lại với `KC_DEV_MATCH_TICKS=20` nhưng trận active đã lưu luật 1800 tick; snapshot vẫn trả `max_ticks=1800`. |
| Health readiness | `/health/ready` trả 200 khi PostgreSQL sẵn sàng. |

Docker dev dùng `15435` vì máy đã có container khác sử dụng `5432`; không thay đổi các container đó.

## 5. Giới hạn và rủi ro còn lại

- Mới hỗ trợ **một server, một trận active**. Chưa có lease/leader lock; không chạy hai server cùng một database.
- Tick được checkpoint mỗi giây. Nếu server dừng giữa hai checkpoint, diễn biến tự động sau checkpoint có thể chạy lại tối đa khoảng một giây. Event/lệnh đã commit không mất và không áp dụng trùng.
- Replay từ đầu trận, tối đa 1800 tick theo luật mặc định; chưa có snapshot định kỳ cho trận dài hơn.
- Database hiện lưu `user_id`, bình luận và payload mô phỏng; chưa có retention/xóa dữ liệu, session LIVE, đóng góp, cấu hình quà có version hoặc audit thao tác admin.
- Chưa có adapter TikTok LIVE thật, dashboard, xác thực admin, test tải và kiểm thử UI trực quan trên OBS/điện thoại. Không dùng bản này để đối soát quà thật.

## 6. Cách chạy

```bash
docker compose up -d db
KC_DATABASE_URL=postgres://kingdom:kingdom_dev@localhost:15435/kingdom_clash KC_DEV_MODE=true cargo run -p kingdom-server
pnpm dev:game
```

Mở `http://localhost:5173`. Xem `README.md` và `docs/DATABASE.md` cho chi tiết. Đợt code kế tiếp nên chốt luật và event contract trước khi tích hợp nguồn LIVE thật; tiếp theo là dashboard và công cụ vận hành.
