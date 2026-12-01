# KINGDOM CLASH — Phase 5G: Điểm nóng chiến trường

**Ngày lập** 01/12/2026

## Cảnh cần lên màn

1. Khi mở Đổi cánh, làm nổi lệnh `đổi cầu` và `đổi sông` cạnh tuyến đích. Hiện tổng phiếu và giờ chốt từ Rust.
2. Khi chốt, giữ mũi tên theo phe trong hai giây và làm nổi đường chạy của quân thật sự chuyển ở tick thi hành. Lấy số quân từ kết quả server. Hiệu ứng chuyển quân ngắn chỉ chạy khi trình duyệt thấy cùng ID đổi tuyến trong trận đang theo dõi.
3. Khi có ép cổng, vết nứt kéo dài theo tiến độ Rust, đồng thời thẻ cổng hiện quân công và thủ. Nếu mất ưu thế, dọn vết nứt và thanh tiến độ ngay ở snapshot đã về 0. Nếu phe thủ cân bằng hoặc hơn quân khi phe công có đủ lính, thẻ báo **Phe thủ giữ cổng**.
4. Khi cổng vỡ, hiện hai mảnh cổng và hiệu ứng vỡ ngắn tại vị trí đó. Thẻ cổng hiện riêng chỉ số **+25% · 10s** và tên phe được thưởng. Sau khi hết thưởng, cổng vẫn hiện đã vỡ.
5. Mỗi snapshot chọn một điểm nhấn theo thứ tự **thưởng đang hoạt động → cổng sắp vỡ → đổi cánh → ép cổng → bỏ phiếu**. Nếu hai cổng cùng trạng thái, ưu tiên cổng vừa vỡ gần hơn hoặc tiến độ ép cao hơn tùy trạng thái. Thông tin các tuyến vẫn đọc được khi điểm nhấn chuyển chỗ.

## Triển khai và nghiệm thu

Dùng snapshot v1 của Phase 5E–5F. Rust cung cấp đủ tick, tiến độ, trạng thái, số quân và ID chuyển để dựng hình trong Phaser. Đồng hồ và hình tĩnh khôi phục từ snapshot khi pause hoặc reconnect. Khi bật giảm chuyển động, vẫn thấy hướng đi, vết nứt và chỉ số thưởng.

Nghiệm thu bằng kịch bản mock chọn cùng hướng đổi cánh và tạo hai kết quả. Ca đầu bố trí phòng thủ ở Cầu Đá, xác nhận thanh ép reset và cổng còn nguyên. Ca sau xác nhận lính chuyển tới vùng cổng và giữ được ưu thế để mở đủ 100 tick thưởng. Kiểm tra diện tích chiến trường, lệnh, thẻ cổng và bố cục ở OBS 390×844 và 1080×1920. Nguồn chạy là mock offline.
