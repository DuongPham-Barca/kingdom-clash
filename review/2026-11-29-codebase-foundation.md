# Review — Codebase nền tảng KINGDOM CLASH

**Ngày:** 29/11/2026  
**Phạm vi:** Bản chạy thử đầu tiên bằng sự kiện mô phỏng. Đây là lát cắt end-to-end để kiểm chứng kiến trúc, chưa phải bản LIVE production.

## 1. Đã code những gì

| Thành phần | File chính | Trách nhiệm đã chạy được |
| --- | --- | --- |
| Quy tắc làm việc | `AGENTS.md` | Mỗi đợt code phải có file review mới, ghi thay đổi, flow, cách hoạt động, test và giới hạn. |
| Rust workspace | `Cargo.toml`, `Cargo.lock` | Ghép 3 crate nghiệp vụ và server thành một workspace. |
| Game engine | `crates/game-core/src/lib.rs` | Hai phe, ba tuyến, căn cứ, bốn loại quân (bộ binh, cung thủ, thiết giáp, tướng), tự sinh quân theo đợt, di chuyển, chọn mục tiêu, đánh, kỹ năng tướng, thắng/thua/hòa và giới hạn quân. |
| Cổng sự kiện | `crates/event-gateway/src/lib.rs` | Nhận `EventInput`, kiểm tra dữ liệu và chống trùng theo `source:event_id` trong bộ nhớ. |
| Xử lý quà mẫu | `crates/gift-engine/src/lib.rs` | Bình luận `#red`/`#blue` chọn phe; ID quà `demo_*` tạo lệnh triệu hồi, hồi máu hoặc đánh trung lộ. |
| Server Rust | `apps/server/src/main.rs` | Vòng mô phỏng 100 ms/tick, API health/trạng thái, endpoint sự kiện mô phỏng chỉ trong dev, Socket.IO phát snapshot 200 ms/lần, tự mở vòng mới sau 5 giây. |
| Màn hình game | `apps/game/index.html`, `apps/game/src/main.ts`, `apps/game/src/style.css` | Phaser 3 vẽ chiến trường dọc 9:16, 3 tuyến, căn cứ và quân; HUD máu/thời gian/kết quả; bảng gửi sự kiện mẫu; chế độ OBS `?obs=1`. |
| Kiểm tra realtime | `apps/game/scripts/smoke-realtime.mjs` | Client Socket.IO thật kết nối và xác nhận snapshot từ server. |
| Hướng dẫn chạy | `README.md`, `.env.example` | Lệnh test, chạy server/frontend và giới hạn hiện tại. |

Đã khởi tạo Git repo tại thư mục dự án WSL, nhánh `main`. Chưa tạo commit.

## 2. Flow dữ liệu hiện tại

```text
Nút mô phỏng hoặc POST /api/dev/events
  → EventInput.validate
  → MemoryDeduper(source:event_id)
  → bình luận: lưu phe của người xem trong RAM
     quà mẫu: gift-engine ánh xạ ID quà + phe → Command
  → GameState.apply(Command)
  → vòng 100 ms: GameState.step(Rules)
  → Socket.IO `match.snapshot.v1` mỗi 200 ms
  → Phaser nội suy vị trí quân, HUD hiển thị trạng thái server
```

Trên kết nối Socket.IO mới, server gửi snapshot ngay. Client cũng đọc `GET /api/matches/current` lúc mở trang. Frontend không tự tính sát thương hoặc thắng thua.

## 3. Code hoạt động như thế nào

- `GameState` chỉ dùng dữ liệu đầu vào và các quy tắc cố định; cùng chuỗi lệnh cho cùng kết quả. Mỗi tick chụp danh sách vị trí để chọn mục tiêu theo khoảng cách rồi áp sát, đánh quân cùng tuyến hoặc đánh căn cứ khi đã tới cuối đường.
- Tướng có đòn đánh chính và sát thương lan ở cùng tuyến với thời gian hồi riêng. Quân chết được loại khỏi trạng thái; máu căn cứ chặn ở 0. Khi hết giờ, phe còn nhiều HP hơn thắng, bằng nhau thì hòa.
- `Runtime` là chủ sở hữu trận duy nhất trong server. Một `Mutex` bảo đảm endpoint mô phỏng và vòng tick không cùng sửa trạng thái. Phe người xem và khóa chống trùng đang nằm trong RAM. Khóa chống trùng được giữ qua các vòng trận trong cùng tiến trình.
- Client Phaser vẽ sân và quân từ snapshot. Vị trí nhận mỗi 200 ms được nội suy trên từng frame. CSS giới hạn sân theo tỷ lệ 9:16; `?obs=1` ẩn bảng điều khiển để dùng trong OBS Browser Source.
- `KC_DEV_MODE=true` mới đăng ký `/api/dev/events`, `/api/dev/pause`, `/api/dev/resume`. Không bật các endpoint này khi công khai dịch vụ.

## 4. Cách chạy

Tại `/home/acer/projects/Tổng Hợp Project/kingdom-clash` trong WSL:

```bash
cargo test --workspace
KC_DEV_MODE=true cargo run -p kingdom-server
```

Terminal khác:

```bash
pnpm install
pnpm dev:game
```

Mở `http://localhost:5173`, hoặc `http://localhost:5173/?obs=1` cho OBS. Server mặc định nghe `127.0.0.1:3000`. Có thể đổi qua `KC_BIND`, `KC_CORS_ORIGIN`, `VITE_SERVER_URL`.

## 5. Kiểm chứng đã thực hiện

| Kiểm tra | Kết quả |
| --- | --- |
| `cargo test --workspace` | 9 test qua: tính xác định, giao chiến, hết giờ, giới hạn quân, HP căn cứ chặn 0, chống trùng, mapping quà, server nhận quà. |
| `cargo clippy --workspace --all-targets -- -D warnings` | Qua, không còn cảnh báo. |
| `cargo fmt --all` | Đã format Rust. |
| `pnpm build:game` | TypeScript và Vite build thành công. Bundle Phaser còn cảnh báo chunk lớn; chưa tối ưu tải trang. |
| HTTP smoke test | `/health/live=ok`; chọn phe và quà được nhận; gửi lại cùng `event_id` trả `duplicate_event`; snapshot có 1 tướng. |
| `pnpm --filter @kingdom-clash/game smoke:realtime` | Socket.IO client nhận `match.snapshot.v1` từ server. |

## 6. Chưa làm và giới hạn rõ ràng

- **PostgreSQL chưa được nối vào server.** Cấu hình, sự kiện, khóa chống trùng, lệnh và kết quả mất khi tiến trình khởi động lại. Chưa có migration; không dùng bản này để đối soát quà thật. Giai đoạn tiếp theo cần schema/migration và ghi lệnh bền vững trước khi áp dụng.
- **TikTok LIVE thật chưa tích hợp.** Chỉ có endpoint mô phỏng và ID quà `demo_*`. Cần nguồn sự kiện và quyền dùng được xác minh rồi mới viết adapter thật.
- **Dashboard Next.js và quyền admin chưa có.** Chỉ có bảng điều khiển demo trong trang Phaser, tắt cùng `KC_DEV_MODE` ở API.
- **Thiết kế Figma chưa được chuyển nguyên trạng.** Màn hiện tại là giao diện đồ họa mẫu bằng Phaser/CSS, chưa có sprite/âm thanh, chưa kiểm tra bằng ảnh chụp trên OBS và nhiều điện thoại.
- **Realtime đang gửi snapshot đầy đủ**, chưa có delta, sequence gap recovery hoặc phát lại sau restart. Test realtime mới xác nhận kết nối và nhận một snapshot.
- Luật HP, nhịp, loại quà và cân bằng hiện là **giá trị demo**. Cần chốt `docs/GAME_RULES.md` trước khi coi chúng là luật sản phẩm.

## 7. Bước tiếp theo đề xuất

Chốt luật và hợp đồng sự kiện, thêm migration PostgreSQL cùng repository lưu sự kiện/lệnh/kết quả, rồi dựng dashboard vận hành. Sau đó mới gắn adapter TikTok LIVE theo phương thức đã được xác minh và hoàn thiện giao diện theo Figma.
