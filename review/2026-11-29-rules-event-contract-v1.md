# Review — Luật chơi và hợp đồng sự kiện v1

**Ngày:** 29/11/2026
**Phạm vi:** Chốt luật v1 cho MVP mô phỏng, version hóa input và đồng bộ engine/server/Phaser. Đây chưa phải luật cân bằng cho LIVE thật.

## Đã code và viết gì

| Nhóm | File chính | Kết quả |
| --- | --- | --- |
| Luật chơi | `docs/GAME_RULES.md`, `crates/game-core/src/lib.rs` | Ghi rõ tick, thời lượng, sinh quân, chỉ số bốn loại quân, mục tiêu, kỹ năng tướng, thắng thua; `Rules.version=1` và validation. |
| Sự kiện v1 | `docs/EVENT_CONTRACT.md`, `crates/event-gateway/src/lib.rs` | `version=1` bắt buộc, payload comment/gift tách bạch, giới hạn độ dài/count, từ chối trường JSON lạ. |
| Chọn phe và quà | `crates/gift-engine/src/lib.rs`, `apps/server/src/main.rs` | Phe đầu tiên khóa trong vòng; lý do `already_on_team`/`team_locked`; `demo_hero` chỉ nhận count 1; hồi máu/strike có trần rõ ràng. |
| API và replay | `apps/server/src/main.rs`, `apps/server/src/persistence.rs`, `db/migrations/0003_rules_version.sql` | Response có `version=1`; JSON lỗi trả 400 có reason; trận lưu/đọc bản luật v1, dữ liệu vòng cũ được gắn version và server từ chối version chưa hỗ trợ. |
| Frontend | `apps/game/src/main.ts`, `apps/game/index.html` | Gửi version 1; bỏ tự chọn đỏ; cho chọn đỏ hoặc xanh, giữ UI đúng phe đã khóa, reset lựa chọn khi sang vòng mới, bỏ snapshot cũ. |
| Hướng dẫn | `README.md`, `docs/DATABASE.md` | Liên kết luật/contract, ví dụ request v1 và quy tắc version trong database. |

## Flow sự kiện sau thay đổi

```text
HTTP mock event v1
  → parse JSON nghiêm ngặt + validate version/shape/count
  → chọn phe một lần/vòng hoặc ánh xạ ID quà mẫu
  → ghi event và action trong PostgreSQL transaction
  → engine Rust áp dụng action theo luật v1
  → snapshot Socket.IO v1 → Phaser chỉ hiển thị trạng thái mới nhất
```

`event_id` của nguồn mock là khóa chống trùng trên toàn bộ các vòng. `count` là số quà **mới** của sự kiện; nguồn LIVE tương lai phải chuẩn hóa combo tích lũy thành phần tăng thêm. Sự kiện sai schema không được ghi DB; sự kiện hợp lệ nhưng bị bỏ qua vẫn lưu lý do. Luật của vòng được lưu trong `rules_json` để replay đúng sau restart.

## Kiểm chứng thực tế

| Kiểm tra | Kết quả |
| --- | --- |
| `cargo test --workspace` | **16 test qua** cho luật, mapping, validation, chống trùng và khóa phe. |
| `cargo clippy --workspace --all-targets -- -D warnings` | Qua, không cảnh báo. |
| `cargo fmt --all` | Đã format Rust. |
| `pnpm build:game` | TypeScript và Vite build qua sau thay đổi UI; cảnh báo bundle Phaser lớn vẫn còn. |
| HTTP contract trên database test riêng | Chọn phe `team_selected`; chọn lại `already_on_team`; đổi phe `team_locked`; hero count 2 `invalid_gift_count`; quà hợp lệ `gift_applied`; ID lặp `duplicate_event`. |
| Validation HTTP | `version=2` và trường JSON lạ đều trả **400**. |
| PostgreSQL | 5 sự kiện hợp lệ được lưu, 2 action có tác động; `rules_json.version=1`. Duplicate và request sai schema không tạo thêm dòng. |
| Restart/replay | Round 1 được khôi phục; phe vẫn khóa, quà mới từ người cũ được nhận, ID cũ vẫn bị từ chối. |

Database `kingdom_clash_contract_test` được tạo riêng để thử và đã xóa sau kiểm chứng. Database dev `kingdom_clash` và Docker Compose đang chạy không bị sửa bởi test này. Migration mới sẽ tự áp dụng cho database dev khi server lần sau khởi động.

## Cách dùng

```bash
docker compose up -d db
KC_DATABASE_URL=postgres://kingdom:kingdom_dev@localhost:25435/kingdom_clash KC_DEV_MODE=true cargo run -p kingdom-server
pnpm dev:game
```

Request comment mẫu:

```json
{"version":1,"event_id":"comment-1","user_id":"viewer-1","kind":"comment","comment":"#red"}
```

## Giới hạn còn lại

- Bộ chỉ số và quà mẫu v1 chưa cân bằng bằng dữ liệu phiên LIVE thật; `demo_*` không phải ID quà TikTok.
- Chưa có adapter LIVE được cấp quyền, xác thực nguồn, rate limit, dashboard, đóng góp người xem hoặc chính sách lưu/xóa payload.
- Socket.IO hiện chỉ gửi snapshot đầy đủ; chưa có delta/effect/result/source-status theo kiến trúc mục tiêu.
- Frontend đã build và API được smoke test; chưa có kiểm tra trực quan trên OBS/điện thoại sau thay đổi UI này.

Đợt tiếp theo nên bổ sung API đọc lịch sử trận/sự kiện và dashboard vận hành. Mọi sửa luật v1 về sau phải tăng version cùng migration/đường replay tương ứng, rồi ghi một review mới theo `AGENTS.md`.
