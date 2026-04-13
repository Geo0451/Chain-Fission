/**
 * Room management for ChainReact multiplayer.
 * Handles player join/leave, ready states, game lifecycle.
 */

const { GameEngine, GRID_PRESETS } = require('./GameEngine');

const PLAYER_COLORS = [
  { id: 'red',    hex: '#ff3b5c', light: '#ff8a9e', dark: '#b8001f' },
  { id: 'green',  hex: '#00e676', light: '#69ff9b', dark: '#009648' },
  { id: 'blue',   hex: '#448aff', light: '#83b4ff', dark: '#0056cb' },
  { id: 'yellow', hex: '#ffea00', light: '#ffff56', dark: '#c7b800' },
  { id: 'purple', hex: '#d500f9', light: '#ea80fc', dark: '#9b00c7' },
  { id: 'orange', hex: '#ff9100', light: '#ffc246', dark: '#c56200' },
];

const MAX_PLAYERS = 6;

class Room {
  constructor(code, hostSocket, hostName) {
    this.code = code;
    this.state = 'waiting'; // waiting | playing | finished
    this.preset = 'classic';
    this.players = [];
    this.game = null;
    this.spectators = []; // eliminated players still watching

    this.addPlayer(hostSocket, hostName, true);
  }

  addPlayer(socket, name, isHost = false) {
    if (this.players.length >= MAX_PLAYERS) return null;
    if (this.state !== 'waiting') return null;

    const colorIndex = this._nextColorIndex();
    if (colorIndex === -1) return null;

    const player = {
      id: socket.id,
      name: name || `Player ${this.players.length + 1}`,
      color: PLAYER_COLORS[colorIndex],
      colorIndex,
      ready: isHost, // host is auto-ready
      isHost,
      connected: true,
    };

    this.players.push(player);
    return player;
  }

  removePlayer(socketId) {
    const idx = this.players.findIndex(p => p.id === socketId);
    if (idx === -1) return null;

    const player = this.players[idx];

    if (this.state === 'waiting') {
      this.players.splice(idx, 1);
      // If host left, promote next player
      if (player.isHost && this.players.length > 0) {
        this.players[0].isHost = true;
        this.players[0].ready = true;
      }
    } else if (this.state === 'playing') {
      player.connected = false;
      // Remove from game
      if (this.game) {
        const wasCurrentTurn = this.game.getCurrentPlayerId() === socketId;
        this.game.removePlayer(socketId);

        if (this.game.gameOver) {
          this.state = 'finished';
        }

        return { player, wasCurrentTurn, gameOver: this.game.gameOver, winner: this.game.winner };
      }
    }

    return { player };
  }

  getPlayer(socketId) {
    return this.players.find(p => p.id === socketId);
  }

  toggleReady(socketId) {
    const player = this.getPlayer(socketId);
    if (!player || player.isHost) return;
    player.ready = !player.ready;
  }

  setPreset(preset) {
    if (GRID_PRESETS[preset]) {
      this.preset = preset;
    }
  }

  canStart() {
    return (
      this.state === 'waiting' &&
      this.players.length >= 2 &&
      this.players.every(p => p.ready)
    );
  }

  startGame() {
    if (!this.canStart()) return false;

    const { rows, cols } = GRID_PRESETS[this.preset];
    const playerIds = this.players.map(p => p.id);
    this.game = new GameEngine(rows, cols, playerIds);
    this.state = 'playing';
    this.spectators = [];
    return true;
  }

  placeOrb(socketId, row, col) {
    if (this.state !== 'playing' || !this.game) return null;

    const result = this.game.placeOrb(row, col, socketId);
    if (result.success && result.gameOver) {
      this.state = 'finished';
    }
    return result;
  }

  resetToLobby() {
    this.state = 'waiting';
    this.game = null;
    this.spectators = [];
    for (const p of this.players) {
      p.ready = p.isHost;
    }
    // Remove disconnected players
    this.players = this.players.filter(p => p.connected);
  }

  getPublicState() {
    const config = GRID_PRESETS[this.preset];
    return {
      code: this.code,
      state: this.state,
      preset: this.preset,
      gridConfig: { rows: config.rows, cols: config.cols, label: config.label },
      players: this.players.map(p => ({
        id: p.id,
        name: p.name,
        color: p.color,
        ready: p.ready,
        isHost: p.isHost,
        connected: p.connected,
      })),
      presets: Object.entries(GRID_PRESETS).map(([key, val]) => ({
        key,
        label: val.label,
        rows: val.rows,
        cols: val.cols,
      })),
    };
  }

  getGameState() {
    if (!this.game) return null;
    return {
      gridState: this.game.getGridState(),
      currentPlayer: this.game.getCurrentPlayerId(),
      rows: this.game.rows,
      cols: this.game.cols,
      gameOver: this.game.gameOver,
      winner: this.game.winner,
      orbCounts: this.game.getOrbCounts(),
      activePlayers: this.game.activePlayers,
    };
  }

  isEmpty() {
    return this.players.every(p => !p.connected);
  }

  _nextColorIndex() {
    const used = new Set(this.players.map(p => p.colorIndex));
    for (let i = 0; i < PLAYER_COLORS.length; i++) {
      if (!used.has(i)) return i;
    }
    return -1;
  }
}

module.exports = { Room, PLAYER_COLORS, GRID_PRESETS };
