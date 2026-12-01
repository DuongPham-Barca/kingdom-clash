import { useRef, useState } from 'react';
import { laneNames, teams } from './spawn-form';

const effects = {
  rally: 'Cổ vũ',
  mark_lane: 'Đánh dấu tuyến',
  charge: 'Xung phong',
} as const;

export function BattleCues({ round, enabled }: { round?: number; enabled: boolean }) {
  const [team, setTeam] = useState<keyof typeof teams>('red');
  const [lane, setLane] = useState<keyof typeof laneNames>('top');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ text: '', error: false });
  const sending = useRef(false);

  async function send(kind: keyof typeof effects) {
    if (!round || !enabled || sending.current) return;
    sending.current = true;
    setBusy(true);
    setMessage({ text: '', error: false });
    try {
      const response = await fetch('/api/control', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'cue', command: { round, kind, team, lane } }),
      });
      if (!response.ok) {
        throw new Error(response.status === 409
          ? 'Trận đã đổi hoặc kết thúc. Hãy thử ở vòng đang chạy.'
          : `Không gửi được hiệu lệnh (HTTP ${response.status}).`);
      }
      setMessage({ text: `Đã gửi ${effects[kind]} cho ${teams[team]} tại ${laneNames[lane]}.`, error: false });
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : 'Không kết nối được máy chủ.', error: true });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <article className="card spawn-card cue-card" aria-labelledby="battle-cues-title">
    <h2 id="battle-cues-title">Hiệu lệnh trên màn trận</h2>
    <fieldset className="cue-fields spawn-fields" disabled={!enabled || busy}>
      <div className="spawn-field">
        <label htmlFor="cue-team">Phe nhận hiệu lệnh</label>
        <select id="cue-team" value={team} onChange={event => setTeam(event.target.value as keyof typeof teams)}>
          {Object.entries(teams).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      <div className="spawn-field">
        <label htmlFor="cue-lane">Tuyến nhận hiệu lệnh</label>
        <select id="cue-lane" value={lane} onChange={event => setLane(event.target.value as keyof typeof laneNames)}>
          {Object.entries(laneNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      <div className="cue-actions">
        {(Object.keys(effects) as Array<keyof typeof effects>).map(kind =>
          <button className={team} key={kind} type="button" onClick={() => void send(kind)}>{effects[kind]}</button>)}
      </div>
    </fieldset>
    <p className={message.error ? 'spawn-message failed' : 'spawn-message'} role="status">{message.text}</p>
  </article>;
}
