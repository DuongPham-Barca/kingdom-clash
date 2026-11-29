import { io } from 'socket.io-client';

const socket = io(process.env.KC_SERVER_URL || 'http://localhost:3000', {
  transports: ['websocket'],
  timeout: 3000,
});

const timeout = setTimeout(() => finish(1, 'Không nhận được snapshot sau 5 giây'), 5000);

function finish(code, message) {
  clearTimeout(timeout);
  console.log(message);
  socket.disconnect();
  process.exit(code);
}

socket.on('match.snapshot.v1', snapshot => {
  if (snapshot?.version !== 1 || !Array.isArray(snapshot?.match_state?.units)) {
    finish(1, 'Snapshot sai định dạng');
  } else {
    finish(0, `Socket.IO OK: trận ${snapshot.match_state.round}, tick ${snapshot.match_state.tick}`);
  }
});
socket.on('connect_error', error => finish(1, `Socket.IO lỗi: ${error.message}`));
