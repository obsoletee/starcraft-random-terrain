import { describe, expect, it } from "vitest";
import { mulberry32 } from "../src/core/random.js";
import { fractalNoise2D } from "../src/core/noise.js";
import { generateNaturalTerrain } from "../src/core/terrain.js";

describe("mulberry32", () => {
  it("produces the same sequence for the same seed", () => {
    const first = mulberry32(12345);
    const second = mulberry32(12345);
    expect(Array.from({ length: 20 }, first)).toEqual(
      Array.from({ length: 20 }, second),
    );
  });

  it("produces values in [0, 1)", () => {
    const random = mulberry32(7);
    for (let index = 0; index < 1000; index += 1) {
      const value = random();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

describe("fractalNoise2D", () => {
  it("is deterministic and normalized", () => {
    const value = fractalNoise2D(12.5, 8.25, 99);
    expect(value).toBe(fractalNoise2D(12.5, 8.25, 99));
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThanOrEqual(1);
  });
});

describe("generateNaturalTerrain", () => {
  it("creates a row-major model with the requested dimensions", () => {
    const model = generateNaturalTerrain(32, 24, 123);
    expect(model.width).toBe(32);
    expect(model.height).toBe(24);
    expect(model.cells).toHaveLength(32 * 24);
  });

  it("is deterministic for the same seed", () => {
    expect(generateNaturalTerrain(40, 40, 1234)).toEqual(
      generateNaturalTerrain(40, 40, 1234),
    );
  });

  it("changes when the seed changes", () => {
    expect(generateNaturalTerrain(40, 40, 1234).cells).not.toEqual(
      generateNaturalTerrain(40, 40, 1235).cells,
    );
  });

  it("selects different geography compositions from the seed", () => {
    const scenarios = new Set(
      Array.from({ length: 64 }, (_, seed) =>
        generateNaturalTerrain(24, 24, seed).geography,
      ),
    );
    expect(scenarios.size).toBe(4);
  });

  it("keeps elevation and moisture normalized", () => {
    const model = generateNaturalTerrain(64, 64, 20261221);
    for (const cell of model.cells) {
      expect(cell.elevation).toBeGreaterThanOrEqual(0);
      expect(cell.elevation).toBeLessThanOrEqual(1);
      expect(cell.moisture).toBeGreaterThanOrEqual(0);
      expect(cell.moisture).toBeLessThanOrEqual(1);
      expect(cell.water).toBe(cell.biome === "water");
    }
  });

  it("creates both land and water and makes map borders ocean-heavy", () => {
    const model = generateNaturalTerrain(128, 128, 20261221);
    const waterCount = model.cells.filter((cell) => cell.water).length;
    const waterRatio = waterCount / model.cells.length;

    expect(waterRatio).toBeGreaterThan(0.08);
    expect(waterRatio).toBeLessThan(0.82);

    let borderWater = 0;
    let borderCells = 0;
    let interiorWater = 0;
    let interiorCells = 0;

    for (let y = 0; y < model.height; y += 1) {
      for (let x = 0; x < model.width; x += 1) {
        const isBorder =
          x === 0 ||
          y === 0 ||
          x === model.width - 1 ||
          y === model.height - 1;
        const isWater = model.cells[y * model.width + x].water;

        if (isBorder) {
          borderCells += 1;
          if (isWater) borderWater += 1;
        } else {
          interiorCells += 1;
          if (isWater) interiorWater += 1;
        }
      }
    }

    expect(borderWater / borderCells).toBeGreaterThan(
      interiorWater / interiorCells,
    );
  });

  it("rejects invalid dimensions and options", () => {
    expect(() => generateNaturalTerrain(0, 10, 1)).toThrow(RangeError);
    expect(() => generateNaturalTerrain(10, -1, 1)).toThrow(RangeError);
    expect(() =>
      generateNaturalTerrain(10, 10, 1, { seaLevel: 2 }),
    ).toThrow(RangeError);
    expect(() =>
      generateNaturalTerrain(10, 10, 1, { edgeFalloff: Number.NaN }),
    ).toThrow(RangeError);
  });
});
