# KINGDOM CLASH — Hợp đồng sự kiện v1

**Trạng thái:** Hợp đồng đã triển khai cho nguồn **mock** và snapshot Socket.IO. Adapter TikTok LIVE thật chưa có; không giả định webhook, ID quà hoặc trường combo của TikTok tương đương dữ liệu mẫu.

## 1. Đầu vào HTTP mô phỏng

`POST /api/dev/events` chỉ tồn tại khi `KC_DEV_MODE=true`. Gửi `Content-Type: application/json`.

```json
{"version":1,"event_id":"comment-0001","user_id":"viewer-42","kind":"comment","comment":"#red"}
```

```json
{"version":1,"event_id":"gift-0002","user_id":"viewer-42","kind":"gift","gift_id":"demo_soldier","count":2}
```

| Trường | Quy tắc v1 |
| --- | --- |
| `version` | **Bắt buộc**, số nguyên `1`. Version khác trả `unsupported_version`. |
| `event_id` | **Bắt buộc**, chuỗi UTF-8 1..128 byte, không có khoảng trắng đầu/cuối. Ổn định và duy nhất cho từng sự kiện nguồn. |
| `user_id` | **Bắt buộc**, chuỗi UTF-8 1..128 byte, không có khoảng trắng đầu/cuối. Dùng để giữ phe trong một vòng. |
| `kind` | **Bắt buộc**, `comment` hoặc `gift`. |
| `comment` | Chỉ có ở `kind=comment`, chuỗi không chỉ gồm khoảng trắng, tối đa 256 byte. |
| `gift_id` | Chỉ có ở `kind=gift`, chuỗi 1..128 byte, không có khoảng trắng đầu/cuối. Bản mock nhận ID `demo_*` và ID trong `config/mock-tiktok-gifts.json`. |
| `count` | Với gift: số nguyên 1..20, mặc định 1 nếu bỏ qua. Với comment: phải là 1 (hoặc bỏ qua). Là **số lượng mới của sự kiện**, không phải tổng combo lũy kế. |

Không nhận trường lạ, trộn trường comment/gift hoặc payload sai kiểu. `source` **không** lấy từ request này: server gán cố định `mock`. Khi có adapter LIVE được duyệt, adapter phải tạo khóa sự kiện nguồn ổn định, đổi combo tích lũy thành `count` tăng thêm và đi qua cùng validation/mapping; không dùng ghép tên người xem + thời gian làm khóa chống trùng.

## 2. Response HTTP

Response v1 có dạng `{"version":1,"status":"accepted|ignored","reason":"reason_code"}`.

| HTTP | `status` | Ý nghĩa |
| --- | --- | --- |
| `200` | `accepted` | Sự kiện hợp lệ, đã commit vào PostgreSQL (nếu cấu hình) và action đã áp dụng. |
| `200` | `ignored` | Payload đúng dạng nhưng không tạo action: trùng ID, bình luận khác lệnh, chưa chọn phe, phe đã khóa, quà không hỗ trợ, trận đã kết thúc. Sự kiện mới dạng này vẫn được lưu cùng lý do. |
| `400` | `ignored` | JSON sai/không đúng schema (`invalid_json`) hoặc validation từ chối (`unsupported_version`, `invalid_*`, `count_must_be_1_to_20`). Không ghi database. |
| `503` | `ignored` | `database_unavailable`; transaction không commit, engine không nhận action. Client có thể thử lại cùng `event_id`. |

Reason code gameplay hiện có: `team_selected`, `already_on_team`, `team_locked`, `comment_not_command`, `team_required`, `gift_applied`, `unknown_gift`, `invalid_gift_count`, `match_finished`, `duplicate_event`. `gift_applied` xác nhận lệnh hợp lệ, không bảo đảm hiệu ứng nhìn thấy nếu đã chạm trần quân/HP hoặc không có mục tiêu.

Luật trận từ v2 nhận lệnh tuyến qua `kind=comment` với nội dung `cầu/cau`, `giữa/giua` hoặc `sông/song`. `vote_recorded` là phiếu mới hoặc phiếu đã đổi tuyến. `vote_closed`, `vote_unchanged`, `vote_paused` và `team_required` là các phản hồi bỏ qua. `duplicate_event` có ưu tiên như với các sự kiện hiện có.

Từ luật v3, Galaxy và Lion là quà mock triệu hồi lính khổng lồ với `count=1`. Hai quà này trả thêm các lý do bỏ qua `giant_paused`, `giant_team_cap` hoặc `unit_cap_reached`, tùy trạng thái trận. Quà lớn được chấp nhận với `gift_applied` khi đã tạo một quân. Cú pháp đầu vào và khóa chống trùng giữ nguyên.

Từ luật v7, bình luận `đổi cầu/doi cau` và `đổi sông/doi song` dùng lượt Đổi cánh. Server chuẩn hóa chữ thường và khoảng trắng. `flank_vote_recorded` xác nhận phiếu mới hoặc đổi hướng. `flank_vote_closed`, `flank_vote_unchanged` và `flank_vote_paused` lần lượt báo ngoài giờ, lặp cùng hướng và đang pause. `team_required`, `duplicate_event` và `match_finished` dùng chung với luồng hiện có.

## 3. Chống trùng, thứ tự và ranh giới trận

- Khóa idempotency là `(source, event_id)`. Với PostgreSQL, unique constraint trên `ingested_events` là nguồn sự thật qua restart và nhiều vòng; RAM mode chỉ giữ khóa trong tiến trình.
- Một transaction chèn sự kiện và toàn bộ action theo thứ tự, rồi commit **trước** khi engine thay đổi RAM. Action chọn phe cũng được lưu để phát lại trước quà sau restart.
- Server sở hữu một trận tại một thời điểm và xử lý endpoint/tick dưới cùng mutex. Tick của action là `match_state.tick` khi server chấp nhận request. Không dùng timestamp do client tự khai báo để chọn vòng.
- Sự kiện đến trong màn kết quả được ghi `match_finished` vào vòng cũ và không chuyển sang vòng mới. Gửi lại ID đó ở vòng sau vẫn là trùng.

## 4. Socket.IO từ server tới game

Namespace `/`, sự kiện **`match.snapshot.v1`**. Server gửi ngay khi kết nối và khoảng mỗi **200 ms**. Payload chính:

```json
{
  "version": 1,
  "paused": false,
  "rules": {"version":1,"base_hp":1000,"max_ticks":1800,"wave_every_ticks":80,"max_units_per_team":150},
  "match_state": {
    "round": 1,
    "tick": 0,
    "red_base_hp": 1000,
    "blue_base_hp": 1000,
    "units": [],
    "outcome": null
  }
}
```

`outcome` là `null`, `red`, `blue` hoặc `draw`. `units` là trạng thái có thẩm quyền từ Rust. Client bỏ snapshot cũ hơn theo `(round, tick)`, dùng snapshot mới nhất để nội suy hình ảnh; khi reconnect nhận lại trạng thái đầy đủ. `GET /api/matches/current` trả cùng dạng snapshot để tải ban đầu. Frontend không tính sát thương/kết quả.

Vòng từ luật v2 có thêm `rules.phase_5a` và `match_state.reinforcements`. Số phiên bản của snapshot vẫn là 1. Trạng thái bổ sung gồm:

- `vote` đang mở hoặc `null`. Khi mở có `index` tính từ 0, `close_tick` và các mảng chỉ số phiếu `red`, `blue` theo thứ tự `top/middle/bottom`.
- `last_vote` là kết quả gần nhất hoặc `null`. Có `index`, `tick` chốt và kết quả riêng từng phe. Kết quả phe là `{lane, spawned}` hoặc `null` khi phe có 0 phiếu. `spawned` là số quân thực sự xuất.
- `flag.status` có giá trị `waiting`, `empty`, `contested`, `holding` hoặc `captured`. `holding` gửi thêm `team` và `ticks`. `captured` gửi thêm `team`, `tick` và `spawned`.
- `revision` tăng theo mỗi lần ghi hoặc đổi phiếu hợp lệ trong vòng. Client dùng `(round, tick, revision)` để loại snapshot biểu quyết cũ, rồi dùng snapshot đầu tiên của phiên Socket.IO mới làm mốc khi kết nối lại. Snapshot công khai chỉ có tổng phiếu.

Từ luật v3, `rules.phase_5b` lưu thông số lính khổng lồ. Hai loại quân mới là `giant_guard` và `giant_warlord`. Các quân này có trường `giant` chứa `max_hp`, `expires_tick`, `sequence` và `windup`. `windup` có thể là `null` hoặc chứa `starts_tick`, `impact_tick` và `area` gồm `origin_x`, `min_x`, `max_x`. Tọa độ hai mép công bố theo logic và renderer giới hạn vùng hiển thị vào biên sân.

`match_state.giant_impacts` có thể xuất hiện khi có tín hiệu tung đòn trong 10 tick gần nhất. Mỗi phần tử có `unit_id`, `sequence`, `tick`, `kind`, `lane`, `team`, `area` và `hit_count`. Dùng bộ `(round, unit_id, sequence)` để phát hiệu ứng một lần. Snapshot đầu từ phiên Socket.IO mới khôi phục trạng thái báo đòn và đánh dấu tín hiệu cũ đã thấy.

Vòng từ luật v4 có thêm `series` ở cấp snapshot. Trường này có các giá trị `id` của loạt, `slot` từ 1 đến 3, `attempt` từ 1, `red_wins`, `blue_wins` và `winner` khi đã chốt loạt. `games` liệt kê những lượt phân thắng bại theo thứ tự. `draws` có ba bộ đếm số lần hòa theo lượt.

`series.recap` chỉ có trong màn kết quả, gồm `outcome`, `remaining_seconds`, `highlight` và `awards` của trận. `series.highlight` và `series.awards` là thống kê cả loạt sau khi có đội thắng. Điểm nổi bật chứa mốc thua sâu nhất và mốc vượt lên, mỗi mốc có tick và HP hai bên. Danh hiệu chứa biệt danh mock, phe và điểm. ID người xem nội bộ chỉ dùng phía server. Vòng v1–v3 không có trường `series`.

Từ luật v5, `rules.phase_5d` chứa `spawn_tick`, `expires_tick`, `spawn_x`, hai mốc `red_goal_x` và `blue_goal_x`, `radius` và `speed`. `match_state.supply_cart` có `x`, `red_units`, `blue_units` và `status`. Trường này được bỏ qua khi luật cũ đang chạy hoặc giới hạn tick của trận không vượt mốc mở xe.

- `waiting` là đang chờ mở. `active` gửi thêm `control` bằng `idle`, `contested`, `red` hoặc `blue`. Số quân là số đã xét ngay trước bước di chuyển ở tick đó. Tick mở xe có số quân bằng 0, xét quyền từ tick sau.
- `delivered` gửi `team`, `tick` và `spawned`, kể cả khi đội hình đã đầy. `expired` gửi tick hết hạn. `closed` là trận đã đóng mục tiêu đang chờ hoặc đang hoạt động.
- HTTP và Socket.IO dùng chung trạng thái này. Client nội suy vị trí xe và hiển thị kết quả gần nhất từ tick đã ghi.

Từ luật v6, `rules.phase_5e` chứa `final_ticks`, `zone_width`, `min_attackers`, `hold_ticks`, `warning_ticks`, `bonus_ticks` và `bonus_percent`. `match_state.stone_bridge` chứa `opens_tick` và mảng `gates`, lần lượt là cổng `red` và `blue`. Cả hai trường Phase 5E đều vắng mặt ở luật v1–v5.

- Mỗi cổng gửi `owner`, `attackers`, `defenders`, `pressure_ticks` và `status`. Số quân lấy từ bước xét sau combat và trước khi cấp quân thưởng. `waiting` chờ mở, `ready` đã mở với tiến độ 0, `pressured` đang ép và `warning` là sắp vỡ.
- `breached` và `spent` gửi thêm `breached_tick` và `bonus_ends_tick`. Tăng sát thương từ tick sau khi vỡ đến hết `bonus_ends_tick`. Trận đã kết thúc đặt cổng vỡ thành `spent`, cổng chưa vỡ thành `closed`. Mốc đã gửi là thời hạn dự kiến, có thể bị cắt ngắn khi trận kết thúc.
- HTTP và Socket.IO dùng chung snapshot v1. Client lấy thanh ép và đồng hồ từ trạng thái server, phát hiệu ứng vỡ khi thấy chuyển tiếp trong cùng phiên kết nối và cùng trận.

Từ luật v7, `rules.phase_5f` lưu ba mốc tương đối so với cuối trận (`opens_before_end`, `closes_before_end`, `moves_before_end`), `min_x`, `max_x` và `max_units`. `match_state.flank_switch` được bỏ qua với luật cũ hoặc khi trận quá ngắn để mở lượt.

- Trạng thái Đổi cánh có `opens_tick`, `closes_tick`, `moves_tick`, `revision`, `status` và dữ liệu riêng `red`, `blue`. Các giá trị `status` là `waiting`, `open`, `announced`, `resolved` và `cancelled`.
- Mỗi phe gửi tổng phiếu `top`, `bottom`, hướng thắng `target` (`top`, `bottom` hoặc `null`) và `result`. Kết quả là `null` khi đang chờ hoặc gồm `tick` và `outcome` (`no_votes`, `tied`, `insufficient`, `transferred`). Kết quả `transferred` kèm `unit_ids` theo thứ tự Rust chọn. Các đơn vị đó giữ ID cũ trong `units` và có tuyến mới từ tick chuyển.
- Client dùng tổng revision của Điều quân và Đổi cánh để sắp thứ tự snapshot trong cùng tick. Ở kết nối mới, snapshot đầu tiên dựng đúng hướng hoặc kết quả hiện có. Payload công khai dùng tổng phiếu và ID đơn vị, còn phiếu của từng người nằm trong PostgreSQL.

Snapshot có thêm `battle_cue` khi Admin đang phát hiệu lệnh. Trường gồm `id`, `kind`, `team`, `lane` và `remaining_ms`. Client hiện thông báo cùng hiệu ứng theo loại, dùng thời gian còn lại để tắt sau khi hết hạn. Hiệu lệnh mới thay hiệu lệnh cũ. Trường này được bỏ qua khi hết hạn, kết thúc trận hoặc restart Rust.

## 5. Thông báo quà mẫu tới màn phát

Rust phát `match.gift.v1` trong namespace `/` sau khi xử lý thành công một quà từ nguồn mock. Payload gồm `version`, `round`, `team`, `gift_id` và `count`. Ví dụ:

```json
{"version":1,"round":2,"team":"red","gift_id":"5655","count":1}
```

Thông báo phục vụ hiệu ứng và bảng tác động. Khi tạo lính khổng lồ trong luật v3, gói tin có thêm `giant_kind` để xác định đúng đơn vị. Quà trùng hoặc bị bỏ qua sẽ không phát thông báo. Payload không chứa mã người xem. Thông báo gửi theo thời gian thực và không phát lại khi kết nối lại. Số quân, sát thương và HP vẫn do snapshot Rust quyết định.

## 6. Chưa có trong v1

Chưa phát `match.delta.v1`, `match.effect.v1`, `match.result.v1` hoặc `source.status.v1`. Chưa có API chính thức cho adapter LIVE, xác thực nguồn, chữ ký, rate limit, lịch sử đóng góp hay cursor đọc log. Không dùng endpoint mock như cổng công khai cho TikTok LIVE.
