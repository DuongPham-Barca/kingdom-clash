# Review — Phase 5A: Điều quân và tranh cờ Trung Lộ

## Phạm vi đã làm

- `crates/game-core/src/reinforcements.rs` định nghĩa lịch bỏ phiếu, đổi phiếu, cách phân giải hòa theo vòng và lượt, vùng cờ, thời gian giữ và giới hạn xuất quân. `crates/game-core/src/lib.rs` chạy hai cơ chế sau khi mô phỏng chiến đấu và kiểm tra kết thúc trận.
- `apps/server/src/main.rs` nhận lệnh tuyến sau khi chọn phe, kiểm tra lượt mở và trạng thái pause. `apps/server/src/persistence.rs` lưu hành động `vote_lane` và khôi phục phiếu theo nhật ký. Các đợt viện binh do Rust tái tạo tại tick của trận khi replay. Schema JSON đã có hỗ trợ hành động mới.
- `apps/game/index.html` và `apps/game/src/` hiển thị giờ chốt, tổng phiếu từng tuyến, kết quả xuất quân và trạng thái cờ. Bảng mô phỏng có bốn danh tính thử và ba nút tuyến. Chế độ `?obs=1` ẩn bảng mô phỏng.
- Vòng mới dùng luật v2. Vòng cũ tiếp tục dùng luật đã lưu cho đến khi kết thúc. Hợp đồng sự kiện và snapshot vẫn mang version 1, với các trường trạng thái bổ sung dành cho vòng luật v2.

## Luồng xử lý

1. Người xem gửi bình luận chọn phe, sau đó dùng `cầu`, `giữa` hoặc `sông` để bỏ phiếu. Server chuẩn hóa lệnh, giữ một phiếu mỗi người mỗi lượt và chống trùng theo ID sự kiện.
2. Server commit phiếu vào PostgreSQL trước khi Rust đổi bộ đếm. Snapshot Socket.IO chỉ gửi tổng phiếu theo phe và tuyến. Giao diện sử dụng số vòng, tick và revision để bỏ snapshot biểu quyết cũ.
3. Hết lượt, Rust chốt độc lập cho hai phe. Tuyến thắng nhận tối đa hai bộ binh. Cờ Trung Lộ thưởng một lần cho phe giữ vùng riêng trong 30 tick liên tục. Nếu cờ và phiếu chốt cùng tick, quân thưởng cờ được cấp chỗ trước.
4. Khi server khởi động lại, vòng đang dở phát lại lệnh đã lưu và bước mô phỏng. Client nhận lại snapshot đầy đủ khi kết nối. Phiếu và kết quả tự sinh được dựng lại theo thứ tự ban đầu.

## Cách kiểm tra

Chạy từ thư mục gốc repo WSL khi dịch vụ PostgreSQL của Compose đã sẵn sàng.

```bash
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
pnpm test:mock-flow
pnpm test:mock-flow --reinforcements
pnpm build:game
```

Kịch bản Phase 5A tạo một database thử riêng, chạy server ở cổng tạm và dùng mốc checkpoint của database thử để đi nhanh tới các thời điểm cần đo. Cuối lượt kịch bản dọn database thử.

## Kết quả kiểm thử thực tế

| Kiểm tra | Kết quả |
| --- | --- |
| Rust | 24 test qua. Bao gồm ranh giới mở/chốt, phân giải hòa, lượt không phiếu, kết thúc sớm, reset tiến độ cờ, cấp chỗ khi đầy quân và chuyển từ vòng luật v1 sang v2. Clippy và kiểm tra định dạng qua. |
| Mock Phase 5A với PostgreSQL và Socket.IO | Đổi phiếu của hai phe, chống trùng, pause và khôi phục khi checkpoint cũ hơn phiếu đã commit đều qua. Chốt tại tick 250 sinh đúng hai bộ binh mỗi phe ở tuyến đã chọn. Sau tranh chấp, phe đỏ chiếm cờ tại tick 330 và nhận đủ ba quân. Restart giữ kết quả, chỉ có một cung thủ thưởng cờ. |
| Hồi quy Phase 4A | Chọn phe, quà Rose gọi lính, thông báo quà, chống trùng qua restart và lịch sử operator đều qua. |
| Chromium offline | Thử bằng nút mock với hai danh tính, đổi phiếu và xác nhận kết quả trên game. Màn `?obs=1` khôi phục đúng tổng phiếu ở 390×844 và 1080×1920, ẩn bảng mock và HUD bỏ phiếu tách khỏi nhãn tuyến. Cờ xuất hiện ở Trung Lộ. |
| Build game | TypeScript và Vite build qua. Vite vẫn báo chunk Phaser vượt ngưỡng cảnh báo kích thước. |

Kiểm tra giao diện chạy trong Chromium headless. Chưa đo FPS trên OBS thật hoặc tổ chức buổi chơi với nhóm người xem. Toàn bộ lượt kiểm thử dùng mock offline. Phase 4B tiếp tục tạm hoãn.
