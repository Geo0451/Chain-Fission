const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const { Room } = require('./game/Room');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
});

app.use(express.static(path.join(__dirname, 'public')));

// ── Room Storage ──
const rooms = new Map();

function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no ambiguous O/0/I/1
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(code) ? generateCode() : code;
}

function broadcastRoomState(room) {
  const state = room.getPublicState();
  for (const p of room.players) {
    if (p.connected) {
      io.to(p.id).emit('room-updated', state);
    }
  }
}

function cleanupRoom(code) {
  const room = rooms.get(code);
  if (room && room.isEmpty()) {
    rooms.delete(code);
    console.log(`Room ${code} deleted (empty)`);
  }
}

// ── Socket Handlers ──
io.on('connection', (socket) => {
  console.log(`Connected: ${socket.id}`);
  let currentRoomCode = null;

  socket.on('create-room', ({ playerName }) => {
    if (currentRoomCode) {
      socket.emit('error-msg', { message: 'Already in a room' });
      return;
    }
    const code = generateCode();
    const room = new Room(code, socket, playerName);
    rooms.set(code, room);
    currentRoomCode = code;
    socket.join(code);
    console.log(`Room ${code} created by ${playerName}`);
    socket.emit('room-created', { code });
    broadcastRoomState(room);
  });

  socket.on('join-room', ({ roomCode, playerName }) => {
    if (currentRoomCode) {
      socket.emit('error-msg', { message: 'Already in a room' });
      return;
    }
    const code = (roomCode || '').toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) {
      socket.emit('error-msg', { message: 'Room not found' });
      return;
    }
    if (room.state !== 'waiting') {
      socket.emit('error-msg', { message: 'Game already in progress' });
      return;
    }
    const player = room.addPlayer(socket, playerName);
    if (!player) {
      socket.emit('error-msg', { message: 'Room is full' });
      return;
    }
    currentRoomCode = code;
    socket.join(code);
    console.log(`${playerName} joined room ${code}`);
    socket.emit('room-joined', { code });
    broadcastRoomState(room);
  });

  socket.on('toggle-ready', () => {
    const room = rooms.get(currentRoomCode);
    if (!room) return;
    room.toggleReady(socket.id);
    broadcastRoomState(room);
  });

  socket.on('change-preset', ({ preset }) => {
    const room = rooms.get(currentRoomCode);
    if (!room) return;
    const player = room.getPlayer(socket.id);
    if (!player || !player.isHost) return;
    room.setPreset(preset);
    broadcastRoomState(room);
  });

  socket.on('start-game', () => {
    const room = rooms.get(currentRoomCode);
    if (!room) return;
    const player = room.getPlayer(socket.id);
    if (!player || !player.isHost) return;
    if (!room.startGame()) {
      socket.emit('error-msg', { message: 'Cannot start: need 2+ ready players' });
      return;
    }
    console.log(`Game started in room ${currentRoomCode}`);
    const gameState = room.getGameState();
    const roomState = room.getPublicState();
    for (const p of room.players) {
      io.to(p.id).emit('game-started', { roomState, gameState, yourId: p.id });
    }
  });

  socket.on('place-orb', ({ row, col }) => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.state !== 'playing') return;

    const result = room.placeOrb(socket.id, row, col);
    if (!result || !result.success) {
      socket.emit('error-msg', { message: result?.reason || 'Invalid move' });
      return;
    }

    // Broadcast move result to all players in the room
    const moveData = {
      row, col,
      playerId: socket.id,
      explosionSteps: result.explosionSteps,
      gridState: result.gridState,
      eliminated: result.eliminated,
      gameOver: result.gameOver,
      winner: result.winner,
      nextPlayer: result.nextPlayer,
      orbCounts: room.game ? room.game.getOrbCounts() : {},
      activePlayers: room.game ? room.game.activePlayers : [],
    };

    for (const p of room.players) {
      io.to(p.id).emit('move-result', moveData);
    }
  });

  socket.on('restart-game', () => {
    const room = rooms.get(currentRoomCode);
    if (!room) return;
    const player = room.getPlayer(socket.id);
    if (!player || !player.isHost) return;
    room.resetToLobby();
    console.log(`Room ${currentRoomCode} reset to lobby`);
    broadcastRoomState(room);
  });

  socket.on('leave-room', () => {
    handleDisconnectFromRoom(socket);
  });

  socket.on('disconnect', () => {
    console.log(`Disconnected: ${socket.id}`);
    handleDisconnectFromRoom(socket);
  });

  function handleDisconnectFromRoom(sock) {
    if (!currentRoomCode) return;
    const room = rooms.get(currentRoomCode);
    if (!room) { currentRoomCode = null; return; }

    const result = room.removePlayer(sock.id);
    sock.leave(currentRoomCode);

    if (result) {
      if (result.gameOver && room.state === 'playing') {
        room.state = 'finished';
      }
      // Notify remaining if game state changed due to disconnect
      if (result.wasCurrentTurn || result.gameOver) {
        const gameState = room.getGameState();
        for (const p of room.players) {
          if (p.connected) {
            io.to(p.id).emit('player-left-game', {
              playerId: sock.id,
              playerName: result.player.name,
              gameState,
              gameOver: result.gameOver || false,
              winner: result.winner || null,
            });
          }
        }
      }
      broadcastRoomState(room);
    }

    // Cleanup empty rooms
    cleanupRoom(currentRoomCode);
    currentRoomCode = null;
  }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`ChainReact server running on http://localhost:${PORT}`);
});
