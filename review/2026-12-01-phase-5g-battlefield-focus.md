# Review Phase 5G — Điểm nóng chiến trường

**Ngày** 01/12/2026

## Phạm vi triển khai

- `apps/game/src/battle-focus.ts` chọn một điểm nhấn từ snapshot. Thứ tự ưu tiên là thưởng phá cổng, cổng sắp vỡ, đổi cánh, ép cổng rồi phiếu đang mở. `main.ts` áp dụng cùng lựa chọn cho HUD và Phaser.
- `battle-scene.ts` làm nổi hướng chuyển, vẽ vệt chân trên đường chạy của lính thực sự đổi tuyến, vẽ vết nứt theo tiến độ và hai mảnh cổng sau khi vỡ. Khi nối lại, hình tĩnh dựng từ snapshot hiện tại. Hiệu ứng chuyển động dùng trạng thái liên tục trong cùng trận và tôn trọng cài đặt giảm chuyển động.
- `stone-bridge.ts`, `style.css` và `index.html` hiển thị số quân công/thủ, thông báo giữ cổng và thẻ `+25% · 10s` cạnh đúng cổng. Khi snapshot báo mất ưu thế, thanh về 0, đường viền nhấn và vết nứt tắt. Khi hết thưởng, thẻ bỏ đồng hồ và cổng giữ hình đã vỡ. Các lệnh Đổi cánh vẫn đọc được nếu một cổng được ưu tiên.
- `mock-gift-flow.mjs` thêm biến thể `--defended` cho `--flank`. Fixture Đổi cánh dùng 2.000 HP căn cứ để quan sát cả cửa sổ thưởng trước lúc trận kết thúc. Phần trình bày đọc luật v6–v7 và snapshot v1 hiện có.

## Luồng trên màn game

Lượt Đổi cánh mở → lệnh cạnh tuyến và tổng phiếu → mũi tên báo hướng trong 2 giây → đúng các ID lính chuyển tuyến → Rust xác nhận công và thủ tại vùng cổng → vết nứt theo số tick ép. Phe thủ cân bằng quân số thì áp lực mất. Nếu giữ ưu thế đủ 40 tick, cổng vỡ và thẻ theo tick server đếm thời gian thưởng.

[Đặc tả Phase 5G](../docs/PHASE_5G_BATTLEFIELD_FOCUS.md) ghi thứ tự điểm nhấn và phạm vi nghiệm thu.

## Kiểm thử đã chạy

| Lệnh hoặc kiểm tra | Kết quả |
| --- | --- |
| `pnpm test:mock-flow --flank --defended` | Pass. Thủy Quốc chuyển lên Cầu Đá và bắt đầu ép. Hỏa Quốc dùng Finger Heart mock (ID `5487`) gọi cung thủ, đưa quân thủ lên đủ số. Tiến độ về 0, cổng vẫn nguyên sau 45 tick và không có thời hạn thưởng. |
| `pnpm test:mock-flow --flank` | Pass. Đúng 3 quân Thủy Quốc lên Cầu Đá và 3 quân Hỏa Quốc xuống Bến Sông. Thủy Quốc phá cổng tại tick 1387. Thưởng hết sau 100 tick và trạng thái chuyển thành `spent`. |
| `pnpm test:mock-flow --gate` | Pass. Đối chiếu sát thương Cầu Đá trong và sau cửa sổ thưởng, Bến Sông giữ mức gốc, PostgreSQL và Socket.IO khôi phục đúng trạng thái. |
| `cargo fmt --all -- --check` và `cargo test --workspace --offline` | Pass, 55 test Rust. |
| `pnpm --filter @kingdom-clash/game build` | Pass TypeScript và Vite. Vite vẫn báo bundle JavaScript vượt ngưỡng cảnh báo 500 kB. |
| Chromium headless, OBS 390×844 và 1080×1920 | Pass khi phát lại snapshot từ hai trận mock. Kiểm tra lệnh, hai mũi tên, vết nứt xuất hiện và biến mất trên canvas, thẻ 10 giây, hết thưởng và nối lại. Ca bổ sung kiểm tra thẻ thưởng và bảng phiếu cùng hiện mà không chồng lên nhau. |

Đợt này dùng mock offline. Chưa bật LIVE và chưa đo mức độ dễ hiểu với người xem thật.
