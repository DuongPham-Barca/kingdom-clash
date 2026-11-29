# Review — Chuyển động chiến trường và nhịp chém của bộ binh

## Thay đổi

- `apps/game/src/assets/soldier-swing.webp` là atlas trong suốt 512×256 dùng cho cả hai phe. Mỗi hàng có bốn tư thế: thủ kiếm, nâng tay, chém xuống và thu kiếm. Tạo bằng ImageGen tích hợp từ bộ asset lính hiện có, sau đó thu nhỏ và nén WebP. Bản build ghi nhận ảnh khoảng 89 kB.
- `apps/game/src/battle-scene.ts` căn điểm neo ở bàn chân và đổi pose theo nhịp chém 340 ms. Vệt kiếm đi theo vòng chém. Bộ binh chỉ nghiêng nhẹ người trong khi tay và kiếm đổi tư thế. Khi di chuyển, tốc độ nội suy giảm dần khi đến vị trí và nhịp chân phụ thuộc vào quãng đường đã đi. Lính trúng đòn có phản ứng lùi nhẹ. Lính bị loại mờ dần khỏi trận.
- Cung thủ có vệt tên hướng tới đối thủ gần cùng tuyến. Tướng có hiệu ứng vàng khi kích hoạt kỹ năng. Thông báo quà Hand Heart làm pháo đúng phe giật lùi, hiện đạn và vòng va chạm ở Trung lộ. Hiệu ứng giữ giới hạn số vật thể tạm và tôn trọng chế độ giảm chuyển động của thiết bị.

## Luồng

Phaser đọc vị trí, HP và hồi chiêu của đơn vị từ snapshot. Hồi chiêu vừa được nạp lại chỉ dùng làm tín hiệu vẽ tư thế và vệt đòn. Khi đổi trận hoặc snapshot bị gián đoạn, Phaser đồng bộ lại vị trí và dọn hiệu ứng cũ. Quà Hand Heart lấy tín hiệu từ sự kiện quà mock đã được Rust xử lý. Hình ảnh không tính sát thương và không thay đổi thời điểm xử lý lệnh ở Rust.

## Kiểm thử thực tế

- `pnpm build:game` và `git diff --check` qua. Vite vẫn cảnh báo chunk Phaser lớn.
- Trong Chrome, thử Rose ×5, Finger Heart ×5 và Hand Heart ×1 ở trận 34. Cả màn game và `?obs=1` nhận sự kiện mock. Ảnh chụp giữa trận cho thấy bộ binh ở tư thế thủ và vung kiếm khác nhau. Màn OBS giữ canvas hiển thị và ẩn bảng bấm quà. Không thấy lỗi xuất phát từ game trong console Chrome khi kiểm tra.
- Để thử lại, mở `http://localhost:5173/`, chọn phe rồi gửi Rose. Quan sát khi bộ binh gặp địch tại Trung lộ. Hand Heart thử hiệu ứng pháo.

## Giới hạn

Bộ binh dùng ảnh theo tư thế. Cung thủ, thiết giáp và tướng vẫn dùng sprite một tư thế kết hợp dịch chuyển, nghiêng người và hiệu ứng. Snapshot không gửi mục tiêu của từng đòn nên vệt tên chỉ là hình minh họa hướng bắn. Kiểm tra với mock local, chưa phát TikTok LIVE.

## Prompt ImageGen

> Create a genuinely transparent 4-column by 2-row sprite animation atlas for an original fantasy game's sword infantry. The input image is character and painting reference: use ONLY the sword infantry in the first column of each row. EXACTLY 8 isolated full-body drawings, each in its own equally sized cell, no borders, canvas 2:1. Top row uses the input's red and gold plumed helmet soldier, bottom row the same four poses in the input's blue and silver palette. All face right, similar full body proportions. Preserve helmet, cape, sword and round shield. Across the four columns: 1 ready with sword low; 2 wind-up, sword arm bends at the elbow and lifts blade high beside and behind head; 3 downward cut, blade and sword hand extended diagonally forward-right with strong arm silhouette, wrists clearly visible; 4 follow through, sword low forward, then relax. Important: FEET AND BODY anchored to the same x=47%, y=88% local cell positions in all eight frames; keep same character body scale and slight knee flex, only whole arm and sword swing noticeably and torso subtly turns. Sword stays strictly inside each cell with at least 6% blank margin even when raised. Distinct readable arm silhouette, side 3/4 fantasy game painting sharp at 45px. No combat opponents, no motion lines or effects, no shadows, no text, no guides, real alpha.
