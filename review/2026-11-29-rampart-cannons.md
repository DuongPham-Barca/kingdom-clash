# Review — Pháo trên hai mặt thành

Ngày 29/11/2026.

## Đã làm

- `apps/game/src/assets/rampart-cannon.webp` là sprite pháo có nền trong suốt, tạo bằng ImageGen tích hợp. Ảnh được cắt và nén còn khoảng 10 kB để dùng trên cả hai thành.
- `apps/game/src/battle-scene.ts` đặt pháo trên nóc cổng Hỏa Quốc và Thủy Quốc ở Cầu đá. Hai nòng quay vào giữa sân, ánh màu theo phe và có bóng chiếu xuống mặt thành.
- `apps/game/src/style.css` dịch nhãn Cầu đá sang phải để chừa chỗ cho pháo phía Hỏa Quốc.

Khi Phaser dựng cảnh, nó nạp ảnh và tạo hai vật thể tĩnh tại tọa độ khớp với nền chiến trường. Pháo là trang trí. Rust vẫn điều khiển vị trí, số quân và sát thương qua snapshot hiện có.

## Chạy thử

Mở `http://localhost:5173/?obs=1` hoặc trang mock hiện có. Đã kiểm tra trên Chrome thấy cả hai khẩu, bánh pháo nằm trên nóc cổng và nhãn Cầu đá hiển thị cạnh pháo. `pnpm build:game` qua. Vite vẫn báo cảnh báo kích thước chunk Phaser như trước. Không phát TikTok LIVE trong đợt kiểm tra.

## Prompt ảnh

> Use case: stylized-concept. One original clean game prop on genuinely transparent background for a painted medieval fantasy strategy game: a compact decorative fortress cannon on a squat wooden wheeled carriage with dark iron barrel, reinforced brass rings and ornamental trim. Show the whole isolated prop in three-quarter side profile from slightly above, barrel clearly points to the RIGHT and slightly up, wheels and base rest on the same ground plane at the bottom. Clear silhouette at 50px, enough crisp highlights, black outlines and rich painterly metal textures, screen readable. Medium bronze and neutral dark iron so the same sprite looks good with orange and blue light. Precisely centered, occupy 75 percent of square, even clean margins, no floor, no walls, no silhouette of people, no ammunition, no effects, no particles, no writing or logos, true transparent alpha.
