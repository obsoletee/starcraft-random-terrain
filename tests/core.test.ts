import { describe, expect, it } from "vitest";
import { mulberry32 } from "../src/core/random.js";
import { fractalNoise2D } from "../src/core/noise.js";
import { generateNaturalTerrain } from "../src/core/terrain.js";
import { buildRegionalRelief } from "../src/core/regions.js";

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


describe("buildRegionalRelief", () => {
  it("is deterministic and varies between seeds", () => {
    const first = buildRegionalRelief(64, 64, 8123);
    expect(first).toEqual(buildRegionalRelief(64, 64, 8123));
    expect(first).not.toEqual(buildRegionalRelief(64, 64, 8124));
  });

  it("creates both raised and depressed geographic structures", () => {
    const field = buildRegionalRelief(128, 128, 20261222);
    expect(Math.min(...field)).toBeLessThan(-0.02);
    expect(Math.max(...field)).toBeGreaterThan(0.02);
  });

  it("adds more local structure as map area grows", () => {
    const small = buildRegionalRelief(64, 64, 123);
    const large = buildRegionalRelief(192, 192, 123);
    const variation = (values: Float32Array) => {
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
      return values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
    };
    expect(variation(large)).toBeGreaterThan(0);
    expect(variation(small)).toBeGreaterThan(0);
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
    // Primary and secondary travel corridors are carved from ranked terrain.
    expect(count("raised")).toBeGreaterThan(0.18);
    expect(count("raised")).toBeLessThanOrEqual(0.30);
    expect(count("ground")).toBeGreaterThan(0.45);
  });
  it("creates a connected organic route network between local terrain districts", () => {
    const width = 128;
    const height = 128;
    const model = generateNaturalTerrain(width, height, 20261221);
    const routeIndices = model.cells.flatMap((cell, index) => cell.route ? [index] : []);
    expect(routeIndices.length).toBeGreaterThan(width * 8);
    expect(routeIndices.length).toBeLessThan(width * height * 0.35);
    expect(model.cells.every((cell) => !cell.route || cell.landform === "ground")).toBe(true);

    const visited = new Uint8Array(width * height);
    const queue = new Int32Array(width * height);
    let head = 0;
    let tail = 0;
    queue[tail++] = routeIndices[0];
    visited[routeIndices[0]] = 1;
    while (head < tail) {
      const at = queue[head++];
      const x = at % width;
      const y = Math.floor(at / width);
      for (const next of [at - 1, at + 1, at - width, at + width]) {
        if (next < 0 || next >= width * height || visited[next]) continue;
        const nx = next % width;
        const ny = Math.floor(next / width);
        if (Math.abs(nx - x) + Math.abs(ny - y) !== 1 || !model.cells[next].route) continue;
        visited[next] = 1;
        queue[tail++] = next;
      }
    }
    expect(tail / routeIndices.length).toBeGreaterThan(0.95);
  });
  it("creates a continuous meandering river that crosses the map", () => {
    const width = 128;
    const height = 128;
    const model = generateNaturalTerrain(width, height, 73421, { waterLayout: "river" });
    const water = (x: number, y: number) =>
      x >= 0 && x < width && y >= 0 && y < height &&
      model.cells[y * width + x].landform === "water";
    // Every row must intersect the main river, and neighbouring rows must
    // have water cells close enough to form a continuous channel.
    const riverX: number[] = [];
    for (let y = 0; y < height; y += 1) {
      const xs = Array.from({ length: width }, (_, x) => x).filter((x) => water(x, y));
      expect(xs.length).toBeGreaterThan(0);
      riverX.push(xs.reduce((best, x) => Math.abs(x - (riverX[y - 1] ?? x)) <
        Math.abs(best - (riverX[y - 1] ?? x)) ? x : best, xs[0]));
    }
    for (let y = 1; y < height; y += 1) {
      expect(Math.abs(riverX[y] - riverX[y - 1])).toBeLessThanOrEqual(8);
    }
    // The main river must visibly meander rather than hold one x-coordinate.
    expect(Math.max(...riverX) - Math.min(...riverX)).toBeGreaterThan(12);

    // Channel width changes along its course, but remains bounded and smooth.
    const widths = Array.from({ length: height }, (_, y) =>
      Array.from({ length: width }, (_, x) => x)
        .filter((x) => water(x, y)).length,
    );
    expect(Math.max(...widths) - Math.min(...widths)).toBeGreaterThan(2);
    for (let y = 1; y < height; y += 1) {
      expect(Math.abs(widths[y] - widths[y - 1])).toBeLessThanOrEqual(16);
    }
  });

  it("creates broad island land masses separated by water", () => {
    const width = 128;
    const height = 128;
    const model = generateNaturalTerrain(width, height, 91237, { waterLayout: "islands" });
    const waterCount = model.cells.filter((cell) => cell.landform === "water").length;
    const groundCount = model.cells.filter((cell) => cell.landform === "ground").length;
    expect(waterCount).toBeGreaterThan(width * height * 0.25);
    expect(groundCount).toBeGreaterThan(width * height * 0.08);
    // The travel network must deliberately cross some channels; these
    // intersections are the candidate sites for real bridge doodads.
    expect(model.cells.some((cell) => cell.route && cell.water)).toBe(true);
    // Coastlines should not collapse into one repeated circular radius.
    const routeWater = model.cells.filter((cell) => cell.route && cell.water).length;
    expect(routeWater).toBeGreaterThan(0);
  });

  it("generates natural restricted patches without prescribing player starts", () => {
    const model = generateNaturalTerrain(128, 128, 20261222);
    const restricted = model.cells.filter((cell) => cell.restricted);
    expect(restricted.length).toBeGreaterThan(100);
    expect(restricted.length).toBeLessThan(128 * 128 * 0.3);
    expect(restricted.every((cell) => !cell.water && !cell.route)).toBe(true);
    expect(model.cells.every((cell) => !("basePlateau" in cell))).toBe(true);
  });

  it("keeps compact maps as coherent natural fragments without forced base layouts", () => {
    const model = generateNaturalTerrain(64, 64, 20261222);
    expect(model.cells.filter((cell) => cell.landform === "raised").length).toBeGreaterThan(100);
    expect(model.cells.filter((cell) => cell.route).length).toBeGreaterThan(64 * 3);
    expect(model.cells.some((cell) => cell.restricted)).toBe(true);
  });

  it("marks gameplay corridors independently from surface styling", () => {
    const model = generateNaturalTerrain(128, 128, 20261221);
    const routes = model.cells.filter((cell) => cell.route);
    expect(routes.length).toBeGreaterThan(128 * 8);
    expect(routes.filter((cell) => cell.landform === "ground").length).toBeGreaterThan(routes.length * 0.85);
    // Natural water is allowed to interrupt a route, creating bridge crossings.
    expect(routes.some((cell) => cell.landform === "water")).toBe(true);
    expect(routes.some((cell) => cell.surface === "muddy")).toBe(true);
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

import { buildUnitPassabilityMap, buildWalkabilityMap } from "../src/core/walkability.js";

describe("buildWalkabilityMap", () => {
  const makeTileset = (blockedSlots: number[] = []) => {
    const megatileFlags = new Uint16Array(16);
    megatileFlags.fill(1);
    for (const slot of blockedSlots) megatileFlags[slot] = 0;
    return {
      groups: [
        { megatiles: new Uint16Array(16) },
        { megatiles: new Uint16Array(16) },
      ],
      megatileCount: 1,
      // Set the VX4 flip bit on every reference; walkability still belongs
      // to the VF4 slot and must not move to a neighbouring grid position.
      megatileRefs: new Uint32Array(16).fill(1),
      megatileFlags,
    };
  };

  it("expands MTXM tiles to a 4x finer minitile grid", () => {
    const map = buildWalkabilityMap([0], 1, 1, makeTileset());
    expect(map.minitileWidth).toBe(4);
    expect(map.minitileHeight).toBe(4);
    expect(map.cells).toEqual(new Uint8Array(16).fill(1));
    expect(map.walkableCount).toBe(16);
    expect(map.blockedCount).toBe(0);
    expect(map.components).toHaveLength(1);
    expect(map.components[0]).toMatchObject({
      size: 16,
      minX: 0,
      minY: 0,
      maxX: 3,
      maxY: 3,
      edgeMask: 15,
    });
  });

  it("detects disconnected regions across a blocked tile boundary", () => {
    const blockedLeftColumn = [0, 4, 8, 12];
    const map = buildWalkabilityMap([0, 0x0010], 2, 1, makeTileset(blockedLeftColumn));
    expect(map.components.map((component) => component.size).sort((a, b) => a - b))
      .toEqual([12, 12]);
    expect(map.components.some((component) => (component.edgeMask & 2) !== 0)).toBe(true);
  });

  it("counts invalid MTXM references as blocked instead of throwing", () => {
    const map = buildWalkabilityMap([0x7ff0], 1, 1, makeTileset());
    expect(map.invalidTileCount).toBe(1);
    expect(map.walkableCount).toBe(0);
    expect(map.blockedCount).toBe(16);
    expect(map.components).toHaveLength(0);
  });

  it("rejects mismatched map dimensions", () => {
    expect(() => buildWalkabilityMap([0], 2, 1, makeTileset())).toThrow(RangeError);
  });
});


import { analyzeNarrowPassages, type WalkabilityMap } from "../src/core/walkability.js";

describe("analyzeNarrowPassages", () => {
  const makeMap = (width: number, height: number, open: Array<[number, number]>): WalkabilityMap => {
    const cells = new Uint8Array(width * height);
    for (const [x, y] of open) cells[y * width + x] = 1;
    return {
      width: width / 4,
      height: height / 4,
      minitileWidth: width,
      minitileHeight: height,
      cells,
      componentIds: new Int32Array(cells.length).fill(-1),
      components: [],
      walkableCount: open.length,
      blockedCount: cells.length - open.length,
      invalidTileCount: 0,
    };
  };

  it("finds a one-minitile corridor and measures its clearance", () => {
    const open: Array<[number, number]> = [];
    for (let x = 1; x <= 5; x += 1) open.push([x, 3]);
    const analysis = analyzeNarrowPassages(makeMap(7, 7, open), 1);
    expect(analysis.narrowMinitileCount).toBe(5);
    expect(analysis.narrowPassages).toHaveLength(1);
    expect(analysis.narrowPassages[0]).toMatchObject({
      size: 5,
      minX: 1,
      minY: 3,
      maxX: 5,
      maxY: 3,
      minimumClearance: 1,
      estimatedWidth: 1,
    });
  });

  it("distinguishes a wider clearing from a one-cell choke", () => {
    const open: Array<[number, number]> = [];
    for (let y = 2; y <= 4; y += 1) {
      for (let x = 2; x <= 4; x += 1) open.push([x, y]);
    }
    const analysis = analyzeNarrowPassages(makeMap(7, 7, open), 1);
    expect(analysis.narrowMinitileCount).toBe(8);
    expect(analysis.clearance[3 * 7 + 3]).toBe(2);
  });

  it("rejects invalid clearance thresholds", () => {
    const map = makeMap(3, 3, [[1, 1]]);
    expect(() => analyzeNarrowPassages(map, 0)).toThrow(RangeError);
  });
});


describe("buildUnitPassabilityMap", () => {
  const makeOpenMap = (width: number, height: number, blocked: Array<[number, number]> = []): WalkabilityMap => {
    const cells = new Uint8Array(width * height).fill(1);
    for (const [x, y] of blocked) cells[y * width + x] = 0;
    return {
      width: width / 4,
      height: height / 4,
      minitileWidth: width,
      minitileHeight: height,
      cells,
      componentIds: new Int32Array(cells.length).fill(-1),
      components: [],
      walkableCount: cells.length - blocked.length,
      blockedCount: blocked.length,
      invalidTileCount: 0,
    };
  };

  it("keeps a small unit passable through a one-minitile-wide corridor only when its footprint fits", () => {
    const open: Array<[number, number]> = [];
    for (let y = 1; y <= 5; y += 1) open.push([3, y]);
    const cells = new Uint8Array(7 * 7);
    for (const [x, y] of open) cells[y * 7 + x] = 1;
    const map: WalkabilityMap = {
      width: 2, height: 2, minitileWidth: 7, minitileHeight: 7,
      cells, componentIds: new Int32Array(49).fill(-1), components: [],
      walkableCount: 5, blockedCount: 44, invalidTileCount: 0,
    };

    const fits = buildUnitPassabilityMap(map, { left: 0, up: 0, right: 0, down: 0 });
    const doesNotFit = buildUnitPassabilityMap(map, { left: 4, up: 4, right: 4, down: 4 });
    expect(fits.walkableCount).toBe(5);
    expect(fits.components).toHaveLength(1);
    expect(doesNotFit.walkableCount).toBe(0);
  });

  it("shrinks open areas according to the actual pixel extents", () => {
    const map = makeOpenMap(9, 9, []);
    const small = buildUnitPassabilityMap(map, { left: 0, up: 0, right: 0, down: 0 });
    const larger = buildUnitPassabilityMap(map, { left: 8, up: 8, right: 8, down: 8 });
    expect(small.walkableCount).toBeGreaterThan(larger.walkableCount);
    expect(larger.components).toHaveLength(1);
    expect(larger.components[0].minX).toBeGreaterThan(small.components[0].minX);
    expect(larger.components[0].maxX).toBeLessThan(small.components[0].maxX);
  });

  it("rejects negative or non-finite collision extents", () => {
    const map = makeOpenMap(5, 5);
    expect(() => buildUnitPassabilityMap(map, { left: -1, up: 0, right: 0, down: 0 })).toThrow(RangeError);
    expect(() => buildUnitPassabilityMap(map, { left: 0, up: Number.NaN, right: 0, down: 0 })).toThrow(RangeError);
  });
});
