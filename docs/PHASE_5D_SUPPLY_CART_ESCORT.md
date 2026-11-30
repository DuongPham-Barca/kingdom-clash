# KINGDOM CLASH — Phase 5D: Hộ tống xe tiếp tế ở Bến Sông

**Ngày lập** 30/11/2026

**Trạng thái** Đặc tả luật và nghiệm thu offline

Mỗi trận có một xe tiếp tế trung lập ở Bến Sông. Hai phe đưa quân tới giành quyền kéo xe về phía mình. Khi xe tới mốc nhận hàng, phe đó nhận một đợt viện binh. Phát triển và nghiệm thu bằng nguồn mock trong WSL. LIVE vẫn tạm hoãn.

## 1. Mốc và thông số

| Thuộc tính | Giá trị mặc định |
| --- | --- |
| Tuyến | Bến Sông (`bottom`) |
| Xuất hiện | Một lần tại tick 600, tức 1:00 đã chơi |
| Vị trí xuất hiện | `x = 500` |
| Mốc nhận hàng | `x = 375` cho Hỏa Quốc, `x = 625` cho Thủy Quốc |
| Vùng hộ tống | Bán kính 130 đơn vị logic quanh vị trí hiện tại của xe, gồm cả mép |
| Tốc độ | 5 đơn vị logic mỗi tick, bằng nhau theo hai hướng |
| Hết hạn | Đầu tick 1100, tức 1:50 đã chơi |

Một tick dài 100 ms. Nếu giữ quyền liên tục từ giữa tuyến, một phe cần 25 tick (2,5 giây) để giao hàng. Đổi hướng có thể kéo dài thời gian tranh xe. Trận kết thúc ở tick 600 hoặc sớm hơn sẽ bỏ qua mục tiêu.

## 2. Tranh xe và đổi hướng

1. Tại tick 600, hiện xe ở giữa tuyến. Từ tick 601, Rust xét quyền hộ tống và tiến xe. Mỗi lần xét, đếm quân còn sống ở Bến Sông trong vùng tính từ vị trí xe trước bước di chuyển.
2. Phe có nhiều quân hơn kéo xe về mốc của mình. Hỏa Quốc kéo sang trái, Thủy Quốc kéo sang phải. Chênh lệch quân quyết định hướng, tốc độ luôn cố định. Mỗi bộ binh, cung thủ, thiết giáp, tướng và lính khổng lồ tính một quân.
3. Hai phe có số quân bằng nhau và khác 0 thì xe dừng với trạng thái **Đang tranh xe**. Vùng trống thì xe dừng với trạng thái **Chờ hộ tống**. Xe giữ nguyên vị trí trong cả hai trường hợp.
4. Nếu phe kia giành đa số, xe đổi hướng ngay từ tick xét đó. Chuyển quyền giữ nguyên tọa độ và quãng đường đã đi. Xe dừng đúng tại mốc đầu tiên mà nó chạm tới.
5. Nếu chưa giao hàng khi bắt đầu tick 1100, đóng mục tiêu và hiển thị **Hết giờ tiếp tế**. Khi trận kết thúc, đóng mục tiêu chưa hoàn tất trước khi xử lý bước di chuyển của tick đó. Pause giữ nguyên vị trí, quyền hộ tống và thời gian còn lại.

Người xem vẫn dùng `sông` hoặc `song` để bỏ phiếu điều quân tới Bến Sông ở lượt đang mở. Xe dựa trên quân thực tế trong vùng. Di chuyển, tìm mục tiêu và chiến đấu của lính chạy theo luật hiện có.

## 3. Thưởng viện binh

- Khi giao hàng, sinh **1 thiết giáp rồi 2 bộ binh** của phe thắng xe ở đầu Bến Sông phía căn cứ nhà, dùng đường spawn hiện tại. Quân mới tham chiến từ tick sau.
- Tính theo trần quân sống của phe. Còn một ô thì nhận thiết giáp. Còn hai ô thì nhận thiết giáp và một bộ binh. Đội hình đã đầy vẫn chốt giao hàng và hiện `Đội hình đầy`. Rust gửi số quân thực tế.
- Mỗi xe chỉ giao hàng một lần. Khi cùng tick, thứ tự cấp ô là **thưởng cờ Trung Lộ → thưởng xe → viện binh bỏ phiếu**. Kết quả hộ tống dựa trên quân sống sau combat và đẩy lùi, lấy mẫu trước các đợt thưởng của tick đó.
- Thắng xe chỉ cấp viện binh. Tỷ số loạt vẫn tính theo kết quả trận. Quà mock và điểm đóng góp cá nhân vẫn tính theo luật hiện tại. Xe là mục tiêu chung của phe.

## 4. Hiển thị trên màn game

- Trước khi xuất hiện, hiện nhắc **Xe tiếp tế sắp đến Bến Sông** trong 5 giây cuối. Khi mở mục tiêu, hiện xe, hai mốc nhận hàng và hướng di chuyển trên chính tuyến.
- Nhãn Bến Sông hiện số quân trong vùng của hai phe, trạng thái hộ tống và thời gian còn lại. Dùng mũi tên cùng chữ để phân biệt **Hỏa Quốc kéo**, **Thủy Quốc kéo**, **Đang tranh xe** và **Chờ hộ tống**.
- Khi giao hàng, hiện thông báo ngắn như **Thủy Quốc nhận tiếp tế · +3 quân**. Thông báo hết hạn và giao hàng lấy từ trạng thái server. Sau reconnect, dựng lại vị trí và trạng thái hiện tại.
- Kiểm tra chữ và vị trí trên `?obs=1` ở 390×844 và 1080×1920. Giữ vùng giao chiến, HUD phiếu và nhãn lớn đủ chỗ để cùng đọc. Bảng mock tiếp tục dùng các nút chọn phe, tuyến và quà sẵn có.

## 5. Triển khai

1. Thêm cấu hình xe và trạng thái theo trận trong `crates/game-core`. Luật v5 áp dụng từ loạt mới. Loạt v4 đang dở chơi hết theo cấu hình đã lưu. Xe reset khi bắt đầu trận, kể cả khi đánh lại vì hòa.
2. Lưu thông số xe trong `rules_json` của trận. Rust dùng cùng thủ tục xét vị trí, giao hàng và cấp quân khi chạy trực tiếp hoặc phát lại. Trạng thái xe được dựng lại từ tick và lệnh đã lưu. Tận dụng PostgreSQL hiện có.
3. Thêm trường tùy chọn trong `match.snapshot.v1` và `GET /api/matches/current` gồm trạng thái xe, tọa độ, số quân mỗi phe trong vùng, bên hộ tống, mốc thời gian và kết quả trao thưởng. Phaser nội suy vị trí từ snapshot. Hiển thị một thông báo từ kết quả giao hàng trong 60 tick đầu từ lần giao. Reconnect dựng lại phần thời gian còn lại của thông báo.
4. Sau khi triển khai, cập nhật luật và hợp đồng sự kiện, chạy kịch bản mock và ghi review theo `AGENTS.md`.

Đối chiếu [luật trận](GAME_RULES.md), [điều quân](PHASE_5A_REINFORCEMENT_VOTE.md) và [luật loạt trận](PHASE_5C_BEST_OF_THREE_RECAP.md).

## 6. Nghiệm thu mock offline

Dùng Rust test cho ranh giới tick và vùng hộ tống. Dùng API dev hiện có, PostgreSQL test riêng và Socket.IO để thử luồng chọn phe → bỏ phiếu `sông` → gọi viện binh → tranh xe → giao hàng. Chạy lại các test mock Phase 4A và 5A–5C.

| Kịch bản | Kết quả cần thấy |
| --- | --- |
| Trước tick 600, tại tick 600 và trận rút ngắn | Xe xuất hiện đúng một lần ở giữa Bến Sông. Trận kết thúc trước lúc mở sẽ bỏ qua mục tiêu. |
| Có quân ở giữa vùng, đúng mép, ngoài vùng, ở tuyến khác, vừa bị hạ, hoặc là lính khổng lồ | Chỉ đếm quân sống cùng tuyến trong phạm vi, mỗi đơn vị góp một quân. |
| Hỏa Quốc có đa số, hai bên cân bằng, vùng trống rồi Thủy Quốc có đa số | Xe đi trái, dừng, giữ vị trí rồi đi phải từ đúng vị trí đang đứng. |
| Giao hàng cho mỗi phe khi còn 3, 2, 1 hoặc 0 chỗ | Sinh đúng số và thứ tự quân ở phía nhà trên Bến Sông. Chạm mốc và trao thưởng đúng một lần. |
| Cờ, xe và phiếu chốt cùng tick khi gần đầy quân | Cấp ô theo thứ tự đã chốt. Quân thưởng bắt đầu tác động từ tick sau. |
| Giao trước tick hết hạn, chạm mốc ở tick hết hạn, hoặc trận kết thúc cùng tick | Giao trước hạn được thưởng. Hết hạn hoặc trận đã kết thúc đóng xe trước bước di chuyển và không phát thưởng. |
| Pause khi đang tranh xe, restart trước và sau giao hàng, trình duyệt reconnect | Rust khôi phục vị trí, quyền hộ tống và kết quả. Không sinh lại xe hoặc viện binh trong cùng trận. |
| Trận hòa đánh lại, loạt v4 đang dở, mở loạt v5 | Trận đánh lại bắt đầu với mục tiêu mới. Loạt v4 tiếp tục theo cấu hình cũ. Loạt v5 có xe và giữ đủ luật 5A–5C. |
| Mở mock thường và màn `?obs=1` ở hai kích thước dọc | Đọc được hướng kéo, trạng thái tranh xe và số quân thực nhận, đồng thời sử dụng được HUD điều quân. |

Mốc hoàn tất là một trận mock có ít nhất một lần xe đổi hướng, một lần giao hàng xác nhận đúng quân thưởng và một lượt restart cho kết quả giống khi chạy liên tục.
