import { describe, expect, it } from "vitest";
import { mulberry32 } from "../src/core/random.js";
import { fractalNoise2D } from "../src/core/noise.js";
import { generateNaturalTerrain } from "../src/core/terrain.js";

describe("mulberry32", () => {
  it("produces the same sequence for the same seed", () => {
    const first = mulberry32(12345);
    const second = mulberry32(12345);
    expect(Array.from({ length: 20 }, first)).toEqual(Array.from({ length: 20 }, second));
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
  it("creates the requested row-major dimensions", () => {
    const model = generateNaturalTerrain(32, 24, 123);
    expect(model.width).toBe(32);
    expect(model.height).toBe(24);
    expect(model.cells).toHaveLength(768);
  });
  it("is deterministic for a seed", () => {
    expect(generateNaturalTerrain(64, 64, 1234)).toEqual(generateNaturalTerrain(64, 64, 1234));
  });
  it("changes when the seed changes", () => {
    expect(generateNaturalTerrain(64, 64, 1234).cells).not.toEqual(generateNaturalTerrain(64, 64, 1235).cells);
  });
  it("keeps water, raised ground and ridges within configured ratios", () => {
    const model = generateNaturalTerrain(128, 128, 20261221);
    const count = (kind: string) => model.cells.filter((cell) => cell.landform === kind).length / model.cells.length;
    // The explicit route corridors are carved out of the ranked terrain,
    // so these categories may be slightly below their configured ceilings.
    expect(count("water")).toBeGreaterThan(0.03);
    expect(count("water")).toBeLessThanOrEqual(0.07);
    expect(count("ridge")).toBeGreaterThan(0.08);
    expect(count("ridge")).toBeLessThanOrEqual(0.13);
    expect(count("raised")).toBeGreaterThan(0.20);
    expect(count("raised")).toBeLessThanOrEqual(0.30);
    expect(count("ground")).toBeGreaterThan(0.45);
  });
  it("keeps a continuous, readable ground route across both map axes", () => {
    const width = 128;
    const height = 128;
    const model = generateNaturalTerrain(width, height, 20261221);
    const isGround = (x: number, y: number) =>
      model.cells[y * width + x].landform === "ground";

    // Every row/column must not be open, but the primary route should cross
    // the map and connect opposite edges with a generous tolerance.
    const hasGroundNear = (x: number, y: number, radius: number) => {
      for (let dy = -radius; dy <= radius; dy += 1) {
        for (let dx = -radius; dx <= radius; dx += 1) {
          const px = x + dx;
          const py = y + dy;
          if (px >= 0 && px < width && py >= 0 && py < height && isGround(px, py)) {
            return true;
          }
        }
      }
      return false;
    };

    for (let x = 0; x < width; x += 4) {
      const y = Math.round(height * 0.5);
      expect(
        Array.from({ length: height }, (_, py) => py)
          .some((py) => Math.abs(py - y) <= 18 && isGround(x, py)),
      ).toBe(true);
    }
    for (let y = 0; y < height; y += 4) {
      const x = Math.round(width * 0.5);
      expect(hasGroundNear(x, y, 12)).toBe(true);
    }
  });
  it("keeps cosmetic surface separate from gameplay landform", () => {
    const model = generateNaturalTerrain(64, 64, 1234);
    expect(new Set(model.cells.map((cell) => cell.surface)).size).toBeGreaterThan(1);
    for (const cell of model.cells) {
      expect(cell.water).toBe(cell.landform === "water");
    }
  });
  it("keeps numeric fields normalized", () => {
    const model = generateNaturalTerrain(64, 64, 20261221);
    for (const cell of model.cells) {
      expect(cell.elevation).toBeGreaterThanOrEqual(0);
      expect(cell.elevation).toBeLessThanOrEqual(1);
      expect(cell.moisture).toBeGreaterThanOrEqual(0);
      expect(cell.moisture).toBeLessThanOrEqual(1);
    }
  });
  it("rejects invalid dimensions and ratios", () => {
    expect(() => generateNaturalTerrain(0, 10, 1)).toThrow(RangeError);
    expect(() => generateNaturalTerrain(10, -1, 1)).toThrow(RangeError);
    expect(() => generateNaturalTerrain(10, 10, 1, { waterRatio: 1 })).toThrow(RangeError);
    expect(() => generateNaturalTerrain(10, 10, 1, { waterRatio: 0.5, ridgeRatio: 0.3, raisedRatio: 0.2 })).toThrow(RangeError);
  });
});
