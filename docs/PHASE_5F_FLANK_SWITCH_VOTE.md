# KINGDOM CLASH — Phase 5F: Đổi cánh

**Ngày lập** 30/11/2026

**Trạng thái** Đặc tả luật và nghiệm thu mock offline

Mỗi trận có một lượt Đổi cánh cho cả hai phe. Người xem dùng bình luận để chọn Cầu Đá hoặc Bến Sông. Mỗi phe tự kiểm phiếu và có thể chuyển tối đa ba lính thường đang chiến đấu ở giữa Trung Lộ. Phe nào chuyển quân sẽ giảm quân số ở Trung Lộ ngay khi tăng quân số ở tuyến đích.

## 1. Lịch và lệnh bình luận

| Mốc | Đồng hồ còn lại | Tick trận chuẩn 1.800 tick |
| --- | --- | --- |
| Mở phiếu | 1:10 | 1100 |
| Chốt phiếu và báo hướng chuyển | 0:55 | 1250 |
| Chuyển quân | 0:53 | 1270 |

Một tick dài 100 ms. Các mốc tính từ `max_ticks` trừ lần lượt 700, 550 và 530 tick. Trận mock có `max_ticks ≤ 700` bỏ qua lượt vì thiếu thời gian cho lịch đầy đủ. Trận tiêu chuẩn nhận phiếu từ tick 1100 đến hết tick 1249.

| Lệnh | Tuyến đích |
| --- | --- |
| `đổi cầu` hoặc `doi cau` | Cầu Đá (`top`) |
| `đổi sông` hoặc `doi song` | Bến Sông (`bottom`) |

- Người xem chọn phe trước bằng `đỏ` hoặc `xanh`. Mỗi người có một phiếu miễn phí. Chuyển chữ thường, bỏ khoảng trắng ở đầu và cuối, gộp khoảng trắng giữa hai từ. Lấy lựa chọn hợp lệ mới nhất. Gửi lại cùng hướng giữ nguyên tổng phiếu. Gửi lại cùng ID đi qua bộ chống trùng hiện có.
- Hai phe kiểm phiếu riêng. Tuyến có nhiều phiếu hơn được chọn. Một phiếu hợp lệ đủ để chọn tuyến nếu hướng kia có 0 phiếu. Hòa phiếu hoặc cả hai hướng có 0 phiếu thì phe giữ đội hình.
- Lệnh `cầu`, `giữa`, `sông` vẫn dùng cho viện binh Phase 5A. Trong trận chuẩn có 5 giây hai lượt cùng mở, từ tick 1100 đến trước 1150. Một người có thể bỏ một phiếu hợp lệ cho mỗi lượt. Hai lệnh và hai bộ đếm hoạt động độc lập.
- Ngoài cửa sổ bỏ phiếu, từ chối lệnh Đổi cánh. Khi pause, đồng hồ phiếu và báo hướng đứng yên, đồng thời từ chối phiếu mới. Kết thúc trận hủy lượt chưa chốt hoặc lệnh đã chốt nhưng chưa chuyển. Trận mới mở lịch mới, kể cả khi đánh lại vì hòa. Phe của người xem vẫn theo luật khóa phe của loạt.

## 2. Chọn lính và chuyển tuyến

1. Ở tick chốt, Rust ghi tuyến thắng của từng phe và báo hướng trong 20 tick. Quân tiếp tục đánh ở Trung Lộ trong khoảng báo hướng. Số quân thực chuyển được quyết định ở tick thi hành.
2. Ở tick chuyển quân, lấy lính còn sống của từng phe trên Trung Lộ, trong vùng `350 ≤ x ≤ 650`, gồm cả hai mép. Các loại đủ điều kiện là bộ binh (`soldier`), cung thủ (`archer`) và thiết giáp thường (`tank`). Tướng (`hero`) và lính khổng lồ ở lại tuyến cũ.
3. Ưu tiên lính có `|x − 500|` nhỏ nhất. Nếu bằng nhau, chọn ID đơn vị nhỏ hơn trước. Lấy tối đa 3 lính mỗi phe. Có 1 hoặc 2 lính thì chuyển số thực có. Nếu thiếu lính hợp lệ, giữ nguyên đội hình và báo **Thiếu quân ở Trung Lộ**. Mỗi phe chỉ được xử lý một lần trong trận.
4. Đổi trường tuyến của chính đơn vị đã chọn. Giữ nguyên ID, loại, phe, tọa độ `x`, HP và bộ đếm hồi đòn sau combat. Hướng tiến quân theo phe. Tổng quân của phe và chỗ đã dùng trong trần quân giữ nguyên.
5. Rust xử lý di chuyển, giao chiến, đẩy lùi và kết quả trận, rồi xét mục tiêu và cấp thưởng hiện có, sau đó mới đổi tuyến. Quân bị hạ hoặc rời vùng trong tick thi hành không đủ điều kiện. Từ tick kế tiếp, quân chuyển tham gia combat và được tính cho mục tiêu của tuyến đích. Nếu hai phe cùng chuyển, mỗi phe chọn theo quân của mình tại cùng mốc mô phỏng.
6. Quân đổi lên Cầu Đá vẫn phải tiến đến vùng cổng mới được tính vào thế ép theo Phase 5E. Quân đổi xuống Bến Sông có thể đánh tiếp ở đó. Theo lịch mặc định, xe tiếp tế đã hết hạn đúng tick mở phiếu Đổi cánh và không mở lại.

## 3. Hiển thị trên màn game và OBS

- Khi mở phiếu, hiện giờ chốt và hai hướng theo từng phe. Dùng chữ đầy đủ **đổi cầu** và **đổi sông** cạnh Cầu Đá và Bến Sông để phân biệt với bình luận gọi viện binh. Khi hai lượt cùng mở, dùng nhãn **Điều quân** và **Đổi cánh** cạnh số phiếu tương ứng.
- Khi chốt, hiện mũi tên theo màu phe từ Trung Lộ tới tuyến đích và đếm ngược 2 giây. Nếu hai phe đi hai hướng, hiện mũi tên riêng. Khi chuyển, Phaser diễn hoạt đội hình đổi tuyến và giữ tọa độ `x` trên chiều tiến quân và HUD hiện số thực chuyển, ví dụ **Thủy Quốc · 3 quân sang Cầu Đá**. Khi hòa phiếu hoặc thiếu quân, hiện lý do giữ đội hình.
- Tính đồng hồ từ tick server. Khi nối lại giữa đoạn báo hướng, dựng mũi tên theo thời gian còn lại. Khi nối lại sau khi chuyển, dựng vị trí quân ở tuyến mới và hiển thị kết quả trong 60 tick kể từ khi có kết quả của phe đó. Hiệu ứng chuyển động phát khi trình duyệt nhận được bước chuyển trong cùng trận. Hỗ trợ chế độ giảm chuyển động của trình duyệt.
- Bảng mock có hai nút gửi lệnh Đổi cánh và dùng danh tính người xem hiện có. Màn `?obs=1` hiện hướng dẫn và kết quả để người xem theo dõi. Kiểm tra ở 390×844 và 1080×1920 để thấy được cả cảnh báo cổng Cầu Đá và HUD bỏ phiếu.

## 4. Triển khai sau khi duyệt plan

1. Thêm cấu hình `phase_5f`, trạng thái lượt và kết quả theo phe trong Rust. Luật mặc định v7 áp dụng từ loạt mới. Loạt đang dở và replay dùng luật đã lưu trong `rules_json`. Kiểm tra các nhánh theo phiên bản để v7 giữ đầy đủ điều quân, quà khổng lồ, loạt thắng 2/3, xe tiếp tế và phá cổng.
2. Dùng hợp đồng bình luận và nguồn mock hiện có. Lưu phiếu hợp lệ thành hành động Đổi cánh riêng qua giao dịch `ingested_events` và `match_commands`. Rust lấy phe từ lựa chọn đã lưu và chốt theo tick xử lý bình luận. Giữ phản hồi hiện có cho các ca chưa chọn phe, trận đã kết thúc và sự kiện trùng. Trả lý do riêng cho lần ghi phiếu, lặp cùng hướng, ngoài giờ hoặc đang pause để bảng mock hiển thị đúng.
3. Khi khôi phục PostgreSQL, phát lại hành động theo tick và thứ tự đã lưu để dựng phiếu, lịch thi hành và các ID đã chuyển. Việc đổi tuyến phát sinh từ bước tick như mục tiêu hiện có. Dùng schema hiện tại.
4. Bổ sung trường tùy chọn trong snapshot v1 dùng chung cho `GET /api/matches/current` và Socket.IO. Gửi trạng thái lượt, lịch mở/chốt/thi hành, tổng phiếu từng phe, hướng đã chốt, kết quả và ID đơn vị thực chuyển. Dữ liệu phiếu công khai chỉ có tổng phiếu của từng phe. Đưa revision của phiếu Đổi cánh vào thứ tự nhận snapshot để các phiếu cùng tick và reconnect hiển thị nhất quán.
5. Cập nhật luật, hợp đồng snapshot, tài liệu phát lại và ghi review sau khi code theo `AGENTS.md`. Ghi lệnh kiểm thử, luồng bình luận đến đổi tuyến và kết quả thực tế.

Đối chiếu [điều quân Phase 5A](PHASE_5A_REINFORCEMENT_VOTE.md), [xe tiếp tế Phase 5D](PHASE_5D_SUPPLY_CART_ESCORT.md), [phá cổng Phase 5E](PHASE_5E_STONE_BRIDGE_GATE_BREACH.md), [hợp đồng sự kiện](EVENT_CONTRACT.md) và [phát lại PostgreSQL](DATABASE.md).

## 5. Kịch bản nghiệm thu mock offline

Dùng PostgreSQL test riêng, `POST /api/dev/events`, Socket.IO và màn OBS. Thêm kịch bản `pnpm test:mock-flow --flank` khi triển khai. Rust test kiểm tra chính xác ranh giới tick, tiêu chí chọn lính và thứ tự xử lý. Kịch bản đầu cuối dùng hai phe và nhiều danh tính mock.

### Trận để xem trên màn game

1. Mở trận mock v7 dài 1.800 tick, tắt đợt quân tự động trong fixture để dễ đối chiếu. Gửi bình luận chọn hai phe. Trong đoạn hai lượt cùng mở, gửi thử `cầu` và `đổi cầu` bằng cùng một danh tính, đối chiếu hai bộ đếm trên snapshot. Tại checkpoint tick 1176, dùng quà mock **Rose** (ID `5655`) để gọi bốn bộ binh Hỏa Quốc và năm bộ binh Thủy Quốc ở Trung Lộ. Đối chiếu vị trí và HP từ snapshot trước tick thi hành để xác nhận mỗi phe còn hơn ba lính hợp lệ.
2. Cho Thủy Quốc bỏ phiếu nghiêng về `đổi cầu` và Hỏa Quốc nghiêng về `đổi sông`. Một người đổi lựa chọn trước khi chốt. Kiểm tra tổng phiếu sau đổi rồi xem hai mũi tên hiện ở tick 1250. Đối chiếu ID để xác nhận quân vẫn ở Trung Lộ trong hai giây báo hướng.
3. Tại tick 1270, kiểm tra đúng ba ID hợp lệ mỗi phe chuyển sang đúng tuyến, quân còn lại giữ Trung Lộ và tổng quân được giữ qua thao tác đổi tuyến. Dùng snapshot và bộ kiểm thử Rust đối chiếu HP, tọa độ và hồi đòn sau combat. Tiếp tục trận để quân Thủy Quốc tiến vào vùng cổng và bắt đầu ép theo luật hiện có. Kiểm tra nhà nào bị ép, tiến độ 4 giây và cửa sổ thưởng nếu phá được cổng. Bến Sông vẫn hiển thị diễn biến giao chiến theo quân thực tế.

### Các trường hợp biên

| Kịch bản | Kết quả cần thấy |
| --- | --- |
| Bình luận ở tick 1099, 1100, 1249 và 1250. Thử chưa chọn phe, lệnh lặp và cùng ID sự kiện. | Đúng cửa sổ, mỗi người có một phiếu, đổi lựa chọn cập nhật đúng hai tổng, lệnh lặp không cộng thêm. |
| Một phe không có phiếu. Một phe hòa dương. Có một phiếu duy nhất cho một hướng. | Hai trường hợp đầu giữ đội hình. Trường hợp sau chốt hướng có phiếu. |
| Có 0, 1, 2 hoặc hơn 3 lính hợp lệ, có tọa độ đúng mép hoặc ngoài mép, có tướng và lính khổng lồ. | Chuyển đúng số, đúng điều kiện. Khi hai lính cách giữa sân bằng nhau, thứ tự ID quyết định. |
| Lính bị hạ hoặc rời vùng ở tick thi hành, phe đang đầy quân. | Chỉ chọn lính còn đủ điều kiện sau combat. Đổi tuyến vẫn chạy khi đầy đội hình. |
| Đổi tuyến trùng tick xử lý mục tiêu, hoặc trận kết thúc trước/tại tick thi hành. | Mục tiêu của tick chỉ tính quân theo tuyến cũ. Trận đã chốt kết quả hủy chuyển quân. |
| Pause khi đang bỏ phiếu và khi đã có mũi tên. Restart trước và sau tick thi hành. Nối lại trình duyệt. | Khôi phục đúng phiếu, giờ còn lại và cùng bộ ID chuyển. Thi hành đúng một lần. Snapshot sau reconnect dựng đúng vị trí và trạng thái. |
| Trận ngắn, trận hòa phải đánh lại, loạt v6 còn dở và loạt v7 mới. | Trận quá ngắn bỏ lượt. Trận đánh lại có lượt mới. Loạt v6 dùng luật đã lưu. Loạt v7 có Đổi cánh và kế thừa luật trước. |
| Chạy mock hồi quy Phase 4A và 5A–5E, mở OBS ở hai kích thước dọc. | Các luồng trước vẫn đúng. Đọc được lệnh, kết quả từng phe và cảnh báo cổng khi chúng cùng hiện. |

Phase 5F đạt nghiệm thu khi xem được một trận mock có hai phe đổi hai hướng, xác nhận quân thực sự rời Trung Lộ bằng ID và chạy lại qua PostgreSQL cho cùng kết quả.
