/**
 * ChainReact Game Engine
 * Handles all game logic: grid, orb placement, chain reactions, elimination, win detection.
 * Runs server-side (authoritative).
 */

const GRID_PRESETS = {
  small:   { rows: 6,  cols: 5, label: 'Small (6×5)' },
  classic: { rows: 9,  cols: 6, label: 'Classic (9×6)' },
  large:   { rows: 12, cols: 8, label: 'Large (12×8)' },
};

class GameEngine {
  constructor(rows, cols, playerIds) {
    this.rows = rows;
    this.cols = cols;
    this.playerIds = [...playerIds];
    this.activePlayers = [...playerIds];
    this.currentPlayerIndex = 0;
    this.turnCount = 0;
    this.gameOver = false;
    this.winner = null;

    // Initialize empty grid
    this.grid = [];
    for (let r = 0; r < rows; r++) {
      this.grid[r] = [];
      for (let c = 0; c < cols; c++) {
        this.grid[r][c] = { count: 0, playerId: null };
      }
    }
  }

  /** Critical mass = number of orthogonal neighbors */
  getCriticalMass(row, col) {
    let mass = 4;
    if (row === 0 || row === this.rows - 1) mass--;
    if (col === 0 || col === this.cols - 1) mass--;
    return mass;
  }

  getNeighbors(row, col) {
    const n = [];
    if (row > 0)              n.push({ row: row - 1, col });
    if (row < this.rows - 1)  n.push({ row: row + 1, col });
    if (col > 0)              n.push({ row, col: col - 1 });
    if (col < this.cols - 1)  n.push({ row, col: col + 1 });
    return n;
  }

  getCurrentPlayerId() {
    return this.activePlayers[this.currentPlayerIndex];
  }

  canPlace(row, col, playerId) {
    if (this.gameOver) return false;
    if (playerId !== this.getCurrentPlayerId()) return false;
    if (row < 0 || row >= this.rows || col < 0 || col >= this.cols) return false;
    const cell = this.grid[row][col];
    return cell.count === 0 || cell.playerId === playerId;
  }

  /**
   * Place an orb and process any resulting chain reactions.
   * Returns { success, explosionSteps, eliminated, gameOver, winner, nextPlayer, gridState }
   */
  placeOrb(row, col, playerId) {
    if (!this.canPlace(row, col, playerId)) {
      return { success: false, reason: 'Invalid move' };
    }

    const cell = this.grid[row][col];
    cell.count++;
    cell.playerId = playerId;
    this.turnCount++;

    // Process chain reactions
    let explosionSteps = [];
    if (cell.count >= this.getCriticalMass(row, col)) {
      explosionSteps = this._processExplosions();
    }

    // Check eliminations after the first full round
    const eliminated = [];
    if (this.turnCount > this.playerIds.length) {
      for (const pid of this.activePlayers) {
        if (pid === playerId) continue;
        if (!this._playerHasOrbs(pid)) {
          eliminated.push(pid);
        }
      }
      if (eliminated.length > 0) {
        this.activePlayers = this.activePlayers.filter(p => !eliminated.includes(p));
      }
    }

    // Advance turn
    this._advanceTurn(playerId);

    // Win check
    if (this.activePlayers.length <= 1 && this.turnCount > this.playerIds.length) {
      this.gameOver = true;
      this.winner = this.activePlayers[0] || null;
    }

    return {
      success: true,
      explosionSteps,
      eliminated,
      gameOver: this.gameOver,
      winner: this.winner,
      nextPlayer: this.gameOver ? null : this.getCurrentPlayerId(),
      gridState: this.getGridState(),
    };
  }

  /** Process explosions in waves until the board is stable. */
  _processExplosions() {
    const steps = [];
    let safety = 0;

    while (safety++ < 500) {
      // Find all unstable cells
      const unstable = [];
      for (let r = 0; r < this.rows; r++) {
        for (let c = 0; c < this.cols; c++) {
          const cell = this.grid[r][c];
          if (cell.count > 0 && cell.count >= this.getCriticalMass(r, c)) {
            unstable.push({ row: r, col: c, owner: cell.playerId });
          }
        }
      }
      if (unstable.length === 0) break;

      // Subtract critical mass from all exploding cells
      for (const { row, col } of unstable) {
        const mass = this.getCriticalMass(row, col);
        this.grid[row][col].count -= mass;
        if (this.grid[row][col].count <= 0) {
          this.grid[row][col].count = 0;
          this.grid[row][col].playerId = null;
        }
      }

      // Add orbs to neighbors
      const wave = [];
      for (const { row, col, owner } of unstable) {
        const neighbors = this.getNeighbors(row, col);
        for (const n of neighbors) {
          this.grid[n.row][n.col].count++;
          this.grid[n.row][n.col].playerId = owner;
        }
        wave.push({ row, col, owner, neighbors });
      }

      steps.push(wave);

      // Early termination: if only one player has orbs, stop
      if (this._countActivePlayers() <= 1 && this.turnCount > this.playerIds.length) break;
    }

    return steps;
  }

  _advanceTurn(currentPlayerId) {
    const idx = this.activePlayers.indexOf(currentPlayerId);
    if (idx === -1) {
      this.currentPlayerIndex = 0;
    } else {
      this.currentPlayerIndex = (idx + 1) % this.activePlayers.length;
    }
  }

  _playerHasOrbs(playerId) {
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        if (this.grid[r][c].playerId === playerId && this.grid[r][c].count > 0) {
          return true;
        }
      }
    }
    return false;
  }

  _countActivePlayers() {
    const seen = new Set();
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        if (this.grid[r][c].count > 0 && this.grid[r][c].playerId) {
          seen.add(this.grid[r][c].playerId);
        }
      }
    }
    return seen.size;
  }

  /** Remove a player who disconnected / forfeited */
  removePlayer(playerId) {
    // Clear their orbs
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        if (this.grid[r][c].playerId === playerId) {
          this.grid[r][c].count = 0;
          this.grid[r][c].playerId = null;
        }
      }
    }
    this.activePlayers = this.activePlayers.filter(p => p !== playerId);

    if (this.activePlayers.length <= 1 && this.turnCount > this.playerIds.length) {
      this.gameOver = true;
      this.winner = this.activePlayers[0] || null;
    }

    // Fix index
    if (this.currentPlayerIndex >= this.activePlayers.length) {
      this.currentPlayerIndex = 0;
    }
  }

  getGridState() {
    return this.grid.map(row => row.map(cell => ({ count: cell.count, playerId: cell.playerId })));
  }

  getOrbCounts() {
    const counts = {};
    for (const pid of this.playerIds) counts[pid] = 0;
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const cell = this.grid[r][c];
        if (cell.count > 0 && cell.playerId) {
          counts[cell.playerId] = (counts[cell.playerId] || 0) + cell.count;
        }
      }
    }
    return counts;
  }
}

module.exports = { GameEngine, GRID_PRESETS };
