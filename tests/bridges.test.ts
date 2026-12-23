import { describe, expect, it } from "vitest";
import {
  bridgeDeckIsConnected,
  planBridges,
  type BridgeAxis,
} from "../src/core/bridges.js";
import type { TerrainModel, TerrainCell } from "../src/core/terrain.js";
import type { WalkabilityMap, WalkabilityComponent } from "../src/core/walkability.js";

function makeModel(): TerrainModel {
  const width = 40;
  const height = 30;
  const cells: TerrainCell[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const route = Math.abs(y - 15) <= 2;
      const water = x >= 14 && x <= 21 && y >= 11 && y <= 19;
      cells.push({
        elevation: 0.4,
        moisture: 0.5,
        landform: water ? "water" : "ground",
        surface: "dry",
        route,
        restricted: false,
        water,
      });
    }
  }
  return { width, height, seed: 1, cells };
}

function makeWalkability(
  width: number,
  height: number,
  separated: boolean,
): WalkabilityMap {
  const minitileWidth = width * 4;
  const minitileHeight = height * 4;
  const cells = new Uint8Array(minitileWidth * minitileHeight);
  const componentIds = new Int32Array(cells.length);
  componentIds.fill(-1);
  const components: WalkabilityComponent[] = [];

  if (separated) {
    let leftSize = 0;
    let rightSize = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const id = x < 14 ? 0 : x > 21 ? 1 : -1;
        if (id < 0) continue;
        for (let my = 0; my < 4; my += 1) {
          for (let mx = 0; mx < 4; mx += 1) {
            const at = (y * 4 + my) * minitileWidth + x * 4 + mx;
            cells[at] = 1;
            componentIds[at] = id;
            if (id === 0) leftSize += 1;
            else rightSize += 1;
          }
        }
      }
    }
    components.push(
      { id: 0, size: leftSize, minX: 0, minY: 0, maxX: 55, maxY: minitileHeight - 1, edgeMask: 5 },
      { id: 1, size: rightSize, minX: 88, minY: 0, maxX: minitileWidth - 1, maxY: minitileHeight - 1, edgeMask: 10 },
    );
  } else {
    cells.fill(1);
    componentIds.fill(0);
    components.push({
      id: 0,
      size: cells.length,
      minX: 0,
      minY: 0,
      maxX: minitileWidth - 1,
      maxY: minitileHeight - 1,
      edgeMask: 15,
    });
  }

  const walkableCount = cells.reduce((sum, value) => sum + value, 0);
  return {
    width,
    height,
    minitileWidth,
    minitileHeight,
    cells,
    componentIds,
    components,
    walkableCount,
    blockedCount: cells.length - walkableCount,
    invalidTileCount: 0,
  };
}

const bridge = (axes: BridgeAxis[]) => [{
  id: 268,
  width: 14,
  height: 10,
  axes,
}];

describe("bridge planning", () => {
  it("places one bridge along the route when it joins two separate walkable regions", () => {
    const model = makeModel();
    const base = makeWalkability(model.width, model.height, true);
    const result = planBridges(model, base, bridge(["e"]));

    expect(result.crossings).toBe(1);
    expect(result.plans).toHaveLength(1);
    expect(result.plans[0].axis).toBe("e");
    expect(result.plans[0].waterCells).toBeGreaterThanOrEqual(2);
    expect(result.plans[0].nearEndpoint.x).toBeLessThan(14);
    expect(result.plans[0].farEndpoint.x).toBeGreaterThan(21);
  });

  it("rejects a bridge whose deck axis runs along the banks instead of the route", () => {
    const model = makeModel();
    const base = makeWalkability(model.width, model.height, true);
    const result = planBridges(model, base, bridge(["s"]));

    expect(result.plans).toHaveLength(0);
  });

  it("does not place a decorative bridge when both approaches are already connected", () => {
    const model = makeModel();
    const base = makeWalkability(model.width, model.height, false);
    const result = planBridges(model, base, bridge(["e"]));

    expect(result.plans).toHaveLength(0);
  });

  it("validates the resulting VF4 deck from one bank to the other", () => {
    const model = makeModel();
    const base = makeWalkability(model.width, model.height, true);
    const plan = planBridges(model, base, bridge(["e"])).plans[0];

    expect(plan).toBeDefined();
    expect(bridgeDeckIsConnected(makeWalkability(model.width, model.height, false), plan)).toBe(true);
    expect(bridgeDeckIsConnected(base, plan)).toBe(false);
  });
});
