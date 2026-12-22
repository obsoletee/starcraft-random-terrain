import { fractalNoise2D } from "./noise.js";

export type Landform = "water" | "ground" | "raised" | "ridge";
export type SurfaceStyle = "dry" | "lush" | "muddy" | "temple";

export interface TerrainCell {
  elevation: number;
  moisture: number;
  landform: Landform;
  surface: SurfaceStyle;
  /** True for intentionally carved travel corridors, including the main road. */
  route: boolean;
  /** A broad, flat, buildable area intended for a base. */
  basePlateau: boolean;
  /** Non-buildable raised edging intended for defensive terrain shaping. */
  temple: boolean;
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
      elevationField[index] =
        continental * 0.43 +
        regional * 0.25 +
        detail * 0.10 +
        ridged * 0.22;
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

  // Establish a small number of broad, continuous ground routes before
  // adding terrain detail. The routes are gently warped, not perfectly straight,
  // and cross at a central junction so the map has an immediately readable
  // primary travel network. A route is gameplay geometry, not surface styling.
  // Primary lanes are measured in map-tile proportions, not visual line widths.
  // At 128x128 they remain roughly 12-15 tiles wide, leaving room for groups
  // of units and practical movement. Their bends are low-frequency and seeded.
  const routeNoise = (x: number, y: number, salt: number): number =>
    fractalNoise2D(x, y, normalizedSeed ^ salt, 2, 0.58);
  const routeYAt = (nx: number): number =>
    0.5 + (routeNoise(nx * 1.8 + 41.3, 3.7, 0x51ed270b) - 0.5) *
      0.30 * Math.sin(Math.PI * nx);
  const routeXAt = (ny: number): number =>
    0.5 + (routeNoise(8.9, ny * 1.7 - 19.1, 0x7f4a7c15) - 0.5) *
      0.30 * Math.sin(Math.PI * ny);
  // These are half-widths. On a 128-tile map, primary lanes are about
  // 12-15 tiles across, not narrow decorative trails.
  const routeHalfWidthAt = (position: number): number =>
    0.045 + 0.012 * Math.sin(Math.PI * position) ** 2;
  const distanceToSegment = (
    px: number, py: number,
    ax: number, ay: number,
    bx: number, by: number,
  ): number => {
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared === 0
      ? 0
      : clamp01(((px - ax) * dx + (py - ay) * dy) / lengthSquared);
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  };

  // Composition scales by map area: compact maps get one focused landmark,
  // while larger maps can support several distinct base/terrain districts.
  const minDimension = Math.min(width, height);
  const mapScale = minDimension / 128;
  const compactMap = width * height < 96 * 96;
  const baseCenters: ReadonlyArray<readonly [number, number]> = compactMap
    ? [[0.72, 0.5]]
    : [[0.22, 0.22], [0.78, 0.22], [0.22, 0.78], [0.78, 0.78]];
  const plateauRadius = Math.min(0.09, 0.047 / Math.max(0.5, mapScale));
  const templeOuterRadius = Math.min(0.13, 0.067 / Math.max(0.5, mapScale));
  const primaryRouteHalfWidth = 0.045 * Math.max(0.5, mapScale);
  const secondaryRouteHalfWidth = 0.028 * Math.max(0.5, mapScale);

  const cells: TerrainCell[] = new Array(size);
  for (let index = 0; index < size; index += 1) {
    const x = index % width;
    const y = Math.floor(index / width);
    const nx = x / Math.max(1, width - 1);
    const ny = y / Math.max(1, height - 1);
    const horizontalDistance = Math.abs(ny - routeYAt(nx));
    const verticalDistance = Math.abs(nx - routeXAt(ny));
    const horizontalWidth = primaryRouteHalfWidth +
      0.012 * Math.max(0.5, mapScale) * Math.sin(Math.PI * nx) ** 2;
    const verticalWidth = primaryRouteHalfWidth +
      0.012 * Math.max(0.5, mapScale) * Math.sin(Math.PI * ny) ** 2;
    // A 64x64 map is a single playable fragment, not a miniature version
    // of the full cross-map highway network. Add the second axis only when
    // the map has enough area to support multiple connected districts.
    const onMainRoute = horizontalDistance <= horizontalWidth ||
      (!compactMap && verticalDistance <= verticalWidth);
    // A small central interchange gives players a readable decision point
    // without adding a maze of secondary corridors.
    const centralHub = Math.hypot(nx - 0.5, ny - 0.5) <= 0.09;
    // Secondary connectors are also genuine movement corridors. At 128x128,
    // their roughly 7-tile width is suitable for small/medium unit traffic;
    // they are intentionally narrower than the primary lanes, not one-tile
    // decorative lines.
    const upperConnectorDistance = distanceToSegment(
      nx, ny,
      0.29, routeYAt(0.29),
      routeXAt(0.29), 0.29,
    );
    const lowerConnectorDistance = distanceToSegment(
      nx, ny,
      0.71, routeYAt(0.71),
      routeXAt(0.71), 0.71,
    );
    const onSecondaryRoute =
      !compactMap &&
      (upperConnectorDistance <= secondaryRouteHalfWidth ||
        lowerConnectorDistance <= secondaryRouteHalfWidth);

    const rank = rankByIndex[index];
    const rankedLandform: Landform =
      rank < waterEnd
        ? "water"
        : rank >= ridgeStart
          ? "ridge"
          : rank >= raisedStart
            ? "raised"
            : "ground";
    // Large-scale water layouts are explicit geographic structures.
    // River banks meander across the map; island mode creates several broad
    // land masses separated by navigable channels. Unlike decorative puddles,
    // these masks intentionally intersect the travel network.
    let structuredWater = false;
    if (waterLayout === "river") {
      const riverCenter = 0.50 +
        (routeNoise(ny * 3.1 + 17.4, 6.2, 0x3c6ef372) - 0.5) * 0.34 +
        Math.sin(ny * Math.PI * 2.1 + 0.7) * 0.055;
      const riverWidth = 0.035 +
        0.012 * (0.5 + 0.5 * Math.sin(ny * Math.PI * 3.0 + 1.1));
      const tributaryCenter = 0.5 +
        (routeNoise(nx * 2.7 - 8.1, 4.4, 0xa54ff53a) - 0.5) * 0.24;
      const tributaryWidth = 0.014;
      structuredWater =
        Math.abs(nx - riverCenter) <= riverWidth ||
        (nx < 0.48 && Math.abs(ny - tributaryCenter) <= tributaryWidth &&
          nx > 0.08 && nx < 0.48);
    } else if (waterLayout === "islands") {
      const islandCenters = [
        [0.25, 0.27], [0.70, 0.25], [0.48, 0.72], [0.82, 0.76],
      ] as const;
      const nearestIsland = islandCenters.reduce((nearest, center) =>
        Math.min(nearest, Math.hypot(
          (nx - center[0]) * 1.0,
          (ny - center[1]) * (width / Math.max(1, height)),
        )), Number.POSITIVE_INFINITY);
      const coastNoise = routeNoise(nx * 8.0 + 21.0, ny * 8.0 - 13.0, 0x510e527f);
      const landRadius = 0.19 + (coastNoise - 0.5) * 0.075;
      structuredWater = nearestIsland > landRadius;
    }
    // Four broad base plateaus are placed before cosmetic terrain.
    // Their access lanes connect to the central travel network, so raised
    // bases are not stranded on top of inaccessible mesas.
    let baseDistance = Number.POSITIVE_INFINITY;
    let nearestBase: readonly [number, number] = baseCenters[0];
    for (const center of baseCenters) {
      const distance = Math.hypot(nx - center[0], ny - center[1]);
      if (distance < baseDistance) {
        baseDistance = distance;
        nearestBase = center;
      }
    }
    const basePlateau = baseDistance <= plateauRadius;
    const temple = baseDistance > plateauRadius && baseDistance <= templeOuterRadius &&
      !structuredWater && rankedLandform !== "water";
    const baseApproach = baseDistance > plateauRadius &&
      distanceToSegment(nx, ny, nearestBase[0], nearestBase[1], 0.5, 0.5) <= 0.018;

    const landform: Landform = structuredWater
      ? "water"
      : basePlateau
        ? "raised"
        : onMainRoute || centralHub || onSecondaryRoute || baseApproach
          ? "ground"
          : rankedLandform;
    const elevation = clamp01(elevationField[index]);
    const moisture = clamp01(moistureField[index]);
    cells[index] = {
      elevation,
      moisture,
      landform,
      surface: temple ? "temple" : classifySurface(moisture),
      route: onMainRoute || centralHub || onSecondaryRoute || baseApproach,
      basePlateau: basePlateau && !structuredWater,
      temple,
      water: landform === "water",
    };
  }

  return { width, height, seed: normalizedSeed, cells };
}
