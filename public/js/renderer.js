/**
 * ChainReact — Renderer
 * Handles game board DOM rendering, orb visuals, and explosion animations.
 */

const COLOR_MAP = {
  red: { color: '#ff3b5c', light: '#ff8a9e', dark: '#b8001f', glow: 'rgba(255,59,92,0.5)' },
  green: { color: '#00e676', light: '#69ff9b', dark: '#009648', glow: 'rgba(0,230,118,0.5)' },
  blue: { color: '#448aff', light: '#83b4ff', dark: '#0056cb', glow: 'rgba(68,138,255,0.5)' },
  yellow: { color: '#ffea00', light: '#ffff56', dark: '#c7b800', glow: 'rgba(255,234,0,0.5)' },
  purple: { color: '#d500f9', light: '#ea80fc', dark: '#9b00c7', glow: 'rgba(213,0,249,0.5)' },
  orange: { color: '#ff9100', light: '#ffc246', dark: '#c56200', glow: 'rgba(255,145,0,0.5)' },
};

export class Renderer {
  constructor(boardEl, wrapperEl, players) {
    this.boardEl = boardEl;
    this.wrapperEl = wrapperEl;
    this.players = players; // array of { id, color: { id, hex } }
    this.playerColorMap = {};
    for (const p of players) {
      this.playerColorMap[p.id] = COLOR_MAP[p.color.id] || COLOR_MAP.blue;
    }
    this.rows = 0;
    this.cols = 0;
    this.cells = [];
    this.animating = false;
    this.localGrid = null;
  }

  getCriticalMass(row, col) {
    let mass = 4;
    if (row === 0 || row === this.rows - 1) mass--;
    if (col === 0 || col === this.cols - 1) mass--;
    return mass;
  }

  /** Build the grid DOM */
  buildGrid(rows, cols) {
    this.rows = rows;
    this.cols = cols;
    this.boardEl.innerHTML = '';
    this.cells = [];

    // Calculate cell size to fit viewport
    const wrapRect = this.wrapperEl.getBoundingClientRect();
    const maxW = wrapRect.width - 16;
    const maxH = wrapRect.height - 16;
    const cellSize = Math.floor(Math.min(maxW / cols, maxH / rows)) - 2;
    const clamped = Math.max(36, Math.min(cellSize, 72));

    this.boardEl.style.gridTemplateColumns = `repeat(${cols}, ${clamped}px)`;
    this.boardEl.style.gridTemplateRows = `repeat(${rows}, ${clamped}px)`;

    for (let r = 0; r < rows; r++) {
      this.cells[r] = [];
      for (let c = 0; c < cols; c++) {
        const cell = document.createElement('div');
        cell.className = 'cell';
        cell.dataset.row = r;
        cell.dataset.col = c;
        this.cells[r][c] = cell;
        this.boardEl.appendChild(cell);
      }
    }
  }

  /** Render entire grid state (no animation) */
  renderGrid(gridState) {
    this.localGrid = gridState.map(row => row.map(cell => ({ ...cell })));
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        this._renderCell(r, c, gridState[r][c]);
      }
    }
  }

  /** Update cell validity indicators */
  updateValidCells(currentPlayerId) {
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const cell = this.cells[r][c];
        const data = this.localGrid[r][c];
        const valid = data.count === 0 || data.playerId === currentPlayerId;
        cell.classList.toggle('valid', valid);
        cell.classList.toggle('invalid', !valid);
      }
    }
  }

  /** Set the turn color on the board */
  setTurnColor(playerId) {
    const colors = this.playerColorMap[playerId];
    if (!colors) return;
    const root = document.documentElement;
    root.style.setProperty('--turn-color', colors.color);
    root.style.setProperty('--turn-color-dim', colors.glow.replace('0.5', '0.12'));
    root.style.setProperty('--turn-color-glow', colors.glow.replace('0.5', '0.3'));
  }

  /** Animate a move: place orb, then play explosion waves sequentially */
  async animateMove(row, col, playerId, explosionSteps, finalGridState) {
    this.animating = true;

    // 1. Place the orb immediately on local grid
    if (this.localGrid) {
      this.localGrid[row][col].count++;
      this.localGrid[row][col].playerId = playerId;
      this._renderCell(row, col, this.localGrid[row][col], true);
    }

    // 2. Play explosion waves
    if (explosionSteps && explosionSteps.length > 0) {
      await this._sleep(200);
      for (let i = 0; i < explosionSteps.length; i++) {
        await this._animateWave(explosionSteps[i]);
        await this._sleep(180);
      }
    }

    // 3. Sync to authoritative state
    this.renderGrid(finalGridState);
    this.animating = false;
  }

  async _animateWave(wave) {
    // Flash exploding cells
    for (const explosion of wave) {
      const cellEl = this.cells[explosion.row][explosion.col];
      cellEl.classList.add('exploding');

      // Update local grid — subtract critical mass
      if (this.localGrid) {
        const mass = this.getCriticalMass(explosion.row, explosion.col);
        this.localGrid[explosion.row][explosion.col].count -= mass;
        if (this.localGrid[explosion.row][explosion.col].count <= 0) {
          this.localGrid[explosion.row][explosion.col].count = 0;
          this.localGrid[explosion.row][explosion.col].playerId = null;
        }
      }
    }

    // Render exploding cells (reduced orbs or empty)
    for (const explosion of wave) {
      if (this.localGrid) {
        this._renderCell(explosion.row, explosion.col, this.localGrid[explosion.row][explosion.col]);
      }
    }

    await this._sleep(150);

    // Add orbs to neighbors
    for (const explosion of wave) {
      for (const n of explosion.neighbors) {
        if (this.localGrid) {
          this.localGrid[n.row][n.col].count++;
          this.localGrid[n.row][n.col].playerId = explosion.owner;
          this._renderCell(n.row, n.col, this.localGrid[n.row][n.col], true);
        }
      }
    }

    // Cleanup flash class
    for (const explosion of wave) {
      const cellEl = this.cells[explosion.row][explosion.col];
      cellEl.classList.remove('exploding');
    }
  }

  _renderCell(row, col, data, animate = false) {
    const cellEl = this.cells[row][col];
    // Clear existing orbs
    cellEl.innerHTML = '';

    if (data.count <= 0) return;

    const colors = this.playerColorMap[data.playerId];
    if (!colors) return;

    const critMass = this.getCriticalMass(row, col);
    const ratio = data.count / critMass; // 0..1+ urgency

    // Orbit speed: faster as closer to critical mass
    const orbitSpeed = Math.max(0.3, 2.8 - ratio * 2.2);
    const spinSpeed = Math.max(0.4, 3.5 - ratio * 2.5);

    // Orb size (slightly smaller for multi-orb cells)
    const cellRect = cellEl.getBoundingClientRect();
    const cellDim = Math.min(cellRect.width || 50, cellRect.height || 50);
    const baseOrbSize = Math.max(10, Math.floor(cellDim * 0.32));
    const orbSize = data.count === 1 ? baseOrbSize : Math.max(8, baseOrbSize - 2);
    const orbitRadius = data.count === 1 ? 0 : Math.max(4, Math.floor(cellDim * 0.18));

    for (let i = 0; i < data.count; i++) {
      const container = document.createElement('div');
      container.className = 'orb-container';
      if (data.count === 1) container.classList.add('no-orbit');

      // Stagger rotation start for multi-orb
      const delay = -(orbitSpeed / data.count) * i;
      container.style.cssText = `
        --orbit-speed: ${orbitSpeed}s;
        animation-delay: ${delay}s;
      `;

      const orb = document.createElement('div');
      orb.className = 'orb' + (animate ? ' orb-enter' : '');
      orb.style.cssText = `
        --orb-size: ${orbSize}px;
        --orb-color: ${colors.color};
        --orb-light: ${colors.light};
        --orb-dark: ${colors.dark};
        --orb-glow: ${colors.glow};
        --orbit-radius: ${orbitRadius}px;
        --spin-speed: ${spinSpeed}s;
      `;

      container.appendChild(orb);
      cellEl.appendChild(container);
    }
  }

  _sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
}
