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

  it("generates mostly land with some water across a range of seeds", () => {
    for (let seed = 0; seed < 24; seed += 1) {
      const model = generateNaturalTerrain(64, 64, seed);
      const waterRatio =
        model.cells.filter((cell) => cell.water).length /
        model.cells.length;

      expect(waterRatio).toBeGreaterThan(0.005);
      expect(waterRatio).toBeLessThan(0.48);
    }
  });

  it("does not force ocean along the map borders by default", () => {
    const model = generateNaturalTerrain(96, 96, 20261221);
    const edges = [
      Array.from({ length: model.width }, (_, x) => model.cells[x]),
      Array.from(
        { length: model.width },
        (_, x) => model.cells[(model.height - 1) * model.width + x],
      ),
      Array.from(
        { length: model.height },
        (_, y) => model.cells[y * model.width],
      ),
      Array.from(
        { length: model.height },
        (_, y) => model.cells[y * model.width + model.width - 1],
      ),
    ];

    for (const edge of edges) {
      expect(edge.some((cell) => !cell.water)).toBe(true);
    }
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
