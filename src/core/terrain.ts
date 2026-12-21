import { fractalNoise2D } from "./noise.js";

export type Biome =
  | "water"
  | "lowland"
  | "forest"
  | "highland"
  | "mountain";

export interface TerrainCell {
  elevation: number;
  moisture: number;
  water: boolean;
  biome: Biome;
}

export interface TerrainModel {
  width: number;
  height: number;
  seed: number;
  /** Row-major cells: index = y * width + x. */
  cells: TerrainCell[];
}

export interface TerrainGenerationOptions {
  seaLevel?: number;
  /** Optional ocean bias at the map border. Disabled by default. */
  edgeFalloff?: number;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function classifyBiome(
  elevation: number,
  moisture: number,
  seaLevel: number,
): Biome {
  if (elevation < seaLevel) return "water";
  if (elevation >= 0.82) return "mountain";
  if (elevation >= 0.66) return "highland";
  if (moisture >= 0.57 && elevation >= seaLevel + 0.08) return "forest";
  return "lowland";
}

/**
 * Creates a continuous, editor-independent terrain height field.
 *
 * Unlike the previous prototype, this does not place circular/elliptical
 * continent stamps. Broad, warped noise establishes the terrain structure;
 * regional and fine noise add irregular ridges, valleys and local variation.
 * Water is a height threshold, so it forms natural low basins and channels
 * without forcing the entire map to be an island surrounded by ocean.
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

  const seaLevel = options.seaLevel ?? 0.40;
  const edgeFalloff = options.edgeFalloff ?? 0;
  if (!Number.isFinite(seaLevel) || seaLevel < 0 || seaLevel > 1) {
    throw new RangeError("seaLevel must be between 0 and 1");
  }
  if (
    !Number.isFinite(edgeFalloff) ||
    edgeFalloff < 0 ||
    edgeFalloff > 1
  ) {
    throw new RangeError("edgeFalloff must be between 0 and 1");
  }

  const normalizedSeed = seed >>> 0;
  const cells: TerrainCell[] = [];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const nx = x / Math.max(1, width - 1);
      const ny = y / Math.max(1, height - 1);

      // Domain warping bends the broad terrain structures. The displacement
      // is large enough to avoid rounded blobs, but small enough to preserve
      // coherent regions at the scale of a StarCraft map.
      const warpX =
        (fractalNoise2D(
          nx * 1.7 + 11.7,
          ny * 1.7 - 4.2,
          normalizedSeed ^ 0x68bc21eb,
          3,
          0.55,
        ) -
          0.5) *
        0.26;
      const warpY =
        (fractalNoise2D(
          nx * 1.7 - 8.3,
          ny * 1.7 + 6.1,
          normalizedSeed ^ 0x02e5be93,
          3,
          0.55,
        ) -
          0.5) *
        0.26;

      const warpedX = nx + warpX;
      const warpedY = ny + warpY;

      const broadRelief = fractalNoise2D(
        warpedX * 2.5,
        warpedY * 2.5,
        normalizedSeed,
        4,
        0.58,
      );
      const regionalRelief = fractalNoise2D(
        warpedX * 5.5 + 19.1,
        warpedY * 5.5 - 13.7,
        normalizedSeed ^ 0x9e3779b9,
        3,
        0.55,
      );
      const localRelief = fractalNoise2D(
        warpedX * 12 - 7.3,
        warpedY * 12 + 5.9,
        normalizedSeed ^ 0x85ebca6b,
        2,
        0.5,
      );

      // Broad relief controls the layout; finer scales add detail rather than
      // splitting the map into dozens of unrelated noise islands.
      let elevation =
        broadRelief * 0.62 +
        regionalRelief * 0.27 +
        localRelief * 0.11;

      if (edgeFalloff > 0) {
        const edgeDistance = Math.min(nx, ny, 1 - nx, 1 - ny) * 2;
        const edgeMask = clamp01(edgeDistance / edgeFalloff);
        elevation -= (1 - edgeMask) * 0.22;
      }

      elevation = clamp01(elevation);

      const moisture = fractalNoise2D(
        warpedX * 4.2 + 3.7,
        warpedY * 4.2 - 9.4,
        normalizedSeed ^ 0xc2b2ae35,
        4,
        0.52,
      );
      const water = elevation < seaLevel;

      cells.push({
        elevation,
        moisture,
        water,
        biome: classifyBiome(elevation, moisture, seaLevel),
      });
    }
  }

  return { width, height, seed: normalizedSeed, cells };
}
