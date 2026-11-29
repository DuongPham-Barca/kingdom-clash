# Review — Chiến trường mới và danh mục quà TikTok để test offline

## Thay đổi

- `apps/game/src/assets/battlefield.webp` và `apps/game/src/assets/troops.webp` là nền chiến trường và atlas tám nhân vật mới. Đã tạo ảnh gốc bằng ImageGen tích hợp, cắt và nén thành WebP. Hai asset trong bản build cộng khoảng 290 kB.
- `apps/game/src/battle-scene.ts` hiển thị sprite từng loại quân, hướng theo phe, chỉ báo HP và vòng sáng khi áp dụng quà. Bộ binh có ô hiển thị 42 px, cung thủ 47 px, thiết giáp 62 px và tướng 86 px trên canvas logic rộng 540 px. Tướng có hào quang vàng và nổi lên trên các quân cùng tuyến. Phaser lấy vị trí, HP và số quân từ snapshot Rust.
- `apps/game/index.html`, `apps/game/src/main.ts` và `apps/game/src/style.css` thêm bảng máu riêng cho mỗi phe, số quân theo tuyến và ba thông báo quà gần nhất trong vòng. Bảng mô phỏng cho chọn ×1, ×3 hoặc ×5. Quà Lion vẫn gửi ×1 theo luật tướng. Màn `?obs=1` ẩn bảng bấm quà, giữ lại thông báo cho người xem.
- `config/mock-tiktok-gifts.json` là danh mục dùng chung giữa UI và Rust. `crates/gift-engine` nhận các ID đã đối chiếu khi chạy nguồn mock và giữ tương thích với `demo_*`. `apps/server/src/main.rs` chỉ phát `match.gift.v1` sau khi xử lý quà thành công. Thông báo gồm mã quà, phe, số lượng và vòng. Phần quà không chứa ID người xem và không phát lại sau reconnect.

## Đối chiếu quà

Đã đọc trực tiếp tại **Overlays → Gift Browser** trong TikFinity Desktop khi chưa LIVE, ngày 29/11/2026. Tên, ID và coin phản ánh danh mục của app trong lần kiểm tra. Khi có phiên LIVE thật, đối chiếu lại danh sách của đúng tài khoản và phòng. Coin ở bảng mô phỏng là giá tham chiếu. [Giải thích cách TikTok hiển thị coin](https://support.tiktok.com/en/live-gifts-wallet/gifts/gifts?lang=en)

| Quà | ID | Coin | Ánh xạ trong game |
| --- | --- | ---: | --- |
| Rose | `5655` | 1 | Bộ binh ở Trung lộ |
| Finger Heart | `5487` | 5 | Cung thủ ở Cầu đá |
| Perfume | `5658` | 20 | Hồi HP căn cứ |
| Hand Heart | `5660`, `5924` | 100 | Tập kích Trung lộ |
| Galaxy | `11046` | 1.000 | Thiết giáp lớn ở Bến sông |
| Lion | `6369` | 29.999 | Tướng khổng lồ ở Trung lộ |

## Luồng và kiểm thử

Trên `http://localhost:5173`, chọn phe rồi bấm quà mẫu. Trình duyệt POST ID vào API dev. Rust tính hiệu ứng và ghi vào PostgreSQL trước khi phát thông báo. Màn game và màn OBS đọc cùng snapshot để render quân và cùng thông báo để hiển thị tác động.

- `cargo test --workspace`, `pnpm test:mock-flow`, `pnpm build:game` và `git diff --check` đều qua. Bản build vẫn báo chunk Phaser vượt ngưỡng cảnh báo kích thước của Vite.
- Chrome và PostgreSQL xác nhận trong trận mock 28 có Rose `5655` gọi 3 bộ binh đỏ tại Trung lộ, Galaxy `11046` gọi 1 thiết giáp đỏ ở Bến sông và Lion `6369` gọi 1 tướng đỏ khi thanh số lượng đang chọn ×5. Khung OBS hiện đủ ba thông báo và thấy chênh lệch cỡ lính.
- Trong Chrome, `?obs=1` ở viewport 390×844 không tràn ngang, ở 1080×1920 chiếm đúng toàn khung và ẩn điều khiển mock. Kiểm tra sử dụng Chrome để mô phỏng kích thước. Chưa đo FPS trên OBS thật.
- Sprite hiện là ảnh một tư thế với chuyển động nội suy, nhún khi đi và hiệu ứng va chạm. Chưa có bộ khung đi và đánh cho từng nhân vật. Lượt thử không phát TikTok LIVE hoặc chi coin. Các ID và hiệu ứng chỉ được nối qua API mock.

## Prompt ImageGen

- **Nền** — “Use case: stylized-concept. Create an ORIGINAL portrait 9:16 fantasy strategy game battlefield BACKGROUND PLATE for Kingdom Clash, 1080x1920 composition. No user interface, no text, no numbers, no symbols, no people, no characters, no units. Painterly high-end illustrated fantasy board game art with cinematic texture, from an elevated straight-on camera. Burnt iron and red pennants on left, glacial blue stone fortress on right, deep evergreen ravine and blue mountains in the distance. Three separate clearly usable flat horizontal battlefield paths spanning x=8% to 92%, centered at vertical y=35%, y=52%, y=69% of the whole image, these exact heights are critically important. Top path is a broad straight medieval stone bridge spanning a chasm, middle path is a broad straight pale earthen road through a meadow, bottom path is a broad straight shallow rocky river ford. The entire playable floor on each path is gently lit, desaturated and low texture for tiny troops to read clearly. Small crenellated gates and team flags hug edge of each lane without intruding on central dance floor. Upper 18% is dark distant clouds and mountain silhouettes for overlaid scoreboard. Bottom 18% quieter shadows and reflective blue river for overlay. Strong foreground depth, atmospheric mist, scattered orange embers and blue glints, beautiful dramatic warm/cold direction, clean silhouettes. No rectangles, no UI panels, no iconography, no frames.”
- **Lính** — “Use case: stylized-concept. Deliver one transparent source atlas of EIGHT original painted game character cutouts, 4 columns by 2 perfectly aligned rows, all equally sized cells. Landscape 2:1 canvas. Row 1 warm crimson and polished gold army, all units face RIGHT. Row 2 arctic blue and brushed silver army, all units face RIGHT. In each row left to right 1: helmeted sword infantry with small round shield; 2: slim hooded bow archer holding a bow, 3: massive heavily armored guard with tall rectangular shield, 4: crowned commander in resplendent plate with royal cape and long spear. Each unit full body and isolated, feet visible, occupying at most 72% cell width and 79% cell height, perfectly centered separately in its own cell, equal outer whitespace and ample gaps. Sharp readability at 40 pixels, vivid contrasting capes, dark line edges, sculpted metallic highlights, chibi proportions with strong distinct silhouettes, slightly isometric three quarter profile, facing right in both rows. High end illustrated fantasy strategy game art, no gore. TRUE transparent background throughout, no floor, no dropshadow, no smoky haze, no external effects, no grids, no numbers, no writing, no borders, no UI. EXACTLY 8 distinct characters.”
