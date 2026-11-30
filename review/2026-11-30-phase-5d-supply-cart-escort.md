# Review — Phase 5D: Hộ tống xe tiếp tế ở Bến Sông

## Phạm vi

- `crates/game-core/src/supply_cart.rs` triển khai lịch xuất hiện và hết hạn, đếm quân trong vùng, kéo xe theo đa số, dừng khi hòa quân hoặc vùng trống, đổi hướng và trao viện binh.
- `crates/game-core/src/reinforcements.rs` giữ thứ tự thưởng cờ Trung Lộ, xe tiếp tế rồi viện binh bỏ phiếu nếu cùng tick. Xe dùng quân sống sau combat và đẩy lùi, trước các đợt thưởng của tick đó. Phía nhận hàng sinh một thiết giáp rồi tối đa hai bộ binh ở căn cứ nhà trên Bến Sông.
- `apps/server` xem luật v4 và v5 đều là loạt thắng 2/3. Loạt đang dở giữ bản luật đã lưu, loạt mới dùng luật v5. Trạng thái xe và viện binh được dựng khi phát lại tick và lệnh. PostgreSQL dùng schema hiện có.
- `apps/game/src/battle-scene.ts` vẽ xe bằng Phaser, nội suy vị trí và hiện hai đích nhận hàng. `apps/game/src/supply-cart.ts` hiển thị nhắc 5 giây trước khi xuất hiện, phe đang kéo, số quân, thời gian còn lại và kết quả giao hàng. Màn `?obs=1` giữ HUD của xe.

## Luồng chạy

Rust mở xe ở tick 600 và xét quyền hộ tống từ tick 601. Các phiếu `sông` vẫn đi qua luồng điều quân hiện có. Khi quân vào vùng xe, Rust cập nhật quyền điều khiển và tọa độ. Phía đạt đích giữ kết quả duy nhất của trận, kể cả khi hết chỗ nhận quân. Khi trận kết thúc hoặc hết hạn, xe đang tranh dừng trước bước di chuyển. HTTP và Socket.IO truyền cùng trạng thái để frontend khôi phục đúng màn hình khi nối lại.

Rules v5 lưu thông số xe trong `rules_json.phase_5d`. Xe và phần thưởng sinh lại từ cùng trình tự tick khi server phát lại nhật ký. Snapshot chứa tick và số quân đã trao để dựng phần thời gian còn lại của thông báo giao hàng.

## Chạy lại từ repo WSL

```bash
docker compose up -d --wait db
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
pnpm test:mock-flow --cart
pnpm test:mock-flow
pnpm test:mock-flow --reinforcements
pnpm test:mock-flow --giants
pnpm test:mock-flow --series
pnpm build:game
```

Kịch bản `--cart` dùng cổng và database thử riêng. Đặt mốc giao gần hơn và tốc độ xe thấp hơn trong fixture để quân từ sự kiện mock đi vào vùng theo các đợt rõ ràng. Dùng checkpoint để rút ngắn đoạn chuẩn bị. Luật mặc định vẫn giữ đúng 600/1100 tick, mốc 375/625 và tốc độ 5 đơn vị mỗi tick.

## Kết quả thực tế

| Kiểm tra | Kết quả |
| --- | --- |
| Rust | 45 test qua. Có ca mốc mặc định giao sau 25 tick hộ tống, quân sống đúng vùng/tuyến, đội hình còn 0–3 ô, cùng tick với cờ và phiếu, hết hạn, kết thúc trận và chuyển loạt v4 sang v5. Clippy qua. |
| Mock Phase 5D | Phiếu `sông` gọi đúng hai bộ binh. Xe đi trái theo Hỏa Quốc rồi đứng khi hai phe ngang quân. Thủy Quốc giành đa số, kéo xe sang phải và nhận đúng một thiết giáp cùng hai bộ binh. Tỷ số loạt vẫn 0–0 sau giao hàng. |
| Pause và khôi phục | PostgreSQL và Socket.IO khôi phục cùng snapshot khi đang tranh xe và sau khi giao hàng. Restart giữ tick giao hàng và cùng danh sách quân, nên không cấp thêm quân. |
| Hồi quy | Mock Phase 4A, 5A, 5B và 5C qua trên bản luật mới. |
| Màn dọc | Chromium headless kiểm tra trạng thái đang tranh xe và Thủy Quốc nhận tiếp tế tại 390×844 và 1080×1920. HUD xe nằm trong khung và cách khu vực quà. |
| Build | TypeScript và Vite build qua. Vite vẫn báo cảnh báo kích thước chunk Phaser. |

Chưa đo FPS trên OBS thật hoặc thử cân bằng với nhóm người xem. Phase 4B vẫn tạm hoãn.
