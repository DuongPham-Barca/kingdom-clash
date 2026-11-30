# KINGDOM CLASH — Luật chơi

**Trạng thái** Bản mô phỏng dùng phiên bản luật 5 cho loạt mới. Các mục 1–5 mô tả luật chung. Server lưu phiên bản và cấu hình theo từng vòng để phát lại đúng luật. `demo_*` là mã hiệu ứng nội bộ. Mock có thêm danh mục ID TikTok dùng để diễn tập offline.

## 1. Trận đấu

| Thuộc tính | Giá trị mặc định |
| --- | --- |
| Phe | Hỏa Quốc (`red`) và Thủy Quốc (`blue`) |
| Tuyến | `top`, `middle`, `bottom` |
| Máu mỗi căn cứ | 1000 HP |
| Thời lượng | 1800 tick, mỗi tick 100 ms ≈ 3 phút |
| Nghỉ sau kết quả | 50 tick ≈ 5 giây, rồi tự mở vòng mới |
| Đợt quân tự động | Tick 1, 81, 161...; mỗi phe nhận 1 bộ binh trên mỗi tuyến |
| Giới hạn quân | 150 quân sống mỗi phe, tính chung cả ba tuyến |
| Bề rộng chiến trường | Tọa độ logic `x = 0..1000`; quân đỏ đi từ trái sang phải, xanh đi ngược lại |

`KC_DEV_MATCH_TICKS` chỉ rút ngắn **vòng mới** khi `KC_DEV_MODE=true`. Vòng đang chạy dùng `rules_json` đã lưu. `Rules.validate()` từ chối version không hỗ trợ, HP/thời lượng/giới hạn quân không dương.

## 2. Chọn phe bằng bình luận

- Cú pháp sau khi bỏ khoảng trắng đầu/cuối và chuyển chữ thường: `#red`, `red`, `#do`, `đỏ` → đỏ; `#blue`, `blue`, `#xanh`, `xanh` → xanh.
- Lần chọn phe hợp lệ đầu tiên khóa người xem vào phe đó cho **vòng hiện tại**. Lặp lại cùng phe trả `already_on_team`; cố đổi phe trả `team_locked`. Cả hai không tạo action mới.
- Từ luật v2, bình luận điều quân được xử lý theo mục 6. Bình luận ngoài các lệnh hỗ trợ trả `comment_not_command`. Quà từ người chưa chọn phe trả `team_required`.
- Sang vòng mới, lựa chọn phe được xóa; người xem chọn lại. Khóa chống trùng `event_id` vẫn tồn tại qua vòng mới khi có PostgreSQL.

## 3. Quân và chiến đấu

| Loại quân | HP | Sát thương đòn chính | Tốc độ x/tick | Tầm đánh | Nhịp đánh |
| --- | ---: | ---: | ---: | ---: | ---: |
| `soldier` | 100 | 12 | 5 | 26 | 10 tick |
| `archer` | 65 | 9 | 4 | 110 | 12 tick |
| `tank` | 280 | 10 | 2 | 28 | 14 tick |
| `hero` | 350 | 24 | 5 | 48 | 9 tick |

- Quân tìm kẻ địch còn sống **cùng tuyến**, chọn mục tiêu gần nhất theo khoảng cách; nếu bằng nhau chọn ID nhỏ hơn. Trong tầm thì đánh khi hết hồi chiêu, ngoài tầm thì tiến về phía đối phương.
- Khi tới vùng căn cứ địch (`red x >= 960`, `blue x <= 40`) mà không có mục tiêu cùng tuyến trong tầm, quân đánh căn cứ bằng sát thương đòn chính theo nhịp đánh.
- Tướng khi đánh trúng mục tiêu chính và kỹ năng đã hồi sẽ gây thêm **15 sát thương** cho từng kẻ địch khác cùng tuyến trong bán kính logic **100** quanh tướng. Kỹ năng hồi **50 tick**. Kỹ năng không kích hoạt riêng khi tướng đang di chuyển hoặc đánh căn cứ.
- Trong một tick: sinh đợt quân → chụp vị trí/mục tiêu → quyết định di chuyển/đòn đánh → cộng sát thương → loại quân HP ≤ 0 → kiểm tra kết quả. Lệnh quà được áp dụng ngay sau khi sự kiện được ghi bền vững, trước tick kế tiếp.

## 4. Quà mẫu và giới hạn

`count` của sự kiện quà là **số lượng mới của chính sự kiện đó**, trong khoảng 1..20; không phải tổng combo lũy kế. Adapter LIVE tương lai phải chuyển dữ liệu nền tảng thành số lượng tăng thêm trước khi gửi vào game. Một `event_id` chỉ được xử lý một lần.

| ID quà mẫu | Hành động cho phe đã chọn | Giới hạn |
| --- | --- | --- |
| `demo_soldier` | Thêm `count` bộ binh ở `middle` | Tối đa 20/event và trần 150 quân/phe |
| `demo_archer` | Thêm `count` cung thủ ở `top` | Như trên |
| `demo_tank` | Thêm `count` thiết giáp ở `bottom` | Như trên |
| `demo_hero` | Thêm 1 tướng ở `middle` | Chỉ nhận `count=1`; giá trị khác trả `invalid_gift_count` |
| `demo_heal` | Hồi căn cứ `min(40 × count, 300)` HP | Không vượt HP tối đa 1000 |
| `demo_strike` | Gây `min(15 × count, 100)` sát thương lên **mỗi** quân địch ở `middle` | Không đánh căn cứ, không tác động tuyến khác |

ID không có trong bảng trả `unknown_gift`. Một quà hợp lệ có thể không thay đổi trạng thái thấy được nếu phe đã chạm trần quân, căn cứ đầy HP hoặc không có mục tiêu trúng đòn; response `gift_applied` nghĩa là **lệnh hợp lệ đã được áp dụng**, không cam kết luôn có hiệu ứng nhìn thấy.

### Danh mục TikTok dùng để diễn tập

Đối chiếu tên, ID và coin trong **Overlays → Gift Browser** của TikFinity Desktop ngày 29/11/2026. Số coin là tham chiếu của danh mục đã xem. Kiểm lại các quà xuất hiện trong phòng TikTok cụ thể khi chuyển sang thử LIVE. Cấu hình dùng chung cho game và Rust nằm ở `config/mock-tiktok-gifts.json`. [TikTok giải thích cách hiển thị coin](https://support.tiktok.com/en/live-gifts-wallet/gifts/gifts?lang=en)

| Quà | ID | Coin tham chiếu | Hiệu ứng thử |
| --- | --- | ---: | --- |
| Rose | `5655` | 1 | Bộ binh ở Trung lộ |
| Finger Heart | `5487` | 5 | Cung thủ ở Cầu đá |
| Perfume | `5658` | 20 | Hồi HP căn cứ |
| Hand Heart | `5660`, `5924` | 100 | Tập kích Trung lộ |
| Galaxy | `11046` | 1.000 | Từ v3 gọi Thiết Giáp Khổng Lồ ở Bến Sông |
| Lion | `6369` | 29.999 | Từ v3 gọi Tướng Khổng Lồ ở Trung Lộ |

## 5. Thắng thua và ranh giới vòng

- Trận kết thúc khi một căn cứ chạm 0 HP hoặc đến `max_ticks`. So sánh HP còn lại: đỏ nhiều hơn thắng đỏ, xanh nhiều hơn thắng xanh, bằng nhau hòa. HP căn cứ không xuống dưới 0.
- Trong màn kết quả, sự kiện mới trả `match_finished` và không tác động vòng kế tiếp. `event_id` đã nhận vẫn bị coi là đã dùng.
- Khi server dùng PostgreSQL, sự kiện và action được commit trước khi đổi trạng thái RAM. Restart phát lại action cùng tick theo thứ tự lưu, bằng đúng bản luật của vòng đó. Tiến độ tự động được checkpoint mỗi 10 tick.

## 6. Điều quân và tranh cờ từ luật v2

- Chọn phe trước, rồi bình luận **cầu**, **giữa** hoặc **sông** để chọn tuyến. Có thể bỏ dấu. Mỗi người có một phiếu cho mỗi lượt và được đổi lựa chọn trước khi chốt.
- Lượt đầu mở sau 10 giây, chốt sau 25 giây. Các lượt mở cách nhau 30 giây và chỉ được mở nếu kịp chốt trước khi hết giờ. Mỗi phe nhận tối đa hai bộ binh ở tuyến có nhiều phiếu nhất. Khi hòa dương, ưu tiên luân phiên giữa ba tuyến theo số vòng và số lượt.
- Cờ Trung Lộ mở ở 0:30, tại vùng x = 450–550. Một phe giữ vùng một mình liên tục 3 giây sẽ chiếm cờ và nhận tối đa hai bộ binh cùng một cung thủ. Cờ trao thưởng một lần. Cùng có quân trong vùng hoặc vùng trống sẽ làm mất tiến độ.
- Cờ và bình chọn dùng chung trần quân của phe. Cùng tick thì cấp viện binh cờ trước, rồi đến viện binh theo phiếu. Khi trận kết thúc, hủy lượt chưa chốt. Pause giữ số phiếu và tiến độ cờ, đồng thời từ chối phiếu mới.
- [Đặc tả Phase 5A](PHASE_5A_REINFORCEMENT_VOTE.md) ghi thứ tự xử lý đầy đủ, công thức hòa phiếu và cách nghiệm thu.

## 7. Lính khổng lồ từ luật v3

- Galaxy và Lion chỉ nhận ×1 mỗi sự kiện. Mỗi phe có một chỗ dành cho lính khổng lồ và đơn vị này tính vào trần quân chung. Lính bị hạ hoặc hết 400 tick sẽ nhường chỗ. Quà lớn khi pause bị từ chối.
- Galaxy gọi Thiết Giáp 560 HP ở Bến Sông. Húc Phá Tuyến lấy đà 6 tick, đánh tối đa 2 địch trước mặt ở cùng tuyến, mỗi mục tiêu chịu 55 sát thương. Quân trúng đòn còn sống bị đẩy lùi 30 đơn vị. Hồi đòn 55 tick.
- Lion gọi Tướng 720 HP ở Trung Lộ. Địa Chấn báo vùng 9 tick rồi gây 70 sát thương cho tối đa 4 quân địch cùng tuyến trong bán kính 80. Hồi đòn 70 tick. Tướng chỉ tính là một quân trong vùng cờ.
- Vùng cảnh báo được khóa khi bắt đầu lấy đà. Rust xét lại quân trong vùng ở tick tung đòn. Cả hai kỹ năng tác động quân, còn đòn thường áp dụng luật tấn công căn cứ hiện có.
- Vòng v1/v2 giữ ánh xạ Galaxy → thiết giáp thường, Lion → tướng thường. Hai alias `demo_tank` và `demo_hero` luôn dùng quân thường. Xem [đặc tả và nghiệm thu Phase 5B](PHASE_5B_GIANT_GIFT_UNITS.md) để biết thông số đầy đủ.

## 8. Loạt thắng 2/3 từ luật v4

- Phe thắng hai trận trước thắng loạt. Trận hòa giữ tỷ số và đánh lại cùng lượt. Từng trận theo luật HP căn cứ hiện có.
- Phe người xem và biệt danh mock giữ đến hết loạt. Quân, HP, cờ và số phiếu reset giữa các trận. Màn kết quả chờ 6 giây giữa các trận và 12 giây giữa các loạt. Pause giữ thời gian chờ còn lại.
- Pha lật kèo cần là một trận thắng sau khi từng bị dẫn ít nhất 20% HP tối đa rồi vượt lên. Màn cuối loạt lấy pha có mức bị dẫn sâu nhất, kèm hai mốc HP. Trận hòa giữ riêng thống kê cá nhân.
- Điều quân nổi bật tính phiếu cuối giúp xuất quân. Hỗ trợ nổi bật tính quà thật sự tạo tác động, tối đa ba điểm mỗi người mỗi trận. Tổng kết loạt cộng điểm của các trận phân thắng bại.
- [Đặc tả Phase 5C](PHASE_5C_BEST_OF_THREE_RECAP.md) có quy tắc hòa điểm, hiển thị và ca kiểm thử.

## 9. Xe tiếp tế Bến Sông trong luật v5

- Xe xuất hiện một lần tại tick 600, ở x = 500 trên Bến Sông. Từ tick 601, xét quân sống cùng tuyến trong bán kính 130 quanh xe sau chiến đấu và đẩy lùi. Mọi đơn vị tính một quân.
- Phe có đa số kéo xe 5 đơn vị mỗi tick về mốc của mình. Hỏa Quốc nhận hàng tại x = 375 và Thủy Quốc tại x = 625. Xe giữ vị trí khi hai phe ngang quân hoặc vùng trống, và đổi hướng ngay khi bên kia giành đa số.
- Giao hàng cấp một thiết giáp rồi tối đa hai bộ binh ở phía căn cứ nhà trên Bến Sông, trong giới hạn quân còn trống. Thứ tự cùng tick là cờ Trung Lộ, xe tiếp tế, rồi viện binh bỏ phiếu. Xe hết hạn trước bước di chuyển của tick 1100 và đóng ngay khi trận kết thúc.
- Xe reset theo trận, kể cả lượt đánh lại vì hòa. Loạt v4 đang chơi kết thúc theo luật đã lưu. [Đặc tả Phase 5D](PHASE_5D_SUPPLY_CART_ESCORT.md) có thông số và ca nghiệm thu.

## 10. Phá cổng Cầu Đá từ luật v6

- Trong phút cuối, Hỏa Quốc có thể ép cổng Thủy Quốc trong vùng `x = 880–1000`. Thủy Quốc ép cổng Hỏa Quốc trong vùng `x = 0–120`. Chỉ tính quân sống ở Cầu Đá, sau giao chiến và đẩy lùi. Người xem có thể bỏ phiếu `cầu` khi mở lượt điều quân.
- Phe công cần ít nhất 3 quân và đông hơn phe thủ liên tục 40 tick (4 giây). Thiếu quân hoặc bị thủ bắt kịp sẽ đưa tiến độ về 0. Màn game cảnh báo **Cổng sắp vỡ** từ tick ép thứ 30.
- Cổng chỉ vỡ một lần mỗi trận. Trong 100 tick bắt đầu từ tick sau khi vỡ, mỗi đòn Cầu Đá trúng căn cứ sau cổng được cộng 25% sát thương, làm tròn xuống theo từng đòn. Phá cổng không trừ HP ngay. Đòn vào quân, kỹ năng đặc biệt và đòn từ các tuyến khác giữ sát thương gốc.
- Cổng vẫn hiện đã vỡ sau khi hết thưởng. Pause dừng tiến độ và đồng hồ thưởng. Mỗi trận mới đặt lại hai cổng. [Đặc tả Phase 5E](PHASE_5E_STONE_BRIDGE_GATE_BREACH.md) có thông số, ranh giới tick và kịch bản mock.

## 11. Đổi cánh từ luật v7

- Mỗi trận mở một lượt phiếu từ lúc còn 1:10 đến trước 0:55. Sau khi chọn phe, mỗi người có một phiếu `đổi cầu` hoặc `đổi sông` và được đổi hướng đến lúc chốt. Hai phe kiểm phiếu riêng. Hòa phiếu hoặc có 0 phiếu thì giữ đội hình.
- Khi chốt, hướng thắng hiện mũi tên trong 2 giây. Lúc còn 0:53, mỗi phe chuyển tối đa ba bộ binh, cung thủ hoặc thiết giáp thường còn sống ở Trung Lộ trong vùng x = 350–650. Ưu tiên gần x = 500, rồi đến ID thấp hơn. Quân giữ tọa độ, HP và hồi đòn sau combat. Thao tác chỉ đổi tuyến của đơn vị hiện có.
- Quân tham chiến ở tuyến mới từ tick sau. Pause giữ nguyên đồng hồ. Trận kết thúc hủy lệnh chưa thi hành. Trận mới, kể cả trận đánh lại do hòa, có lượt mới. [Đặc tả Phase 5F](PHASE_5F_FLANK_SWITCH_VOTE.md) có lịch, thứ tự và ca nghiệm thu.

## 12. Giới hạn hiện tại

Chưa có doanh thu/giá trị quà, phần thưởng, xếp hạng đóng góp, giới hạn tốc độ gửi sự kiện, cân bằng qua dữ liệu LIVE thực tế hoặc nhiều trận song song. Các chỉ số trên chỉ dùng thử luồng gameplay; mọi thay đổi luật phải tăng version và có đường nâng cấp dữ liệu phát lại trước khi triển khai.
