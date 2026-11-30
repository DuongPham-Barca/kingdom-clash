# KINGDOM CLASH — Phase 5B: Quà lớn triệu hồi lính khổng lồ

**Ngày lập** 30/11/2026

**Trạng thái** Đặc tả luật và nghiệm thu offline

Người xem chọn phe và gửi quà mẫu để triệu hồi một quân khổng lồ có vai trò riêng. Màn dọc cho thấy quà nào gọi quân, quân đi tuyến nào và đòn đặc biệt sắp đánh vào đâu. Toàn bộ Phase 5B dùng nguồn mock offline trong WSL. Phase 4B vẫn tạm hoãn.

## 1. Quà và luồng triệu hồi

Dùng hai ID từ [danh mục mock của repo](../config/mock-tiktok-gifts.json). Số coin là tham chiếu của danh mục và chỉ dùng để hiển thị. Luật chọn đơn vị dùng ID quà và phiên bản luật của trận.

| Quà mock | ID | Coin tham chiếu | Quân trong luật v3 | Tuyến |
| --- | --- | ---: | --- | --- |
| Galaxy | `11046` | 1.000 | Thiết Giáp Khổng Lồ (`giant_guard`) | Bến Sông (`bottom`) |
| Lion | `6369` | 29.999 | Tướng Khổng Lồ (`giant_warlord`) | Trung Lộ (`middle`) |

1. Người xem gõ `đỏ` hoặc `xanh` để vào phe. Trong bảng mock, chọn Galaxy hoặc Lion rồi gửi đúng **×1**.
2. Server kiểm tra phiên bản luật, pha trận, phe đã chọn, số lượng, ID trùng và chỗ trong đội hình. Nếu hợp lệ, ghi sự kiện và lệnh triệu hồi vào PostgreSQL trước khi áp dụng. Quân xuất phát phía căn cứ của phe gửi trên tuyến cố định.
3. Màn game hiện thông báo ngắn, ví dụ **Galaxy · Hỏa Quốc triệu hồi Thiết Giáp Khổng Lồ ở Bến Sông**. Panel mock nhận lý do cụ thể nếu chưa triệu hồi được.
4. Quân tự tiến, chọn mục tiêu và dùng đòn riêng theo luật Rust. Người xem vẫn bỏ phiếu điều quân bằng lệnh miễn phí của Phase 5A để hỗ trợ hoặc chuyển hướng đánh.

## 2. Luật giao chiến

Các chỉ số dưới đây là giá trị khởi điểm để thử mock. Một tick dài 100 ms. Lưu cấu hình trong luật v3 của từng vòng để lần phát lại dùng đúng giá trị.

| Chỉ số | Thiết Giáp · Galaxy | Tướng · Lion |
| --- | ---: | ---: |
| HP | 560 | 720 |
| Tốc độ logic mỗi tick | 3 | 4 |
| Sát thương / tầm đánh thường | 22 / 40 | 30 / 48 |
| Nhịp đánh thường | 14 tick | 12 tick |
| Tồn tại tối đa kể từ khi được triệu hồi | 400 tick | 400 tick |
| Chuẩn bị đòn riêng | 6 tick | 9 tick |
| Hồi đòn riêng sau khi tung | 55 tick | 70 tick |

- **Galaxy · Húc Phá Tuyến.** Bắt đầu lấy đà khi có quân địch ở trước mặt, cùng tuyến, trong 105 đơn vị logic. Hướng húc cố định về phía căn cứ địch và vùng báo đòn khóa theo vị trí lúc lấy đà. Đánh tối đa 2 mục tiêu gần nhất trong vùng, mỗi mục tiêu chịu 55 sát thương. Mục tiêu còn sống bị đẩy 30 đơn vị về phía căn cứ của mình, chặn tại biên sân. Màn game cho thấy vệt xung lực dọc tuyến và chuyển động húc.
- **Lion · Địa Chấn.** Bắt đầu giơ vũ khí khi có địch cùng tuyến trong bán kính 80. Tại lúc giơ vũ khí, khóa tâm đòn ở vị trí của tướng. Khi giáng đòn, tối đa 4 địch gần tâm nhất trong vùng chịu 70 sát thương mỗi quân. Màn game báo vùng đánh rồi phát hiệu ứng nện đất.
- Đòn riêng sẵn sàng từ lúc xuất quân. Xét điều kiện bắt đầu đòn riêng trước đòn thường. Nếu bắt đầu ở tick t thì tung ở t + số tick chuẩn bị, sau đó bắt đầu tính hồi chiêu. Trong lúc chuẩn bị, lính khổng lồ dừng di chuyển và đánh thường. Khi tung đòn, xét lại quân còn sống trong vùng bằng snapshot đầu tick. Nếu không còn mục tiêu, đòn vẫn kết thúc và vào hồi chiêu. Khi khoảng cách bằng nhau, ưu tiên ID quân nhỏ hơn.
- Lính đã bị hạ hoặc hết 400 tick trước tick tung đòn sẽ bị loại trước khi có thể ra đòn. Nếu bị hạ ngay trong tick tung đòn, sát thương trong tick đó vẫn xử lý đồng thời như giao chiến hiện tại. Áp dụng lực đẩy sau khi cộng sát thương, chỉ với mục tiêu còn sống.
- Kỹ năng chỉ tác động quân cùng tuyến. Khi áp sát căn cứ, lính khổng lồ gây sát thương bằng đòn thường theo luật chung. Pause dừng di chuyển, lấy đà, hồi chiêu và đồng hồ tồn tại theo tick trận.

## 3. Giới hạn và tương tác với Phase 5A

- Mỗi phe có tối đa **1 lính khổng lồ đang sống**, dùng chung cho Galaxy và Lion. Tối đa hai đơn vị khổng lồ trên sân. Mỗi đơn vị chiếm một chỗ trong trần 150 quân của phe.
- Quà lớn khi trận đang pause trả `giant_paused`. Khi phe đang có lính khổng lồ trả `giant_team_cap`. Khi đã đầy đội hình trả `unit_cap_reached`. `count` khác 1 trả `invalid_gift_count`. Giữ hành vi `team_required`, `match_finished` và `duplicate_event` của luồng hiện tại.
- Các quà lớn bị chặn được ghi lý do và kết thúc ở sự kiện đó. Bảng tác động chỉ công bố triệu hồi khi lệnh thực sự tạo quân. Người chơi có thể thử lượt mới bằng sự kiện mock mới sau khi có chỗ. Kết thúc vòng thì xóa toàn bộ lính và trạng thái đòn của vòng đó.
- Tướng ở Trung Lộ được tính là một quân khi đứng trong vùng cờ. Quà không cấp phiếu hay chiếm cờ trực tiếp. Cờ vẫn cần giữ vùng 30 tick liên tục và chỉ trao thưởng một lần. Đợt viện binh từ bình luận, mục tiêu và quà nhỏ vẫn dùng trần quân chung.
- Chỉ vòng mới dùng `Rules.version = 3` mới áp dụng hai ánh xạ khổng lồ. Vòng v1/v2 đang dở và nhật ký cũ giữ ánh xạ Galaxy gọi thiết giáp, Lion gọi tướng như hiện tại. Các alias `demo_tank` và `demo_hero` giữ riêng cho quân thường.

## 4. Triển khai

1. **Rust game-core.** Thêm hai loại quân, thông số v3 và trạng thái chuẩn bị/tung đòn. Dùng đường chọn mục tiêu, tính sát thương đồng thời và spawn hiện có. Giữ cấu hình điều quân của Phase 5A trong luật v3. Chỉ ghi lệnh triệu hồi, để engine tái tạo đòn đánh, hết hạn và tác động lên cờ khi replay.
2. **Quà mock, API và lưu trữ.** Mở rộng `config/mock-tiktok-gifts.json` bằng ánh xạ v3 tùy chọn cho hai ID, giữ hiệu ứng cũ cho vòng trước. Gift engine lập lệnh theo luật trận. Server kiểm tra chỗ và commit dưới cùng khóa trận để hai sự kiện đến sát nhau không vượt trần. Giữ hợp đồng đầu vào `POST /api/dev/events` và khóa chống trùng hiện có.
3. **Snapshot và sân đấu.** Rust gửi loại quân cùng trạng thái lấy đà khi đang thực hiện đòn. Tín hiệu tung đòn mang ID ổn định theo vòng, quân và số thứ tự đòn để renderer có thể hiện đúng một lần. Dùng cửa sổ tín hiệu ngắn có giới hạn để các đòn giữa hai snapshot vẫn thấy được. Sau reconnect, khôi phục quân và vùng báo đang còn hiệu lực. Hiệu ứng hình ảnh lấy theo snapshot và tín hiệu server.
4. **Phaser và bảng mock.** Thiết Giáp dùng bóng dáng vai rộng và khiên. Tướng dùng vũ khí lớn và động tác nện khác biệt. Mục tiêu kích cỡ hiển thị khoảng 2–2,4 lần bộ binh, có màu phe, viền HP và vùng báo đòn đọc được trên màn dọc. Dùng hiệu ứng ngắn nằm trên tuyến để không che HUD bỏ phiếu, cột cờ hoặc lính bên cạnh. Bảng mock ghi rõ Galaxy/Lion gửi ×1 trong vòng v3. Màn `?obs=1` chỉ hiện chiến trường và thông báo.
5. **Tài liệu và review.** Khi triển khai xong, cập nhật luật chơi, hợp đồng sự kiện và ghi review theo `AGENTS.md`, kèm kết quả test thực tế.

## 5. Nghiệm thu offline

Dùng kịch bản mock qua API dev với PostgreSQL thử riêng. Chọn phe trước khi gửi quà, đọc trạng thái qua HTTP và Socket.IO. Thử song song trên màn mock và `?obs=1`.

| Kịch bản | Kết quả cần thấy |
| --- | --- |
| Phe đỏ gửi Galaxy `11046` ×1, phe xanh gửi Lion `6369` ×1. | Mỗi phe có một lính khổng lồ đúng loại, đúng tuyến, đúng HP. Cả hai có thông báo đúng tên quà. |
| Cùng phe gửi hai quà lớn gần như đồng thời, gửi khi đầy quân, khi pause hoặc khi `count = 2`. | Không vượt trần. Sự kiện bị chặn có lý do đúng và không phát thông báo triệu hồi. |
| Tạo mục tiêu trong và ngoài vùng của cả hai đòn, kể cả quân ở tuyến khác và căn cứ. | Galaxy trúng tối đa hai địch trước mặt và đẩy đúng hướng. Lion trúng tối đa bốn địch trong vùng đã báo. Dùng đúng lượng sát thương và hồi chiêu. |
| Hạ lính trước tick tung đòn, để mục tiêu ra khỏi vùng, chờ hết thời gian tồn tại hoặc kết thúc trận. | Đòn hủy khi lính chết hoặc hết hạn trước lúc tung. Mục tiêu đã ra khỏi vùng tránh được đòn. Ô khổng lồ trống sau khi quân bị loại. |
| Restart trong lúc lấy đà, gửi lại event ID sau restart và nối lại giao diện. | Cùng tick cho cùng trạng thái quân và kết quả trúng đòn. Không sinh lại lính hoặc phát lại hoạt ảnh cũ. |
| Phát lại v1/v2, gửi Rose và chạy lại mô phỏng chọn phe, bỏ phiếu, tranh cờ Phase 5A. | Quà và luật cũ chạy đúng. Vòng v3 vẫn có đủ luồng điều quân và cờ. |
| Xem khi cả hai lính xuất hiện ở 390×844 và 1080×1920. | Phân biệt được loại quân, hai phe, hướng húc và vùng nện. Hiệu ứng không che chỉ báo điều quân hoặc tiến độ cờ. |

Mốc hoàn tất Phase 5B là cả hai quà mẫu tạo đúng đòn, người xem nhận ra sự khác biệt trên màn dọc và kịch bản chạy lặp lại cho cùng kết quả. Các chỉ số cân bằng được chỉnh sau khi xem vài trận mock, rồi ghi lại trong review.
