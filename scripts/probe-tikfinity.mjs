import { createHmac, randomBytes } from 'node:crypto';

const url = new URL(process.argv[2] ?? 'ws://127.0.0.1:21213/');
if (url.protocol !== 'ws:' || !['127.0.0.1', 'localhost'].includes(url.hostname)) {
  throw new Error('Chỉ kết nối WebSocket TikFinity cục bộ trên Windows.');
}

const sessionKey = randomBytes(32);
const selected = new Map();
let observedPair = false;

function firstId(...candidates) {
  for (const value of candidates) {
    if (typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value) && value !== '0') {
      return value;
    }
    if (Number.isSafeInteger(value) && value > 0) return String(value);
  }
  return null;
}

function alias(kind, value) {
  if (value === null) return null;
  return createHmac('sha256', sessionKey).update(`${kind}:${value}`).digest('hex').slice(0, 12);
}

function integer(value) {
  if (typeof value === 'string' && /^\d+$/.test(value)) value = Number(value);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function endFlag(value) {
  if (value === true || value === 1 || value === '1') return true;
  if (value === false || value === 0 || value === '0') return false;
  return null;
}

function inspect(frame) {
  if (!frame || (frame.event !== 'chat' && frame.event !== 'gift')) return;
  const { event, data } = frame;
  if (!data || typeof data !== 'object') return;
  const actor = alias('actor', firstId(data.userId, data.user?.id, data.user?.userId));
  const eventId = alias('event', firstId(data.msgId, data.messageId, data.common?.msgId));

  if (event === 'chat') {
    const comment = data.comment ?? data.content;
    const team = typeof comment === 'string' ? /^#(red|blue)$/.exec(comment.trim().toLowerCase())?.[1] : null;
    if (!team) return;
    if (actor && eventId && !selected.has(actor)) selected.set(actor, team);
    console.log(JSON.stringify({ event, actor, eventId, team }));
    return;
  }

  // Older and newer connector examples use different nesting. Confirm the fields on the live feed.
  const giftId = firstId(data.giftId, data.gift?.id, data.gift?.giftId);
  const giftType = integer(data.giftType ?? data.gift?.type ?? data.giftDetails?.giftType);
  const repeatCount = integer(data.repeatCount);
  const repeatEnd = endFlag(data.repeatEnd);
  const groupId = alias('group', firstId(data.groupId));
  const logId = alias('log', firstId(data.logId));
  const team = selected.get(actor) ?? null;
  const complete = Boolean(team && eventId && giftId && repeatCount > 0 &&
    giftType !== null && (giftType !== 1 || repeatEnd === true));
  observedPair ||= complete;
  console.log(JSON.stringify({ event, actor, eventId, giftId, giftType, repeatCount, repeatEnd, groupId, logId, team, complete }));
}

const ws = new WebSocket(url);
ws.binaryType = 'arraybuffer';
const connectTimer = setTimeout(() => {
  console.error('TikFinity không mở được kết nối trong 5 giây.');
  process.exitCode = 1;
  ws.close();
}, 5000);
let observationTimer;

ws.addEventListener('open', () => {
  clearTimeout(connectTimer);
  console.log('Đã mở WebSocket cục bộ. Đang nghe chat và gift trong 120 giây.');
  observationTimer = setTimeout(() => ws.close(), 120_000);
});
ws.addEventListener('message', ({ data }) => {
  let frame;
  try {
    frame = JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString('utf8'));
  } catch {
    console.error('Bỏ qua frame không đọc được dạng JSON.');
    return;
  }
  inspect(frame);
});
ws.addEventListener('error', () => console.error('Không kết nối được WebSocket TikFinity trên máy này.'));
ws.addEventListener('close', () => {
  clearTimeout(connectTimer);
  clearTimeout(observationTimer);
  console.log(observedPair
    ? 'Đã thấy bình luận chọn phe và quà đủ trường từ cùng người gửi trong luồng đã quan sát.'
    : 'Chưa thấy cặp bình luận chọn phe và quà đủ trường từ cùng người gửi.');
  process.exitCode = observedPair ? 0 : 1;
});
