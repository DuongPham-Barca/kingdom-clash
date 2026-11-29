# KINGDOM CLASH — Kiến trúc và cấu trúc dự án

**Ngày lập:** 29/11/2026  
**Trạng thái:** Thiết kế trước khi viết mã  
**Phạm vi bản đầu:** Một tài khoản phát LIVE, một trận đang chạy tại một thời điểm, hai phe và ba tuyến.

> Cây thư mục bên dưới là cấu trúc **dự kiến tạo khi bắt đầu code**. Tài liệu này không tuyên bố các module đã được triển khai.

## 1. Quyết định kiến trúc

1. **Rust giữ trạng thái trận có thẩm quyền.** Mọi di chuyển, tìm mục tiêu, sát thương, kỹ năng và thắng thua được tính trong `game-core`. Phaser chỉ hiển thị trạng thái và hiệu ứng.
2. **Đầu vào LIVE đi qua adapter.** Bình luận/quà TikTok và dữ liệu mô phỏng đều chuyển thành cùng một hợp đồng sự kiện nội bộ. Chưa gắn game engine với thư viện TikTok cụ thể.
3. **Mỗi trận xử lý lệnh theo thứ tự.** Một tiến trình sở hữu trận, nhận lệnh đã chuẩn hóa và áp dụng ở nhịp mô phỏng cố định. Bản đầu chưa cần nhiều worker cùng sửa một trận.
4. **PostgreSQL lưu dữ liệu cần khôi phục và đối chiếu.** Vị trí từng quân trong từng khung hình ở RAM; cấu hình, lệnh đã chấp nhận, kết quả và đóng góp được lưu bền vững.
5. **Realtime dùng Socket.IO.** Server Rust dự kiến dùng Axum/Tokio và `socketioxide`, còn Phaser/dashboard dùng client TypeScript. Tương thích giao thức được kiểm tra ở giai đoạn đầu.
6. **Không đưa BullMQ vào backend Rust.** Khi cần tách tiến trình hoặc nhiều trận, cân nhắc Redis Streams. Bản đầu dùng hàng đợi tuần tự trong tiến trình và nhật ký lệnh ở PostgreSQL.
7. **Figma Make hiện tại là tham chiếu hình ảnh.** Màn phát thực phải đủ khung 9:16 trên điện thoại. Bản Figma hiện tại còn lỗi canvas 540 px bị cắt trong khung 374 px ở viewport 390 px; lỗi này là tiêu chí nghiệm thu của renderer.

## 2. Sơ đồ thành phần

```text
                          ┌─────────────────────────────┐
                          │ TikTok LIVE / nguồn được duyệt│
                          └──────────────┬──────────────┘
                                         │
                           ┌─────────────▼─────────────┐
                           │ tiktok-adapter (Rust)       │
                           │ hoặc mock-event-source     │
                           └─────────────┬─────────────┘
                                         │ EventEnvelope
                           ┌─────────────▼─────────────┐
                           │ event-gateway              │
                           │ chuẩn hóa, chống trùng     │
                           └─────────────┬─────────────┘
                                         │ AcceptedEvent
                           ┌─────────────▼─────────────┐
                           │ gift-engine / comment rules│
                           │ sự kiện → lệnh trận        │
                           └─────────────┬─────────────┘
                                         │ MatchCommand
           ┌─────────────────────────────▼────────────────────────────┐
           │ server Rust: điều phối trận + game-core                  │
           │ nhịp cố định, trạng thái có thẩm quyền, kết quả          │
           └───────────────┬──────────────────────────┬────────────────┘
                           │                          │
                  PostgreSQL: lệnh,              Socket.IO: snapshot,
                  cấu hình, kết quả              thay đổi, thông báo
                                                      │
                                      ┌───────────────┴───────────────┐
                                      ▼                               ▼
                              Phaser / OBS                    Next.js dashboard
```

### Ranh giới quan trọng

- `game-core` không gọi mạng, không truy cập database, không biết TikTok/OBS/Phaser. Hàm chính có dạng `step(state, commands, tick) -> state + domain_events`.
- `gift-engine` chỉ quyết định một sự kiện quà hợp lệ tạo lệnh nào; không trực tiếp thay HP hoặc tạo quân.
- `event-gateway` cấp khóa chống trùng và chuẩn hóa thời gian, số lượng, người gửi; không quyết định luật chiến đấu.
- `server` sở hữu vòng đời trận, nhận lệnh, lưu nhật ký và phát trạng thái. Không để browser tự quyết định kết quả.
- `tiktok-adapter` là cổng thay thế được. Nếu phương thức truy cập chính thức/chấp thuận thay đổi, phần còn lại của game không cần viết lại.

## 3. Cấu trúc thư mục và file dự kiến

```text
kingdom-clash/
├── PLAN.md                         # Kế hoạch tổng thể đã có
├── README.md                       # Cài đặt, chạy thử, giới hạn
├── Cargo.toml                      # Rust workspace
├── Cargo.lock                      # Khóa phiên bản Rust
├── package.json                    # Script frontend ở repo root
├── pnpm-workspace.yaml             # Workspace TypeScript
├── .env.example                    # Tên biến môi trường, không có secret
├── .gitignore
├── docker-compose.yml              # Server, PostgreSQL; Redis khi cần
│
├── apps/
│   ├── server/                    # Rust binary: API + trận + realtime
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── main.rs             # Khởi động, shutdown
│   │       ├── app.rs              # Ghép dependencies và router
│   │       ├── config.rs           # Đọc/kiểm tra cấu hình runtime
│   │       ├── api/                # Health, trận, cấu hình, điều khiển
│   │       ├── realtime/           # Socket.IO, snapshot, delta, reconnect
│   │       ├── match_runner/       # Vòng lặp nhịp cố định, hàng đợi lệnh
│   │       └── auth/               # Bảo vệ API vận hành
│   ├── tiktok-adapter/             # Rust binary; chỉ thêm sau khi xác minh quyền
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── main.rs
│   │       ├── source.rs           # Giao diện nguồn sự kiện LIVE
│   │       └── reconnect.rs        # Kết nối lại, báo trạng thái
│   ├── game/                       # Phaser 3 + TypeScript, nguồn cho OBS
│   │   ├── package.json
│   │   ├── public/assets/          # Hình, sprite sheet, âm thanh có giấy phép
│   │   └── src/
│   │       ├── main.ts
│   │       ├── scenes/             # Boot, battle, result
│   │       ├── entities/           # Hiển thị quân, tướng, căn cứ
│   │       ├── hud/                # HP, timer, quà, đóng góp, trạng thái
│   │       ├── net/                # Socket.IO client, đồng bộ trạng thái
│   │       └── theme/              # Màu, chữ, khoảng cách từ thiết kế
│   └── dashboard/                  # Next.js + TypeScript
│       ├── package.json
│       └── src/
│           ├── app/               # Trang tổng quan, trận, quà, nhật ký
│           ├── components/        # Bảng, form, trạng thái nguồn
│           └── lib/               # API client, realtime client
│
├── crates/
│   ├── game-core/                  # Rust library: mô phỏng thuần
│   │   └── src/
│   │       ├── model.rs           # Team, lane, unit, hero, base, match
│   │       ├── rules.rs           # Chỉ số và ràng buộc luật
│   │       ├── tick.rs            # Một bước mô phỏng
│   │       ├── movement.rs
│   │       ├── targeting.rs
│   │       ├── combat.rs
│   │       ├── abilities.rs
│   │       ├── victory.rs
│   │       └── replay.rs          # Tái hiện từ seed + lệnh
│   ├── gift-engine/                # Rust library: quà → lệnh trận
│   │   └── src/
│   │       ├── mapping.rs
│   │       ├── combo.rs
│   │       └── limits.rs
│   ├── event-gateway/              # Rust library: định dạng nguồn → nội bộ
│   │   └── src/
│   │       ├── envelope.rs
│   │       ├── normalize.rs
│   │       └── dedupe.rs
│   ├── persistence/                # Rust library: truy cập PostgreSQL
│   │   └── src/
│   │       ├── matches.rs
│   │       ├── events.rs
│   │       ├── commands.rs
│   │       ├── contributions.rs
│   │       └── config.rs
│   └── contracts/                  # Rust types + schema cho client TS
│       ├── src/lib.rs
│       └── schemas/                # JSON Schema/OpenAPI được sinh hoặc kiểm tra
│
├── config/
│   ├── rules.example.json         # Chỉ số mẫu có version
│   └── gifts.example.json         # Ánh xạ quà mẫu; ID thật xác minh sau
├── db/
│   ├── migrations/                # SQL migration có thứ tự
│   └── seeds/                     # Chỉ dữ liệu demo
├── tests/
│   ├── integration/               # Server ↔ DB ↔ realtime
│   ├── fixtures/                  # Event/match mẫu đã khử thông tin nhạy cảm
│   └── load/                      # Nhiều quân, nhiều sự kiện
├── docs/
│   ├── ARCHITECTURE.md            # Tài liệu này
│   ├── GAME_RULES.md              # Viết sau kiến trúc, trước gameplay
│   ├── EVENT_CONTRACT.md          # Định dạng sự kiện và phiên bản
│   ├── DATABASE.md                # Schema chi tiết + migration
│   ├── DESIGN_NOTES.md            # Figma, tài nguyên, lỗi cắt khung
│   └── RUNBOOK.md                 # Vận hành, sự cố, khôi phục
└── scripts/                       # Script dev và kiểm tra không chứa bí mật
```

Tạo file theo nhu cầu của từng giai đoạn. Cây trên là **đích tổ chức**, không phải lệnh tạo tất cả file rỗng ngay từ đầu.

## 4. Có cần thiết kế database không?

**Có.** Dù trận chạy trong RAM, game vẫn phải giữ cấu hình quà, kết quả, đóng góp, nhật ký sự kiện và dữ liệu khôi phục. Nếu đợi đến cuối mới thiết kế database, việc chống nhận quà hai lần và phát lại trận sẽ rất khó sửa. Trước khi code chỉ cần **schema tối thiểu và quy tắc dữ liệu**; migration SQL sẽ được viết cùng với tính năng đầu tiên cần lưu trữ.

### Dữ liệu chỉ giữ trong RAM khi trận đang chạy

- Vị trí/tốc độ từng quân ở từng nhịp, mục tiêu hiện tại, hiệu ứng hình ảnh ngắn hạn.
- Hàng đợi sự kiện chưa đến nhịp áp dụng, cache trạng thái gửi cho client.
- Bộ đếm FPS và trạng thái tạm thời của OBS (nếu có kết nối giám sát).

### Dữ liệu phải lưu bền vững

- Phiên LIVE, cấu hình luật và ánh xạ quà đang dùng.
- Sự kiện LIVE đã tiếp nhận và kết quả chống trùng.
- Lệnh được chấp nhận vào trận, thứ tự và nhịp áp dụng.
- Thời điểm bắt đầu/kết thúc trận, phe thắng, thống kê và đóng góp của người xem.

## 5. Schema PostgreSQL tối thiểu dự kiến

| Bảng | Cột chính dự kiến | Mục đích / ràng buộc |
| --- | --- | --- |
| `live_sessions` | `id`, `source`, `room_id`, `status`, `started_at`, `ended_at` | Một phiên phát; `room_id` do nguồn cấp, có thể trống khi mô phỏng |
| `rulesets` | `id`, `version`, `config_json`, `checksum`, `created_at` | Bản luật bất biến sau khi được dùng cho trận; snapshot cấu hình để phát lại |
| `gift_mapping_sets` | `id`, `version`, `mapping_json`, `checksum`, `created_at` | Toàn bộ bảng quà → lệnh theo phiên bản; tên/giá mẫu không phải sự thật nguồn |
| `matches` | `id`, `session_id`, `round_no`, `status`, `ruleset_id`, `mapping_set_id`, `rng_seed`, `started_at`, `ended_at`, `winner`, `red_base_hp`, `blue_base_hp` | Trận và kết quả; unique `(session_id, round_no)` |
| `ingested_events` | `id`, `session_id`, `source`, `source_event_key`, `event_type`, `occurred_at`, `received_at`, `actor_key`, `display_name`, `payload_json`, `status` | Sự kiện chuẩn hóa, chống trùng bằng unique `(session_id, source, source_event_key)` |
| `match_commands` | `id`, `match_id`, `seq_no`, `tick_no`, `source_event_id`, `command_type`, `payload_json`, `created_at` | Nhật ký lệnh có thứ tự; unique `(match_id, seq_no)` và khóa chống áp dụng trùng theo chính sách lệnh |
| `match_contributions` | `match_id`, `actor_key`, `display_name`, `team`, `score`, `gift_count`, `comment_count` | Bảng đóng góp cuối trận; unique `(match_id, actor_key)` |

### Quy tắc dữ liệu

- ID nội bộ dùng UUID. Mã sự kiện từ nền tảng có thể thiếu hoặc thay đổi định dạng; `event-gateway` phải tạo `source_event_key` theo hợp đồng riêng cho từng adapter và ghi nguồn tạo khóa. Không coi ghép tên người gửi + thời gian là đủ để chống trùng.
- `matches` giữ phiên bản luật, bảng quà và seed. Cùng nhật ký `match_commands`, có thể phát lại trận để điều tra lỗi.
- Ghi `match_commands` bền vững **trước khi** áp dụng vào engine. Nếu server dừng sau khi ghi, lúc khởi động lại phát lại lệnh; nếu nguồn gửi lại, khóa chống trùng ngăn áp dụng lần hai.
- `ingested_events.status` tối thiểu có `pending`, `accepted`, `ignored`, `failed`, cùng mã lý do. Sự kiện cuối trận hoặc sai ID quà được ghi rõ vì sao không tác động.
- Không ghi trạng thái từng quân mỗi khung hình vào PostgreSQL. Nếu phát lại từ đầu quá chậm, bổ sung `match_snapshots` theo nhịp có kiểm soát ở giai đoạn sau.
- Chỉ lưu những trường cần cho vận hành và đối soát. Không mặc định giữ toàn bộ payload thô hoặc thông tin người xem vô thời hạn; thời gian lưu và cách xóa được xác định trong `docs/DATABASE.md` theo chính sách áp dụng.
- Database không phải bộ đếm tiền/quà thực tế của TikTok. Giá quà và doanh thu không được suy ra từ số liệu mẫu trong Figma.

## 6. Hợp đồng sự kiện và realtime

### Đầu vào nội bộ

```text
EventEnvelope v1:
  source, session_id, source_event_key, occurred_at, received_at,
  actor_key, display_name, kind(comment|gift|system), payload

MatchCommand v1:
  match_id, source_event_id?, command_type, team, lane?, params
```

- Bình luận chọn phe và quà được chuẩn hóa trước khi vào trận. Lệnh không hợp lệ có lý do từ chối.
- Quà gửi theo chuỗi/combo có quy tắc xác định số lần kích hoạt; không tự nhân quà dựa trên một trường chưa được kiểm chứng của adapter.
- Khi sự kiện đến đúng lúc chuyển trận, server dùng mốc thời gian **nhận và chấp nhận lệnh** theo quy tắc đã ghi trong `GAME_RULES.md` để gán trận; không để client quyết định.

### Đầu ra Socket.IO

| Sự kiện | Dữ liệu | Khi dùng |
| --- | --- | --- |
| `match.snapshot.v1` | Trạng thái đầy đủ, `tick_no`, `match_id` | Client mới vào hoặc kết nối lại |
| `match.delta.v1` | Thay đổi từ tick trước, `tick_no` | Cập nhật liên tục với nhịp gửi được cấu hình |
| `match.effect.v1` | Tác động quà/kỹ năng đã được engine chấp nhận | Hiệu ứng hình ảnh và thông báo |
| `match.result.v1` | Phe thắng, HP, thống kê, thời gian trận kế tiếp | Màn kết quả |
| `source.status.v1` | Trạng thái adapter, thời điểm nhận gần nhất, lỗi | Dashboard và cảnh báo |

Client bỏ delta sai thứ tự và yêu cầu snapshot mới. Payload có phiên bản để thay đổi hợp đồng mà không làm hỏng client cũ. Tốc độ nhịp mô phỏng và nhịp gửi trạng thái là hai cấu hình riêng; sẽ chốt sau benchmark trên máy phát mục tiêu.

## 7. API và bảo mật

- `GET /health/live`, `GET /health/ready`: tình trạng tiến trình và phụ thuộc.
- `GET /api/matches/current`, `GET /api/matches/:id`: trạng thái và kết quả đọc được.
- `GET /api/config`, `PUT /api/config`: cấu hình có kiểm tra schema và phiên bản; chỉ admin được sửa.
- `POST /api/control/pause|resume|end`: thao tác vận hành có xác thực và audit log.
- `POST /api/dev/events`: chỉ bật trong môi trường phát triển để phát sự kiện mô phỏng; không công khai ở production.
- OBS Browser Source chỉ nhận dữ liệu xem trận; không có token admin trong URL, localStorage hay bundle frontend của game.
- Secret của adapter và database ở biến môi trường/secret store, không nằm trong Git hoặc file thiết kế.

## 8. Thứ tự triển khai sau tài liệu này

1. Viết `docs/GAME_RULES.md`: chỉ số, luật nhịp trận, chọn phe, bảng quà mẫu, tie-break và giới hạn.
2. Viết `docs/EVENT_CONTRACT.md` và `docs/DATABASE.md` đủ để tạo migration đầu tiên.
3. Cài Rust toolchain trong WSL; tạo workspace và `game-core` thuần Rust. Chạy test mô phỏng trước khi dựng API.
4. Thêm server, PostgreSQL và realtime; kiểm thử phát lại/chống trùng bằng sự kiện mô phỏng.
5. Dựng Phaser theo Figma, kiểm tra đủ khung 9:16 trên điện thoại; sau đó làm dashboard.
6. Tích hợp nguồn TikTok LIVE đã được xác minh và thử phiên thật.

## 9. Quyết định còn mở

| Quyết định | Cần chốt khi nào |
| --- | --- |
| Phương thức nhận LIVE được phép dùng thương mại | Trước giai đoạn tích hợp thật |
| Thời lượng trận, chỉ số quân, trần quà và tie-break | Trước khi viết `game-core` |
| Nhịp mô phỏng, nhịp gửi trạng thái, giới hạn quân | Sau benchmark nguyên mẫu |
| Retention sự kiện và thông tin người xem | Trước khi mở LIVE công khai |
| Có cần Redis Streams hay nhiều tiến trình trận | Khi đo thấy một tiến trình không đáp ứng nhu cầu |

## 10. Tài liệu kỹ thuật tham chiếu

- [Socketioxide — Socket.IO server cho Rust](https://docs.rs/socketioxide/latest/socketioxide/)
- [Axum — HTTP và WebSocket examples](https://github.com/tokio-rs/axum/tree/main/examples)
- [SQLx — PostgreSQL cho Rust](https://github.com/launchbadge/sqlx)
- [OBS Browser Source](https://obsproject.com/kb/Browser-Source)
- [TikTok Gaming — LIVE Interactive Games](https://cp-game.tiktok.com/interactive-game-registration)
- [TikTok Developer Webhook Events](https://developers.tiktok.com/docs/en/webhooks-events)
