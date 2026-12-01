# API operator và dashboard

Server Rust là nguồn trạng thái trận. Dashboard Next.js đọc snapshot và lịch sử. Nút tạm dừng, tiếp tục, gọi lính và hiệu lệnh gửi lệnh tới Rust.

## Luồng

1. Trình duyệt truy cập Next.js tại `127.0.0.1:3001` bằng Basic Auth (`operator` + `KC_DASHBOARD_PASSWORD`). Proxy Next kiểm tra mật khẩu cho trang và API.
2. Route handler Next gọi Rust tại `KC_SERVER_URL`, gắn `KC_ADMIN_TOKEN` từ biến môi trường server. Token không xuất hiện trong JavaScript phía trình duyệt.
3. Rust kiểm tra Bearer token bằng so sánh hằng thời gian. Không đặt token thì mọi `/api/admin/*` trả 401.
4. `GET /api/admin/overview` trả snapshot hiện tại, nguồn `mock/simulator`, chế độ lưu trữ. `GET /api/admin/history` trả 20 trận, 50 sự kiện và 30 thao tác gần nhất; cần PostgreSQL.
5. `POST /api/admin/pause` và `resume` ghi `matches.paused` và `operator_actions` trong cùng transaction trước khi thay đổi RAM. Khi restart, server phát lại trận và nạp trạng thái pause.

## Gọi lính từ Admin

Form **Gọi lính** chuyển lệnh qua `POST /api/control` trên Next.js. Route xác thực dùng `KC_ADMIN_TOKEN` để gọi `POST /api/admin/spawn` trên Rust. Ví dụ payload gửi tới Rust:

```json
{"request_id":"operator-fd1467e1","round":1,"team":"blue","lane":"bottom","kind":"archer","count":3}
```

- Chọn `red` hoặc `blue`, một trong ba tuyến `top`, `middle`, `bottom`, loại `soldier`, `archer`, `tank` hoặc `hero`, và số lượng 1–20. Gọi lính được khi trận đang chạy hoặc đang tạm dừng. Lính xuất phát tại đầu tuyến phía phe mình.
- Server áp dụng trần quân đang sống và trả `{request, tick, spawned}`. `spawned` là số thực thêm, có thể bằng 0 khi đội hình đầy. Trả `409` nếu đã đổi vòng, trận kết thúc hoặc cùng `request_id` được gửi lại với nội dung khác. Gửi lại cùng nội dung trong vòng hiện hành trả phiếu xác nhận đã ghi mà giữ nguyên số lính.
- PostgreSQL lưu phiếu xác nhận và lệnh trong cùng giao dịch. Nhật ký điều khiển ghi số lính đã gọi theo phe, loại và tuyến. Luồng quà và điểm đóng góp người xem dùng sự kiện nguồn riêng.
- Dashboard mặc định dùng OBS preview ở `http://localhost:5173/?obs=1`. Đặt `NEXT_PUBLIC_KC_OBS_URL` nếu màn game cùng trận chạy ở cổng khác. Backend cần `KC_ADMIN_TOKEN`, dashboard cần cùng token, `KC_SERVER_URL` và `KC_DASHBOARD_PASSWORD` theo cấu hình ở trên.

Test tích hợp offline dùng `pnpm test:mock-flow --admin-spawn` với PostgreSQL local.

## Hiệu lệnh trên màn trận

Admin chọn phe, tuyến rồi bấm **Cổ vũ**, **Đánh dấu tuyến** hoặc **Xung phong**. Next.js `POST /api/control` chuyển `{action: "cue", command}` đến Rust `POST /api/admin/cue` bằng admin token. Command gồm `round`, `team`, `lane` và `kind` với một trong `rally`, `mark_lane`, `charge`.

Rust trả `204` nếu nhận lệnh hoặc `409` nếu vòng đã đổi hay kết thúc. Hiệu lệnh mới thay hiệu lệnh đang hiện. Mỗi hiệu lệnh tồn tại 5 giây theo thời gian thực, kể cả khi trận pause. Lệnh chỉ phát thông báo và hiệu ứng hình ảnh. Khi nạp lại trang trong thời gian đó, snapshot vẫn chứa hiệu lệnh đang hiện. Sau restart hoặc chuyển trận, màn hình bắt đầu với hiệu lệnh trống.

Test offline dùng `pnpm test:mock-flow --admin-cue`.

Route `/api/dev/events` vẫn dùng cho mô phỏng khi `KC_DEV_MODE=true`; không mang token admin. Hai route `/api/dev/pause` và `/api/dev/resume` đã bị xóa. Dashboard không hiển thị số viewer, bitrate hoặc quà TikTok thật khi chưa có adapter nguồn đã xác minh.

## Giới hạn

- Basic Auth phù hợp cho bản local/dev. Nếu truy cập từ mạng khác, đặt HTTPS và lớp kiểm soát truy cập ở reverse proxy, tắt `KC_DEV_MODE`.
- Chưa có phân quyền nhiều operator, danh tính người bấm hoặc rate limit. `operator_actions` ghi thao tác và thời điểm nhưng không ghi cá nhân.
- Dữ liệu sự kiện hiện chứa `actor_key` và giữ vô thời hạn; cần chính sách lưu/xóa trước khi triển khai thật.
- Một database chỉ chạy một Rust server. Không có khóa chống hai tiến trình đồng thời.
