# Review Phase 5F — Đổi cánh

**Ngày** 30/11/2026

## Phạm vi vừa triển khai

- `crates/game-core/src/flank_switch.rs` quản lý lịch, phiếu từng phe, hướng chốt và kết quả chuyển. `crates/game-core/src/lib.rs` tăng luật mặc định lên v7 và gọi bước đổi cánh sau giao chiến, kiểm tra kết thúc và các mục tiêu hiện có. Loạt mới nhận v7, loạt đang dở dùng cấu hình đã lưu.
- `apps/server/src/main.rs` chuẩn hóa lệnh `đổi cầu` và `đổi sông`, kiểm tra cửa sổ, phe, pause và chọn lại. `apps/server/src/persistence.rs` ghi và phát lại action `vote_flank` bằng giao dịch hiện có. Snapshot chỉ gửi số phiếu tổng hợp và ID lính được chuyển. PostgreSQL dùng schema hiện tại.
- `apps/game/src/flank-switch.ts` hiển thị phiếu, giờ chốt, hướng và số quân thực chuyển. `battle-scene.ts` vẽ hai mũi tên theo màu phe và nội suy vị trí theo chiều đổi tuyến cho cùng sprite. Bảng mock có hai nút gửi lệnh. Màn OBS dùng snapshot từ Rust, kể cả khi nối lại hay bật giảm chuyển động.
- `apps/game/scripts/mock-gift-flow.mjs` thêm kịch bản `--flank` và cập nhật fixture phiên bản cũ để tiếp tục phát lại. Danh mục quà khổng lồ của v7 kế thừa cách xử lý từ v6. Luật, hợp đồng sự kiện và replay được cập nhật trong `docs/`.

## Luồng xử lý

1. Bình luận mock đi qua `POST /api/dev/events`. Sau khi chọn phe, mỗi người có một phiếu Đổi cánh và có thể đổi hướng đến trước tick 1250. Phiếu Điều quân và Đổi cánh có bộ đếm riêng.
2. Rust chốt từng phe ở tick 1250 và phát mũi tên trước 20 tick. Hòa phiếu hoặc có 0 phiếu thì phe giữ đội hình. Từ snapshot, Phaser hiển thị cả số phiếu và hướng chốt.
3. Ở tick 1270, Rust lấy tối đa ba lính thường sống của mỗi phe tại Trung Lộ trong vùng x = 350–650. Ưu tiên gần x = 500 rồi đến ID thấp hơn. Chỉ đổi trường tuyến của đơn vị hiện có sau combat và xử lý mục tiêu. HTML và Phaser nhận cùng kết quả qua HTTP hoặc Socket.IO. Kết quả mỗi phe hiển thị 60 tick.
4. Khi restart, PostgreSQL phát lại các phiếu và lệnh quà để bước tick chọn lại đúng ID. Quân được tính cho tuyến đích từ tick kế tiếp và có thể tham gia ép cổng sau khi tới vùng cổng.

## Cách chạy và kết quả thực tế

| Lệnh hoặc kiểm tra | Kết quả |
| --- | --- |
| `cargo fmt --all -- --check` và `cargo test --workspace --offline` | Pass, 55 test Rust. Ca mới kiểm tra biên thời gian, hòa và 0 phiếu, số quân 0–3, mép vùng, hòa khoảng cách, đội hình đầy, quân chết ở tick thi hành, kết thúc trận và cách tính quân tại mục tiêu từ tick sau. |
| `pnpm test:mock-flow --flank` | Pass với PostgreSQL riêng và Socket.IO. Hai lượt phiếu cùng mở và một người gửi được cả hai. Gửi trùng ID hoặc lặp cùng hướng không đếm thêm. Bản mock pause và restart trước khi chốt, lúc báo hướng và sau khi chuyển được đối chiếu theo snapshot. |
| Trận mock v7 với Rose ID `5655` | Pass. Đúng tick 1270, ba ID Hỏa Quốc xuống Bến Sông và ba ID Thủy Quốc lên Cầu Đá. Trung Lộ còn một quân Hỏa Quốc và hai quân Thủy Quốc. Quân đổi lên Cầu Đá góp sức phá cổng Hỏa Quốc ở tick 1387 và cửa sổ thưởng kéo dài 100 tick. |
| `pnpm test:mock-flow` và `--reinforcements`, `--giants`, `--series`, `--cart`, `--gate` | Pass hồi quy Phase 4A và 5A–5E. Ca rollback ở `--series` chủ động tạo lỗi để kiểm tra khôi phục. |
| `pnpm --filter @kingdom-clash/game build` | Pass TypeScript và Vite. Vite vẫn báo bundle JavaScript vượt ngưỡng cảnh báo 500 kB. |
| Chromium headless trên OBS 390×844 và 1080×1920 | Pass với snapshot mock qua HTTP và Socket.IO. Xác nhận hai mũi tên vẽ lên canvas, HUD Đổi cánh đọc được cạnh cảnh báo cổng và nhãn tuyến, kết quả dựng lại sau reload, hai nút mock gửi đúng bình luận. |

Lượt này chỉ nghiệm thu bằng nguồn mock offline. Chưa bật LIVE và chưa đo cân bằng trong trận có khán giả thật.
