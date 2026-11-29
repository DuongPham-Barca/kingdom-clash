# Quy tắc làm việc — KINGDOM CLASH

## Sau mỗi đợt code

- Khi hoàn tất một đợt thay đổi mã, tạo một file Markdown mới trong `review/` trước khi báo hoàn thành cho người dùng.
- File review ghi rõ: phạm vi vừa code, file và thành phần chính đã thay đổi, luồng dữ liệu hoặc điều khiển, cách code hoạt động, cách chạy và kết quả kiểm thử thực tế.
- Ghi trung thực phần chưa làm, giới hạn và rủi ro còn lại. Không đánh dấu tính năng là hoàn thành khi chỉ mới có cấu trúc hoặc dữ liệu mẫu.
- Nếu một đợt chỉ sửa tài liệu, vẫn ghi review ngắn gọn nếu đợt đó là một phần của công việc code.
- Đặt tên file theo ngày và chủ đề, ví dụ `review/2026-11-29-foundation.md`. Không ghi đè lịch sử review của đợt trước.

## Kiến trúc

- Rust là nguồn sự thật của trạng thái trận. Frontend chỉ render trạng thái server cung cấp.
- Tách nguồn TikTok LIVE khỏi luật chơi bằng hợp đồng sự kiện nội bộ. Dùng nguồn mô phỏng cho đến khi có phương thức tích hợp được xác minh.
- Mọi thay đổi gameplay phải có test cho luật quan trọng và cập nhật tài liệu tương ứng.
- Không lưu secret trong Git. Không dùng tên quà hoặc giá mẫu làm định danh sự kiện LIVE thật.

## CodeGraph

Nếu repo có thư mục `.codegraph/`, dùng CodeGraph trước khi tìm kiếm hoặc đọc mã để hiểu vị trí và quan hệ giữa các symbol. Nếu không có thư mục này, bỏ qua CodeGraph; việc lập chỉ mục do người dùng quyết định.
