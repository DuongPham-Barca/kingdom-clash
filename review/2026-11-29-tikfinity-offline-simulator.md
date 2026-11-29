# Kiểm thử TikFinity Event Simulator khi chưa LIVE

Mục tiêu là kiểm tra quà giả lập từ TikFinity Desktop có xuất hiện trên WebSocket dùng để nối Kingdom Clash hay không.

1. Mở TikFinity Desktop trên Windows và kiểm tra WebSocket `ws://127.0.0.1:21213/`. Phiên mở thành công và nhận `state_update` cùng `config`.
2. Giữ WebSocket mở. Trong **Actions & Events**, chọn quà mẫu **A Shard of Hope**, bấm **Simulate Gift** rồi thử nút tắt **Simulate A Shard of Hope**. Chỉ thao tác ở màn mô phỏng, chưa phát LIVE.
3. Trong 44 giây, WebSocket vẫn mở và chỉ ghi nhận một `state_update`, một `config`, không có frame `gift`. Kingdom Clash hiện chưa có adapter TikFinity để nhận sự kiện vào Rust.

Với cấu hình Desktop offline hiện tại, Event Simulator chưa cho thấy đường truyền quà đến game qua Event API. Kết quả chỉ áp dụng cho lần thử này. Tiếp tục dùng API mock để kiểm tra luồng offline, sau đó xác minh nguồn LIVE riêng khi có phiên phù hợp. [Tài liệu Event Simulator](https://blog.tikfinity.com/tikfinity-setup/) · [Tài liệu Event API](https://tikfinity.zerody.one/tiktok/dapi)
