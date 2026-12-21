import { fractalNoise2D } from "./noise.js";
import { mulberry32 } from "./random.js";

export type Biome =
  | "water"
  | "lowland"
  | "forest"
  | "highland"
  | "mountain";

export type GeographyScenario =
  | "single-continent"
  | "twin-continents"
  | "archipelago"
  | "fragmented-continents";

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
  geography: GeographyScenario;
  /** Row-major cells: index = y * width + x. */
  cells: TerrainCell[];
}

export interface TerrainGenerationOptions {
  seaLevel?: number;
  edgeFalloff?: number;
}

interface Landmass {
  x: number;
  y: number;
  radiusX: number;
  radiusY: number;
  rotation: number;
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

function jitter(random: () => number, amount: number): number {
  return (random() - 0.5) * amount;
}

function createLandmasses(
  scenario: GeographyScenario,
  random: () => number,
): Landmass[] {
  const templates: Record<GeographyScenario, Array<[number, number, number, number, number]>> = {
    "single-continent": [
      [0.50, 0.50, 0.43, 0.39, -0.12],
      [0.22, 0.25, 0.10, 0.08, 0.4],
      [0.79, 0.77, 0.10, 0.09, -0.5],
    ],
    "twin-continents": [
      [0.28, 0.49, 0.27, 0.40, -0.22],
      [0.72, 0.51, 0.27, 0.39, 0.20],
      [0.50, 0.17, 0.07, 0.06, 0],
      [0.50, 0.83, 0.08, 0.06, 0],
    ],
    archipelago: [
      [0.22, 0.25, 0.13, 0.16, -0.3],
      [0.48, 0.20, 0.12, 0.10, 0.2],
      [0.73, 0.30, 0.14, 0.17, 0.5],
      [0.32, 0.58, 0.15, 0.12, 0.3],
      [0.62, 0.62, 0.17, 0.14, -0.4],
      [0.45, 0.84, 0.11, 0.08, 0.1],
      [0.86, 0.78, 0.07, 0.10, 0.4],
    ],
    "fragmented-continents": [
      [0.25, 0.28, 0.24, 0.25, -0.3],
      [0.70, 0.27, 0.22, 0.24, 0.35],
      [0.34, 0.72, 0.25, 0.19, 0.2],
      [0.73, 0.72, 0.21, 0.20, -0.4],
      [0.52, 0.48, 0.09, 0.08, 0],
    ],
  };

  return templates[scenario].map(([x, y, radiusX, radiusY, rotation]) => ({
    x: x + jitter(random, 0.07),
    y: y + jitter(random, 0.07),
    radiusX: radiusX * (0.90 + random() * 0.20),
    radiusY: radiusY * (0.90 + random() * 0.20),
    rotation: rotation + jitter(random, 0.22),
  }));
}

function landmassField(
  x: number,
  y: number,
  landmasses: Landmass[],
): number {
  let field = -1;

  for (const landmass of landmasses) {
    const dx = x - landmass.x;
    const dy = y - landmass.y;
    const cosine = Math.cos(landmass.rotation);
    const sine = Math.sin(landmass.rotation);
    const rotatedX = dx * cosine - dy * sine;
    const rotatedY = dx * sine + dy * cosine;
    const distance = Math.sqrt(
      (rotatedX / landmass.radiusX) ** 2 +
        (rotatedY / landmass.radiusY) ** 2,
    );

    // The maximum gives overlapping landmasses a single coherent coastline.
    field = Math.max(field, 1 - distance);
  }

  return field;
}

function chooseScenario(seed: number): GeographyScenario {
  const scenarios: GeographyScenario[] = [
    "single-continent",
    "twin-continents",
    "archipelago",
    "fragmented-continents",
  ];
  // A separate hash avoids tying scenario choice to the first PRNG values.
  let value = seed ^ 0x6d2b79f5;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  const index = (value ^ (value >>> 14)) >>> 0;
  return scenarios[index % scenarios.length];
}

/**
 * Builds an editor-independent terrain model.
 *
 * A seeded geography scenario first establishes the large-scale arrangement
 * of continents and islands. Warped noise then breaks up the coastlines;
 * regional noise adds terrain variation without destroying the landmass shapes.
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
  const scenario = chooseScenario(normalizedSeed);
  const random = mulberry32(normalizedSeed ^ 0xa511e9b3);
  const landmasses = createLandmasses(scenario, random);
  const cells: TerrainCell[] = [];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const nx = x / Math.max(1, width - 1);
      const ny = y / Math.max(1, height - 1);

      const warpX =
        (fractalNoise2D(
          nx * 2.8 + 11.7,
          ny * 2.8 - 4.2,
          normalizedSeed ^ 0x68bc21eb,
          3,
        ) -
          0.5) *
        0.075;
      const warpY =
        (fractalNoise2D(
          nx * 2.8 - 8.3,
          ny * 2.8 + 6.1,
          normalizedSeed ^ 0x02e5be93,
          3,
        ) -
          0.5) *
        0.075;

      const warpedX = nx + warpX;
      const warpedY = ny + warpY;
      const continental = landmassField(warpedX, warpedY, landmasses);
      const regional = fractalNoise2D(
        nx * 5.2 + 19.1,
        ny * 5.2 - 13.7,
        normalizedSeed ^ 0x9e3779b9,
        3,
        0.55,
      );
      const coastline = fractalNoise2D(
        nx * 15 - 7.3,
        ny * 15 + 5.9,
        normalizedSeed ^ 0x85ebca6b,
        2,
        0.5,
      );

      // Noise modulates the coast, but cannot replace the continent layout.
      const landShape =
        continental + (regional - 0.5) * 0.20 + (coastline - 0.5) * 0.075;

      const edgeDistance = Math.min(nx, ny, 1 - nx, 1 - ny) * 2;
      const edgeMask =
        edgeFalloff === 0
          ? 1
          : clamp01(edgeDistance / edgeFalloff);
      const edgePenalty = (1 - edgeMask) * 0.42;

      const elevation = clamp01(
        seaLevel + 0.055 + landShape * 0.34 - edgePenalty,
      );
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

  return {
    width,
    height,
    seed: normalizedSeed,
    geography: scenario,
    cells,
  };
}
