import cors from 'cors';
import express from 'express';
import { createServer } from 'http';
import os from 'os';
import path from 'path';
import { Server } from 'socket.io';
import { fileURLToPath } from 'url';
import { BRANDING } from '../shared/branding.ts';
import { ClientToServerEvents, ServerToClientEvents } from '../shared/types.ts';
import { InternalRoom, RoomManager } from './roomManager.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const isProduction = process.env.NODE_ENV === 'production';

function getLocalLanIp(): string {
  const hostIpOverride = process.env.HOST_IP?.trim();
  if (hostIpOverride) {
    return hostIpOverride;
  }

  const interfaces = os.networkInterfaces();
  const virtualIfaces = /^(docker|br-|veth|virbr|tun|tap|lo)/i;
  const candidates: string[] = [];

  for (const name of Object.keys(interfaces)) {
    if (virtualIfaces.test(name)) continue;
    const netList = interfaces[name];
    if (!netList) continue;
    for (const net of netList) {
      if (net.family === 'IPv4' && !net.internal) {
        candidates.push(net.address);
      }
    }
  }

  const preferred = candidates.find(
    (ip) => ip.startsWith('192.168.') || ip.startsWith('10.')
  );
  return preferred ?? candidates[0] ?? 'localhost';
}

const app = express();
app.use(cors());
app.use(express.json());

const httpServer = createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

const roomManager = new RoomManager();
const lanIp = getLocalLanIp();
const clientPortInDev = 5173;
roomManager.setLanUrl(`http://${lanIp}:${isProduction ? PORT : clientPortInDev}`);

/**
 * Sends each connected player in the room their own state
 * (anti-cheat: hidden information is stripped per role/game).
 */
function broadcastRoomState(room: InternalRoom): void {
  for (const [playerId, player] of room.players.entries()) {
    if (player.connected && player.socketId) {
      const personalizedState = roomManager.buildStateForPlayer(room, playerId);
      io.to(player.socketId).emit('state_update', personalizedState);
    }
  }
}

function notifyRoom(room: InternalRoom, message: string): void {
  io.to(room.roomCode).emit('room_notice', { message });
}

// Authoritative tick: Impostor timers and the disconnect policy
setInterval(() => {
  const updatedRooms = new Set(roomManager.tickTimers());
  const { changed, notices } = roomManager.sweepDisconnected();
  changed.forEach((room) => updatedRooms.add(room));
  for (const room of updatedRooms) {
    broadcastRoomState(room);
  }
  for (const { room, message } of notices) {
    notifyRoom(room, message);
  }
}, 500);

io.on('connection', (socket) => {
  socket.on('create_room', ({ playerId, nickname }, callback) => {
    const res = roomManager.createRoom(socket.id, playerId, nickname);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Erro ao criar sala.' });
      callback?.({ ok: false, error: res.error });
      return;
    }

    socket.join(res.room.roomCode);
    broadcastRoomState(res.room);
    callback?.({ ok: true, roomCode: res.room.roomCode });
  });

  socket.on('join_room', ({ playerId, nickname, roomCode }, callback) => {
    const res = roomManager.joinRoom(socket.id, playerId, nickname, roomCode);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Erro ao entrar na sala.' });
      callback?.({ ok: false, error: res.error });
      return;
    }

    socket.join(res.room.roomCode);
    broadcastRoomState(res.room);
    callback?.({ ok: true, roomCode: res.room.roomCode });
  });

  socket.on('select_game', ({ roomCode, playerId, game }) => {
    const res = roomManager.selectGame(roomCode, playerId, game);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Não foi possível selecionar o jogo.' });
      return;
    }
    broadcastRoomState(res.room);
  });

  socket.on('configure_impostor', ({ roomCode, playerId, durationMinutes }) => {
    const res = roomManager.configureImpostor(roomCode, playerId, durationMinutes);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Não foi possível configurar o jogo.' });
      return;
    }
    broadcastRoomState(res.room);
  });

  socket.on('switch_team', ({ roomCode, playerId }) => {
    const res = roomManager.switchTeam(roomCode, playerId);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Não foi possível trocar de time.' });
      return;
    }
    broadcastRoomState(res.room);
  });

  socket.on('shuffle_teams', ({ roomCode, playerId }) => {
    const res = roomManager.shuffleTeams(roomCode, playerId);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Não foi possível sortear os times.' });
      return;
    }
    broadcastRoomState(res.room);
  });

  socket.on('start_match', ({ roomCode, playerId }) => {
    const res = roomManager.startGame(roomCode, playerId);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Não foi possível iniciar a partida.' });
      return;
    }
    broadcastRoomState(res.room);
  });

  socket.on('send_clue', ({ roomCode, playerId, word, number }) => {
    const res = roomManager.sendClue(roomCode, playerId, word, number);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Dica inválida.' });
      return;
    }
    broadcastRoomState(res.room);
  });

  socket.on('point_card', ({ roomCode, playerId, cardIndex }) => {
    const res = roomManager.pointCard(roomCode, playerId, cardIndex);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Não foi possível selecionar a carta.' });
      return;
    }
    broadcastRoomState(res.room);
  });

  socket.on('reveal_card', ({ roomCode, playerId, cardIndex }) => {
    const res = roomManager.revealCard(roomCode, playerId, cardIndex);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Não foi possível revelar a carta.' });
      return;
    }
    broadcastRoomState(res.room);
  });

  socket.on('pass_turn', ({ roomCode, playerId }) => {
    const res = roomManager.passTurn(roomCode, playerId);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Não foi possível encerrar o turno.' });
      return;
    }
    broadcastRoomState(res.room);
  });

  socket.on('next_match', ({ roomCode, playerId }) => {
    const res = roomManager.nextMatch(roomCode, playerId);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', {
        message: res.error ?? 'Não foi possível iniciar a próxima partida.',
      });
      return;
    }
    broadcastRoomState(res.room);
  });

  socket.on('back_to_lobby', ({ roomCode, playerId }) => {
    const res = roomManager.backToLobby(roomCode, playerId);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Não foi possível voltar ao Lobby.' });
      return;
    }
    broadcastRoomState(res.room);
  });

  socket.on('impostor_call_vote', ({ roomCode, playerId }) => {
    const res = roomManager.callImpostorVote(roomCode, playerId);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Não foi possível abrir a votação.' });
      return;
    }
    broadcastRoomState(res.room);
  });

  socket.on('impostor_vote', ({ roomCode, playerId, suspectId }) => {
    const res = roomManager.castImpostorVote(roomCode, playerId, suspectId);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Não foi possível registrar seu voto.' });
      return;
    }
    broadcastRoomState(res.room);
  });

  socket.on('impostor_risk_location', ({ roomCode, playerId }) => {
    const res = roomManager.impostorRiskLocation(roomCode, playerId);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Não foi possível arriscar o local.' });
      return;
    }
    broadcastRoomState(res.room);
  });

  socket.on('impostor_guess_location', ({ roomCode, playerId, guessedLocation }) => {
    const res = roomManager.impostorGuessLocation(roomCode, playerId, guessedLocation);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Não foi possível enviar o palpite.' });
      return;
    }
    broadcastRoomState(res.room);
  });

  socket.on('leave_room', ({ roomCode, playerId }) => {
    socket.leave(roomCode.toUpperCase());
    const { room, notices } = roomManager.leaveRoom(socket.id, roomCode, playerId);
    if (room) {
      broadcastRoomState(room);
      notices.forEach((message) => notifyRoom(room, message));
    }
  });

  socket.on('end_match', ({ roomCode, playerId }) => {
    const res = roomManager.endMatch(roomCode, playerId);
    if (!res.ok || !res.room) {
      socket.emit('operation_error', { message: res.error ?? 'Não foi possível encerrar a partida.' });
      return;
    }
    broadcastRoomState(res.room);
    if (res.notice) notifyRoom(res.room, res.notice);
  });

  socket.on('disconnect', () => {
    const updatedRoom = roomManager.handleDisconnect(socket.id);
    if (updatedRoom) {
      broadcastRoomState(updatedRoom);
    }
  });
});

// Healthcheck endpoint
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    title: BRANDING.title,
    lanIp,
  });
});

// In production, serve the built frontend (dist) on the same port
const distPath = path.resolve(__dirname, '../dist');
if (isProduction) {
  app.use(express.static(distPath));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

httpServer.listen(PORT, HOST, () => {
  const currentLanIp = getLocalLanIp();
  roomManager.setLanUrl(`http://${currentLanIp}:${isProduction ? PORT : clientPortInDev}`);
  console.log('\n============================================================');
  console.log(`🕵️  ${BRANDING.title.toUpperCase()}`);
  console.log('============================================================');
  console.log(`✅ WebSocket + HTTP server running at: http://localhost:${PORT}`);
  if (isProduction) {
    console.log(`📱 Open on your phone (same Wi-Fi): http://${currentLanIp}:${PORT}`);
  } else {
    console.log(`💻 DEV mode (Vite): http://${currentLanIp}:${clientPortInDev}`);
    console.log(`🔌 Socket.io proxy target: http://${currentLanIp}:${PORT}`);
  }
  console.log('============================================================\n');
});
