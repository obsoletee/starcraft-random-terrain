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
  const groupIndex = (tileId >>> 4) & 0x07ff;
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

          const flipped = (ref & 1) !== 0;
          const minitileIndex = ref >>> 1;
          const flags = tileset.megatileFlags[megatile * 16 + slot];
          const walkable = typeof flags === "number" &&
            (flags & MINITILE_WALKABLE_FLAG) !== 0;
          if (!walkable) continue;

          // VX4 flip mirrors the minitile bitmap and its VF4 slot horizontally.
          const outputX = tileX * 4 + (flipped ? 3 - miniX : miniX);
          const outputY = tileY * 4 + miniY;
          const outputAt = outputY * minitileWidth + outputX;
          // The index is checked to catch malformed refs without trusting file data.
          if (minitileIndex >= 0) cells[outputAt] = 1;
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
