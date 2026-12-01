'use client';

import { useCallback, useEffect, useState } from 'react';
import { BattleCues } from './battle-cues';
import { SpawnForm, laneNames, unitNames, type SpawnReceipt } from './spawn-form';

type MatchState = { round: number; tick: number; red_base_hp: number; blue_base_hp: number; outcome: 'red' | 'blue' | 'draw' | null; units: { team: 'red' | 'blue' }[] };
type Overview = { snapshot: { paused: boolean; rules: { base_hp: number; max_ticks: number }; match_state: MatchState }; source: { kind: string; status: string }; persistence: string };
type History = {
  matches: { round: number; status: string; tick: number; red_base_hp: number; blue_base_hp: number; winner: string | null; started_at: string }[];
  events: { id: number; round: number; actor_key: string; kind: string; status: string; reason: string; tick: number; received_at: string }[];
  operator_actions: { round: number; action: string; tick: number; created_at: string; details?: SpawnReceipt }[];
};

function operatorLabel({ action, details }: History['operator_actions'][number]) {
  if (action === 'spawn' && details) {
    const { team, kind, lane, count } = details.request;
    return `Gọi ${details.spawned}/${count} ${unitNames[kind].toLowerCase()} ${team === 'red' ? 'Đỏ' : 'Xanh'} · ${laneNames[lane]}`;
  }
  return action === 'pause' ? 'Tạm dừng' : action === 'resume' ? 'Tiếp tục' : 'Gọi lính';
}

const obsUrl = process.env.NEXT_PUBLIC_KC_OBS_URL || 'http://localhost:5173/?obs=1';

function clock(tick: number, max: number) {
  const seconds = Math.max(0, Math.ceil((max - tick) / 10));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export default function OperatorPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const [a, b] = await Promise.all([fetch('/api/overview', { cache: 'no-store' }), fetch('/api/history', { cache: 'no-store' })]);
      if (!a.ok) throw new Error(`Trạng thái: HTTP ${a.status}`);
      const current = await a.json() as Overview;
      setOverview(current);
      if (b.ok) setHistory(await b.json() as History);
      else setHistory(null);
      setError(b.ok ? '' : `Không đọc được lịch sử: HTTP ${b.status}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không kết nối được server.');
    }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 2000);
    return () => clearInterval(timer);
  }, [refresh]);
  async function control(action: 'pause' | 'resume') {
    setBusy(true);
    try {
      const response = await fetch('/api/control', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) });
      if (!response.ok) throw new Error(`Không thể ${action === 'pause' ? 'tạm dừng' : 'tiếp tục'}: HTTP ${response.status}`);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Lệnh thất bại.'); }
    finally { setBusy(false); }
  }
  const snapshot = overview?.snapshot;
  const match = snapshot?.match_state;
  const maxHp = snapshot?.rules.base_hp || 1000;
  return <main className="shell">
    <header className="topbar"><div><span className="eyebrow">OPERATOR CONTROL CENTER</span><h1>KINGDOM <em>CLASH</em></h1></div><div className="top-status"><span className="status-dot"/> Nguồn: {overview?.source.kind === 'mock' ? 'MÔ PHỎNG' : 'Đang chờ'}<small>{overview?.persistence === 'postgres' ? 'PostgreSQL' : 'Chưa có dữ liệu lưu'}</small></div></header>
    <div className="notice">◆ Phiên bản hiện tại nhận sự kiện mô phỏng. Chưa kết nối TikTok LIVE thật; chỉ số khán giả và OBS không được thu thập.</div>
    {error && <div className="error" role="alert">{error}</div>}
    <div className="layout">
      <section className="main-column">
        <article className="card match-card"><div className="section-head"><div><span className="eyebrow">TRẬN ĐANG DIỄN RA</span><h2>Vòng {match?.round ?? '—'}</h2></div><span className={`pill ${snapshot?.paused ? 'amber' : 'green'}`}>{snapshot?.paused ? 'TẠM DỪNG' : match ? match.outcome ? 'ĐÃ KẾT THÚC' : 'ĐANG CHẠY' : 'CHƯA KẾT NỐI'}</span></div>
          <div className="score"><div className="kingdom red"><div className="crest">♜</div><span>HỎA QUỐC</span><strong>{match?.red_base_hp ?? '—'}</strong><small>HP CĂN CỨ</small></div><div className="timer"><small>THỜI GIAN CÒN LẠI</small><strong>{match && snapshot ? clock(match.tick, snapshot.rules.max_ticks) : '--:--'}</strong><span>Tick {match?.tick ?? '—'}</span></div><div className="kingdom blue"><div className="crest">♜</div><span>THỦY QUỐC</span><strong>{match?.blue_base_hp ?? '—'}</strong><small>HP CĂN CỨ</small></div></div>
          <div className="bars"><div style={{ width: `${Math.max(0, Math.min(50, ((match?.red_base_hp ?? 0) / maxHp) * 50))}%` }}/><div style={{ width: `${Math.max(0, Math.min(50, ((match?.blue_base_hp ?? 0) / maxHp) * 50))}%` }}/></div>
          <div className="controls"><button disabled={!match || busy || snapshot?.paused} onClick={() => void control('pause')}>Ⅱ Tạm dừng trận</button><button disabled={!match || busy || !snapshot?.paused} onClick={() => void control('resume')}>▶ Tiếp tục trận</button></div>
        </article>
        <SpawnForm round={match?.round} enabled={!!match && !match.outcome} onSpawn={refresh} />
        <BattleCues round={match?.round} enabled={!!match && !match.outcome} />
        <article className="card"><div className="section-head"><div><span className="eyebrow">NHẬT KÝ SỰ KIỆN</span><h2>Sự kiện gần đây</h2></div><span className="muted">{history?.events.length ?? 0} mục</span></div><div className="table-wrap"><table><thead><tr><th>THỜI GIAN</th><th>VÒNG</th><th>NGUỒN</th><th>NGƯỜI GỬI</th><th>KẾT QUẢ</th></tr></thead><tbody>{history?.events.map(event => <tr key={event.id}><td>{new Date(event.received_at).toLocaleTimeString('vi-VN')}</td><td>#{event.round}</td><td>{event.kind === 'gift' ? 'Quà mô phỏng' : 'Bình luận'}</td><td>{event.actor_key}</td><td><span className={event.status === 'accepted' ? 'accepted' : 'muted'}>{event.reason}</span></td></tr>)}{!history?.events.length && <tr><td colSpan={5} className="empty">Chưa có sự kiện được ghi nhận.</td></tr>}</tbody></table></div></article>
        <article className="card"><div className="section-head"><div><span className="eyebrow">LỊCH SỬ</span><h2>Các vòng gần đây</h2></div></div><div className="table-wrap"><table><thead><tr><th>VÒNG</th><th>TRẠNG THÁI</th><th>HỎA QUỐC</th><th>THỦY QUỐC</th><th>KẾT QUẢ</th></tr></thead><tbody>{history?.matches.map(item => <tr key={item.round}><td>#{item.round}</td><td>{item.status === 'active' ? 'Đang diễn ra' : 'Đã kết thúc'}</td><td>{item.red_base_hp} HP</td><td>{item.blue_base_hp} HP</td><td>{item.winner === 'red' ? 'Hỏa Quốc' : item.winner === 'blue' ? 'Thủy Quốc' : item.winner === 'draw' ? 'Hòa' : '—'}</td></tr>)}{!history?.matches.length && <tr><td colSpan={5} className="empty">Chưa có lịch sử trận.</td></tr>}</tbody></table></div></article>
      </section>
      <aside className="side-column"><article className="card"><span className="eyebrow">TRẠNG THÁI HỆ THỐNG</span><h2>Nguồn sự kiện</h2><dl><div><dt>Loại</dt><dd>Mock simulator</dd></div><div><dt>Lưu trữ</dt><dd>{overview?.persistence ?? '—'}</dd></div><div><dt>Quân Hỏa Quốc</dt><dd>{match?.units.filter(u => u.team === 'red').length ?? '—'}</dd></div><div><dt>Quân Thủy Quốc</dt><dd>{match?.units.filter(u => u.team === 'blue').length ?? '—'}</dd></div></dl></article>
        <article className="card"><span className="eyebrow">MÀN HÌNH PHÁT</span><h2>OBS Preview</h2><div className="preview"><iframe title="Kingdom Clash OBS preview" src={obsUrl} /></div><p className="muted helper">Mở <a href={obsUrl}>màn hình game</a> để xem riêng hoặc dùng làm Browser Source trong OBS.</p></article>
        <article className="card"><span className="eyebrow">NHẬT KÝ ĐIỀU KHIỂN</span><h2>Thao tác gần đây</h2><ul className="action-list">{history?.operator_actions.map((action, index) => <li key={`${action.created_at}-${index}`}><strong>{operatorLabel(action)}</strong><span>Vòng {action.round} · tick {action.tick}</span></li>)}{!history?.operator_actions.length && <li className="muted">Chưa có thao tác.</li>}</ul></article>
      </aside>
    </div>
  </main>;
}
