# KINGDOM CLASH — Kế hoạch triển khai

**Ngày lập:** 29/11/2026  
**Trạng thái:** Kế hoạch trước khi viết mã  
**Đích triển khai:** Game chiến đấu hai phe tự vận hành, hiển thị dọc trên TikTok LIVE qua OBS; bình luận và quà tặng tác động vào trận.

## 1. Mục tiêu và giới hạn

### Mục tiêu bản đầu

- Có một trận chiến 2D thực sự chạy được: hai căn cứ, ba tuyến, ba loại quân, hai tướng, tự di chuyển, tự đánh, tự phân thắng thua và tự mở trận mới.
- Người xem chọn phe qua bình luận; quà tặng đã được ánh xạ sẽ kích hoạt hành động có thể thấy ngay trên màn hình.
- Người phát dùng OBS Browser Source ở tỷ lệ 9:16 và có dashboard để theo dõi, tạm dừng, khôi phục, cấu hình và xem nhật ký sự kiện.
- Có chế độ mô phỏng sự kiện để phát triển và kiểm thử khi chưa kết nối TikTok LIVE.

### Chưa đưa vào bản đầu

- Nhiều phòng LIVE và nhiều trận chạy đồng thời.
- Tài khoản người chơi độc lập, vật phẩm tích lũy qua nhiều phiên hoặc giao dịch ngoài TikTok.
- Thưởng tiền, hiện vật hay quyền lợi có giá trị dựa trên kết quả trận.
- Đồ họa, âm thanh và nội dung thương mại hoàn chỉnh trước khi luật chơi được thử với người xem thật.

## 2. Các điều kiện cần xác minh trước khi cam kết sản phẩm thương mại

| Điều kiện | Cách kiểm chứng | Tiêu chí qua cổng |
| --- | --- | --- |
| Quyền sử dụng TikTok LIVE, LIVE Gifts và phát từ máy tính | Kiểm tra trên tài khoản phát dự kiến, trong khu vực mục tiêu | Tài khoản có thể phát và bật quà; đường phát qua OBS hoạt động |
| Quyền nhận sự kiện LIVE | Đăng ký/liên hệ chương trình TikTok Gaming LIVE Interactive Games; yêu cầu tài liệu kỹ thuật và điều khoản sử dụng | Xác định được phương thức nhận bình luận, quà, danh tính, mã sự kiện và điều kiện dùng thương mại |
| Chất lượng sự kiện | Chạy phiên LIVE thử, đối chiếu sự kiện nhận với sự kiện xuất hiện trên LIVE | Có số đo về độ trễ, sự kiện thiếu/trùng, mất kết nối và kết nối lại; chốt ngưỡng chấp nhận trước khi tích hợp chính thức |
| Phù hợp chương trình TikTok Gaming | Trình bày cơ chế game tự vận hành và vai trò người phát cho TikTok | Có phản hồi về khả năng tham gia chương trình hoặc một con đường tích hợp được chấp thuận |
| Chính sách nội dung và quà | Kiểm tra quy định áp dụng cho khu vực, loại tài khoản và kiểu LIVE | Luật game công khai, không gắn quà với đặt cược hay phần thưởng có giá trị |

**Quyết định quan trọng:** Trang đăng ký đối tác TikTok Gaming có mô tả game LIVE tương tác bằng quà, nhưng chưa công bố hợp đồng API trên trang công khai. Danh sách webhook công khai cũng chưa có sự kiện bình luận/quà LIVE. Thư viện kết nối không chính thức chỉ được đánh giá như một phương án thử nghiệm kỹ thuật sau khi xem xét điều khoản và giấy phép; không được mặc định là nền tảng ổn định cho sản phẩm thương mại.

## 3. Quyết định công nghệ

| Thành phần | Công nghệ dự kiến | Lý do |
| --- | --- | --- |
| Game engine và luật trận | Rust workspace, crate thuần Rust | Xử lý trận có thể kiểm thử, phát lại và đo hiệu năng độc lập với giao diện |
| Backend HTTP và vòng đời trận | Rust, Tokio + Axum | Phục vụ API, điều phối trận và kết nối các thành phần |
| Realtime đến game/dashboard | Socket.IO qua `socketioxide` và client TypeScript | Giữ giao thức realtime đã yêu cầu; xác minh tương thích bằng thử nghiệm sớm |
| Game render trong OBS | Phaser 3 + TypeScript | Phaser chạy trong trình duyệt; OBS Browser Source nhận trang web |
| Dashboard | Next.js + TypeScript | Điều khiển và quan sát trận |
| Lưu trữ | PostgreSQL; xem xét SQLx khi bắt đầu triển khai | Lưu cấu hình, phiên trận, thống kê và nhật ký cần giữ lại |
| Hàng đợi | Kênh xử lý tuần tự trong Rust cho một trận; Redis Streams khi cần tách tiến trình/mở rộng | BullMQ phụ thuộc hệ sinh thái Node.js nên không phù hợp backend Rust; tránh đưa Redis vào MVP nếu chưa có nhu cầu đo được |
| Đóng gói | Docker Compose khi các thành phần đã chạy độc lập | Tái lập môi trường phát triển và triển khai |

**Lưu ý:** “Viết bằng Rust” áp dụng cho engine, backend, xử lý quà và adapter sự kiện. Phaser và Next.js vẫn cần TypeScript. Chọn phiên bản thư viện ổn định và kiểm tra tương thích tại thời điểm viết mã; chưa khóa phiên bản trong tài liệu kế hoạch.

### Sơ đồ luồng dữ liệu

```text
TikTok LIVE / bộ phát sự kiện mô phỏng
  → adapter sự kiện
  → chuẩn hóa + chống trùng + xác thực
  → lệnh tham gia phe / gift engine
  → game engine Rust (trạng thái trận có thẩm quyền)
  → Socket.IO → Phaser trong OBS + dashboard
  → PostgreSQL (cấu hình, sự kiện, kết quả, nhật ký)
```

Game engine không phụ thuộc định dạng sự kiện TikTok. Mọi nguồn đầu vào chuyển thành cùng một cấu trúc lệnh nội bộ. Giao diện chỉ hiển thị trạng thái từ server, không tự quyết định sát thương hoặc thắng thua.

## 4. Đặc tả cần chốt trước khi viết gameplay

1. **Trận đấu:** thời lượng, thời gian nghỉ giữa trận, vị trí ba tuyến, máu căn cứ, điều kiện thắng khi hết giờ và luật vòng phụ.
2. **Tham gia phe:** cú pháp bình luận, thời điểm được đổi phe, giới hạn một người một phe, hành vi khi chưa chọn phe.
3. **Quân và tướng:** bảng HP, sát thương, tốc độ, tầm đánh, nhịp đánh, ưu tiên mục tiêu, hồi chiêu, phạm vi kỹ năng. Tất cả là dữ liệu cấu hình có phiên bản.
4. **Quà tặng:** ánh xạ theo ID quà thay vì tên hiển thị; số lượng/combo, mục tiêu tác động, thời gian hiệu lực, cộng dồn, giới hạn mỗi người và giới hạn toàn trận.
5. **Cân bằng:** người không gửi quà vẫn có hành động hữu ích; đặt trần sức mạnh để một đợt quà lớn không làm hỏng trận hoặc quá tải đồ họa.
6. **Hiển thị:** bố cục 9:16, vùng an toàn tránh giao diện TikTok, chữ đủ lớn trên điện thoại, phân biệt hai phe bằng màu và hình dạng, thông báo rõ hành động vừa xảy ra.
7. **Sự cố:** cách xử lý sự kiện đến muộn, trùng, sai mã quà, mất TikTok, mất OBS, server khởi động lại và sự kiện đến đúng ranh giới hai trận.

Mỗi quyết định trên được ghi trong `docs/game-rules.md` trước khi triển khai phần tương ứng.

## 5. Các giai đoạn thực hiện

### Giai đoạn 0 — Chuẩn bị môi trường và kiểm chứng tích hợp

**Việc làm:** cài Rust toolchain trong WSL; kiểm tra `rustc`, `cargo`, Node.js và Docker; lập Git repo; xác minh tài khoản LIVE/OBS; gửi đăng ký TikTok Gaming; xây bộ phát sự kiện mô phỏng và thử nguồn sự kiện thật nếu có quyền.

**Đầu ra:** biên bản khả thi tích hợp, kết quả đo LIVE thử, danh sách quyền/phụ thuộc, quyết định nguồn sự kiện.

**Chỉ qua giai đoạn khi:** toolchain chạy được và game có một nguồn lệnh đầu vào có thể kiểm thử. Việc chưa được TikTok cấp quyền không chặn phát triển engine bằng sự kiện mô phỏng, nhưng chặn tuyên bố sẵn sàng thương mại.

### Giai đoạn 1 — Luật trận và game engine Rust

**Việc làm:** tạo Rust workspace; mô hình hóa phe, tuyến, căn cứ, quân, tướng, lệnh và trạng thái trận; chạy nhịp mô phỏng cố định; tự tìm mục tiêu/di chuyển/đánh/chết; xử lý thắng thua và mở trận mới; tạo seed để tái hiện trận.

**Đầu ra:** engine chạy bằng CLI với dữ liệu mô phỏng, log trận và test cho luật cốt lõi.

**Nghiệm thu:** cùng seed và cùng chuỗi lệnh cho cùng kết quả; trận kết thúc và mở trận kế tiếp không cần thao tác; không có HP âm, quân sống sau khi chết hoặc tướng dùng kỹ năng trước khi hết hồi chiêu.

### Giai đoạn 2 — Backend, gift engine và nhật ký

**Việc làm:** API cấu hình/trạng thái; bộ chuyển sự kiện thành lệnh; chống trùng theo ID sự kiện; xử lý combo; lưu trận và đóng góp; phân quyền dashboard; health check và log có cấu trúc.

**Đầu ra:** server Rust nhận sự kiện mô phỏng qua API nội bộ và phát trạng thái realtime.

**Nghiệm thu:** gửi lại cùng sự kiện không tạo tác động hai lần; sự kiện sai/đến muộn được ghi lý do bỏ qua; khởi động lại không làm mất kết quả trận đã chốt.

### Giai đoạn 3 — Hình ảnh game và dashboard

**Việc làm:** Phaser render chiến trường, nhân vật, animation và hiệu ứng; bố cục dọc; dashboard có điều khiển trận, cấu hình quà, nhật ký và trạng thái kết nối; tích hợp Socket.IO.

**Đầu ra:** OBS Browser Source hiển thị trận thật từ server.

**Nghiệm thu:** thử ở kích thước 1080×1920 và trên màn hình điện thoại; chuyển trận không cần tải lại nguồn OBS; lỗi kết nối được hiển thị và tự nối lại; tốc độ khung hình và bộ nhớ được đo trên máy phát mục tiêu.

### Giai đoạn 4 — Tích hợp TikTok LIVE và thử phiên thật

**Việc làm:** cài adapter theo phương thức được xác minh; ánh xạ ID quà thực tế; kiểm tra bình luận, quà lặp/combo, thứ tự sự kiện, ngắt kết nối; thử nhiều phiên LIVE với log đối chiếu.

**Đầu ra:** báo cáo độ tin cậy, độ trễ và các trường hợp lỗi thực tế.

**Nghiệm thu:** các ngưỡng về độ trễ, tỷ lệ nhận sự kiện và thời gian phục hồi được xác định từ phép đo, được người vận hành chấp nhận và được kiểm tra lại.

### Giai đoạn 5 — Hoàn thiện để vận hành

**Việc làm:** cân bằng game từ dữ liệu phiên thử; thay tài nguyên mẫu bằng tài nguyên có quyền sử dụng; tối ưu số quân/hiệu ứng; sao lưu, giám sát, cảnh báo, tài liệu vận hành và Docker Compose.

**Đầu ra:** bản phát hành có hướng dẫn cài đặt, vận hành, khôi phục và giới hạn đã biết.

**Nghiệm thu:** chạy thử liên tục qua nhiều trận; có thể khôi phục sau lỗi; dashboard cho thấy sức khỏe hệ thống và nguồn sự kiện; giấy phép tài nguyên và thư viện đã được kiểm tra.

## 6. Kiểm thử và đo lường

- **Rust:** `cargo fmt --check`, `cargo clippy`, unit test luật chơi, test phát lại trận và test tính bất biến của trạng thái.
- **Tích hợp:** test hợp đồng sự kiện giữa adapter, gift engine, server và client; test chống trùng, mất kết nối, sự kiện sai thứ tự.
- **Tải:** đo thời gian xử lý mỗi nhịp, số quân đồng thời, tốc độ sự kiện, bộ nhớ, độ trễ từ lúc server nhận sự kiện đến lúc client hiển thị.
- **LIVE/OBS:** thử chế độ phát kín hoặc chế độ luyện tập nếu tài khoản hỗ trợ; kiểm tra chữ, vị trí UI, âm thanh, FPS và khôi phục khi đổi cảnh.
- **Theo dõi sản phẩm:** thời gian xem, tỷ lệ người tham gia bằng bình luận, số người tham gia mỗi phe, độ dài trận và mức độ lệch thắng giữa hai phe. Không dùng số quà nhận được làm thước đo duy nhất cho chất lượng game.

## 7. Rủi ro và cách xử lý

| Rủi ro | Cách xử lý trong kế hoạch |
| --- | --- |
| Không có quyền API LIVE phù hợp | Giữ adapter tách biệt; tiếp tục thử gameplay bằng sự kiện mô phỏng; chưa phát hành như sản phẩm tích hợp chính thức |
| Nguồn không chính thức thay đổi hoặc ngừng chạy | Không đưa định dạng bên ngoài vào game engine; lưu log, phát hiện ngắt kết nối, có chế độ dừng tác động quà |
| Quà tặng khiến trận mất cân bằng | Giới hạn số quân, hiệu lực, hồi chiêu và sức mạnh; cân bằng dựa trên phiên thử |
| Hiệu ứng làm OBS giật | Đặt ngân sách quân và hiệu ứng; đo trên máy phát; giảm chi tiết theo tải |
| Tranh chấp giấy phép và quyền sử dụng | Ghi nguồn và giấy phép từng tài nguyên; kiểm tra giấy phép thư viện trước khi phát hành thương mại |
| Nội dung LIVE hoặc cơ chế quà không phù hợp chính sách | Tránh đặt cược/phần thưởng có giá trị; xác minh chính sách theo khu vực và phản hồi từ TikTok Gaming |

## 8. Việc đầu tiên sau khi duyệt kế hoạch

1. Cài và xác minh Rust toolchain trong WSL.
2. Viết `docs/game-rules.md` với các chỉ số và bảng quà ban đầu.
3. Tạo repo và Rust workspace; làm engine CLI chạy trận tự động bằng sự kiện mô phỏng.
4. Kiểm thử engine trước khi viết Phaser/dashboard.

## 9. Tài liệu tham khảo đã kiểm tra

- [TikTok Gaming — LIVE Interactive Games](https://cp-game.tiktok.com/interactive-game-registration)
- [TikTok for Developers — danh sách webhook](https://developers.tiktok.com/docs/en/webhooks-events)
- [TikTok for Developers — quy trình xét duyệt ứng dụng](https://developers.tiktok.com/docs/en/our-guidelines-developer-guidelines)
- [OBS — Browser Source](https://obsproject.com/kb/Browser-Source)
- [Socketioxide — Socket.IO server cho Rust](https://docs.rs/socketioxide/latest/socketioxide/)
- [TikTok-Live-Connector — thư viện không chính thức](https://github.com/zerodytrash/TikTok-Live-Connector)
