# Review — Hiệu lệnh Admin

**Ngày** 01/12/2026

## Phạm vi và luồng

- `apps/dashboard/src/app/battle-cues.tsx` đặt mục **Hiệu lệnh trên màn trận** dưới **Gọi lính**. Operator chọn phe, tuyến và một trong ba nút. Bảng hiện xác nhận khi server nhận lệnh.
- `apps/dashboard/src/app/api/control/route.ts` chuyển lệnh cùng origin tới Rust qua `POST /api/admin/cue`. `apps/server/src/battle_cue.rs` kiểm tra token, kiểu lệnh và vòng đang mở. Runtime giữ một hiệu lệnh có thời hạn 5 giây theo thời gian thực, kể cả khi pause. Gửi hiệu lệnh mới thay hiệu lệnh trước.
- `apps/game/src/battle-cue.ts` dựng thẻ tên phe và tuyến. `battle-scene.ts` vẽ đốm sáng của Cổ vũ, khung của Đánh dấu tuyến và mũi tên của Xung phong trên canvas. Chế độ giảm chuyển động giữ hình tĩnh. Client tự ẩn thẻ sau hạn và khôi phục thẻ còn hiệu lực khi nối lại.
- Hiệu lệnh chỉ dành cho hiển thị. HP, lính, phiếu, quà và điểm người xem do các luồng gameplay hiện có quyết định. Trạng thái hiệu lệnh dùng RAM và kết thúc khi hết hạn, đổi vòng hoặc restart. Hợp đồng snapshot và API operator đã được cập nhật.

## Kiểm thử thực tế

| Kiểm tra | Kết quả |
| --- | --- |
| `pnpm test:mock-flow --admin-cue` | Pass. Kiểm tra thiếu token, loại sai, vòng cũ, đủ ba hiệu lệnh, thay hiệu lệnh, reconnect và hết hạn. Snapshot trận khi pause giữ nguyên cùng HP và quân số. |
| `pnpm test:mock-flow --admin-spawn` | Pass hồi quy gọi lính hai phe, giới hạn quân và replay PostgreSQL. |
| `cargo test --workspace --offline`, build game và dashboard | Pass 55 test Rust, TypeScript, Vite và Next.js. |
| Chromium headless qua Admin `3100` và màn OBS `5174` | Pass thao tác ba nút, đúng tên phe/tuyến, viền nhấn tuyến đổi theo lệnh, khôi phục khi tải lại và tự ẩn. Kiểm tra bố cục 390×844 và 1080×1920. |

Bản mới đang chạy trên Admin local `3100` và trận mock `5174`. Chưa bật TikTok LIVE.
