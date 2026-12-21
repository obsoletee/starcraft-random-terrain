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

  const seaLevel = options.seaLevel ?? 0.38;
  const edgeFalloff = options.edgeFalloff ?? 0.22;
  if (seaLevel < 0 || seaLevel > 1) {
    throw new RangeError("seaLevel must be between 0 and 1");
  }
  if (edgeFalloff < 0 || edgeFalloff > 1) {
    throw new RangeError("edgeFalloff must be between 0 and 1");
  }

  const normalizedSeed = seed >>> 0;
  const cells: TerrainCell[] = [];
  const scale = Math.max(1, Math.min(width, height));

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const nx = x / Math.max(1, width - 1);
      const ny = y / Math.max(1, height - 1);

      const broad = fractalNoise2D(
        nx * scale / 22,
        ny * scale / 22,
        normalizedSeed,
        5,
      );
      const detail = fractalNoise2D(
        nx * scale / 9,
        ny * scale / 9,
        normalizedSeed ^ 0x9e3779b9,
        4,
      );
      const moisture = fractalNoise2D(
        nx * scale / 18,
        ny * scale / 18,
        normalizedSeed ^ 0x85ebca6b,
        4,
      );

      const edgeDistance = Math.min(nx, ny, 1 - nx, 1 - ny) * 2;
      const edgeMask =
        edgeFalloff === 0
          ? 1
          : clamp01(edgeDistance / edgeFalloff);

      const rawElevation = broad * 0.72 + detail * 0.28;
      const elevation = clamp01(rawElevation * (0.72 + edgeMask * 0.28));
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
