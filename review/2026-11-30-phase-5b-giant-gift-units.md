# Review — Phase 5B: Lính khổng lồ từ quà mock

## Phạm vi đã triển khai

- `crates/game-core/src/giants.rs` định nghĩa hai hồ sơ đơn vị, thời hạn, vùng báo đòn khóa theo lúc lấy đà, sát thương, hồi chiêu và đẩy lùi. `crates/game-core/src/lib.rs` đưa đòn riêng vào bước chiến đấu đồng thời, rồi xét cờ và viện binh như Phase 5A.
- `config/mock-tiktok-gifts.json` và `crates/gift-engine/src/lib.rs` ánh xạ Galaxy `11046` vào Thiết Giáp Khổng Lồ ở Bến Sông, Lion `6369` vào Tướng Khổng Lồ ở Trung Lộ. Ánh xạ chỉ áp dụng cho luật v3. Vòng v1/v2 và alias quân thường dùng loại quân cũ.
- `apps/server/src/main.rs` kiểm tra phe, số lượng ×1, pause, trần quân và một ô khổng lồ mỗi phe dưới cùng khóa trận. Chỉ phát thông báo triệu hồi sau khi giao dịch thành công và lệnh đã tạo quân.
- Phaser tận dụng sprite thiết giáp và tướng của repo với kích thước 104/112 px trong canvas logic rộng 540 px, tư thế lấy đà, vòng chân và thanh HP riêng. Húc dùng mũi tên dọc tuyến. Địa Chấn dùng vòng báo và sóng nện. Dời nhãn tuyến ở luật v3 để phần đầu đơn vị còn thấy rõ. Hai quà trong panel mock luôn gửi ×1 ở v3, kể cả khi tùy chọn số lượng chung đang để ×5.

## Luồng và khôi phục

Bảng mock gửi bình luận chọn phe rồi gửi ID quà qua API dev. Gift engine đọc ánh xạ theo luật vòng. Server commit `SummonGiant` trong nhật ký PostgreSQL, rồi Rust tạo đơn vị. Client nhận thông báo quà một lần và render trạng thái từ snapshot Socket.IO. Đòn riêng áp dụng theo vùng trong snapshot đầu tick. Húc chỉ đẩy mục tiêu còn sống sau khi cộng sát thương.

Nhật ký chỉ lưu lệnh triệu hồi. Khi restart, Rust dùng cấu hình v3 trong `rules_json` để tái tạo HP, vị trí, thời hạn, vùng lấy đà và đòn đã tung. Snapshot chứa tín hiệu đòn trong 10 tick gần nhất. Client dùng số thứ tự đòn của từng quân và bỏ hoạt ảnh đã qua ở lần nhận snapshot đầu sau reconnect. Schema hiện có lưu được dữ liệu v3.

## Chạy lại kiểm thử

Từ thư mục gốc repo trong WSL:

```bash
docker compose up -d --wait db
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
pnpm test:mock-flow --giants
pnpm test:mock-flow --reinforcements
pnpm test:mock-flow
pnpm build:game
```

Kịch bản `--giants` dùng database PostgreSQL ngẫu nhiên dành cho test và cổng tạm. Chạy cả restart trong lúc lấy đà và phát lại hai vòng dùng luật cũ. Database thử tự được dọn sau test.

## Kết quả thực tế

| Kiểm tra | Kết quả |
| --- | --- |
| Rust | 34 test qua. Bao gồm chọn mục tiêu theo vùng, giới hạn số quân trúng, đẩy lùi theo hai hướng, đòn hụt, hết hạn, hồi chiêu và sát thương đồng thời. Clippy không báo lỗi. |
| Mock Phase 5B | Hai quà triệu hồi đúng phe, tuyến, chỉ số và thông báo. Hai yêu cầu đồng thời cùng phe tạo một lính. Trần quân, pause, sai số lượng và ID trùng cho phản hồi đúng. Restart giữa lúc lấy đà khôi phục cùng snapshot, sau đó nhận cả hai tín hiệu đòn qua Socket.IO. PostgreSQL phát lại đúng thiết giáp và tướng thường ở vòng v1/v2. |
| Hồi quy Phase 4A và 5A | Qua luồng quà nhỏ, chọn phe, bỏ phiếu điều quân, tranh cờ và khôi phục trận. |
| Chromium offline | Bấm Galaxy/Lion từ hai danh tính mock và kiểm tra thông báo. Quan sát biểu tượng cảnh báo của hai đòn ở 390×844 và 1080×1920 sau khi dời nhãn tuyến. Khung OBS trong trình duyệt giữ tỷ lệ 9:16 và ẩn nút mock. |
| Build game | TypeScript và Vite build qua. Vẫn có cảnh báo kích thước chunk Phaser. |

Các thông số dùng để thử cân bằng offline. Chưa có số đo FPS trên OBS thật hoặc phản hồi từ buổi chơi nhóm. Phase 4B vẫn tạm hoãn.
