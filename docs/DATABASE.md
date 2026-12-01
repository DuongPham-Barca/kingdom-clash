# PostgreSQL — schema và khôi phục trận

**Trạng thái:** Đã triển khai cho một server, một trận hoạt động, nguồn sự kiện mô phỏng. Migrations ở `db/migrations/` và tự chạy khi server có `KC_DATABASE_URL`.

## Bảng dữ liệu

| Bảng | Dữ liệu chính | Ràng buộc |
| --- | --- | --- |
| `matches` | Số vòng, trạng thái, tick đã ghi, HP căn cứ, người thắng, thời gian, `rules_json`, `paused` | Chỉ một trận `active`; mỗi vòng có một bản luật cố định và `rules_json.version`. |
| `ingested_events` | ID sự kiện nguồn, người gửi, loại, payload, trạng thái, lý do, tick nhận | `UNIQUE(source, source_event_key)` chống áp dụng lại kể cả sau restart hoặc qua vòng mới. |
| `match_commands` | Hành động chọn phe hoặc lệnh game, tick và thứ tự | Tham chiếu đúng một sự kiện nguồn hoặc thao tác operator. Thứ tự action duy nhất theo nguồn. |
| `operator_actions` | Lệnh `pause`, `resume`, `spawn`, vòng, tick và thời gian | Điều khiển đồng hồ lưu cùng `matches.paused`. Lệnh `spawn` mang mã yêu cầu duy nhất và phiếu xác nhận. |

ID quà trong bản hiện tại là `demo_*`. Database này **không phải** sổ đối soát doanh thu hoặc quà thật từ TikTok.

## Ghi dữ liệu trước khi áp dụng

1. Server kiểm tra `EventInput`, tính hành động từ phe đã chọn và bảng quà mẫu.
2. Transaction chèn `ingested_events`, rồi chèn toàn bộ `match_commands` tương ứng. Nếu khóa nguồn đã tồn tại, trả `duplicate_event` và không chạm engine.
3. Commit thành công rồi mới áp dụng hành động vào RAM. Nếu transaction lỗi, API trả `503 database_unavailable`; trận không nhận hành động đó.
4. Vòng trận ghi tick/HP mỗi 10 tick (khoảng 1 giây) và ghi kết quả ngay khi kết thúc. Khi ghi tiến độ lỗi, vòng trận tạm dừng để không chạy tiếp với trạng thái chưa được lưu.

Một bình luận chọn phe được ghi thành hành động `SelectTeam`; quà được ghi thành `Game(Command)`. Vì vậy phe người xem cũng khôi phục được trước khi phát lại quà của họ.

Migration `0006_operator_spawn.sql` cho phép lệnh gọi lính tham chiếu `operator_actions`. Lệnh đã ghi được phát lại theo cùng thứ tự `(tick_no, id)` với quà mẫu. Gọi lính khi đội hình đầy chỉ ghi phiếu xác nhận có `spawned: 0`.

## Khởi động lại

- Server tìm trận `active` gần nhất, đọc `rules_json`, phát lại lệnh theo `(tick_no, id)` từ đầu trận, chạy engine đến tick đã ghi gần nhất và tái tạo phe người xem.
- Server đọc `matches.paused` sau khi phát lại; trận đang tạm dừng vẫn tạm dừng sau restart.
- Migration `0003_rules_version.sql` gắn `version=1` cho dữ liệu vòng cũ; server từ chối replay nếu gặp version luật chưa hỗ trợ.
- Nếu có lệnh đã commit nhưng tiến độ tick chưa kịp ghi, server vẫn phát lại tới tick của lệnh đó. Phần diễn biến tự động sau checkpoint gần nhất có thể lùi tối đa khoảng 1 giây; không mất lệnh đã commit.
- Khi không có trận `active`, server khôi phục tổng kết v4 mới nhất nếu trận đó đang đợi chuyển tiếp. Các trường hợp còn lại mở trận bằng luật mặc định hoặc cấu hình dev.
- Chỉ chạy **một server** cho một database hiện tại. Chưa có khóa chủ sở hữu tiến trình hoặc cơ chế nhiều worker cùng trận.

### Phát lại điều quân và cờ Trung Lộ

- Phiếu hợp lệ dùng loại hành động JSON `vote_lane` trong `match_commands`, gồm ID người xem nội bộ và tuyến. Mỗi hành động có một phiếu nguồn đã commit. Cơ chế chống trùng và thứ tự `(tick_no, id)` giữ nguyên.
- Trong replay, áp dụng phiếu ở tick nhận lệnh trước khi tiến sang tick tiếp theo. Luật v2 tái tạo đợt viện binh và thưởng cờ ngay trong engine. Hai kết quả tự sinh này không ghi thành lệnh spawn riêng.
- Schema hiện tại hỗ trợ trường JSON này. Vòng đang dở tiếp tục dùng `rules_json` đã lưu, kể cả khi còn ở v1. Trận tiếp theo dùng cấu hình mặc định của server tại lúc khởi động.

### Phát lại quà lớn trong luật v3

- Hành động quà `SummonGiant` lưu loại quân và phe trong JSON của `match_commands`. `rules_json.phase_5b` lưu các thông số cần tái tạo thời điểm hết hạn, lấy đà, hồi chiêu và kết quả đòn.
- Phase 5B dùng schema hiện tại. Engine phát lại các đòn từ lệnh triệu hồi và tick trận. Lệnh đã lưu của vòng v1/v2 vẫn sinh quân thường theo loại quân trong nhật ký.

### Loạt và tổng kết trong luật v4

- Migration `0005_series_recaps.sql` tạo `game_series` và liên kết trận với ID loạt, lượt, lần đánh lại và trận trước. Khóa duy nhất theo lượt/lần và liên kết trận trước giới hạn một trận tiếp theo. Một lượt chỉ có một bản ghi phân thắng bại.
- Chốt trận và ghi `recap_json` trong cùng thao tác nguyên tử. Tỷ số và danh hiệu loạt được dựng từ các tổng kết đã chốt, theo thứ tự trận. Khi chạy lại lệnh chốt đã commit, dùng bản tổng kết và đồng hồ đã lưu.
- Khởi động lại đọc các lựa chọn phe đã ghi trong loạt trước khi phát lại trận hiện tại. Điểm hỗ trợ dựa vào kết quả áp dụng nhóm lệnh của từng sự kiện, điểm điều quân dựa vào phiếu cuối lúc gửi viện binh. Bản phát lại tính cùng một đường chạy với mock.
- Khi đang hiện kết quả, `next_round_at_ms` giữ thời điểm mở trận tiếp theo hoặc `recap_remaining_ms` giữ khoảng thời gian đã pause. Pause/resume đổi hai trường cùng giao dịch nhật ký operator. Khi hết giờ chờ, tạo trận kế tiếp và liên kết trận trước trong một giao dịch.

### Xe tiếp tế, cổng Cầu Đá và Đổi cánh

- Cấu hình xe nằm trong `rules_json.phase_5d`. Cùng một bước tick dựng lại vị trí xe, phe hộ tống và đợt quân thưởng trong lần chạy trực tiếp hoặc phát lại. Xe không cần bản ghi hoặc migration riêng.
- Pause/resume lưu tick và HP hiện tại cùng giao dịch với nhật ký operator. Phát lại trận đang pause sẽ đến đúng tick đã dừng, kể cả khi tick đó nằm giữa hai checkpoint định kỳ.
- Cấu hình cổng nằm trong `rules_json.phase_5e` từ v6. Khi phát lại, Rust dựng tiến độ ép, tick vỡ, cửa sổ thưởng và sát thương theo tick. Cổng không cần bản ghi, lệnh lưu riêng hoặc migration.
- Từ v7, `rules_json.phase_5f` lưu lịch Đổi cánh và giới hạn chuyển quân. Phiếu hợp lệ ghi action `vote_flank` trong giao dịch sự kiện hiện có. Replay chốt phiếu và đổi tuyến ở cùng tick để dựng lại đúng ID quân chuyển. Dùng các bảng hiện có.
- Loạt đang dở tiếp tục dùng cấu hình đã lưu cho các trận kế tiếp. Loạt mới nhận luật mặc định v7.

## Kiểm tra local

```bash
docker compose up -d db
KC_DATABASE_URL=postgres://kingdom:kingdom_dev@localhost:25435/kingdom_clash KC_DEV_MODE=true cargo run -p kingdom-server
```

`KC_DEV_MATCH_TICKS=20` rút ngắn vòng **mới** trong dev để thử ghi kết quả. Vòng đang hoạt động luôn dùng `rules_json` đã lưu, dù biến môi trường đổi khi restart.

## Việc còn lại trước khi dùng LIVE thật

- Chính sách lưu/xóa payload bình luận và mã người xem; bản hiện tại giữ dữ liệu vô thời hạn.
- Phiên LIVE, nguồn adapter đã xác minh, bảng cấu hình quà có phiên bản, đóng góp người xem và danh tính operator trong audit điều khiển.
- Cơ chế một chủ sở hữu trận khi chạy nhiều tiến trình; backup/restore database và test tải.
- Snapshot có kiểm soát nếu thời gian phát lại từ đầu trận tăng đáng kể.
