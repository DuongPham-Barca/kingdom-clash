import { useRef, useState, type FormEvent } from 'react';

export const teams = { red: 'Hỏa Quốc (Đỏ)', blue: 'Thủy Quốc (Xanh)' } as const;
export const laneNames = { top: 'Cầu Đá', middle: 'Trung Lộ', bottom: 'Bến Sông' } as const;
export const unitNames = { soldier: 'Bộ binh', archer: 'Cung thủ', tank: 'Thiết giáp', hero: 'Tướng' } as const;

type SpawnCommand = {
  request_id: string;
  round: number;
  team: keyof typeof teams;
  lane: keyof typeof laneNames;
  kind: keyof typeof unitNames;
  count: number;
};

export type SpawnReceipt = { request: SpawnCommand; tick: number; spawned: number };

const reasons: Record<string, string> = {
  round_changed: 'Trận đã đổi. Hãy kiểm tra vòng hiện tại rồi thử lại.',
  match_finished: 'Trận đã kết thúc.',
  invalid_spawn: 'Kiểm tra phe, tuyến, loại lính và số lượng.',
  request_id_conflict: 'Mã lệnh đã dùng cho một lượt gọi quân khác.',
  database_unavailable: 'Máy chủ lưu trận đang bận. Có thể thử lại cùng lựa chọn.',
};

export function SpawnForm({ round, enabled, onSpawn }: {
  round?: number;
  enabled: boolean;
  onSpawn: () => Promise<void>;
}) {
  const [team, setTeam] = useState<SpawnCommand['team']>('red');
  const [lane, setLane] = useState<SpawnCommand['lane']>('middle');
  const [kind, setKind] = useState<SpawnCommand['kind']>('soldier');
  const [count, setCount] = useState('1');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ text: '', error: false });
  const pending = useRef<{ key: string; id: string } | null>(null);
  const sending = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!round || !enabled || sending.current) return;
    const amount = Number(count);
    if (!Number.isInteger(amount) || amount < 1 || amount > 20) return;

    const selection = { round, team, lane, kind, count: amount };
    const key = JSON.stringify(selection);
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() };
    const command = { ...selection, request_id: pending.current.id };
    sending.current = true;
    setBusy(true);
    setMessage({ text: '', error: false });
    try {
      const response = await fetch('/api/control', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'spawn', command }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: string } | null;
        if (response.status < 500) pending.current = null;
        throw new Error(reasons[payload?.error ?? ''] ?? `Không gọi được lính (HTTP ${response.status}). Hãy thử lại.`);
      }

      const { spawned } = await response.json() as SpawnReceipt;
      pending.current = null;
      setMessage({
        error: false,
        text: spawned === 0 ? 'Phe này đã đầy đội hình.'
          : `${teams[team]} đã nhận ${spawned}/${amount} ${unitNames[kind].toLowerCase()} tại ${laneNames[lane]}.`,
      });
      await onSpawn();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : 'Không kết nối được máy chủ.', error: true });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return <article className="card spawn-card" aria-labelledby="operator-spawn-title">
    <h2 id="operator-spawn-title">Gọi lính</h2>
    <form onSubmit={submit}>
      <fieldset className="spawn-fields" disabled={!enabled || busy}>
        <div className="spawn-field">
          <label htmlFor="spawn-team">Phe</label>
          <select id="spawn-team" value={team} onChange={event => setTeam(event.target.value as SpawnCommand['team'])}>
            {Object.entries(teams).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="spawn-field">
          <label htmlFor="spawn-lane">Tuyến</label>
          <select id="spawn-lane" value={lane} onChange={event => setLane(event.target.value as SpawnCommand['lane'])}>
            {Object.entries(laneNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="spawn-field">
          <label htmlFor="spawn-kind">Loại lính</label>
          <select id="spawn-kind" value={kind} onChange={event => setKind(event.target.value as SpawnCommand['kind'])}>
            {Object.entries(unitNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="spawn-field">
          <label htmlFor="spawn-count">Số lượng</label>
          <input id="spawn-count" type="number" min={1} max={20} step={1} required value={count}
            onChange={event => setCount(event.target.value)} />
        </div>
        <button className={team} type="submit">{busy ? 'Đang gọi…' : 'Gọi lính'}</button>
      </fieldset>
      <p className={message.error ? 'spawn-message failed' : 'spawn-message'} role="status">{message.text}</p>
    </form>
  </article>;
}
