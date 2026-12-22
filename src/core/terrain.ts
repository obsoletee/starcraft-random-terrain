import { fractalNoise2D } from "./noise.js";
import { buildRegionalRelief } from "./regions.js";

export type Landform = "water" | "ground" | "raised" | "ridge";
export type SurfaceStyle = "dry" | "lush" | "muddy";

export interface TerrainCell {
  elevation: number;
  moisture: number;
  landform: Landform;
  surface: SurfaceStyle;
  /** True for intentionally carved travel corridors, including the main road. */
  route: boolean;
  /** Naturally occurring restricted patch; independent of elevation and routes. */
  restricted: boolean;
  water: boolean;
}

export interface TerrainModel {
  width: number;
  height: number;
  seed: number;
  cells: TerrainCell[];
}

export type WaterLayout = "scattered" | "river" | "islands";

export interface TerrainGenerationOptions {
  /** Target share of the map occupied by water. */
  waterRatio?: number;
  /** Large-scale water geography. */
  waterLayout?: WaterLayout;
  /** Target share of the map occupied by high ridges/cliffs. */
  ridgeRatio?: number;
  /** Target share of the map occupied by raised ground. */
  raisedRatio?: number;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function classifySurface(moisture: number): SurfaceStyle {
  if (moisture >= 0.68) return "lush";
  if (moisture <= 0.30) return "dry";
  return "muddy";
}

/**
 * Creates a dense, land-dominant playable terrain field.
 *
 * Geometry is classified by rank rather than fixed noise thresholds. This
 * keeps the amount of water, raised ground and ridges within predictable
 * bounds for every seed/map size. Noise determines WHERE those forms occur;
 * target ratios determine HOW MUCH of each form exists.
 *
 * SurfaceStyle is cosmetic only. It never changes landform or elevation.
 */
export function generateNaturalTerrain(
  width: number,
  height: number,
  seed: number,
  options: TerrainGenerationOptions = {},
): TerrainModel {
  if (!Number.isInteger(width) || width < 1) {
    throw new RangeError("width must be a positive integer");
  }
  if (!Number.isInteger(height) || height < 1) {
    throw new RangeError("height must be a positive integer");
  }
  if (!Number.isFinite(seed)) {
    throw new RangeError("seed must be a finite number");
  }

  const waterRatio = options.waterRatio ?? 0.07;
  const waterLayout = options.waterLayout ?? "scattered";
  if (!["scattered", "river", "islands"].includes(waterLayout)) {
    throw new RangeError("waterLayout must be scattered, river or islands");
  }
  const ridgeRatio = options.ridgeRatio ?? 0.13;
  const raisedRatio = options.raisedRatio ?? 0.30;
  for (const [name, ratio] of Object.entries({ waterRatio, ridgeRatio, raisedRatio })) {
    if (!Number.isFinite(ratio) || ratio < 0 || ratio > 0.8) {
      throw new RangeError(`${name} must be between 0 and 0.8`);
    }
  }
  if (waterRatio + ridgeRatio + raisedRatio >= 0.9) {
    throw new RangeError("waterRatio + ridgeRatio + raisedRatio must be less than 0.9");
  }

  const normalizedSeed = seed >>> 0;
  const size = width * height;
  const elevationField = new Array<number>(size);
  const moistureField = new Array<number>(size);
  const regionalRelief = buildRegionalRelief(width, height, normalizedSeed);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const nx = x / Math.max(1, width - 1);
      const ny = y / Math.max(1, height - 1);

      // Strong domain warping breaks up round blobs and makes regions flow
      // into one another. Three scales provide continents, subregions, detail.
      const warpX =
        (fractalNoise2D(nx * 2.8 + 13.1, ny * 2.8 - 5.7,
          normalizedSeed ^ 0x68bc21eb, 3, 0.55) - 0.5) * 0.34;
      const warpY =
        (fractalNoise2D(nx * 2.8 - 9.2, ny * 2.8 + 7.4,
          normalizedSeed ^ 0x02e5be93, 3, 0.55) - 0.5) * 0.34;
      const wx = nx + warpX;
      const wy = ny + warpY;

      const continental = fractalNoise2D(
        wx * 3.4 + 2.3, wy * 3.4 - 1.8, normalizedSeed, 4, 0.56,
      );
      const regional = fractalNoise2D(
        wx * 7.8 - 17.2, wy * 7.8 + 12.6,
        normalizedSeed ^ 0x9e3779b9, 3, 0.54,
      );
      const detail = fractalNoise2D(
        wx * 16.5 + 4.8, wy * 16.5 - 8.1,
        normalizedSeed ^ 0x85ebca6b, 2, 0.5,
      );

      // Ridged signal adds elongated highland chains rather than isolated
      // mountain dots. It contributes to the field, not a separate biome.
      const ridgeNoise = fractalNoise2D(
        wx * 5.2 + 31.4, wy * 5.2 - 22.7,
        normalizedSeed ^ 0xc2b2ae35, 3, 0.58,
      );
      const ridged = 1 - Math.abs(ridgeNoise * 2 - 1);

      const index = y * width + x;
      const broadRelief = continental * 0.43 + regional * 0.25 + detail * 0.10 + ridged * 0.22;
      // Seeded geographic structures shape the noise instead of relying on
      // noise quantiles alone to decide where every major landform appears.
      elevationField[index] = clamp01(broadRelief + regionalRelief[index]);
      moistureField[index] = fractalNoise2D(
        wx * 5.1 + 3.7, wy * 5.1 - 9.4,
        normalizedSeed ^ 0x27d4eb2f, 4, 0.52,
      );
    }
  }

  // Rank-based classification guarantees a dense, predictable composition.
  // Stable index tie-break preserves deterministic results on flat fields.
  const ranked = elevationField.map((value, index) => ({ value, index }));
  ranked.sort((a, b) => a.value - b.value || a.index - b.index);
  const waterEnd = Math.floor(size * waterRatio);
  const ridgeStart = Math.floor(size * (1 - ridgeRatio));
  const raisedStart = Math.floor(size * (1 - ridgeRatio - raisedRatio));
  const rankByIndex = new Int32Array(size);
  for (let rank = 0; rank < ranked.length; rank += 1) {
    rankByIndex[ranked[rank].index] = rank;
  }

  // Build a seeded network of local landscape districts. Their count follows
  // map area, never player count; blue-noise placement keeps the geography
  // organic instead of aligning the districts to a hidden rectangular grid.
  const routeNoise = (x: number, y: number, salt: number): number =>
    fractalNoise2D(x, y, normalizedSeed ^ salt, 2, 0.58);
  const nextRandom = (() => {
    let state = normalizedSeed || 1;
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
  })();
  const routeRadius = Math.max(2.6, Math.min(4.2, Math.min(width, height) * 0.055));
  type District = { x: number; y: number };
  type Link = { a: District; b: District; bend: number; radius: number };
  // Seeded Poisson-like placement avoids the visible rows and columns created
  // by jittering a rectangular grid. A best-candidate fallback guarantees the
  // requested number of districts even on compact maps.
  const districtCount = Math.max(3, Math.min(48, Math.round(size / 1800)));
  const marginX = Math.min(width * 0.12, 8);
  const marginY = Math.min(height * 0.12, 8);
  const minSpacing = Math.sqrt(size / districtCount) * 0.68;
  const districts: District[] = [];
  for (let index = 0; index < districtCount; index += 1) {
    let best: District | null = null;
    let bestClearance = -1;
    for (let attempt = 0; attempt < 72; attempt += 1) {
      const candidate = {
        x: marginX + nextRandom() * Math.max(1, width - marginX * 2),
        y: marginY + nextRandom() * Math.max(1, height - marginY * 2),
      };
      const clearance = districts.length === 0
        ? Number.POSITIVE_INFINITY
        : Math.min(...districts.map((district) =>
          Math.hypot(candidate.x - district.x, candidate.y - district.y),
        ));
      if (clearance > bestClearance) {
        best = candidate;
        bestClearance = clearance;
      }
      if (clearance >= minSpacing) break;
    }
    if (best) districts.push(best);
  }

  // A minimum spanning network keeps districts connected without imposing a
  // map-wide cross. A few seeded extra links create alternate natural routes.
  const links: Link[] = [];
  if (districts.length > 1) {
    const connected = new Set<number>([0]);
    while (connected.size < districts.length) {
      let bestDistance = Number.POSITIVE_INFINITY;
      let bestFrom = 0;
      let bestTo = -1;
      for (const from of connected) {
        for (let to = 0; to < districts.length; to += 1) {
          if (connected.has(to)) continue;
          const distance = Math.hypot(
            districts[from].x - districts[to].x,
            districts[from].y - districts[to].y,
          );
          if (distance < bestDistance) {
            bestDistance = distance;
            bestFrom = from;
            bestTo = to;
          }
        }
      }
      if (bestTo >= 0) {
        links.push({
          a: districts[bestFrom],
          b: districts[bestTo],
          bend: (nextRandom() - 0.5) * Math.min(width, height) * 0.12,
          // The spanning backbone forms the broad valleys that tie districts
          // together. Width varies subtly so the network does not look uniform.
          radius: routeRadius * (0.90 + nextRandom() * 0.22),
        });
        connected.add(bestTo);
      }
    }
    const extraLinks = Math.floor(districts.length / 5);
    for (let extra = 0; extra < extraLinks; extra += 1) {
      const from = Math.floor(nextRandom() * districts.length);
      let to = Math.floor(nextRandom() * districts.length);
      if (to === from) to = (to + 1) % districts.length;
      links.push({
        a: districts[from],
        b: districts[to],
        bend: (nextRandom() - 0.5) * Math.min(width, height) * 0.16,
        // Optional links are narrower connectors: useful alternatives,
        // but visually subordinate to the primary district network.
        radius: routeRadius * (0.68 + nextRandom() * 0.16),
      });
    }
  }

  const routeMask = new Uint8Array(size);
  for (const link of links) {
    const linkRadius = link.radius;
    const dx = link.b.x - link.a.x;
    const dy = link.b.y - link.a.y;
    const length = Math.hypot(dx, dy) || 1;
    const normalX = -dy / length;
    const normalY = dx / length;
    // Layered bends and low-frequency displacement keep routes from reading
    // as direct connections between district centers.
    const phase = nextRandom() * Math.PI * 2;
    const amplitude = Math.max(3.5, Math.min(width, height) * (0.035 + nextRandom() * 0.035));
    let previousX = link.a.x;
    let previousY = link.a.y;
    const steps = Math.max(32, Math.ceil(length * 1.25));
    for (let segment = 1; segment <= steps; segment += 1) {
      const t = segment / steps;
      const envelope = Math.sin(Math.PI * t);
      const wander =
        Math.sin(t * Math.PI * (1.35 + phase % 0.8) + phase) * 0.58 +
        Math.sin(t * Math.PI * 3.1 + phase * 1.7) * 0.27 +
        (routeNoise(t * 4.2 + phase, link.bend * 0.025 + 12.7, 0x7f4a7c15) - 0.5) * 0.65;
      const offset = envelope * (link.bend * 0.32 + wander * amplitude);
      const currentX = link.a.x + dx * t + normalX * offset;
      const currentY = link.a.y + dy * t + normalY * offset;
      const minX = Math.max(0, Math.floor(Math.min(previousX, currentX) - linkRadius - 1));
      const maxX = Math.min(width - 1, Math.ceil(Math.max(previousX, currentX) + linkRadius + 1));
      const minY = Math.max(0, Math.floor(Math.min(previousY, currentY) - linkRadius - 1));
      const maxY = Math.min(height - 1, Math.ceil(Math.max(previousY, currentY) + linkRadius + 1));
      for (let py = minY; py <= maxY; py += 1) for (let px = minX; px <= maxX; px += 1) {
        const vx = currentX - previousX; const vy = currentY - previousY;
        const segmentLength = vx * vx + vy * vy;
        const projection = segmentLength === 0 ? 0 : clamp01(((px - previousX) * vx + (py - previousY) * vy) / segmentLength);
        const distance = Math.hypot(px - (previousX + projection * vx), py - (previousY + projection * vy));
        if (distance <= linkRadius) routeMask[py * width + px] = 1;
      }
      previousX = currentX; previousY = currentY;
    }
  }

  // Secondary footpaths grow from the primary network rather than
  // connecting every region to every other region. Each is a short curved
  // branch with a deliberate dead end; its first point lies on a main route,
  // so it adds exploration pockets without fragmenting the strategic network.
  const sideTrailCount = Math.min(24, Math.max(1, Math.floor(size / 1800)));
  for (let trail = 0; trail < sideTrailCount && links.length > 0; trail += 1) {
    const parent = links[Math.floor(nextRandom() * links.length)];
    const startT = 0.22 + nextRandom() * 0.56;
    const targetX = parent.a.x + (parent.b.x - parent.a.x) * startT;
    const targetY = parent.a.y + (parent.b.y - parent.a.y) * startT;
    // Parent routes curve away from the straight segment between their
    // district endpoints. Anchor the branch to an actual painted route pixel
    // so secondary trails cannot become disconnected by geometric drift.
    let startX = -1;
    let startY = -1;
    let nearestDistance = Number.POSITIVE_INFINITY;
    const anchorRadius = Math.ceil(routeRadius * 3);
    for (let py = Math.max(0, Math.floor(targetY - anchorRadius));
      py <= Math.min(height - 1, Math.ceil(targetY + anchorRadius)); py += 1) {
      for (let px = Math.max(0, Math.floor(targetX - anchorRadius));
        px <= Math.min(width - 1, Math.ceil(targetX + anchorRadius)); px += 1) {
        if (routeMask[py * width + px] !== 1) continue;
        const distance = Math.hypot(px - targetX, py - targetY);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          startX = px;
          startY = py;
        }
      }
    }
    if (startX < 0) continue;
    const angle = nextRandom() * Math.PI * 2;
    const length = Math.min(width, height) * (0.10 + nextRandom() * 0.12);
    const endX = Math.max(2, Math.min(width - 3, startX + Math.cos(angle) * length));
    const endY = Math.max(2, Math.min(height - 3, startY + Math.sin(angle) * length));
    const controlOffset = (nextRandom() - 0.5) * length * 0.72;
    const normalX = -Math.sin(angle);
    const normalY = Math.cos(angle);
    const controlX = (startX + endX) * 0.5 + normalX * controlOffset;
    const controlY = (startY + endY) * 0.5 + normalY * controlOffset;
    const radius = Math.max(1.35, routeRadius * 0.58);
    const steps = Math.max(12, Math.ceil(length * 0.9));
    let previousX = startX;
    let previousY = startY;
    for (let segment = 1; segment <= steps; segment += 1) {
      const t = segment / steps;
      const inverse = 1 - t;
      const currentX = inverse * inverse * startX + 2 * inverse * t * controlX + t * t * endX;
      const currentY = inverse * inverse * startY + 2 * inverse * t * controlY + t * t * endY;
      const minX = Math.max(0, Math.floor(Math.min(previousX, currentX) - radius - 1));
      const maxX = Math.min(width - 1, Math.ceil(Math.max(previousX, currentX) + radius + 1));
      const minY = Math.max(0, Math.floor(Math.min(previousY, currentY) - radius - 1));
      const maxY = Math.min(height - 1, Math.ceil(Math.max(previousY, currentY) + radius + 1));
      const vx = currentX - previousX;
      const vy = currentY - previousY;
      const segmentLength = vx * vx + vy * vy;
      for (let py = minY; py <= maxY; py += 1) {
        for (let px = minX; px <= maxX; px += 1) {
          const projection = segmentLength === 0 ? 0 : clamp01(
            ((px - previousX) * vx + (py - previousY) * vy) / segmentLength,
          );
          const distance = Math.hypot(
            px - (previousX + projection * vx),
            py - (previousY + projection * vy),
          );
          if (distance <= radius) routeMask[py * width + px] = 1;
        }
      }
      previousX = currentX;
      previousY = currentY;
    }
  }

  // Deliberate stream crossings are carved across selected backbone routes.
  // Their channels run perpendicular to the road and are sized to be visible
  // to the bridge-footprint search (rather than relying on random coincidence).
  const bridgeWaterMask = new Uint8Array(size);
  const backboneLinks = links.slice(0, Math.max(0, districts.length - 1));
  const crossingCount = Math.min(backboneLinks.length, Math.max(1, Math.round(size / 12000)));
  const crossingOrder = backboneLinks.map((link, index) => ({
    link,
    index,
    order: nextRandom(),
  })).sort((a, b) => a.order - b.order);
  for (const { link } of crossingOrder.slice(0, crossingCount)) {
    const t = 0.34 + nextRandom() * 0.32;
    const targetX = link.a.x + (link.b.x - link.a.x) * t;
    const targetY = link.a.y + (link.b.y - link.a.y) * t;
    const searchRadius = Math.ceil(Math.min(width, height) * 0.16 + routeRadius * 2);
    let centerX = -1;
    let centerY = -1;
    let nearest = Number.POSITIVE_INFINITY;
    for (let py = Math.max(0, Math.floor(targetY - searchRadius));
      py <= Math.min(height - 1, Math.ceil(targetY + searchRadius)); py += 1) {
      for (let px = Math.max(0, Math.floor(targetX - searchRadius));
        px <= Math.min(width - 1, Math.ceil(targetX + searchRadius)); px += 1) {
        if (routeMask[py * width + px] !== 1) continue;
        const distance = Math.hypot(px - targetX, py - targetY);
        if (distance < nearest) {
          nearest = distance;
          centerX = px;
          centerY = py;
        }
      }
    }
    if (centerX < 0) continue;
    const tangentLength = Math.hypot(link.b.x - link.a.x, link.b.y - link.a.y) || 1;
    const tangentX = (link.b.x - link.a.x) / tangentLength;
    const tangentY = (link.b.y - link.a.y) / tangentLength;
    const normalX = -tangentY;
    const normalY = tangentX;
    // The stream runs across the road. Its narrow dimension follows the
    // road axis (the bridge span); its longer dimension follows the stream.
    const halfChannelWidth = Math.max(2.2, Math.min(3.2, routeRadius * 0.72));
    const halfStreamLength = Math.max(4.0, Math.min(4.8, routeRadius * 1.12));
    const bounds = Math.ceil(halfStreamLength + halfChannelWidth + 1);
    for (let py = Math.max(0, centerY - bounds); py <= Math.min(height - 1, centerY + bounds); py += 1) {
      for (let px = Math.max(0, centerX - bounds); px <= Math.min(width - 1, centerX + bounds); px += 1) {
        const dx = px - centerX;
        const dy = py - centerY;
        const alongRoute = dx * tangentX + dy * tangentY;
        const acrossRoute = dx * normalX + dy * normalY;
        if ((alongRoute / halfChannelWidth) ** 2 + (acrossRoute / halfStreamLength) ** 2 <= 1) {
          bridgeWaterMask[py * width + px] = 1;
        }
      }
    }
  }

  const bridgeWaterCellCount = bridgeWaterMask.reduce((sum, value) => sum + value, 0);
  const effectiveWaterEnd = Math.max(0, waterEnd - bridgeWaterCellCount);
  const cells: TerrainCell[] = new Array(size);
  for (let index = 0; index < size; index += 1) {
    const x = index % width;
    const y = Math.floor(index / width);
    const nx = x / Math.max(1, width - 1);
    const ny = y / Math.max(1, height - 1);
    const onMainRoute = routeMask[index] === 1;

    const rank = rankByIndex[index];
    const rankedLandform: Landform =
      rank < effectiveWaterEnd
        ? "water"
        : rank >= ridgeStart
          ? "ridge"
          : rank >= raisedStart
            ? "raised"
            : "ground";
    // Large-scale water layouts are explicit geographic structures. In the
    // scattered layout, natural water pockets are also allowed to interrupt
    // route corridors: these become genuine crossing opportunities for bridges.
    let structuredWater = false;
    if (waterLayout === "river") {
      // The main channel follows a slowly wandering valley. Several smooth
      // scales are combined so it changes direction over the map instead of
      // becoming a near-straight vertical stripe for unlucky seeds.
      const riverDrift = routeNoise(ny * 2.15 + 17.4, 6.2, 0x3c6ef372) - 0.5;
      const riverBend = routeNoise(ny * 4.7 - 3.8, 13.6, 0x7f4a7c15) - 0.5;
      const riverCenter = 0.50 +
        riverDrift * 0.52 +
        riverBend * 0.22 +
        Math.sin(ny * Math.PI * 2.25 + 0.7) * 0.075 +
        Math.sin(ny * Math.PI * 5.1 + 1.9) * 0.025;
      // Width changes gradually along the river: broad bends and pools
      // alternate with narrower reaches without creating abrupt blobs.
      const widthNoise = routeNoise(ny * 3.4 + 21.1, 8.7, 0xa54ff53a);
      const riverWidth = 0.014 + widthNoise * 0.012 +
        0.003 * (0.5 + 0.5 * Math.sin(ny * Math.PI * 4.2 + 0.4));

      // A smaller tributary enters from the western edge and curves toward
      // the main channel. Its centreline and width both vary smoothly; it
      // deliberately does not form a ruler-straight horizontal bar.
      const tributaryDrift = routeNoise(nx * 2.2 - 8.1, 4.4, 0xa54ff53a) - 0.5;
      const tributaryBend = routeNoise(nx * 5.0 + 12.3, 9.1, 0x510e527f) - 0.5;
      const tributaryCenter = 0.52 +
        tributaryDrift * 0.42 +
        tributaryBend * 0.16 +
        Math.sin(nx * Math.PI * 2.0 + 0.8) * 0.045;
      const tributaryWidth = 0.007 +
        routeNoise(nx * 3.0 + 5.6, 2.7, 0x1f83d9ab) * 0.007;
      const tributaryJoinsMain = nx < riverCenter - 0.012 && nx > 0.045;
      structuredWater =
        Math.abs(nx - riverCenter) <= riverWidth ||
        (tributaryJoinsMain && Math.abs(ny - tributaryCenter) <= tributaryWidth);
    } else if (waterLayout === "islands") {
      // An archipelago is a continuous geographic field, not a collection of
      // circles placed on the route graph. Broad warped noise creates irregular
      // island shelves, peninsulas and bays; a finer coastal signal breaks up
      // the shoreline without turning the map into scattered puddles.
      const coastWarpX = (routeNoise(nx * 2.6 + 8.3, ny * 2.6 - 3.7, 0x510e527f) - 0.5) * 0.19;
      const coastWarpY = (routeNoise(nx * 2.6 - 5.1, ny * 2.6 + 9.2, 0x1f83d9ab) - 0.5) * 0.19;
      const coastX = nx + coastWarpX;
      const coastY = ny + coastWarpY;
      const broadCoast = fractalNoise2D(
        coastX * 3.6 + 14.7,
        coastY * 3.6 - 6.4,
        normalizedSeed ^ 0x510e527f,
        4,
        0.57,
      );
      const inletNoise = fractalNoise2D(
        coastX * 8.4 - 2.8,
        coastY * 8.4 + 11.6,
        normalizedSeed ^ 0x1f83d9ab,
        3,
        0.53,
      );
      const shoreline = broadCoast * 0.76 + inletNoise * 0.24;
      // Lower values are channels and open water. The threshold leaves broad
      // playable land masses while allowing narrow natural straits to divide
      // them; the route graph is overlaid separately and may cross those straits.
      structuredWater = shoreline < 0.47;
    }
    // No player starts or base locations are prescribed. Terrain regions are
    // formed entirely from geography; raised areas remain naturally distributed.
    // Explicit river/island layouts own their water mask. Scattered water
    // remains independent of routes, so a route can genuinely meet a stream
    // instead of flattening every potential crossing into ordinary ground.
    const hasExplicitWaterLayout = waterLayout === "river" || waterLayout === "islands";
    const deliberateBridgeWater = bridgeWaterMask[index] === 1;
    const landform: Landform = deliberateBridgeWater
      ? "water"
      : hasExplicitWaterLayout
        ? structuredWater ? "water" : onMainRoute ? "ground" : rankedLandform === "water" ? "ground" : rankedLandform
        : structuredWater || rankedLandform === "water"
          ? "water"
          : onMainRoute
            ? "ground"
            : rankedLandform;
    const restrictedNoise = fractalNoise2D(
      nx * 10.5 + 27.1, ny * 10.5 - 14.3,
      normalizedSeed ^ 0x165667b1, 2, 0.56,
    );
    const restricted = landform !== "water" && !onMainRoute && restrictedNoise > 0.72;
    const elevation = clamp01(elevationField[index]);
    const moisture = clamp01(moistureField[index]);
    cells[index] = {
      elevation,
      moisture,
      landform,
      surface: classifySurface(moisture),
      route: onMainRoute,
      restricted,
      water: landform === "water",
    };
  }

  return { width, height, seed: normalizedSeed, cells };
}
