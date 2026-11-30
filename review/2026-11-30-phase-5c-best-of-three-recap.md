# Review — Phase 5C: Loạt thắng 2/3 và tổng kết

## Phạm vi

- `apps/server/src/series.rs` triển khai tỷ số, đánh lại khi hòa, thống kê người đóng góp và hai mốc HP của pha lật kèo. Phe thắng hai trận chốt loạt. Phe người xem và biệt danh mock giữ ổn định qua các trận của loạt.
- `crates/game-core` cho server biết quà đã thực sự thay đổi HP hoặc sinh quân, và cung cấp phiếu cuối ngay trước tick chốt. Điều quân chỉ được tính nếu phe có quân thực sự xuất phát ở tuyến được chọn. Hỗ trợ tính một lần mỗi sự kiện, tối đa ba điểm mỗi người mỗi trận.
- `apps/server/src/persistence.rs` và migration `0005_series_recaps.sql` lưu loạt, kết quả và thời gian chờ. Luật v1–v3 vẫn phục hồi theo bản đã lưu. Luật v4 giữ các tính năng điều quân và lính khổng lồ.
- `apps/game/src/series-recap.ts` và HUD hiển thị trận hiện tại, tỷ số, bảng kết quả, hai mốc HP và tối đa hai danh hiệu. Nếu một người đứng đầu cả hai, màn hình dùng chung một thẻ. Khung `?obs=1` ẩn bảng mock.

## Cách chạy và luồng dữ liệu

1. API dev ghi sự kiện hợp lệ vào PostgreSQL trước khi áp dụng. Rust ghi nhận tác động của cả sự kiện quà và đối chiếu phiếu cuối với đợt xuất quân. Snapshot công khai dùng biệt danh mock cùng phe và điểm.
2. Rust lấy mẫu HP sau tick và sau sự kiện đổi HP. Mức bị dẫn sâu nhất và lần vượt lên đầu tiên sau đó chỉ tạo điểm nổi bật nếu phe đó thắng và đạt ngưỡng 20% HP tối đa. Tổng kết loạt chọn pha có chênh lệch lớn nhất trong các trận phân thắng bại.
3. PostgreSQL chốt trận và `recap_json` nguyên tử. Tỷ số và danh hiệu được tổng hợp từ kết quả đã chốt. Snapshot Socket.IO chuyển giữa trận, tổng kết trận và tổng kết loạt mà vẫn dùng chung định dạng chính. Restart giữ mốc chờ và nối lại đúng lượt. Pause/resume giữ số giây còn lại.

Chạy từ gốc repo trong WSL.

```bash
docker compose up -d --wait db
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
pnpm test:mock-flow --series
pnpm test:mock-flow --reinforcements
pnpm test:mock-flow --giants
pnpm test:mock-flow
pnpm build:game
```

## Kết quả thực tế

| Kiểm tra | Kết quả |
| --- | --- |
| Rust | 38 test qua. Có ca biên 199/200 HP, thắng sau khi vượt lên, điểm cho phiếu cuối, lượt đầy quân, quà không tạo tác động và trận hòa. Clippy qua. |
| Mock Phase 5C | Chốt đúng 2–0 và 2–1. Hai trận hòa liên tiếp đánh lại cùng lượt và giữ điểm loạt. Sau tổng kết tự mở đúng một loạt 0–0. Hỏa Quốc từng bị dẫn 450 HP ở trận đầu của loạt 2–1 và màn cuối loạt giữ pha đó. |
| Khôi phục PostgreSQL | Gây lỗi có chủ đích ở thao tác chốt trong database thử. Tỷ số giữ 0–0 khi ghi thất bại. Resume sau khi gỡ lỗi chốt một lần. Restart khi đang pause tổng kết khôi phục cùng snapshot, đồng hồ và danh hiệu. |
| Hồi quy | Mock Phase 4A, 5A và 5B qua. Vòng luật cũ vẫn khôi phục ánh xạ quà cũ. |
| Chromium offline | Xem tổng kết trận 1–0 và tổng kết loạt 2–1 ở 390×844 và 1080×1920. Cả hai khung hiển thị mốc HP, hai danh hiệu gộp, đồng hồ đang pause và giữ thẻ kết quả trong sân. |
| Build | TypeScript và Vite build qua. Vite vẫn báo cảnh báo kích thước chunk Phaser. |

Kịch bản tích hợp dùng cổng tạm và database thử tự dọn. Một số bước dùng checkpoint của database thử để rút ngắn thời gian giao chiến. Mốc 12 giây chuyển loạt được kiểm tra với đồng hồ thực. Giao diện được kiểm tra trong Chromium headless. Chưa đo FPS trên OBS thật hoặc thử với nhóm người xem. Phase 4B vẫn tạm hoãn.
