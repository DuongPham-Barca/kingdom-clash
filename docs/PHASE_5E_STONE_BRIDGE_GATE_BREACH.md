# KINGDOM CLASH — Phase 5E: Phá cổng Cầu Đá

**Ngày lập** 30/11/2026

**Trạng thái** Đặc tả luật và nghiệm thu mock offline

Trong phút cuối, mỗi phe có thể dùng quân ở Cầu Đá để ép cổng đối phương. Giữ được thế áp đảo 4 giây sẽ phá cổng và mở 10 giây tăng sát thương lên căn cứ qua tuyến này. Người xem có thể bỏ phiếu `cầu` để tiếp viện cho đợt công hoặc giúp giữ cổng nhà.

## 1. Mốc và thông số

| Thuộc tính | Giá trị mặc định |
| --- | --- |
| Tuyến | Cầu Đá (`top`) |
| Cổng Hỏa Quốc | Vùng `0 ≤ x ≤ 120`, Thủy Quốc là bên công |
| Cổng Thủy Quốc | Vùng `880 ≤ x ≤ 1000`, Hỏa Quốc là bên công |
| Bắt đầu xét ép cổng | Tick đầu của phút cuối, gồm chính tick đó |
| Điều kiện ép | Có ít nhất 3 quân công và quân công nhiều hơn quân thủ trong vùng |
| Thời gian giữ liên tục | 40 tick (4 giây) |
| Cảnh báo sắp vỡ | Từ 30 tick ép liên tục đến trước khi vỡ (1 giây cuối nếu giữ được thế áp đảo) |
| Thưởng phá cổng | +25% sát thương đòn thường lên căn cứ tương ứng qua Cầu Đá, trong 100 tick (10 giây) |
| Số lần phá | Một lần cho mỗi cổng trong mỗi trận |

Một tick dài 100 ms. Tick bắt đầu xét là `max(1, max_ticks − 600)`. Trận chuẩn 1.800 tick bắt đầu xét tại tick 1200, khi đồng hồ còn 1:00. Trận mock dài tối đa 60 giây bắt đầu xét từ tick 1.

## 2. Ép cổng, thủ cổng và phá cổng

1. Rust xét hai cổng độc lập, mỗi cổng chỉ đếm quân còn sống trên Cầu Đá trong vùng tương ứng. Mỗi đơn vị tính một quân, kể cả tướng và lính khổng lồ. Tọa độ đúng mép vùng được tính.
2. Lấy mẫu sau di chuyển, sát thương, đẩy lùi và loại quân đã chết. Bỏ qua việc ép cổng ở tick đã chốt kết quả trận. Lấy mẫu trước khi cấp quân từ mục tiêu hoặc phiếu chốt cùng tick.
3. Nếu đủ điều kiện, cộng một tick tiến độ cho bên công. Thiếu quân công, quân thủ bắt kịp hoặc vượt quân công đều đưa tiến độ cổng về 0 ngay. Khi bên công giành lại ưu thế, bắt đầu lại từ tick đầu. Ví dụ, 3 công và 2 thủ tích tiến độ. Khi quân thủ tăng lên 3, tiến độ về 0.
4. Cổng vỡ đúng ở tick tiến độ đạt 40. Ghi tick vỡ để tính thưởng. Hành động phá cổng không trừ HP ngay và quân vẫn cần vào tầm đánh căn cứ theo luật hiện có. Khi thưởng hết, cổng vẫn hiện đã vỡ đến cuối trận. Cổng bên kia vẫn được xét theo trạng thái riêng.
5. `cầu` và `cau` dùng đúng lịch bỏ phiếu, cách kiểm phiếu và trần quân của Phase 5A. Viện binh xuất phát từ phía nhà để tham gia giao chiến. Khi đang có lượt phiếu, nhắc gõ `cầu` ở cả phía công lẫn phía thủ.

## 3. Cửa sổ thưởng sát thương

- Cổng vỡ tại tick `b` thì thưởng có hiệu lực từ `b + 1` đến hết `b + 100`. Đòn tại tick `b` dùng sát thương gốc. Từ `b + 101`, các đòn trở về sát thương gốc. Kết thúc trận đóng cửa sổ thưởng.
- Chỉ áp dụng cho đòn thường do quân của phe phá cổng, đang ở Cầu Đá, đánh vào đúng căn cứ sau cổng đó. Ví dụ, sau khi Hỏa Quốc phá cổng Thủy Quốc, đòn đánh căn cứ Thủy Quốc từ Trung Lộ vẫn tính sát thương gốc. Đòn vào quân và kỹ năng đặc biệt giữ nguyên cách tính.
- Mỗi đòn tính `sát_thương_gốc + floor(sát_thương_gốc / 4)` trước khi cộng các đòn cùng tick. Ví dụ, đòn 12 thành 15, đòn 10 thành 12. HP căn cứ có sàn 0. Cửa sổ thưởng đã mở tiếp tục chạy khi quân công rời vùng hoặc bị hạ. Ép lại cổng đã vỡ không gia hạn thưởng.
- Pause giữ nguyên tick, tiến độ ép và thời gian thưởng. Mỗi trận mới đặt lại hai cổng, kể cả khi đánh lại vì hòa. Kết quả thắng trận và tỷ số loạt lấy theo luật hiện có. Sát thương tăng thêm đi vào lịch sử HP như các đòn căn cứ khác để Phase 5C có thể ghi nhận pha lật kèo theo điều kiện hiện tại.

## 4. Hiển thị trên màn game và OBS

- Đến phút cuối, làm nổi vị trí hai cổng trên Cầu Đá. Khi có áp lực, hiện tên phe bị ép và thanh tiến độ 4 giây. Từ 30 tick liên tục, hiện **Cổng sắp vỡ**. Xóa cảnh báo và đưa thanh về 0 ngay khi bên thủ phá được thế áp đảo.
- Khi vỡ cổng, phát hiệu ứng ngắn tại đúng phía và hiện thông báo theo phe, ví dụ **Cổng Thủy Quốc đã vỡ · Hỏa Quốc +25% sát thương căn cứ**. Hiện đồng hồ thưởng trên tuyến. Khi hết thưởng, giữ hình cổng vỡ và ẩn đồng hồ.
- Tính tiến độ và thời gian còn lại từ snapshot Rust. Sau reconnect, dựng được cổng, cảnh báo và thời gian còn lại theo tick hiện tại. Chỉ phát hiệu ứng vỡ trong chuyển tiếp của cùng trận mà trình duyệt đang theo dõi, tránh phát lại hiệu ứng cũ sau reconnect.
- Kiểm tra màn `?obs=1` ở 390×844 và 1080×1920. Tên phe, cảnh báo và đồng hồ thưởng đọc được mà vẫn thấy quân, HP, đồng hồ trận và HUD điều quân.

## 5. Triển khai sau khi duyệt plan

1. Thêm cấu hình Phase 5E và trạng thái hai cổng trong `crates/game-core`. Ở bước combat, dùng trạng thái cổng có từ tick trước để điều chỉnh từng đòn trúng căn cứ theo tuyến. Xét tiến độ ép sau khi kiểm tra kết thúc trận và trước khi cấp thưởng mục tiêu của tick đó.
2. Dùng `Rules.version = 6` cho loạt mới. Lưu cấu hình vào `rules_json` và dùng lại đường mô phỏng khi phát lại từ PostgreSQL. Loạt đang chơi giữ nguyên luật đã lưu. Kiểm tra mọi nơi kiểm tra version, gồm lựa chọn hiệu ứng quà và thể thức loạt, để v6 kế thừa đủ luật 5A–5D. Dùng các bảng hiện có.
3. Bổ sung dữ liệu cổng tùy chọn vào `match.snapshot.v1` và `GET /api/matches/current`, gồm phe sở hữu, số quân công và thủ, trạng thái, tiến độ ép, tick vỡ và mốc hết thưởng. Màn game lấy trạng thái này để dựng đúng kết quả khi vào giữa trận. Tái sử dụng đường nhận bình luận, quà mock và bỏ phiếu.
4. Cập nhật luật, hợp đồng sự kiện và ghi review sau khi triển khai theo `AGENTS.md`. Ghi lại luồng từ bình luận đến điều quân, cách tính sát thương và kết quả mock đã chạy.

Đối chiếu [luật trận và danh mục quà mock](GAME_RULES.md), [điều quân](PHASE_5A_REINFORCEMENT_VOTE.md), [tổng kết trận](PHASE_5C_BEST_OF_THREE_RECAP.md), [xe tiếp tế](PHASE_5D_SUPPLY_CART_ESCORT.md) và [hợp đồng sự kiện](EVENT_CONTRACT.md).

## 6. Kịch bản nghiệm thu mock offline

Dùng Rust test cho ranh giới tick, tọa độ và số sát thương. Dùng môi trường dev với PostgreSQL test riêng, `POST /api/dev/events` và Socket.IO để kiểm tra luồng đầu cuối. Dàn thế trận có thể lặp lại bằng dữ liệu kiểm thử, chừa đủ thời gian di chuyển từ điểm xuất quân. Mọi bình luận và quà trong kịch bản được mô phỏng offline.

### Luồng chính để xem trên màn game

1. Dựng trận mock v6 mà Thủy Quốc đang kém 120 HP gần phút cuối. Gửi bình luận `xanh` và `đỏ` bằng danh tính mock, bỏ phiếu `cầu` trong lượt đang mở và kiểm tra viện binh xuất phát đúng tuyến. Gửi quà mock **Finger Heart** (ID `5487`) để gọi cung thủ Cầu Đá theo danh mục hiện có.
2. Cho Thủy Quốc có 3 quân công trước cổng Hỏa Quốc. Sau khi thanh bắt đầu chạy, để Hỏa Quốc đưa quân thủ lên ngang số, xác nhận thanh về 0. Để Thủy Quốc giành lại ưu thế và giữ 40 tick mới. Kiểm tra nhãn **Cổng sắp vỡ**, rồi hiệu ứng vỡ đúng phía Hỏa Quốc.
3. Đọc HP căn cứ từ snapshot. Đối chiếu sát thương đòn Cầu Đá trước, trong và sau cửa sổ thưởng. Đồng thời cho Trung Lộ hoặc Bến Sông có đòn đánh căn cứ để kiểm tra các tuyến đó vẫn dùng sát thương gốc. Sau 10 giây, kiểm tra cổng vẫn hiện đã vỡ và không thể ép lại.

### Các trường hợp biên

| Kịch bản | Kết quả cần thấy |
| --- | --- |
| Đủ quân trước và đúng tick mở, đủ 39 và 40 tick, bị chặn ở tick lẽ ra phá cổng | Chỉ tích từ tick mở. Tick 39 chưa vỡ. Tick 40 đủ điều kiện mới phá. Nếu điều kiện mất ở tick đó, tiến độ về 0. |
| Vùng hai cổng, quân đúng mép và ngoài mép, quân khác tuyến, quân vừa chết hoặc bị đẩy ra | Đếm theo vị trí và quân sống sau combat. Mỗi phe chỉ ép cổng đối phương bằng quân Cầu Đá. |
| Cổng bên nào cũng có thể vỡ, bao gồm trường hợp vỡ đồng thời trong Rust test | Hai cổng độc lập. Thưởng gắn đúng căn cứ bị đánh và chỉ xuất hiện một lần cho mỗi cổng. |
| Có đòn tại `b`, `b + 1`, `b + 100`, `b + 101`, có nhiều đòn cùng tick | Chỉ tăng trong các tick đã chốt và làm tròn xuống theo từng đòn, đúng tổng HP thực mất. |
| Căn cứ hết HP hoặc trận hết giờ đúng lúc tiến độ sẽ đạt 40 | Chốt kết quả trận trước. Cổng không ghi thêm lượt phá ở tick kết thúc. |
| Pause giữa lúc ép và trong cửa sổ thưởng, restart server và reconnect trình duyệt | Từ cùng lịch sử lệnh đến cùng tick, tiến độ, tick vỡ, thời hạn và HP khớp với trận chạy liên tục. Màn OBS dựng đúng trạng thái hiện tại. |
| Trận ngắn, trận hòa đánh lại, loạt v5 còn dở và loạt v6 mới | Trận ngắn xét từ tick 1. Trận mới có hai cổng nguyên vẹn. Loạt v5 chơi và phát lại theo luật cũ. |
| Chạy lại mock Phase 4A và 5A–5D | Chọn phe, quà gọi lính, điều quân, cờ Trung Lộ, lính khổng lồ, loạt thắng 2/3 và xe tiếp tế vẫn đúng luật. |

Phase 5E đạt nghiệm thu khi luồng chính quan sát được trên màn mock và các assert xác nhận đúng thời điểm phá cổng, mức sát thương và lúc hết thưởng.
