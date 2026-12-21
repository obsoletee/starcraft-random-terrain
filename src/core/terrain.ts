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
 * Builds an editor-independent natural terrain model.
 *
 * Geography is generated in layers:
 * - low-frequency continental noise creates large land and sea regions;
 * - domain warping bends the continental shapes into less regular coastlines;
 * - regional and coastal noise adds progressively smaller shoreline detail;
 * - an edge mask encourages the map to meet the sea naturally at its borders.
 *
 * No StarCraft tile IDs or editor APIs are used in this layer.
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
  const edgeFalloff = options.edgeFalloff ?? 0.22;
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

      // Warp the sample coordinates before evaluating the continental field.
      // This keeps coastlines broad while avoiding smooth, circular blobs.
      const warpX =
        (fractalNoise2D(
          nx * 1.65 + 11.7,
          ny * 1.65 - 4.2,
          normalizedSeed ^ 0x68bc21eb,
          3,
        ) -
          0.5) *
        0.18;
      const warpY =
        (fractalNoise2D(
          nx * 1.65 - 8.3,
          ny * 1.65 + 6.1,
          normalizedSeed ^ 0x02e5be93,
          3,
        ) -
          0.5) *
        0.18;

      const continental = fractalNoise2D(
        (nx + warpX) * 2.15,
        (ny + warpY) * 2.15,
        normalizedSeed,
        4,
        0.58,
      );
      const regional = fractalNoise2D(
        nx * 4.6 + 19.1,
        ny * 4.6 - 13.7,
        normalizedSeed ^ 0x9e3779b9,
        3,
        0.55,
      );
      const coastline = fractalNoise2D(
        nx * 11.5 - 7.3,
        ny * 11.5 + 5.9,
        normalizedSeed ^ 0x85ebca6b,
        2,
        0.5,
      );

      // Large forms dominate; finer noise only breaks up the coastline.
      const landShape =
        continental * 0.70 + regional * 0.22 + coastline * 0.08;

      const edgeDistance = Math.min(nx, ny, 1 - nx, 1 - ny) * 2;
      const edgeMask =
        edgeFalloff === 0
          ? 1
          : clamp01(edgeDistance / edgeFalloff);
      const edgePenalty = (1 - edgeMask) * 0.32;

      const elevation = clamp01(0.05 + landShape * 0.88 - edgePenalty);
      const moisture = fractalNoise2D(
        nx * 4.2 + 3.7,
        ny * 4.2 - 9.4,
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
