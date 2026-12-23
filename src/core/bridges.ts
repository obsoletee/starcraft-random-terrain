import type { TerrainModel } from "./terrain.js";
import type { WalkabilityMap } from "./walkability.js";

export type BridgeAxis = "se" | "ne" | "e" | "s";

export interface BridgeDoodadOption {
  id: number;
  width: number;
  height: number;
  axes: readonly BridgeAxis[];
}

export interface BridgeEndpoint {
  x: number;
  y: number;
}

export interface BridgePlan {
  doodadId: number;
  width: number;
  height: number;
  x: number;
  y: number;
  axis: BridgeAxis;
  crossingId: number;
  waterCells: number;
  score: number;
  minAlong: number;
  maxAlong: number;
  centerAcross: number;
  ux: number;
  uy: number;
  nx: number;
  ny: number;
  nearEndpoint: BridgeEndpoint;
  farEndpoint: BridgeEndpoint;
}

export interface BridgePlanningResult {
  plans: BridgePlan[];
  routeWaterCells: number;
  crossings: number;
  validPositions: number;
}

interface RouteWaterComponent {
  id: number;
  cells: number[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const AXIS_VECTORS: Record<BridgeAxis, { x: number; y: number }> = {
  se: { x: 2, y: 1 },
  ne: { x: 2, y: -1 },
  e: { x: 2, y: 0 },
  s: { x: 0, y: 1 },
};

function findRouteWaterComponents(model: TerrainModel): {
  components: RouteWaterComponent[];
  routeWaterCells: number;
  componentIds: Int32Array;
} {
  const { width, height, cells } = model;
  const visited = new Uint8Array(cells.length);
  const componentIds = new Int32Array(cells.length);
  componentIds.fill(-1);
  const queue = new Int32Array(cells.length);
  const components: RouteWaterComponent[] = [];
  let routeWaterCells = 0;

  for (let start = 0; start < cells.length; start += 1) {
    if (!cells[start].route || !cells[start].water) continue;
    routeWaterCells += 1;
    if (visited[start]) continue;

    let head = 0;
    let tail = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    const componentCells: number[] = [];
    queue[tail++] = start;
    visited[start] = 1;

    while (head < tail) {
      const at = queue[head++];
      const x = at % width;
      const y = Math.floor(at / width);
      componentCells.push(at);
      componentIds[at] = components.length;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);

      // Eight-way grouping combines diagonal pixels of one crossing.
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const next = ny * width + nx;
          if (visited[next] || !cells[next].route || !cells[next].water) continue;
          visited[next] = 1;
          queue[tail++] = next;
        }
      }
    }

    components.push({
      id: components.length,
      cells: componentCells,
      minX,
      minY,
      maxX,
      maxY,
    });
  }

  return { components, routeWaterCells, componentIds };
}

/** Returns the dominant VF4 connected region under one map tile. */
function componentAtTile(map: WalkabilityMap, tileX: number, tileY: number): number {
  const baseX = Math.round(tileX) * 4;
  const baseY = Math.round(tileY) * 4;
  if (
    baseX < 0 || baseY < 0 ||
    baseX + 3 >= map.minitileWidth ||
    baseY + 3 >= map.minitileHeight
  ) return -1;

  const counts = new Map<number, number>();
  for (let y = 0; y < 4; y += 1) {
    for (let x = 0; x < 4; x += 1) {
      const id = map.componentIds[(baseY + y) * map.minitileWidth + baseX + x];
      if (id >= 0) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }

  let bestId = -1;
  let bestCount = 0;
  for (const [id, count] of counts) {
    if (count > bestCount) {
      bestId = id;
      bestCount = count;
    }
  }
  return bestId;
}

function nearestRouteLand(
  model: TerrainModel,
  x: number,
  y: number,
  radius = 1.8,
): BridgeEndpoint | null {
  const minX = Math.max(0, Math.floor(x - radius));
  const maxX = Math.min(model.width - 1, Math.ceil(x + radius));
  const minY = Math.max(0, Math.floor(y - radius));
  const maxY = Math.min(model.height - 1, Math.ceil(y + radius));
  let best: BridgeEndpoint | null = null;
  let bestDistance = radius * radius;

  for (let py = minY; py <= maxY; py += 1) {
    for (let px = minX; px <= maxX; px += 1) {
      const cell = model.cells[py * model.width + px];
      if (!cell.route || cell.water) continue;
      const distance = (px - x) ** 2 + (py - y) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { x: px, y: py };
      }
    }
  }
  return best;
}

function evaluateCandidate(
  model: TerrainModel,
  baseWalkability: WalkabilityMap,
  bridge: BridgeDoodadOption,
  axis: BridgeAxis,
  crossing: RouteWaterComponent,
  componentIds: Int32Array,
  x: number,
  y: number,
): BridgePlan | null {
  const { width: mapWidth, height: mapHeight } = model;
  if (x < 0 || y < 0 || x + bridge.width > mapWidth || y + bridge.height > mapHeight) {
    return null;
  }

  const vector = AXIS_VECTORS[axis];
  const axisLength = Math.hypot(vector.x, vector.y);
  const ux = vector.x / axisLength;
  const uy = vector.y / axisLength;
  const nx = -uy;
  const ny = ux;

  let crossingCells = 0;
  let touchesAnotherCrossing = false;
  let minAlong = Number.POSITIVE_INFINITY;
  let maxAlong = Number.NEGATIVE_INFINITY;
  let minAcross = Number.POSITIVE_INFINITY;
  let maxAcross = Number.NEGATIVE_INFINITY;

  for (let oy = 0; oy < bridge.height; oy += 1) {
    for (let ox = 0; ox < bridge.width; ox += 1) {
      const at = (y + oy) * mapWidth + x + ox;
      const cell = model.cells[at];
      minAlong = Math.min(minAlong, ox * ux + oy * uy);
      maxAlong = Math.max(maxAlong, ox * ux + oy * uy);
      minAcross = Math.min(minAcross, ox * nx + oy * ny);
      maxAcross = Math.max(maxAcross, ox * nx + oy * ny);
      if (cell.route && cell.water) {
        if (componentIds[at] === crossing.id) crossingCells += 1;
        else if (componentIds[at] >= 0) touchesAnotherCrossing = true;
      }
    }
  }

  if (
    touchesAnotherCrossing ||
    crossingCells < Math.max(2, Math.min(6, Math.ceil(crossing.cells.length * 0.12)))
  ) return null;

  const alongSpan = maxAlong - minAlong;
  const acrossSpan = maxAcross - minAcross;
  if (alongSpan < 4 || acrossSpan < 3) return null;

  const centerAcross = (minAcross + maxAcross) * 0.5;
  const centralAcrossMin = centerAcross - acrossSpan * 0.28;
  const centralAcrossMax = centerAcross + acrossSpan * 0.28;
  const nearLimit = minAlong + alongSpan * 0.20;
  const farLimit = maxAlong - alongSpan * 0.20;
  const middleMin = minAlong + alongSpan * 0.34;
  const middleMax = minAlong + alongSpan * 0.66;

  let nearRouteLand = 0;
  let farRouteLand = 0;
  let middleRouteWater = 0;
  for (let oy = 0; oy < bridge.height; oy += 1) {
    for (let ox = 0; ox < bridge.width; ox += 1) {
      const at = (y + oy) * mapWidth + x + ox;
      const cell = model.cells[at];
      const along = ox * ux + oy * uy;
      const across = ox * nx + oy * ny;
      if (across < centralAcrossMin || across > centralAcrossMax) continue;

      if (along <= nearLimit && cell.route && !cell.water) nearRouteLand += 1;
      if (along >= farLimit && cell.route && !cell.water) farRouteLand += 1;
      if (
        along >= middleMin &&
        along <= middleMax &&
        cell.route &&
        cell.water &&
        componentIds[at] === crossing.id
      ) middleRouteWater += 1;
    }
  }

  // The deck axis must follow the road: land at both deck ends and the
  // route-water interruption in the middle. Banks along the sides do not count.
  if (nearRouteLand < 2 || farRouteLand < 2 || middleRouteWater < 2) return null;

  // The approach must continue as route land for several tiles beyond each end.
  let nearEndpoint: BridgeEndpoint | null = null;
  let farEndpoint: BridgeEndpoint | null = null;
  for (const distance of [2, 4, 6]) {
    nearEndpoint = nearestRouteLand(
      model,
      x + ux * (minAlong - distance) + nx * centerAcross,
      y + uy * (minAlong - distance) + ny * centerAcross,
    );
    farEndpoint = nearestRouteLand(
      model,
      x + ux * (maxAlong + distance) + nx * centerAcross,
      y + uy * (maxAlong + distance) + ny * centerAcross,
    );
    if (!nearEndpoint || !farEndpoint) return null;
  }
  if (!nearEndpoint || !farEndpoint) return null;

  // A bridge is gameplay-relevant only when it joins separate VF4 regions.
  const nearRegion = componentAtTile(baseWalkability, nearEndpoint.x, nearEndpoint.y);
  const farRegion = componentAtTile(baseWalkability, farEndpoint.x, farEndpoint.y);
  if (
    nearRegion < 0 ||
    farRegion < 0 ||
    nearRegion === farRegion ||
    (baseWalkability.components[nearRegion]?.size ?? 0) < 32 ||
    (baseWalkability.components[farRegion]?.size ?? 0) < 32
  ) return null;

  const score =
    Math.min(nearRouteLand, farRouteLand) * 8 +
    Math.min(middleRouteWater, 12) * 3 +
    Math.min(crossingCells, 12) -
    Math.abs(nearRouteLand - farRouteLand);

  return {
    doodadId: bridge.id,
    width: bridge.width,
    height: bridge.height,
    x,
    y,
    axis,
    crossingId: crossing.id,
    waterCells: crossingCells,
    score,
    minAlong,
    maxAlong,
    centerAcross,
    ux,
    uy,
    nx,
    ny,
    nearEndpoint,
    farEndpoint,
  };
}

/**
 * Finds one best bridge position per disconnected route-water crossing.
 * A position is accepted only if its deck axis joins route land on both ends,
 * both approaches continue beyond the footprint, and the real pre-bridge
 * VF4 map confirms those approaches are disconnected.
 */
export function planBridges(
  model: TerrainModel,
  baseWalkability: WalkabilityMap,
  bridgeOptions: readonly BridgeDoodadOption[],
  occupiedFeatureCells?: Uint8Array,
): BridgePlanningResult {
  const { components, routeWaterCells, componentIds } = findRouteWaterComponents(model);
  const options = bridgeOptions.filter((bridge) =>
    bridge.width > 0 && bridge.height > 0 && bridge.axes.length > 0,
  );
  const candidates: BridgePlan[] = [];

  for (const crossing of components) {
    for (const bridge of options) {
      for (const axis of bridge.axes) {
        const minX = Math.max(0, crossing.minX - bridge.width + 1);
        const maxX = Math.min(crossing.maxX, model.width - bridge.width);
        const minY = Math.max(0, crossing.minY - bridge.height + 1);
        const maxY = Math.min(crossing.maxY, model.height - bridge.height);

        for (let y = minY; y <= maxY; y += 1) {
          for (let x = minX; x <= maxX; x += 1) {
            let overlapsFeature = false;
            if (occupiedFeatureCells) {
              for (let oy = 0; oy < bridge.height && !overlapsFeature; oy += 1) {
                for (let ox = 0; ox < bridge.width; ox += 1) {
                  if (occupiedFeatureCells[(y + oy) * model.width + x + ox]) {
                    overlapsFeature = true;
                    break;
                  }
                }
              }
            }
            if (overlapsFeature) continue;

            const plan = evaluateCandidate(
              model,
              baseWalkability,
              bridge,
              axis,
              crossing,
              componentIds,
              x,
              y,
            );
            if (plan) candidates.push(plan);
          }
        }
      }
    }
  }

  candidates.sort((a, b) =>
    b.score - a.score ||
    a.y - b.y ||
    a.x - b.x ||
    a.doodadId - b.doodadId,
  );

  // The generator creates crossings in proportion to map area. Keep a hard
  // safety ceiling as a second guard against accidental bridge proliferation.
  const maxBridges = Math.min(8, Math.max(1, Math.floor((model.width * model.height) / 12000)));
  const selected: BridgePlan[] = [];
  const usedCrossings = new Set<number>();
  const occupied = occupiedFeatureCells
    ? new Uint8Array(occupiedFeatureCells)
    : new Uint8Array(model.width * model.height);

  for (const candidate of candidates) {
    if (selected.length >= maxBridges) break;
    if (usedCrossings.has(candidate.crossingId)) continue;

    const centerX = candidate.x + candidate.width / 2;
    const centerY = candidate.y + candidate.height / 2;
    const tooClose = selected.some((other) => {
      const otherCenterX = other.x + other.width / 2;
      const otherCenterY = other.y + other.height / 2;
      const minimumDistance = Math.max(
        18,
        (Math.max(candidate.width, candidate.height) +
          Math.max(other.width, other.height)) * 0.75,
      );
      return Math.hypot(centerX - otherCenterX, centerY - otherCenterY) < minimumDistance;
    });
    if (tooClose) continue;

    let overlaps = false;
    for (let oy = 0; oy < candidate.height && !overlaps; oy += 1) {
      for (let ox = 0; ox < candidate.width; ox += 1) {
        if (occupied[(candidate.y + oy) * model.width + candidate.x + ox]) {
          overlaps = true;
          break;
        }
      }
    }
    if (overlaps) continue;

    selected.push(candidate);
    usedCrossings.add(candidate.crossingId);
    for (let oy = 0; oy < candidate.height; oy += 1) {
      for (let ox = 0; ox < candidate.width; ox += 1) {
        occupied[(candidate.y + oy) * model.width + candidate.x + ox] = 1;
      }
    }
  }

  return {
    plans: selected,
    routeWaterCells,
    crossings: components.length,
    validPositions: candidates.length,
  };
}

/** Checks the real, post-placement VF4 path from bank to bank over the deck. */
export function bridgeDeckIsConnected(
  map: WalkabilityMap,
  plan: BridgePlan,
): boolean {
  const nearRegion = componentAtTile(map, plan.nearEndpoint.x, plan.nearEndpoint.y);
  const farRegion = componentAtTile(map, plan.farEndpoint.x, plan.farEndpoint.y);
  if (nearRegion < 0 || farRegion !== nearRegion) return false;

  for (let along = plan.minAlong - 3; along <= plan.maxAlong + 3; along += 0.5) {
    const worldX = plan.x + plan.ux * along + plan.nx * plan.centerAcross;
    const worldY = plan.y + plan.uy * along + plan.ny * plan.centerAcross;
    const miniX = Math.round(worldX * 4 + 2);
    const miniY = Math.round(worldY * 4 + 2);
    let sampleRegion = -1;
    let bestDistance = Number.POSITIVE_INFINITY;

    for (let oy = -1; oy <= 1; oy += 1) {
      for (let ox = -1; ox <= 1; ox += 1) {
        const sx = miniX + ox;
        const sy = miniY + oy;
        if (sx < 0 || sx >= map.minitileWidth || sy < 0 || sy >= map.minitileHeight) continue;
        const id = map.componentIds[sy * map.minitileWidth + sx];
        if (id < 0) continue;
        const distance = ox * ox + oy * oy;
        if (distance < bestDistance) {
          bestDistance = distance;
          sampleRegion = id;
        }
      }
    }
    if (sampleRegion !== nearRegion) return false;
  }
  return true;
}
