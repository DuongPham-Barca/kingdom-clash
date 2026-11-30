# KINGDOM CLASH — Phase 5C: Loạt thắng 2/3 và tổng kết

**Ngày lập** 30/11/2026

**Trạng thái** Đặc tả luật và nghiệm thu offline

Phase 5C nối các trận hiện có thành một loạt thắng hai trận, sau đó tổng kết tỷ số, pha lật kèo và người đóng góp nổi bật. Dùng sự kiện mock trong WSL để triển khai và nghiệm thu. Phase 4B vẫn tạm hoãn.

## 1. Luật loạt trận

| Tình huống | Kết quả |
| --- | --- |
| Bắt đầu loạt | Hỏa Quốc và Thủy Quốc bắt đầu 0–0. HUD hiển thị `Trận 1/3` và tỷ số theo phe. |
| Một phe thắng trận | Phe đó nhận một điểm. Nếu chưa phe nào có hai điểm, trận tiếp theo bắt đầu sau 6 giây. |
| Tỷ số 2–0 | Chốt loạt ngay sau trận 2. |
| Tỷ số 1–1 | Mở trận 3 quyết định. Kết quả chốt loạt ở 2–1 hoặc 1–2. |
| Trận hòa | Giữ tỷ số và số thứ tự trận. Sau 6 giây, đánh lại lượt đó bằng một trận mới. Lượt đánh lại có ID riêng. |
| Hết loạt | Hiện tổng kết trong 12 giây rồi mở loạt mới ở 0–0. Nếu operator pause, đồng hồ chờ cũng dừng. |

- Một loạt có tối đa ba **trận phân thắng bại**. Trận hòa đánh lại cùng lượt nên tổng số lần giao chiến có thể lớn hơn ba. Ví dụ `Hỏa thắng → hòa → Thủy thắng → Hỏa thắng` kết thúc 2–1. Lần hòa và lần Thủy thắng đều thuộc lượt 2.
- Quy tắc thắng từng trận dùng HP căn cứ như hiện tại. Khi mở trận mới, đặt lại HP, quân, cờ Trung Lộ, lượt bỏ phiếu và giới hạn quà theo trận. Người xem giữ phe đến hết loạt, người mới vẫn chọn được phe giữa loạt. Sang loạt mới, mọi người chọn phe lại.
- Trong thời gian tổng kết, sự kiện cho trận đã kết thúc trả `match_finished`, dùng quy tắc chống trùng hiện có. Thời gian chờ và kết quả được xác định ở Rust.

## 2. Xác định pha lật kèo

1. Theo dõi HP hai căn cứ sau từng tick và sau mỗi sự kiện đã ghi thành công làm đổi HP. Trong cùng một tick, dùng thứ tự áp dụng của Rust. Các bước live mock và phát lại cùng dùng một cách lấy mẫu.
2. Chỉ xét phe thắng của một trận đã phân thắng bại. Pha đủ điều kiện nếu phe đó từng thua ít nhất **20% HP căn cứ tối đa** về chênh lệch, tương đương **200 HP** với cấu hình hiện tại, rồi vượt lên về HP trước hoặc ở mốc kết thúc trận.
3. Lưu hai mốc gồm HP hai phe và thời gian đã chơi. Mốc đầu là lần thua sâu nhất, lấy mốc sớm nhất nếu cùng mức. Mốc sau là lần đầu vượt lên sau mốc đó. Ví dụ **Hỏa Quốc từ 420–650 lên 310–290**, sau đó thắng trận.
4. Màn cuối loạt chọn pha có mức thua sâu nhất trong các trận của loạt, kể cả khi thuộc phe không thắng cả loạt. Nếu bằng nhau, ưu tiên trận sớm hơn rồi đến mốc sớm hơn. Tổng kết hiển thị dữ liệu HP và thời điểm, chỉ ghi tên quà ở mục đóng góp nếu sự kiện thực sự có tác động.

Trận hòa không tạo pha lật kèo. Khi loạt thiếu pha đạt ngưỡng, màn tổng kết dùng một mốc chắc chắn như trận quyết định hoặc lần chốt 2–0.

## 3. Người đóng góp nổi bật

| Danh hiệu | Cách tính |
| --- | --- |
| **Điều quân nổi bật** | Mỗi lượt bỏ phiếu chỉ tính lựa chọn cuối cùng của người xem. Cộng 1 điểm nếu lựa chọn đó là tuyến thắng của phe và đợt viện binh thực sự có quân xuất phát. |
| **Hỗ trợ nổi bật** | Cộng 1 điểm cho sự kiện quà mock tạo tác động trực tiếp như sinh quân, hồi HP căn cứ thực tế hoặc giảm HP quân địch. Tối đa 3 điểm mỗi người mỗi trận. |

- Điểm dùng số hành động hợp lệ và có tác động. Phiếu trùng, phiếu đã bị thay thế, lượt hủy, quà bị từ chối hoặc quà hợp lệ nhưng tác động bằng 0 đều được 0 điểm. Quà ×5 hay quà coin cao vẫn chỉ tính theo một sự kiện. Đòn tự đánh của lính khổng lồ không cộng thêm điểm.
- Xếp theo điểm của từng danh hiệu. Nếu hòa, ưu tiên thứ tự chọn phe sớm hơn trong loạt, lấy từ nhật ký đã ghi. Một người có thể nhận cả hai danh hiệu. Màn tổng kết gộp hai huy hiệu vào cùng một thẻ nếu người đứng đầu trùng nhau.
- Tổng kết từng trận dùng điểm của chính trận đó. Tổng kết loạt chỉ cộng điểm từ các trận phân thắng bại để trận hòa đánh lại nhiều lần không làm lệch xếp hạng. Danh hiệu không có điểm thì ẩn.
- Trong mock, dùng biệt danh công khai do server cấp theo thứ tự tham gia, ví dụ `Người xem 01`, giữ ổn định trong loạt và sau restart. Snapshot công khai chứa biệt danh, phe và điểm. ID người xem nội bộ dùng cho chống trùng, chọn phe và tính điểm.

## 4. Màn tổng kết

- **Đang đánh:** hiển thị số trận trong loạt và tỷ số 0–0/1–0/1–1. Khi đánh lại vì hòa, thêm nhãn `Đánh lại` bên cạnh số trận.
- **Vừa xong một trận:** hiện đội thắng hoặc hòa, tỷ số mới và đồng hồ đến trận kế tiếp. Có thể kèm một dòng diễn biến HP nếu trận đó có pha lật kèo.
- **Xong loạt:** hiện đội thắng, tỷ số 2–0 hoặc 2–1 theo hướng hai phe, kết quả từng lượt, thẻ lật kèo và tối đa hai danh hiệu. Khi có trận hòa, màn hình báo có lượt đánh lại. Hiển thị bản tóm tắt trên khung `?obs=1` và trên màn mock.
- Màn dọc ưu tiên đọc tỷ số, phe thắng và pha lật kèo ở 390×844 và 1080×1920. Khi reconnect, lấy lại đúng bản tổng kết và thời gian chờ từ server.

## 5. Triển khai

1. **Luật v4 và vòng đời loạt.** Thêm trạng thái loạt, điểm hai phe, lượt thi đấu, lần đánh lại và kết quả. Vòng v1–v3 đang dở tiếp tục theo luật đã lưu. Loạt đầu tiên dùng v4 chỉ mở sau khi vòng cũ đóng. Giữ `matches.round_no` tăng toàn cục để snapshot và lịch sử hiện tại tiếp tục nhận diện trận.
2. **Tổng hợp trong Rust.** Tích lũy mốc HP và điểm đóng góp từ kết quả áp dụng lệnh, chốt phiếu và kết quả trận. Dùng cùng đường xử lý khi replay. Phân biệt sự kiện quà được nhận với hiệu lực thật trong engine để tính điểm đúng. Không dựa vào hoạt ảnh hay số coin.
3. **PostgreSQL.** Bổ sung bản ghi loạt, liên kết trận với loạt, khóa duy nhất theo loạt/lượt/lần đánh lại và kết quả đã chốt theo ID trận. Trong một giao dịch, chốt trận, lưu tổng kết và cộng điểm loạt đúng một lần. Khi chuyển lượt, tạo đúng một trận tiếp theo. Khởi động lại phải ưu tiên loạt đang dở hoặc tổng kết còn thời gian chờ trước khi tạo loạt mới. Lưu mốc kết thúc chờ và thời gian còn lại khi pause để tránh cộng lại điểm hoặc kéo dài thời gian chờ sau restart.
4. **Hợp đồng và giao diện.** Bổ sung trường tùy chọn về loạt và tổng kết vào `match.snapshot.v1` và HTTP hiện có. Phaser hiển thị tỷ số, danh hiệu và đồng hồ từ Rust. Nguồn mock tiếp tục gửi các loại sự kiện đang có.
5. **Tài liệu và review.** Sau khi code, cập nhật luật chơi, hợp đồng sự kiện, hướng dẫn chạy test và ghi review theo `AGENTS.md`.

Đối chiếu [luật hiện tại](GAME_RULES.md), [hợp đồng sự kiện](EVENT_CONTRACT.md) và [schema hiện tại](DATABASE.md) khi triển khai.

## 6. Nghiệm thu mock offline

Chạy trong WSL với database PostgreSQL test riêng và một cổng tạm. Dùng kịch bản tick có kiểm soát để tạo kết quả 2–0, 2–1, hòa và lật kèo. Kiểm tra API, Socket.IO và giao diện `?obs=1`. Sau đó chạy test hồi quy Phase 4A, 5A, 5B.

| Kịch bản | Kết quả cần thấy |
| --- | --- |
| Đỏ thắng hai trận liên tiếp | Chốt 2–0, không mở trận thứ ba. Sau tổng kết mở loạt mới 0–0. |
| Hai phe hòa 1–1 rồi Xanh thắng lượt quyết định | Chốt 1–2 đúng phe. Bản tổng kết có kết quả ba trận. |
| Hòa ở lượt 2, kể cả hòa nhiều lần | Điểm giữ nguyên. Lượt 2 được đánh lại với ID mới. Điểm cá nhân của các trận hòa chỉ có trong tổng kết trận. |
| Thắng sau khi thua 199 HP, đúng 200 HP hoặc không bao giờ vượt lên | Chỉ trường hợp đạt ngưỡng và thực sự vượt lên ở trận thắng tạo pha lật kèo. Chọn đúng mức thua sâu nhất và đúng hai mốc HP. |
| Đổi phiếu, đợt viện binh đầy quân, quà hồi lúc đầy HP, quà trùng, quà có tác động thật | Tính đúng điểm của lựa chọn cuối, giới hạn 3 điểm hỗ trợ và danh hiệu theo luật. Không công khai ID người xem nội bộ. |
| Thử đổi phe trong cùng loạt, chọn phe sau khi sang loạt mới | Phe giữ đúng qua các trận, kể cả lượt đánh lại. Loạt mới cho chọn lại. |
| Restart giữa trận và trong thời gian tổng kết, gửi lại sự kiện hoặc kết nối lại | Điểm và mốc HP giống lượt chạy liên tục, tổng kết không mất, không cộng điểm lần hai hoặc tạo hai trận kế tiếp. Bao gồm pause trong lúc chờ và lỗi trước/sau giao dịch chốt. |
| Mở màn dọc ở hai kích thước đã chọn | Tỷ số và thẻ lật kèo đọc được. Người xem phân biệt được màn kết thúc trận với màn chốt cả loạt. |

Mốc hoàn tất là chạy được trọn loạt mock từ 0–0 đến có đội thắng, xem được tổng kết trên màn dọc và phát lại đúng kết quả sau restart.
