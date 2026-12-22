/**
 * StarCraft Brood War walkability reconstructed from MTXM and tileset VF4 data.
 *
 * One map tile is 32x32 px and contains a 4x4 grid of 8x8 px minitiles.
 * VF4 stores the walkable bit for each minitile; VX4 references can mirror
 * the minitile horizontally. This module is independent of scmJS and can be
 * tested with synthetic tileset data.
 */

export const MINITILES_PER_TILE_EDGE = 4;
export const MINITILE_WALKABLE_FLAG = 0x0001;

export interface WalkabilityTileset {
  groups: ReadonlyArray<{ megatiles: ArrayLike<number> }>;
  megatileCount: number;
  megatileRefs: ArrayLike<number>;
  megatileFlags: ArrayLike<number>;
}

export interface WalkabilityComponent {
  id: number;
  size: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Bit 0 = left, bit 1 = right, bit 2 = top, bit 3 = bottom map edge. */
  edgeMask: number;
}

export interface WalkabilityMap {
  width: number;
  height: number;
  minitileWidth: number;
  minitileHeight: number;
  /** Row-major minitile grid: 1 = walkable, 0 = blocked. */
  cells: Uint8Array;
  /** Row-major component IDs; -1 marks blocked minitiles. */
  componentIds: Int32Array;
  components: WalkabilityComponent[];
  walkableCount: number;
  blockedCount: number;
  invalidTileCount: number;
}

function resolveMegatile(tileset: WalkabilityTileset, tileId: number): number {
  // Classic MTXM reserves bit 15 for creep; the group occupies the next 11 bits.
  const groupMask = tileset.groups.length > 0x800 ? 0x0fff : 0x07ff;
  const groupIndex = (tileId >>> 4) & groupMask;
  const group = tileset.groups[groupIndex];
  if (!group) return -1;

  const megatile = group.megatiles[tileId & 0x0f];
  return typeof megatile === "number" && megatile >= 0 && megatile < tileset.megatileCount
    ? megatile
    : -1;
}

/**
 * Converts a row-major MTXM tile array into a minitile walkability grid.
 * Unknown/out-of-range tile references are treated as blocked and counted.
 */
export function buildWalkabilityMap(
  tileIds: ArrayLike<number>,
  width: number,
  height: number,
  tileset: WalkabilityTileset,
): WalkabilityMap {
  if (!Number.isInteger(width) || width < 1) throw new RangeError("width must be a positive integer");
  if (!Number.isInteger(height) || height < 1) throw new RangeError("height must be a positive integer");
  if (tileIds.length !== width * height) {
    throw new RangeError("tileIds length must equal width * height");
  }

  const minitileWidth = width * MINITILES_PER_TILE_EDGE;
  const minitileHeight = height * MINITILES_PER_TILE_EDGE;
  const cells = new Uint8Array(minitileWidth * minitileHeight);
  let invalidTileCount = 0;

  for (let tileY = 0; tileY < height; tileY += 1) {
    for (let tileX = 0; tileX < width; tileX += 1) {
      const megatile = resolveMegatile(tileset, tileIds[tileY * width + tileX]);
      if (megatile < 0) {
        invalidTileCount += 1;
        continue;
      }

      for (let miniY = 0; miniY < 4; miniY += 1) {
        for (let miniX = 0; miniX < 4; miniX += 1) {
          const slot = miniY * 4 + miniX;
          const ref = tileset.megatileRefs[megatile * 16 + slot];
          if (typeof ref !== "number") continue;

          // The low VX4 bit mirrors the minitile's pixels, not its position.
          // VF4 walkability belongs to this megatile slot, so no grid flip is applied.
          const flags = tileset.megatileFlags[megatile * 16 + slot];
          if (typeof flags !== "number" || (flags & MINITILE_WALKABLE_FLAG) === 0) continue;

          const outputX = tileX * 4 + miniX;
          const outputY = tileY * 4 + miniY;
          cells[outputY * minitileWidth + outputX] = 1;
        }
      }
    }
  }

  const componentIds = new Int32Array(cells.length);
  componentIds.fill(-1);
  const queue = new Int32Array(cells.length);
  const components: WalkabilityComponent[] = [];
  let walkableCount = 0;

  for (let start = 0; start < cells.length; start += 1) {
    if (cells[start] === 0) continue;
    walkableCount += 1;
    if (componentIds[start] !== -1) continue;

    const id = components.length;
    let head = 0;
    let tail = 0;
    let minX = minitileWidth;
    let minY = minitileHeight;
    let maxX = -1;
    let maxY = -1;
    let edgeMask = 0;
    queue[tail++] = start;
    componentIds[start] = id;

    while (head < tail) {
      const at = queue[head++];
      const x = at % minitileWidth;
      const y = Math.floor(at / minitileWidth);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      if (x === 0) edgeMask |= 1;
      if (x === minitileWidth - 1) edgeMask |= 2;
      if (y === 0) edgeMask |= 4;
      if (y === minitileHeight - 1) edgeMask |= 8;

      const neighbours = [
        x > 0 ? at - 1 : -1,
        x + 1 < minitileWidth ? at + 1 : -1,
        y > 0 ? at - minitileWidth : -1,
        y + 1 < minitileHeight ? at + minitileWidth : -1,
      ];
      for (const next of neighbours) {
        if (next < 0 || cells[next] === 0 || componentIds[next] !== -1) continue;
        componentIds[next] = id;
        queue[tail++] = next;
      }
    }

    components.push({ id, size: tail, minX, minY, maxX, maxY, edgeMask });
  }

  return {
    width,
    height,
    minitileWidth,
    minitileHeight,
    cells,
    componentIds,
    components,
    walkableCount,
    blockedCount: cells.length - walkableCount,
    invalidTileCount,
  };
}


export interface NarrowPassage {
  id: number;
  size: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Minimum Manhattan clearance from blocked space, in minitiles. */
  minimumClearance: number;
  /** Conservative estimated width, in minitiles. */
  estimatedWidth: number;
}

export interface WalkabilityAnalysis {
  /** Distance to the nearest blocked minitile or map boundary. */
  clearance: Uint16Array;
  narrowPassages: NarrowPassage[];
  narrowMinitileCount: number;
}

/**
 * Finds connected narrow areas using a Manhattan distance transform.
 * This is a geometric estimate, not a unit-specific collision simulation.
 */
export function analyzeNarrowPassages(
  map: WalkabilityMap,
  maximumClearance = 2,
): WalkabilityAnalysis {
  if (!Number.isInteger(maximumClearance) || maximumClearance < 1) {
    throw new RangeError("maximumClearance must be a positive integer");
  }

  const { minitileWidth: width, minitileHeight: height, cells } = map;
  const clearance = new Uint16Array(cells.length);
  const queue = new Int32Array(cells.length);
  let head = 0;
  let tail = 0;
  const infinity = 0xffff;
  clearance.fill(infinity);

  // Blocked cells and the outside of the map are distance-zero obstacles.
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = y * width + x;
      if (cells[at] === 0) {
        clearance[at] = 0;
        queue[tail++] = at;
      } else if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
        clearance[at] = 1;
        queue[tail++] = at;
      }
    }
  }

  while (head < tail) {
    const at = queue[head++];
    const x = at % width;
    const y = Math.floor(at / width);
    const nextDistance = clearance[at] + 1;
    const neighbours = [
      x > 0 ? at - 1 : -1,
      x + 1 < width ? at + 1 : -1,
      y > 0 ? at - width : -1,
      y + 1 < height ? at + width : -1,
    ];
    for (const next of neighbours) {
      if (next < 0 || cells[next] === 0 || clearance[next] <= nextDistance) continue;
      clearance[next] = nextDistance;
      queue[tail++] = next;
    }
  }

  const narrow = new Uint8Array(cells.length);
  let narrowMinitileCount = 0;
  for (let at = 0; at < cells.length; at += 1) {
    if (cells[at] === 1 && clearance[at] <= maximumClearance) {
      narrow[at] = 1;
      narrowMinitileCount += 1;
    }
  }

  const visited = new Uint8Array(cells.length);
  const passages: NarrowPassage[] = [];
  for (let start = 0; start < narrow.length; start += 1) {
    if (!narrow[start] || visited[start]) continue;
    let queueHead = 0;
    let queueTail = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    let minimumClearance = infinity;
    queue[queueTail++] = start;
    visited[start] = 1;

    while (queueHead < queueTail) {
      const at = queue[queueHead++];
      const x = at % width;
      const y = Math.floor(at / width);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      minimumClearance = Math.min(minimumClearance, clearance[at]);
      const neighbours = [
        x > 0 ? at - 1 : -1,
        x + 1 < width ? at + 1 : -1,
        y > 0 ? at - width : -1,
        y + 1 < height ? at + width : -1,
      ];
      for (const next of neighbours) {
        if (next < 0 || !narrow[next] || visited[next]) continue;
        visited[next] = 1;
        queue[queueTail++] = next;
      }
    }

    passages.push({
      id: passages.length,
      size: queueTail,
      minX,
      minY,
      maxX,
      maxY,
      minimumClearance,
      estimatedWidth: Math.max(1, minimumClearance * 2 - 1),
    });
  }

  return { clearance, narrowPassages: passages, narrowMinitileCount };
}


export interface UnitFootprint {
  /** Collision extents from the unit centre, in map pixels (units.dat). */
  left: number;
  up: number;
  right: number;
  down: number;
}

function connectedMap(
  source: WalkabilityMap,
  cells: Uint8Array,
): WalkabilityMap {
  const { minitileWidth, minitileHeight } = source;
  const componentIds = new Int32Array(cells.length);
  componentIds.fill(-1);
  const queue = new Int32Array(cells.length);
  const components: WalkabilityComponent[] = [];
  let walkableCount = 0;

  for (let start = 0; start < cells.length; start += 1) {
    if (cells[start] === 0) continue;
    walkableCount += 1;
    if (componentIds[start] !== -1) continue;

    const id = components.length;
    let head = 0;
    let tail = 0;
    let minX = minitileWidth;
    let minY = minitileHeight;
    let maxX = -1;
    let maxY = -1;
    let edgeMask = 0;
    queue[tail++] = start;
    componentIds[start] = id;

    while (head < tail) {
      const at = queue[head++];
      const x = at % minitileWidth;
      const y = Math.floor(at / minitileWidth);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      if (x === 0) edgeMask |= 1;
      if (x === minitileWidth - 1) edgeMask |= 2;
      if (y === 0) edgeMask |= 4;
      if (y === minitileHeight - 1) edgeMask |= 8;

      const neighbours = [
        x > 0 ? at - 1 : -1,
        x + 1 < minitileWidth ? at + 1 : -1,
        y > 0 ? at - minitileWidth : -1,
        y + 1 < minitileHeight ? at + minitileWidth : -1,
      ];
      for (const next of neighbours) {
        if (next < 0 || cells[next] === 0 || componentIds[next] !== -1) continue;
        componentIds[next] = id;
        queue[tail++] = next;
      }
    }
    components.push({ id, size: tail, minX, minY, maxX, maxY, edgeMask });
  }

  return {
    ...source,
    cells,
    componentIds,
    components,
    walkableCount,
    blockedCount: cells.length - walkableCount,
  };
}

/**
 * Erodes the walkability grid by a unit's real units.dat collision extents.
 * Each output cell means the unit centre can stand at that minitile centre
 * without its rectangular collision box touching blocked terrain or leaving
 * the map. This is a conservative grid approximation, not path simulation.
 */
export function buildUnitPassabilityMap(
  map: WalkabilityMap,
  footprint: UnitFootprint,
): WalkabilityMap {
  for (const [name, value] of Object.entries(footprint)) {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`${name} must be a non-negative finite number`);
    }
  }

  const { minitileWidth: width, minitileHeight: height, cells } = map;
  const passable = new Uint8Array(cells.length);
  const minitilePixels = 8;
  const mapPixelWidth = width * minitilePixels;
  const mapPixelHeight = height * minitilePixels;

  for (let y = 0; y < height; y += 1) {
    const centerY = y * minitilePixels + minitilePixels / 2;
    const minY = Math.floor((centerY - footprint.up) / minitilePixels);
    const maxY = Math.floor((centerY + footprint.down) / minitilePixels);
    for (let x = 0; x < width; x += 1) {
      const centerX = x * minitilePixels + minitilePixels / 2;
      const minX = Math.floor((centerX - footprint.left) / minitilePixels);
      const maxX = Math.floor((centerX + footprint.right) / minitilePixels);
      if (
        minX < 0 || minY < 0 ||
        (centerX + footprint.right) >= mapPixelWidth ||
        (centerY + footprint.down) >= mapPixelHeight
      ) continue;

      let fits = true;
      for (let fy = minY; fy <= maxY && fits; fy += 1) {
        for (let fx = minX; fx <= maxX; fx += 1) {
          if (cells[fy * width + fx] === 0) {
            fits = false;
            break;
          }
        }
      }
      if (fits) passable[y * width + x] = 1;
    }
  }

  return connectedMap(map, passable);
}
