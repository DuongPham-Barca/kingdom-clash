# KINGDOM CLASH — Phase 5A: Điều quân và tranh chấp Trung Lộ

**Ngày lập** 30/11/2026

**Trạng thái** Đặc tả luật và nghiệm thu offline

Phase 5A bổ sung một hành động miễn phí có ảnh hưởng lên trận. Người xem chọn phe, bỏ phiếu chọn tuyến và thấy viện binh thực sự xuất quân khi chốt. Mục tiêu Trung Lộ tạo lý do để phối hợp hoặc đánh sang hai tuyến bên. Phát triển và nghiệm thu bằng nguồn mock trong WSL. Phase 4B chờ tài khoản của dự án đủ điều kiện LIVE.

## 1. Luồng người chơi

1. Người xem gõ `đỏ` hoặc `xanh` để vào Hỏa Quốc hoặc Thủy Quốc. Giữ các bí danh đang hỗ trợ và khóa phe đến hết vòng.
2. Khi lượt điều quân mở, người xem chọn đúng một tuyến bằng bình luận. Dùng lại bước bỏ khoảng trắng hai đầu và chuyển chữ thường.

| Bình luận | Tuyến trên màn hình | ID nội bộ |
| --- | --- | --- |
| `cầu` hoặc `cau` | Cầu Đá | `top` |
| `giữa` hoặc `giua` | Trung Lộ | `middle` |
| `sông` hoặc `song` | Bến Sông | `bottom` |

3. Mỗi `user_id` có một phiếu cho mỗi lượt, lấy lần chọn hợp lệ mới nhất. Đổi tuyến trừ phiếu cũ rồi cộng phiếu mới. Gửi lại cùng lựa chọn giữ nguyên số phiếu. Hai phe kiểm phiếu và nhận viện binh độc lập.
4. Màn dọc hiện giờ chốt, số phiếu theo phe ở từng tuyến và tín hiệu ngắn khi tổng phiếu thay đổi. Khi chốt, màn hình báo tuyến thắng phiếu và số quân đã xuất phát. Trận mới yêu cầu chọn phe lại.

## 2. Luật bỏ phiếu

| Luật | Giá trị mặc định Phase 5A |
| --- | --- |
| Nhịp trận | 1 tick = 100 ms. Trận tiêu chuẩn 1.800 tick. |
| Lượt đầu | Mở tại tick 100 (0:10), chốt tại tick 250 (0:25). |
| Các lượt tiếp | Mở mỗi 300 tick tính từ lúc mở lượt đầu. Trận chuẩn có 6 lượt, lượt cuối chốt ở 2:55. |
| Ranh giới | Nhận phiếu từ tick mở, gồm tick đó đến ngay trước tick chốt. Chỉ mở lượt nếu tick chốt nhỏ hơn `max_ticks`. Rust dùng tick khi xử lý sự kiện. |
| Tuyến thắng | Tuyến có nhiều phiếu hợp lệ nhất của từng phe. Khi hòa dương, ưu tiên theo thứ tự `top → middle → bottom`, xoay điểm bắt đầu một tuyến mỗi lượt và mỗi vòng. Chỉ số đầu là `(round - 1 + chỉ_số_lượt_từ_0) % 3`, áp dụng như nhau cho cả hai phe. |
| Viện binh | Tối đa 2 bộ binh `soldier` cho mỗi phe có phiếu, xuất phát từ phía nhà trên tuyến thắng. Phe có 0 phiếu bỏ qua viện binh. |
| Trần quân | Dùng trần sống hiện có theo phe. Còn một chỗ thì xuất một quân, hết chỗ thì báo đội hình đã đầy. Hiển thị số xuất quân thực tế. |

- Bình luận tuyến khi chưa vào phe trả `team_required`. Phe đã chọn gửi ngoài lượt trả `vote_closed`. Gửi lại cùng tuyến với ID mới trả `vote_unchanged`. Bản phát lại cùng ID đi theo `duplicate_event`. Trong màn kết quả dùng `match_finished`.
- Khi operator tạm dừng, tiến độ lượt và mục tiêu đứng yên, đồng thời từ chối lệnh bỏ phiếu mới với `vote_paused`. Tiếp tục trận sẽ mở lại chính lượt đang dở, cùng số phiếu trước khi dừng.
- Đợt quân tự động và quà mẫu tiếp tục dùng đường spawn hiện có. Nếu trận kết thúc trước hoặc ngay tick chốt, hủy lượt đang mở và không chuyển phiếu hoặc viện binh sang vòng sau.

## 3. Mục tiêu Trung Lộ

**Cột cờ Trung Lộ** nằm ở `x = 500` trên tuyến `middle`. Vùng tranh chấp là `450 ≤ x ≤ 550`. Cột cờ mở từ tick 300 (0:30) và chỉ trao thưởng một lần mỗi trận. Trận dev kết thúc ở tick 300 hoặc sớm hơn bỏ qua mục tiêu.

- Chỉ tính quân còn sống bên trong vùng sau khi giải quyết di chuyển và sát thương. Một phe tích điểm khi có ít nhất một quân của mình trong vùng và phe kia không có quân tại đó.
- Giữ vùng độc quyền **30 tick liên tiếp** (3 giây) để chiếm cờ. Nếu hai phe cùng có quân, cờ hiện **Đang tranh chấp** và tiến độ về 0. Nếu vùng trống, tiến độ cũng về 0. Khi quyền kiểm soát đổi phe, phe mới bắt đầu từ tick giữ vùng đầu tiên của mình.
- Phe chiếm cờ nhận một đợt gồm **2 bộ binh rồi 1 cung thủ** từ phía nhà ở Trung Lộ, theo số chỗ trống còn lại. Cờ được ghi nhận đã chiếm kể cả khi chỉ xuất được một phần quân hoặc đội hình đã đầy.
- Sau khi trao thưởng, đánh dấu cờ đã chiếm đến hết vòng. Cờ ảnh hưởng đến viện binh. Điều kiện thắng trận vẫn dựa trên HP căn cứ theo luật đang dùng.
- Thứ tự ở tick có nhiều việc là quân tự động theo luật hiện tại, mô phỏng chiến đấu, kiểm tra kết thúc, xét cờ, rồi chốt phiếu nếu đến hạn. Cờ được cấp chỗ trước viện binh bỏ phiếu khi cùng tick. Viện binh mới tham chiến từ tick sau và các quân này chưa được tính vào tiến độ chiếm cờ tại tick vừa sinh.

## 4. Triển khai

1. **Rust và luật trận.** Trong `crates/game-core`, định nghĩa cấu hình luật Phase 5A, lịch lượt bỏ phiếu, bộ đếm phiếu, trạng thái cờ và cách cấp viện binh bằng logic spawn hiện có. Dùng `Rules.version = 2` cho vòng mới sau khi triển khai. Vòng lưu luật v1 vẫn chơi và phát lại theo v1. Lưu thông số gameplay với `rules_json` của từng vòng.
2. **Nhận lệnh và phát lại.** Trong `apps/server`, dùng bộ xử lý bình luận và trạng thái phe hiện có để chuyển lệnh tuyến thành hành động lưu `user_id` và tuyến. Ghi qua giao dịch `ingested_events` + `match_commands` trước khi áp dụng, như lệnh chọn phe. Phát lại sau restart theo tick và thứ tự lệnh đã lưu. Trước mỗi bước tiến tick, áp dụng các phiếu đã ghi tại tick hiện tại. Engine tự dựng kết quả biểu quyết, trạng thái cờ và đợt viện binh từ cùng đường chạy khi phát lại. Không ghi thêm hành động spawn cho các đợt tự sinh này. Schema JSON hiện tại lưu được loại hành động mới, nên dùng các bảng sẵn có.
3. **Snapshot và màn game.** Bổ sung dữ liệu tùy chọn vào `match.snapshot.v1` và `GET /api/matches/current` gồm lượt đang mở, mốc chốt, tổng phiếu theo phe/tuyến, kết quả lượt gần nhất và trạng thái cờ. Dùng thứ tự snapshot nhất quán kể cả khi nhiều phiếu thay đổi trong cùng tick. UI lấy đồng hồ, tổng phiếu và kết quả từ Rust, giữ được thông tin sau reconnect và xóa theo vòng. Màn `?obs=1` chỉ hiện hướng dẫn, trạng thái và hiệu ứng ngắn. Bảng mock cho phép gửi lệnh bằng nhiều danh tính thử trong cùng vòng. Snapshot công khai chỉ có số liệu tổng hợp, không chứa danh tính người bỏ phiếu.
4. **Đối chiếu và review.** Cập nhật `docs/GAME_RULES.md`, `docs/EVENT_CONTRACT.md` và phần lưu/phát lại tương ứng sau khi triển khai. Ghi code, luồng và kết quả kiểm thử thực tế vào `review/` theo `AGENTS.md`.

Luồng mock `bình luận mock → API dev → chọn hành động theo phe → commit PostgreSQL → Rust tính trận → snapshot Socket.IO → Phaser/OBS`. Dùng [luật trận](GAME_RULES.md), [hợp đồng sự kiện](EVENT_CONTRACT.md) và [tài liệu khôi phục](DATABASE.md) làm mốc đối chiếu.

## 5. Tiêu chí nghiệm thu offline

| Kịch bản | Kết quả cần thấy |
| --- | --- |
| Đỏ có hai phiếu `cầu`, một phiếu `giữa`. Một người đổi từ `cầu` sang `sông`. Xanh chọn `sông`. | Bên đỏ còn ba tuyến hòa 1–1–1 và được phân giải theo thứ tự của lượt. Bên xanh xuất quân tại Bến Sông. Mỗi phe nhận tối đa một đợt. |
| Chưa chọn phe, spam cùng lệnh, gửi lại cùng ID, đổi phiếu sát giờ chốt, gửi đúng tick chốt. | Mỗi người chỉ giữ lựa chọn hợp lệ mới nhất, tổng phiếu không bị nhân đôi, hạn chốt và lý do từ chối đúng như đặc tả. |
| Pause giữa lượt, hết giờ/kết thúc sớm, mở vòng mới, phe không có phiếu hoặc sát trần quân. | Đồng hồ và tiến độ dừng khi pause. Vòng mới có dữ liệu mới. Kết quả spawn đúng số chỗ trống. Lượt chưa chốt bị hủy khi trận kết thúc. |
| Hai phe cùng vào vùng cờ, một bên rời đi, quân trụ lại bị hạ hoặc giữ đủ 30 tick. | Tiến độ xuất hiện và reset đúng. Cờ chỉ trao thưởng một lần, đúng phe và đúng tuyến. Khi cờ và lượt phiếu trùng tick, thứ tự cấp quân ổn định. |
| Restart Rust trước và sau tick chốt với PostgreSQL, thử cả khi checkpoint tụt sau tick lệnh đã commit. | Khôi phục phiếu, trạng thái cờ và quân đúng tại tick khôi phục. Chạy tiếp đến cùng mốc cho cùng kết quả, không nhân đôi viện binh. Vòng v1 vẫn phát lại được. |
| Mất kết nối trình duyệt, nhiều phiếu cùng tick và chạy bản `?obs=1` ở khung 1080×1920 và khung điện thoại. | Snapshot khôi phục đúng lượt/cờ. Người xem thấy cách chọn phe, cách điều quân và kết quả. HUD không che khu vực quân giao chiến. |
| Chạy hồi quy `cargo test --workspace`, `pnpm test:mock-flow` và `pnpm build:game`. | Luồng chọn phe, quà giả lập gọi lính và màn trận cũ vẫn chạy. Bổ sung kịch bản riêng cho điều quân và tranh chấp cờ. |

Buổi thử gameplay dùng một trận local. Cho vài người thử lần lượt tự chọn phe, bỏ phiếu và đổi tuyến. Quan sát họ có hiểu đợt quân đi đâu, nhận ra vì sao cờ bị tranh chấp và chủ động đổi tuyến theo diễn biến hay không.

Phạm vi Phase 5A kết thúc ở cơ chế bình luận, một mục tiêu và màn hiển thị tương ứng. Tướng mới, nâng cấp quà lớn, âm thanh, bảng xếp hạng và tích hợp LIVE thuộc các đợt khác.
