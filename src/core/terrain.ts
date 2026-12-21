import { fractalNoise2D } from "./noise.js";

export type Landform = "water" | "ground" | "raised" | "ridge";
export type SurfaceStyle = "dry" | "lush" | "muddy";

export interface TerrainCell {
  /** Continuous normalized height used to derive gameplay geometry. */
  elevation: number;
  /** Cosmetic climate signal. Never determines movement or height. */
  moisture: number;
  /** Gameplay-relevant landform only. */
  landform: Landform;
  /** Cosmetic surface variation only. */
  surface: SurfaceStyle;
  water: boolean;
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

function classifyLandform(elevation: number, seaLevel: number): Landform {
  if (elevation < seaLevel) return "water";
  if (elevation >= 0.76) return "ridge";
  if (elevation >= 0.59) return "raised";
  return "ground";
}

/**
 * Geometry and surface appearance are deliberately independent.
 * Landform is the only classification used for gameplay and movement.
 * SurfaceStyle is a cosmetic variation among buildable terrain types.
 */
function classifySurface(moisture: number): SurfaceStyle {
  if (moisture >= 0.68) return "lush";
  if (moisture <= 0.30) return "dry";
  return "muddy";
}

/**
 * Creates a continuous terrain field. Broad and regional noise establish
 * landform geometry; moisture only selects cosmetic ground variants.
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

  const seaLevel = options.seaLevel ?? 0.30;
  const edgeFalloff = options.edgeFalloff ?? 0;
  if (!Number.isFinite(seaLevel) || seaLevel < 0 || seaLevel > 1) {
    throw new RangeError("seaLevel must be between 0 and 1");
  }
  if (!Number.isFinite(edgeFalloff) || edgeFalloff < 0 || edgeFalloff > 1) {
    throw new RangeError("edgeFalloff must be between 0 and 1");
  }

  const normalizedSeed = seed >>> 0;
  const cells: TerrainCell[] = [];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const nx = x / Math.max(1, width - 1);
      const ny = y / Math.max(1, height - 1);

      const warpX =
        (fractalNoise2D(
          nx * 1.7 + 11.7,
          ny * 1.7 - 4.2,
          normalizedSeed ^ 0x68bc21eb,
          3,
          0.55,
        ) - 0.5) * 0.26;
      const warpY =
        (fractalNoise2D(
          nx * 1.7 - 8.3,
          ny * 1.7 + 6.1,
          normalizedSeed ^ 0x02e5be93,
          3,
          0.55,
        ) - 0.5) * 0.26;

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
      const landform = classifyLandform(elevation, seaLevel);

      cells.push({
        elevation,
        moisture,
        landform,
        surface: classifySurface(moisture),
        water: landform === "water",
      });
    }
  }

  return { width, height, seed: normalizedSeed, cells };
}
