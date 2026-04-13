/**
 * ChainReact — Main Client Application
 * Handles socket connection, view management, lobby, and game interaction.
 */
import { Renderer } from './renderer.js';

// ── State ──
let socket = null;
let myId = null;
let currentRoom = null;  // room public state
let renderer = null;
let isMyTurn = false;

// ── DOM refs ──
const views = {
  home:    document.getElementById('view-home'),
  lobby:   document.getElementById('view-lobby'),
  game:    document.getElementById('view-game'),
  results: document.getElementById('view-results'),
};

function showView(name) {
  for (const [k, el] of Object.entries(views)) {
    if (k === 'results') {
      el.style.display = name === 'results' ? 'flex' : 'none';
    } else {
      el.classList.toggle('active', k === name);
    }
  }
}

function toast(msg, color) {
  const container = document.getElementById('toast-container');
  const t = document.createElement('div');
  t.className = 'toast';
  if (color) t.style.borderColor = color;
  t.textContent = msg;
  container.appendChild(t);
  setTimeout(() => t.remove(), 3000);
}

// ══════════════════════════════
//  SOCKET CONNECTION
// ══════════════════════════════
function connect() {
  socket = io();

  socket.on('connect', () => {
    myId = socket.id;
    console.log('Connected:', myId);
  });

  socket.on('error-msg', ({ message }) => {
    toast(message, '#ff5c5c');
    const homeErr = document.getElementById('home-error');
    if (views.home.classList.contains('active')) homeErr.textContent = message;
  });

  // ── Room Events ──
  socket.on('room-created', ({ code }) => {
    showView('lobby');
  });

  socket.on('room-joined', ({ code }) => {
    showView('lobby');
  });

  socket.on('room-updated', (roomState) => {
    currentRoom = roomState;
    renderLobby(roomState);
  });

  // ── Game Events ──
  socket.on('game-started', ({ roomState, gameState, yourId }) => {
    myId = yourId;
    currentRoom = roomState;
    showView('game');
    initGame(roomState, gameState);
  });

  socket.on('move-result', (data) => {
    handleMoveResult(data);
  });

  socket.on('player-left-game', ({ playerId, playerName, gameState, gameOver, winner }) => {
    toast(`${playerName} left the game`, '#ff9100');
    if (gameOver) {
      showResults(winner);
    } else if (gameState && renderer) {
      renderer.renderGrid(gameState.gridState);
      updateHUD(gameState);
    }
  });

  socket.on('disconnect', () => {
    toast('Disconnected from server', '#ff5c5c');
  });
}

// ══════════════════════════════
//  LOBBY
// ══════════════════════════════
function renderLobby(room) {
  // Room code
  document.getElementById('lobby-code').textContent = room.code;

  // Preset buttons
  const presetContainer = document.getElementById('preset-buttons');
  const me = room.players.find(p => p.id === myId);
  const imHost = me?.isHost || false;

  presetContainer.innerHTML = '';
  for (const preset of room.presets) {
    const btn = document.createElement('button');
    btn.className = 'preset-btn' + (preset.key === room.preset ? ' active' : '');
    btn.textContent = preset.label;
    btn.disabled = !imHost;
    btn.addEventListener('click', () => {
      socket.emit('change-preset', { preset: preset.key });
    });
    presetContainer.appendChild(btn);
  }

  // Player list
  const list = document.getElementById('player-list');
  list.innerHTML = '';
  for (const p of room.players) {
    const li = document.createElement('li');

    const dot = document.createElement('span');
    dot.className = 'player-dot';
    dot.style.color = p.color.hex;
    dot.style.background = p.color.hex;

    const name = document.createElement('span');
    name.className = 'player-name';
    name.textContent = p.name;

    li.appendChild(dot);
    li.appendChild(name);

    if (p.id === myId) {
      const badge = document.createElement('span');
      badge.className = 'player-badge badge-you';
      badge.textContent = 'YOU';
      li.appendChild(badge);
    }
    if (p.isHost) {
      const badge = document.createElement('span');
      badge.className = 'player-badge badge-host';
      badge.textContent = 'HOST';
      li.appendChild(badge);
    }
    const readyBadge = document.createElement('span');
    readyBadge.className = 'player-badge ' + (p.ready ? 'badge-ready' : 'badge-waiting');
    readyBadge.textContent = p.ready ? '✓ Ready' : 'Not Ready';
    li.appendChild(readyBadge);

    list.appendChild(li);
  }

  // Buttons
  const btnReady = document.getElementById('btn-ready');
  const btnStart = document.getElementById('btn-start');

  if (imHost) {
    btnReady.style.display = 'none';
    btnStart.style.display = '';
    const canStart = room.players.length >= 2 && room.players.every(p => p.ready);
    btnStart.disabled = !canStart;
    btnStart.textContent = canStart ? 'Start Game' : `Waiting (${room.players.filter(p=>p.ready).length}/${room.players.length} ready)`;
  } else {
    btnStart.style.display = 'none';
    btnReady.style.display = '';
    btnReady.textContent = me?.ready ? '✓ Ready!' : 'Ready Up';
    btnReady.classList.toggle('btn-primary', !!me?.ready);
    btnReady.classList.toggle('btn-secondary', !me?.ready);
  }
}

// ══════════════════════════════
//  GAME
// ══════════════════════════════
function initGame(roomState, gameState) {
  const boardEl = document.getElementById('game-board');
  const wrapperEl = document.getElementById('game-board-wrapper');
  const players = roomState.players;

  renderer = new Renderer(boardEl, wrapperEl, players);
  renderer.buildGrid(gameState.rows, gameState.cols);
  renderer.renderGrid(gameState.gridState);
  updateHUD(gameState);

  // Click handler
  boardEl.onclick = (e) => {
    const cell = e.target.closest('.cell');
    if (!cell || renderer.animating || !isMyTurn) return;
    const row = parseInt(cell.dataset.row);
    const col = parseInt(cell.dataset.col);
    socket.emit('place-orb', { row, col });
  };
}

function updateHUD(gameState) {
  const currentPlayer = currentRoom.players.find(p => p.id === gameState.currentPlayer);
  isMyTurn = gameState.currentPlayer === myId && !gameState.gameOver;

  // Turn indicator
  const turnOrb = document.getElementById('turn-orb');
  const turnText = document.getElementById('turn-text');

  if (currentPlayer) {
    renderer.setTurnColor(currentPlayer.id);
    turnOrb.style.background = currentPlayer.color.hex;
    turnOrb.style.boxShadow = `0 0 10px ${currentPlayer.color.hex}`;

    if (isMyTurn) {
      turnText.textContent = 'Your Turn!';
    } else {
      turnText.textContent = `${currentPlayer.name}'s Turn`;
    }
  }

  // Scores
  const scoresEl = document.getElementById('player-scores');
  scoresEl.innerHTML = '';
  for (const p of currentRoom.players) {
    const chip = document.createElement('div');
    chip.className = 'score-chip';
    const orbs = gameState.orbCounts?.[p.id] || 0;
    const isActive = gameState.activePlayers?.includes(p.id);
    const isTurn = p.id === gameState.currentPlayer;

    if (!isActive) chip.classList.add('eliminated');
    if (isTurn) chip.classList.add('active-turn');

    const dot = document.createElement('span');
    dot.className = 'score-dot';
    dot.style.background = p.color.hex;

    const label = document.createElement('span');
    label.textContent = `${p.name}: ${orbs}`;

    chip.appendChild(dot);
    chip.appendChild(label);
    scoresEl.appendChild(chip);
  }

  // Update cell validity
  if (isMyTurn && renderer) {
    renderer.updateValidCells(myId);
  } else if (renderer) {
    // Remove all valid/invalid classes when not our turn
    const board = document.getElementById('game-board');
    board.querySelectorAll('.cell').forEach(c => {
      c.classList.remove('valid', 'invalid');
    });
  }
}

async function handleMoveResult(data) {
  if (!renderer) return;

  // Temporarily disable interaction
  isMyTurn = false;

  // Animate the move
  await renderer.animateMove(data.row, data.col, data.playerId, data.explosionSteps, data.gridState);

  // Show elimination toasts
  if (data.eliminated?.length > 0) {
    for (const pid of data.eliminated) {
      const p = currentRoom.players.find(pl => pl.id === pid);
      toast(`${p?.name || 'A player'} was eliminated!`, '#ff5c5c');
    }
  }

  // Check game over
  if (data.gameOver) {
    setTimeout(() => showResults(data.winner), 600);
    return;
  }

  // Update HUD for next turn
  const gameState = {
    currentPlayer: data.nextPlayer,
    gridState: data.gridState,
    orbCounts: data.orbCounts,
    activePlayers: data.activePlayers,
    gameOver: false,
  };
  updateHUD(gameState);
}

function showResults(winnerId) {
  const winner = currentRoom.players.find(p => p.id === winnerId);
  document.getElementById('results-title').textContent = winnerId === myId ? '🏆 You Win!' : '🏆 Victory!';
  document.getElementById('results-winner').innerHTML = winner
    ? `<span class="winner-name" style="color:${winner.color.hex}">${winner.name}</span> wins the game!`
    : 'Game over!';

  // Show play again only for host
  const me = currentRoom.players.find(p => p.id === myId);
  document.getElementById('btn-play-again').style.display = me?.isHost ? '' : 'none';

  showView('results');
}

// ══════════════════════════════
//  EVENT LISTENERS
// ══════════════════════════════
document.addEventListener('DOMContentLoaded', () => {
  connect();

  // Home
  document.getElementById('btn-create').addEventListener('click', () => {
    const name = document.getElementById('input-name').value.trim() || 'Player';
    document.getElementById('home-error').textContent = '';
    socket.emit('create-room', { playerName: name });
  });

  document.getElementById('btn-join').addEventListener('click', () => {
    const name = document.getElementById('input-name').value.trim() || 'Player';
    const code = document.getElementById('input-code').value.trim().toUpperCase();
    document.getElementById('home-error').textContent = '';
    if (!code || code.length !== 4) {
      document.getElementById('home-error').textContent = 'Enter a 4-character room code';
      return;
    }
    socket.emit('join-room', { roomCode: code, playerName: name });
  });

  // Allow Enter key on inputs
  document.getElementById('input-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') document.getElementById('btn-create').click();
  });
  document.getElementById('input-code').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') document.getElementById('btn-join').click();
  });

  // Lobby
  document.getElementById('btn-ready').addEventListener('click', () => {
    socket.emit('toggle-ready');
  });

  document.getElementById('btn-start').addEventListener('click', () => {
    socket.emit('start-game');
  });

  document.getElementById('btn-leave').addEventListener('click', () => {
    socket.emit('leave-room');
    currentRoom = null;
    renderer = null;
    showView('home');
  });

  document.getElementById('btn-copy-code').addEventListener('click', () => {
    const code = document.getElementById('lobby-code').textContent;
    navigator.clipboard?.writeText(code).then(() => toast('Code copied!')).catch(() => {});
  });

  // Results
  document.getElementById('btn-play-again').addEventListener('click', () => {
    socket.emit('restart-game');
    views.results.style.display = 'none';
    showView('lobby');
  });

  document.getElementById('btn-back-lobby').addEventListener('click', () => {
    socket.emit('restart-game');
    views.results.style.display = 'none';
    showView('lobby');
  });
});
