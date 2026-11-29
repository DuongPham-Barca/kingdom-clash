# Review — Phase 4B, kiểm tra nguồn TikFinity

## Kết quả xác minh

TikFinity Desktop công bố WebSocket cục bộ `ws://127.0.0.1:21213/` cho sự kiện `chat` và `gift`. Hướng dẫn của TikFinity có Event Simulator để thử cảnh báo. Chưa xác nhận simulator có phát sự kiện vào WebSocket này. [Event API](https://tikfinity.zerody.one/tiktok/dapi) · [Hướng dẫn thiết lập](https://blog.tikfinity.com/tikfinity-setup/)

Trên máy của dự án, Node.js Windows chạy được script trong repo WSL qua UNC. Khi kiểm tra, Windows chưa có listener TikFinity trên cổng 21213. Kết nối TikTok LIVE thật và payload đúng phiên bản Desktop vẫn chờ kiểm chứng.

## Thay đổi và luồng

Thêm `scripts/probe-tikfinity.mjs`. Node.js trên Windows đọc WebSocket loopback và chỉ in bình luận `#red`/`#blue` cùng các trường cần đối chiếu của quà. ID người gửi, sự kiện và combo được thay bằng mã dùng trong lần chạy. `complete` đánh dấu một quà có thông tin đủ để đối chiếu với lệnh chọn phe trước đó của cùng người gửi. Đó là kết quả quan sát, chưa xác nhận khả năng chống phát lại hay tính ổn định của ID nguồn. Probe chưa chuyển sự kiện vào Rust hoặc ghi PostgreSQL.

## Cách thử khi có phòng LIVE

1. Cài [TikFinity Desktop cho Windows](https://download.tikfinity.com/). Mở ứng dụng, cấu hình `@username` của phòng test và kết nối khi phòng đang LIVE.
2. Chạy lệnh dưới đây trong PowerShell Windows. Probe lắng nghe tối đa hai phút sau khi mở WebSocket. Dùng cùng một tài khoản xem để gửi `#red` hoặc `#blue`, sau đó quan sát một sự kiện quà trong phiên đã thống nhất. Có thể thử Event Simulator trước để xem nó có đẩy frame tới API hay không.

```powershell
node '\\wsl.localhost\Ubuntu\home\acer\projects\Tổng Hợp Project\kingdom-clash\scripts\probe-tikfinity.mjs'
```

3. Đối chiếu mã `actor` giữa hai dòng, ghi `giftId` và quan sát `repeatCount`, `repeatEnd` cùng các ID của các frame đầu và cuối combo. Xác minh thêm tính ổn định khi kết nối lại trước khi bật ánh xạ một loại quà vào Rust.

## Kiểm thử đã chạy

- `node --check` trên Windows với file trong repo WSL. Qua.
- Máy chủ WebSocket giả lập trên Windows gửi chat, quà giữa combo và quà chốt combo. Probe khớp cùng người gửi, chỉ đánh dấu đủ trường ở frame chốt và ẩn ID gốc cùng bình luận ngoài lệnh chọn phe. Qua.
- Probe vào cổng mặc định của TikFinity trên Windows báo không kết nối được. Chưa có phiên LIVE để thử nhận sự kiện thật hoặc gọi lính qua TikFinity.
