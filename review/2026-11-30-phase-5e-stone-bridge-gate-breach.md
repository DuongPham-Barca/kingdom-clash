# Review Phase 5E — Phá cổng Cầu Đá

**Ngày** 30/11/2026

## Phạm vi vừa triển khai

- `crates/game-core/src/stone_bridge.rs` định nghĩa cấu hình lưu theo trận, trạng thái hai cổng và cách đếm quân sống trong vùng Cầu Đá. `crates/game-core/src/lib.rs` nối các bước vào vòng mô phỏng và tăng luật mặc định lên v6. Cổng chỉ được thêm khi loạt mới dùng v6. Loạt đã lưu luật cũ tiếp tục theo phiên bản của nó.
- `apps/server/src/main.rs` và `apps/server/src/persistence.rs` lưu chính xác tick và HP khi operator pause hoặc resume. Bài test phát hiện pause ở tick 1203 từng khôi phục về tick 1200. Tick, HP và nhật ký operator giờ lưu cùng giao dịch. Replay dùng lại `rules_json` và lệnh đã lưu, với schema PostgreSQL hiện có.
- `apps/game/src/stone-bridge.ts`, `main.ts`, `battle-scene.ts`, `style.css` và `index.html` hiển thị quân công/thủ, tiến độ, cảnh báo **Cổng sắp vỡ**, hiệu ứng vỡ tại đúng phía và đồng hồ thưởng. Tải lại lấy trạng thái từ snapshot hiện tại. Hiệu ứng vỡ chạy khi thấy chuyển tiếp liên tục trong cùng trận và phiên Socket.IO.
- `crates/gift-engine/src/lib.rs` mở ánh xạ quà lính khổng lồ hiện có cho v6. `apps/game/scripts/mock-gift-flow.mjs` thêm kịch bản `--gate`. Luật chơi, hợp đồng snapshot và tài liệu PostgreSQL được cập nhật trong `docs/`.

## Luồng xử lý

1. Bình luận mock chọn phe rồi gõ `cầu`. Khi lượt chốt, viện binh xuất phát từ căn cứ nhà. Finger Heart (ID `5487`) gọi cung thủ trên Cầu Đá qua danh mục mock hiện tại.
2. Từ phút cuối, sau combat và trước cấp thưởng mục tiêu, Rust xét hai vùng cổng. Có ít nhất 3 quân công và nhiều hơn quân thủ thì tăng tiến độ. Mất thế áp đảo đưa tiến độ về 0. Cổng báo sắp vỡ ở 30 tick liên tục và vỡ ở 40 tick liên tục.
3. Cổng vỡ tại tick `b` cho bên công cộng 25% sát thương theo từng đòn thường trúng căn cứ qua Cầu Đá từ `b + 1` đến hết `b + 100`. Mỗi đòn làm tròn xuống. Từ `b + 101`, sát thương về mức gốc và cổng hiện đã vỡ đến hết trận. Hai cổng độc lập, reset ở mỗi trận mới.
4. HTTP và Socket.IO phát cùng `match_state.stone_bridge`. Phaser dựng cổng theo snapshot. HUD đọc tiến độ và thời hạn từ tick server. PostgreSQL phát lại mô phỏng để dựng đúng tiến độ và HP ở tick đã lưu.

## Cách chạy và kết quả thực tế

| Lệnh hoặc kiểm tra | Kết quả |
| --- | --- |
| `cargo fmt --all -- --check` và `cargo test --workspace --offline` | Pass, 50 test Rust. Có mốc mở, biên đếm quân, hòa quân ở tick 40, hai cổng, kết thúc cùng tick, làm tròn từng đòn và các ranh giới của cửa sổ thưởng. |
| `pnpm test:mock-flow --gate` | Pass với PostgreSQL riêng và Socket.IO. Thủy Quốc bắt đầu ép khi kém 120 HP. Phiếu `cầu` gọi hai quân và Finger Heart gọi cung thủ. Hỏa Quốc đưa quân lên ngang số, thanh về 0. Đợt ép sau phá cổng Hỏa Quốc tại tick 1304. Thưởng áp dụng từ tick 1305 đến hết 1404. |
| Đối chiếu HP và replay trong `--gate` | Pass. Các đòn Cầu Đá được cộng đúng trong cửa sổ rồi về gốc. Thiết giáp ở Bến Sông đánh cùng căn cứ bằng sát thương gốc. Pause, restart và Socket.IO kết nối lại khôi phục đúng tiến độ, HP, tick vỡ và thời hạn thưởng. Kịch bản dùng thế trận cố định, tắt đợt quân tự động và dời thời điểm xe tiếp tế để cô lập mục tiêu. |
| `pnpm test:mock-flow` và các lượt `--reinforcements`, `--giants`, `--series`, `--cart` | Pass toàn bộ các luồng offline Phase 4A và 5A–5D. Log rollback trong `--series` do ca kiểm thử chủ động tạo lỗi. |
| `pnpm --filter @kingdom-clash/game build` | Pass TypeScript và Vite. Vite báo bundle JS lớn hơn ngưỡng cảnh báo 500 kB. |
| Chromium headless trên `?obs=1`, 390×844 và 1080×1920 | Pass với snapshot mock qua HTTP và Socket.IO. Kiểm tra cảnh báo, thanh tiến độ, đồng hồ 10 giây, tải lại trong thời gian thưởng, hết thưởng và kích thước HUD không chồng bảng HP, lượt phiếu hoặc nhãn Cầu Đá. |

Lượt này dùng nguồn mock offline. Chưa bật LIVE hoặc đo cân bằng phá cổng với người xem thật.
