import type { PluginApi } from "@scm-js/plugin-api";
import { generateNaturalTerrain, type TerrainModel } from "./src/core/terrain.js";
import { analyzeNarrowPassages, buildUnitPassabilityMap, buildWalkabilityMap } from "./src/core/walkability.js";

const LANDFORM_COLOURS: Record<string, string> = {
  water: "#285f86",
  ground: "#b7a36d",
  raised: "#92976b",
  ridge: "#d0d0c5",
};

function waterLayoutForSeed(seed: number): "scattered" | "river" | "islands" {
  return (["scattered", "river", "islands"] as const)[(seed >>> 0) % 3];
}

function renderTerrainPreview(
  canvas: HTMLCanvasElement | null,
  model: TerrainModel | null,
): void {
  if (!canvas || !model) return;

  const cellSize = 4;
  canvas.width = model.width * cellSize;
  canvas.height = model.height * cellSize;

  const context = canvas.getContext("2d");
  if (!context) return;

  context.imageSmoothingEnabled = false;
  for (let y = 0; y < model.height; y += 1) {
    for (let x = 0; x < model.width; x += 1) {
      const cell = model.cells[y * model.width + x];
      context.fillStyle = LANDFORM_COLOURS[cell.landform] ?? "#ff00ff";
      context.fillRect(x * cellSize, y * cellSize, cellSize, cellSize);
    }
  }
}

function openGeneratorDialog(
  api: PluginApi,
  previewView: ReturnType<PluginApi["ui"]["mapView"]>,
  setModel: (model: TerrainModel) => void,
): void {
  const w = api.ui.widgets;
  const seedInput = w.number({ value: undefined, min: 0, max: 4294967295 });
  // An empty field still means a fresh random seed; the button makes that
  // seed explicit by writing it into the field.
  let generatedSeed = Math.floor(Math.random() * 0x100000000) >>> 0;
  const currentSeed = (): number => {
    const entered = String(seedInput.value ?? "").trim();
    if (entered === "") return generatedSeed;
    const parsed = Number(entered);
    return Number.isFinite(parsed)
      ? Math.max(0, Math.min(0xffffffff, Math.floor(parsed))) >>> 0
      : generatedSeed;
  };
  const widthInput = w.number({ value: 128, min: 32, max: 256 });
  const heightInput = w.number({ value: 128, min: 32, max: 256 });
  let mapWidth = 128;
  let mapHeight = 128;
  const current = api.document.info();
  const currentInfo = current
    ? [
        `Name: ${current.name}`,
        `Size: ${current.width} × ${current.height}`,
        `Tileset: ${current.tileset}`,
        `Modified: ${current.modified ? "yes" : "no"}`,
      ]
    : ["No map is currently open."];

  const summary = api.ui.el("pre", {
    style: {
      whiteSpace: "pre-wrap",
      fontFamily: "monospace",
      lineHeight: "1.5",
      padding: "10px",
      borderRadius: "6px",
      background: "var(--surface-2, rgba(127,127,127,.12))",
    },
  });

  const refreshPreview = (): void => {
    mapWidth = Math.max(32, Math.min(256, Math.round(Number(widthInput.value))));
    mapHeight = Math.max(32, Math.min(256, Math.round(Number(heightInput.value))));
    const model = generateNaturalTerrain(
      mapWidth,
      mapHeight,
      currentSeed(),
      {
        waterRatio: 0.07,
        ridgeRatio: 0.13,
        raisedRatio: 0.30,
        waterLayout: waterLayoutForSeed(currentSeed()),
      },
    );
    setModel(model);
    const counts = model.cells.reduce<Record<string, number>>((result, cell) => {
      result[cell.landform] = (result[cell.landform] ?? 0) + 1;
      return result;
    }, {});
    const percentage = (biome: string): string =>
      `${Math.round(((counts[biome] ?? 0) / model.cells.length) * 100)}%`;

    summary.textContent = [
      "CURRENT DOCUMENT",
      ...currentInfo,
      "",
      `TERRAIN MODEL (${mapWidth} × ${mapHeight})`,
      `Seed: ${currentSeed()}`,
      `Water layout: ${waterLayoutForSeed(currentSeed())}`,
      "Water: " + percentage("water"),
      "Ground: " + percentage("ground"),
      "Raised: " + percentage("raised"),
      "Ridges: " + percentage("ridge"),
      `Cells: ${model.cells.length}`,
    ].join("\n");
  };

  const randomSeedButton = w.button("Random seed", {
    onClick: () => {
      generatedSeed = Math.floor(Math.random() * 0x100000000) >>> 0;
      seedInput.value = String(generatedSeed);
      refreshPreview();
    },
  });

  refreshPreview();
  seedInput.addEventListener("change", refreshPreview);
  widthInput.addEventListener("change", refreshPreview);
  heightInput.addEventListener("change", refreshPreview);

  let closeDialog = (): void => undefined;
  const dialog = api.ui.dialog({
    title: "Random Terrain Generator",
    size: "lg",
    mount(body) {
      body.append(
        w.group(
          "Generation",
          w.row(
            w.column(w.hint("Seed"), seedInput),
            randomSeedButton,
          ),
          w.form([
            { label: "Width (32–256)", field: widthInput },
            { label: "Height (32–256)", field: heightInput },
          ]),
          summary,
        ),
        w.hint(
          "Real terrain generation always creates a separate new map. The currently open map is never painted.",
        ),
      );
    },
    buttons: [
      { label: "Close" },
      {
        label: "Show model preview",
        run: () => {
          if (api.document.id() === null) {
            void api.ui.alert("Open a map first to show the model preview.", {
              title: "Terrain preview",
            });
            return false;
          }
          refreshPreview();
          closeDialog();
          previewView.show(true);
          return true;
        },
      },
      {
        label: "Generate real Jungle map",
        primary: true,
        run: async () => {
          try {
            const model = generateNaturalTerrain(
              mapWidth,
              mapHeight,
              currentSeed(),
              {
                waterRatio: 0.07,
                ridgeRatio: 0.13,
                raisedRatio: 0.30,
                waterLayout: waterLayoutForSeed(currentSeed()),
              },
            );

            // Always create a new document. Never paint the user's active map.
            const created = await api.document.create({
              width: mapWidth,
              height: mapHeight,
              tileset: "jungle",
              name: `Random Jungle ${model.seed}`,
              into: "new",
            });
            if (!created) {
              await api.ui.alert("The editor did not open the new map. Nothing was painted.", {
                title: "Terrain generation",
              });
              return false;
            }

            const loaded = await api.tileset.load();
            if (!loaded) {
              await api.ui.alert(
                "The new map was created, but Jungle graphics are unavailable. Configure StarCraft game data and try again. No terrain was painted.",
                { title: "Terrain generation" },
              );
              return false;
            }

            const types = api.terrain.types();
            const waterTerrain = types.find(
              (terrain) => terrain.name.toLowerCase() === "water",
            );
            // Only buildable terrain types may be used for surface decoration.
            // Gameplay geometry is determined by terrain height, not colour/name.
            const buildableByHeight = new Map<number, typeof types>();
            for (const terrain of types) {
              if (!terrain.buildable) continue;
              const group = buildableByHeight.get(terrain.height) ?? [];
              group.push(terrain);
              buildableByHeight.set(terrain.height, group);
            }
            const availableHeights = [...buildableByHeight.keys()].sort((a, b) => a - b);
            const restrictedByHeight = new Map<number, typeof types[number]>();
            for (const terrain of types) {
              if (terrain.buildable) continue;
              if (!restrictedByHeight.has(terrain.height)) {
                restrictedByHeight.set(terrain.height, terrain);
              }
            }
            // Keep all routes on ordinary buildable ground. Mud is not used
            // as a blanket route paint: large connected Mud areas obscure the
            // geography and can create misleading strategic dead zones.
            const heightForLandform = {
              ground: 0,
              raised: 1,
              ridge: 2,
            } as const;
            const styleKeywords = {
              dry: ["dirt", "rock"],
              lush: ["jungle", "grass"],
              muddy: ["mud", "dirt"],
            } as const;
            const chooseGroundTerrain = (height: number, style: string) => {
              const candidates = buildableByHeight.get(height);
              if (!candidates?.length) return undefined;
              const keywords = styleKeywords[style as keyof typeof styleKeywords] ?? [];
              return candidates.find((terrain) =>
                keywords.some((keyword) => terrain.name.toLowerCase().includes(keyword)),
              ) ?? candidates[0];
            };
            const missing = [
              ...(!waterTerrain ? ["water"] : []),
              ...(availableHeights.length === 0 ? ["buildable ground"] : []),
            ];
            if (missing.length > 0) {
              await api.ui.alert(
                `The Jungle tileset is missing terrain types required for: ${missing.join(", ")}.\n\nAvailable types:\n${types.map((terrain) => `${terrain.name} (id ${terrain.id}, height ${terrain.height}, buildable ${terrain.buildable})`).join("\n")}\n\nNo terrain was painted.`,
                { title: "Terrain types unavailable" },
              );
              return false;
            }

            const diamonds = api.terrain.diamondsIn({
              x0: 0,
              y0: 0,
              x1: mapWidth,
              y1: mapHeight,
            });
            const counters = { painted: 0, skipped: 0 };
            const mapInfo = api.document.info();
            if (!mapInfo || mapInfo.width !== mapWidth || mapInfo.height !== mapHeight || mapInfo.tileset !== "jungle") {
              throw new Error("The newly created Jungle map is not the active document; painting was stopped.");
            }

            api.document.edit("Generate natural Jungle terrain", (tx) => {
              for (const diamond of diamonds) {
                // An ISOM diamond is centred at pixel (64*x, 32*y), which
                // corresponds to model tile (2*x, y).
                const modelX = Math.min(mapWidth - 1, diamond.x * 2);
                const modelY = Math.min(mapHeight - 1, diamond.y);
                const cell = model.cells[modelY * mapWidth + modelX];
                if (cell.landform === "water") {
                  if (waterTerrain && tx.paintIsom(diamond, waterTerrain.id)) {
                    counters.painted += 1;
                  } else {
                    counters.skipped += 1;
                  }
                  continue;
                }
                const requestedHeight = heightForLandform[cell.landform];
                const actualHeight = availableHeights.includes(requestedHeight)
                  ? requestedHeight
                  : availableHeights.reduce((best, candidate) =>
                      Math.abs(candidate - requestedHeight) < Math.abs(best - requestedHeight)
                        ? candidate
                        : best,
                    availableHeights[0]);
                const terrain = cell.restricted
                  ? restrictedByHeight.get(actualHeight) ??
                    chooseGroundTerrain(actualHeight, cell.surface)
                  : chooseGroundTerrain(actualHeight, cell.surface);
                if (terrain && tx.paintIsom(diamond, terrain.id)) {
                  counters.painted += 1;
                } else {
                  counters.skipped += 1;
                }
              }
            });

            const doodadCategories = api.palette.doodadCategories();
            const doodadInventory = doodadCategories.flatMap((category) =>
              category.doodads.map((doodad) => ({
                ...doodad,
                category: category.name,
                axes: api.palette.stretchAxes(doodad.id),
              })),
            );
            const strategicDoodads = doodadInventory.filter((doodad) => {
              const category = doodad.category.toLowerCase();
              return doodad.ramp ||
                category.includes("bridge") ||
                category.includes("coast") ||
                category.includes("temple") ||
                category.includes("cliff");
            });

            // Ramps are considered at natural transitions between raised and
            // lower ground, never around assumed player starts. Exact CV5
            // requirements are checked by scmJS before placement.
            const rampCandidates = strategicDoodads
              .filter((doodad) => doodad.ramp)
              .sort((a, b) => a.width * a.height - b.width * b.height);
            const rampPlacements: Array<{ doodad: number; x: number; y: number }> = [];
            const bridgePlacements: Array<{ doodad: number; x: number; y: number; waterCells: number }> = [];
            const bridgeDiagnostics = {
              routeWaterCells: model.cells.filter((cell) => cell.route && cell.water).length,
              footprintCandidates: 0,
              bankAligned: 0,
              placementRejected: 0,
              placementAttempts: 0,
              placementFailed: 0,
            };
            // Capture the exact CV5 mismatch pairs reported by scmJS. This
            // tells us whether the bridge expects shoreline/cliff groups or
            // simply a different flat terrain pair at each footprint cell.
            const cv5MismatchCounts = new Map<string, number>();
            const cv5MismatchByBridge = new Map<number, number>();
            let isomBridgeRepairs = 0;
            let isomBridgeRepairFailures = 0;
            let bridgeRepairZeroRequirementCells = 0;
            let bridgeRepairMissingTerrain = 0;
            let bridgeRepairIneligibleTerrain = 0;
            let bridgeRepairDiamondConflicts = 0;
            let bridgeRepairEmptyPlans = 0;
            const bridgeRequiredGroups = new Set<number>();
            const featureLimit = Math.min(12, Math.max(1,
              Math.floor((model.width * model.height) / (64 * 64)),
            ));
            const bridgeLimit = featureLimit;
            const rampLimit = featureLimit;
            if (rampCandidates.length > 0) {
              api.document.edit("Place ramps at natural elevation transitions", (tx) => {
                for (const ramp of rampCandidates) {
                  for (let y = 0; y <= mapHeight - ramp.height && rampPlacements.length < rampLimit; y += 2) {
                    for (let x = 0; x <= mapWidth - ramp.width && rampPlacements.length < rampLimit; x += 2) {
                      let hasRaised = false;
                      let hasLower = false;
                      for (let oy = 0; oy < ramp.height; oy += 1) {
                        for (let ox = 0; ox < ramp.width; ox += 1) {
                          const cell = model.cells[(y + oy) * mapWidth + x + ox];
                          if (cell.landform === "raised" || cell.landform === "ridge") hasRaised = true;
                          if (cell.landform === "ground") hasLower = true;
                        }
                      }
                      if (!hasRaised || !hasLower) continue;
                      const verdict = api.query.doodadPlacement(ramp.id, x, y);
                      if (!verdict?.ok) continue;
                      const index = tx.placeDoodad(ramp.id, x, y);
                      if (index >= 0) rampPlacements.push({ doodad: ramp.id, x, y });
                    }
                  }
                }
              });
            }

            // Bridges are only considered where the abstract model marks a
            // route crossing water and where the doodad's own required CV5
            // ground pattern accepts the exact painted terrain.
            const bridgeCandidates = doodadInventory
              .filter((doodad) =>
                doodad.category.toLowerCase().includes("bridge") ||
                doodad.name.toLowerCase().includes("bridge"),
              )
              .sort((a, b) => b.width * b.height - a.width * a.height);
            if (bridgeCandidates.length > 0) {
              // Resolve required CV5 groups to their paintable flat ISOM
              // terrain pair. The even group is the pair's terrain id; the
              // odd group is its opposite half.
              const terrainForRequiredGroup = (group: number) =>
                types.find((terrain) =>
                  api.terrain.flatGroupOf(terrain.id) === (group & ~1),
                );
              const scenarioBeforeBridges = api.document.scenario();
              const repairAttemptedBridgeIds = new Set<number>();
              api.document.edit("Place bridges at route crossings", (tx) => {
                for (const bridge of bridgeCandidates) {
                  if (bridgePlacements.length >= bridgeLimit) break;
                  const step = 1;
                  for (let y = 0; y <= mapHeight - bridge.height && bridgePlacements.length < bridgeLimit; y += step) {
                    for (let x = 0; x <= mapWidth - bridge.width && bridgePlacements.length < bridgeLimit; x += step) {
                      let waterCells = 0;
                      let routeWater = false;
                      for (let oy = 0; oy < bridge.height; oy += 1) {
                        for (let ox = 0; ox < bridge.width; ox += 1) {
                          const cell = model.cells[(y + oy) * mapWidth + (x + ox)];
                          if (cell.water) waterCells += 1;
                          if (cell.water && cell.route) routeWater = true;
                        }
                      }
                      const footprint = bridge.width * bridge.height;
                      if (!routeWater || waterCells < Math.max(2, Math.floor(footprint * 0.12))) continue;
                      bridgeDiagnostics.footprintCandidates += 1;
                      // The declared axis is the bridge deck / stretch direction,
                      // not the direction from one river bank to the other. Banks
                      // must therefore be measured on the perpendicular axis.
                      const bridgeAxes = bridge.axes.length > 0
                        ? bridge.axes
                        : [bridge.width >= bridge.height ? "e" as const : "s" as const];
                      const crossesBanks = bridgeAxes.some((axis) => {
                        // Match scmJS StretchAxis tile steps exactly: diagonal
                        // axes advance two columns for each row, not one.
                        const deckVector = axis === "ne"
                          ? { x: 2, y: -1 }
                          : axis === "se"
                            ? { x: 2, y: 1 }
                            : axis === "s"
                              ? { x: 0, y: 1 }
                              : { x: 2, y: 0 };
                        const bankVector = { x: -deckVector.y, y: deckVector.x };
                        let minProjection = Number.POSITIVE_INFINITY;
                        let maxProjection = Number.NEGATIVE_INFINITY;
                        for (let oy = 0; oy < bridge.height; oy += 1) {
                          for (let ox = 0; ox < bridge.width; ox += 1) {
                            const projection = ox * bankVector.x + oy * bankVector.y;
                            minProjection = Math.min(minProjection, projection);
                            maxProjection = Math.max(maxProjection, projection);
                          }
                        }
                        const span = Math.max(1, maxProjection - minProjection);
                        let nearBank = 0;
                        let farBank = 0;
                        let middleWater = 0;
                        let nearSamples = 0;
                        let farSamples = 0;
                        for (let oy = 0; oy < bridge.height; oy += 1) {
                          for (let ox = 0; ox < bridge.width; ox += 1) {
                            const projection = ox * bankVector.x + oy * bankVector.y;
                            const cell = model.cells[(y + oy) * mapWidth + x + ox];
                            if (projection <= minProjection + span * 0.18) {
                              nearSamples += 1;
                              if (!cell.water) nearBank += 1;
                            } else if (projection >= maxProjection - span * 0.18) {
                              farSamples += 1;
                              if (!cell.water) farBank += 1;
                            } else if (cell.water) {
                              middleWater += 1;
                            }
                          }
                        }
                        return nearSamples > 0 &&
                          farSamples > 0 &&
                          nearBank / nearSamples >= 0.2 &&
                          farBank / farSamples >= 0.2 &&
                          middleWater > 0;
                      });
                      if (!crossesBanks) continue;
                      bridgeDiagnostics.bankAligned += 1;
                      bridgeDiagnostics.placementAttempts += 1;
                      const verdict = api.query.doodadPlacement(bridge.id, x, y);
                      if (!verdict || !verdict.ok) {
                        bridgeDiagnostics.placementRejected += 1;
                        cv5MismatchByBridge.set(
                          bridge.id,
                          (cv5MismatchByBridge.get(bridge.id) ?? 0) + 1,
                        );
                        // A bridge's required[] describes the flat terrain
                        // pair beneath each cell. At shores, MTXM may show an
                        // edge tile even though ISOM still owns the underlying
                        // terrain. Repaint only the exact required ISOM
                        // diamonds, then ask scmJS to run its normal CV5 check
                        // again. No doodad is placed unless that check passes.
                        const canAttemptRepair = !repairAttemptedBridgeIds.has(bridge.id);
                        if (canAttemptRepair) repairAttemptedBridgeIds.add(bridge.id);
                        let repairable = Boolean(verdict && verdict.bad.length > 0);
                        const badCells = verdict?.bad ?? [];
                        const repairs = new Map<string, { diamond: ReturnType<typeof api.terrain.diamondAt>; terrainId: number }>();
                        for (const badIndex of badCells) {
                          const ox = badIndex % bridge.width;
                          const oy = Math.floor(badIndex / bridge.width);
                          const requiredGroup = bridge.required[badIndex] ?? 0;
                          bridgeRequiredGroups.add(requiredGroup);
                          if (requiredGroup === 0) {
                            bridgeRepairZeroRequirementCells += 1;
                            continue;
                          }
                          const requiredTerrain = terrainForRequiredGroup(requiredGroup);
                          if (!requiredTerrain) {
                            bridgeRepairMissingTerrain += 1;
                            repairable = false;
                            break;
                          }
                          if (!requiredTerrain.buildable || requiredTerrain.height !== 0) {
                            bridgeRepairIneligibleTerrain += 1;
                            repairable = false;
                            break;
                          }
                          const px = (x + ox) * 32 + 16;
                          const py = (y + oy) * 32 + 16;
                          const diamond = api.terrain.diamondAt(px, py);
                          const key = `${diamond.x},${diamond.y}`;
                          const existing = repairs.get(key);
                          if (existing && existing.terrainId !== requiredTerrain.id) {
                            bridgeRepairDiamondConflicts += 1;
                            repairable = false;
                            break;
                          }
                          repairs.set(key, { diamond, terrainId: requiredTerrain.id });
                        }
                        if (canAttemptRepair && repairable && repairs.size > 0) {
                          let paintedRepairs = 0;
                          for (const repair of repairs.values()) {
                            if (tx.paintIsom(repair.diamond, repair.terrainId)) paintedRepairs += 1;
                          }
                          if (paintedRepairs === repairs.size) {
                            const repairedVerdict = api.query.doodadPlacement(bridge.id, x, y);
                            if (repairedVerdict?.ok) {
                              const repairedIndex = tx.placeDoodad(bridge.id, x, y);
                              if (repairedIndex >= 0) {
                                isomBridgeRepairs += 1;
                                bridgePlacements.push({ doodad: bridge.id, x, y, waterCells });
                                continue;
                              }
                            }
                          }
                          isomBridgeRepairFailures += 1;
                        } else if (canAttemptRepair && repairable && repairs.size === 0) {
                          bridgeRepairEmptyPlans += 1;
                        }
                        if (verdict && scenarioBeforeBridges) {
                          for (const badIndex of badCells) {
                            const ox = badIndex % bridge.width;
                            const oy = Math.floor(badIndex / bridge.width);
                            const requiredGroup = bridge.required[badIndex] ?? 0;
                            const tileId = scenarioBeforeBridges.tiles[
                              (y + oy) * scenarioBeforeBridges.width + x + ox
                            ];
                            const actualGroup = api.terrain.tileInfo(tileId)?.group ?? -1;
                            const key = `bridge#${bridge.id} expected#${requiredGroup} actual#${actualGroup}`;
                            cv5MismatchCounts.set(key, (cv5MismatchCounts.get(key) ?? 0) + 1);
                          }
                        }
                        continue;
                      }
                      const index = tx.placeDoodad(bridge.id, x, y);
                      if (index >= 0) {
                        bridgePlacements.push({ doodad: bridge.id, x, y, waterCells });
                      } else {
                        bridgeDiagnostics.placementFailed += 1;
                      }
                    }
                  }
                }
              });
            }

            const report = await api.terrain.checkIsom();
            const liveScenario = api.document.scenario();
            const loadedTileset = api.tileset.raw();
            const walkability = liveScenario && loadedTileset
              ? buildWalkabilityMap(
                  liveScenario.tiles,
                  liveScenario.width,
                  liveScenario.height,
                  loadedTileset.tileset,
                )
              : null;
            const passageAnalysis = walkability ? analyzeNarrowPassages(walkability, 2) : null;
            const narrowestPassage = passageAnalysis?.narrowPassages.reduce(
              (narrowest, passage) => Math.min(narrowest, passage.estimatedWidth),
              Number.POSITIVE_INFINITY,
            ) ?? null;
            const largestWalkableRegion = walkability?.components.reduce(
              (largest, component) => Math.max(largest, component.size),
              0,
            ) ?? 0;

            // Use collision extents from the actual units.dat table, not guessed unit sizes.
            const gameDataLoaded = await api.data.load();
            const unitTable = gameDataLoaded ? api.data.units() : null;
            const unitPassabilityReports = unitTable && walkability
              ? [
                  { id: 0, name: "Marine" },
                  { id: 37, name: "Zergling" },
                  { id: 39, name: "Ultralisk" },
                  { id: 65, name: "Zealot" },
                  { id: 66, name: "Dragoon" },
                  { id: 5, name: "Siege Tank" },
                ].map((unit) => {
                  const id = unit.id;
                  const flags = unitTable.flags[id] ?? 0;
                  if (id >= unitTable.flags.length || (flags & 0x01) !== 0 || (flags & 0x04) !== 0) {
                    return { ...unit, available: false as const };
                  }
                  const passable = buildUnitPassabilityMap(walkability, {
                    left: unitTable.extentLeft[id],
                    up: unitTable.extentUp[id],
                    right: unitTable.extentRight[id],
                    down: unitTable.extentDown[id],
                  });
                  const largest = passable.components.reduce(
                    (value, component) => Math.max(value, component.size),
                    0,
                  );
                  return {
                    ...unit,
                    available: true as const,
                    components: passable.components.length,
                    largest,
                    passableCells: passable.walkableCount,
                  };
                })
              : null;
            const lines = [
              "REAL JUNGLE TERRAIN GENERATED",
              `Seed: ${model.seed}`,
              `Water layout: ${waterLayoutForSeed(model.seed)}`,
              `Restricted natural patches: ${model.cells.filter((cell) => cell.restricted).length}`,
              `Restricted terrain types available: ${restrictedByHeight.size}`,
              `Terrain regions: no player starts or base count prescribed`,
              `Ramp doodads placed at natural elevation transitions: ${rampPlacements.length}`,
              ...rampPlacements.map((placement) =>
                `  Doodad #${placement.doodad} at (${placement.x}, ${placement.y})`,
              ),
              `Bridge doodads available in Jungle palette: ${bridgeCandidates.length}`,
              ...bridgeCandidates.slice(0, 8).map((doodad) =>
                `  Candidate #${doodad.id}: ${doodad.name} (${doodad.width}×${doodad.height}), axes: ${String(doodad.axes ?? "none")}`,
              ),
              `Route-water cells: ${bridgeDiagnostics.routeWaterCells}`,
              `Bridge footprints containing route water: ${bridgeDiagnostics.footprintCandidates}`,
              `Footprints aligned with both banks: ${bridgeDiagnostics.bankAligned}`,
              `Exact CV5 placement checks rejected: ${bridgeDiagnostics.placementRejected}`,
              `Bridge placement attempts: ${bridgeDiagnostics.placementAttempts}`,
              `Bridge placements returning failure: ${bridgeDiagnostics.placementFailed}`,
              `ISOM bridge foundation repairs: ${isomBridgeRepairs}`,
              `ISOM bridge repair attempts rejected: ${isomBridgeRepairFailures}`,
              `Bridge repair cells with no required group: ${bridgeRepairZeroRequirementCells}`,
              `Bridge repair cells with no matching terrain: ${bridgeRepairMissingTerrain}`,
              `Bridge repair cells with non-buildable / non-low terrain: ${bridgeRepairIneligibleTerrain}`,
              `Bridge repair diamond conflicts: ${bridgeRepairDiamondConflicts}`,
              `Bridge repair plans with no paintable cells: ${bridgeRepairEmptyPlans}`,
              `Required CV5 groups encountered: ${[...bridgeRequiredGroups].sort((a, b) => a - b).join(", ") || "none"}`,
              `Required CV5 group metadata: ${[...bridgeRequiredGroups].sort((a, b) => a - b).map((group) => { const cv5 = loadedTileset?.tileset.groups[group]; return cv5 ? `#${group} index=${cv5.index} flags=0x${cv5.flags.toString(16)} buildability=0x${cv5.buildability.toString(16)} groundHeight=0x${cv5.groundHeight.toString(16)} edges=${cv5.edges.left}/${cv5.edges.top}/${cv5.edges.right}/${cv5.edges.bottom}` : `#${group} unavailable`; }).join("; ") || "none"}`,
              `Available flat terrain groups: ${types.map((terrain) => `${terrain.name}=${api.terrain.flatGroupOf(terrain.id)} (id ${terrain.id}, h${terrain.height}, ${terrain.buildable ? "buildable" : "restricted"})`).join("; ")}`,
              `Bridge doodads placed at route-water crossings: ${bridgePlacements.length}`,
              "CV5 MISMATCH DIAGNOSTICS (most frequent expected → actual groups)",
              ...[...cv5MismatchCounts.entries()]
                .sort((a, b) => b[1] - a[1])
                .slice(0, 12)
                .map(([pair, count]) => `  ${pair}: ${count}`),
              "Rejected candidates by bridge:",
              ...[...cv5MismatchByBridge.entries()]
                .sort((a, b) => b[1] - a[1])
                .map(([id, count]) => `  Bridge #${id}: ${count}`),
              ...bridgePlacements.map((placement) =>
                `  Doodad #${placement.doodad} at (${placement.x}, ${placement.y}), water cells: ${placement.waterCells}`,
              ),
              `ISOM diamonds: ${diamonds.length}`,
              `Painted: ${counters.painted}`,
              `Skipped: ${counters.skipped}`,
              `ISOM mismatches: ${report?.mismatched ?? "not available"}`,
              `ISOM stale: ${report?.stale ?? "not available"}`,
              "",
              "MINITILE WALKABILITY (actual MTXM + VF4)",
              walkability
                ? `Walkable minitiles: ${walkability.walkableCount} / ${walkability.cells.length}`
                : "Walkability data: not available",
              walkability
                ? `Connected regions: ${walkability.components.length}`
                : "",
              walkability
                ? `Largest region: ${largestWalkableRegion} minitiles`
                : "",
              walkability
                ? `Invalid MTXM tiles: ${walkability.invalidTileCount}`
                : "",
              passageAnalysis
                ? `Narrow passage clusters: ${passageAnalysis.narrowPassages.length}`
                : "",
              passageAnalysis
                ? `Minitiles in narrow areas (clearance ≤ 2): ${passageAnalysis.narrowMinitileCount}`
                : "",
              narrowestPassage !== null && Number.isFinite(narrowestPassage)
                ? `Estimated narrowest width: ${narrowestPassage} minitile(s)`
                : "",
              passageAnalysis
                ? "Width is a geometric estimate, not a unit collision guarantee."
                : "",
              "",
              "",
              "JUNGLE DOODAD CATALOGUE",
              `Categories: ${doodadCategories.length}; doodads: ${doodadInventory.length}`,
              `Strategic candidates (ramps / bridges / coasts / temples / cliffs): ${strategicDoodads.length}`,
              ...strategicDoodads.map((doodad) =>
                `- ${doodad.category} #${doodad.id} (${doodad.width}×${doodad.height})${doodad.ramp ? " [ramp]" : ""}${doodad.axes.length ? ` [stretch: ${doodad.axes.join(", ")}]` : ""}`,
              ),
              "Doodads are inventoried from the loaded Jungle palette; placement is intentionally deferred until matching geography exists.",
              "",
              "UNIT-SPECIFIC PASSABILITY (units.dat collision extents)",
              ...(unitPassabilityReports
                ? unitPassabilityReports.map((unit) => unit.available
                    ? `${unit.name}: regions ${unit.components}, largest ${unit.largest} minitiles, passable centres ${unit.passableCells}`
                    : `${unit.name}: unit data unavailable or not a ground unit`)
                : [gameDataLoaded
                    ? "Unit table unavailable."
                    : "Game data could not be loaded; unit-specific analysis skipped."]),
              "Unit footprints use real units.dat extents; movement/pathing is still approximated on the minitile grid.",
              "",
              "Terrain mapping:",
              "Gameplay geometry: water / ground / raised / ridge",
              "Surface styles: dry / lush / muddy; cosmetic only, independent from gameplay geometry.",
              ...availableHeights.map((height) =>
                `Height ${height}: ${(buildableByHeight.get(height) ?? []).map((terrain) => terrain.name).join(", ")}`,
              ),
              "",
              "The generated map is a separate document. Use Undo once to revert the terrain stroke.",
            ];
            await api.ui.alert(lines.join("\n"), { title: "Terrain generation complete" });
            closeDialog();
            return true;
          } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            await api.ui.alert(
              `The new map could not be generated safely.\n\n${detail}\n\nYour previously open map was not targeted by this operation.`,
              { title: "Terrain generation error" },
            );
            return false;
          }
        },
      },
      {
        label: "Create blank Jungle test map",
        run: async () => {
          try {
            const created = await api.document.create({
              width: mapWidth,
              height: mapHeight,
              tileset: "jungle",
              name: "Terrain Generator Test",
              into: "new",
            });

            if (!created) {
              await api.ui.alert("The editor did not open the test map.", {
                title: "Terrain integration test",
              });
              return false;
            }

            const loaded = await api.tileset.load();
            const terrainTypes = loaded ? api.terrain.types() : [];
            const isomReport = loaded ? await api.terrain.checkIsom() : null;
            const openMaps = api.document.list();
            const activeMap = openMaps.find((map) => map.active);

            const lines = [
              "TEST MAP CREATION RESULT",
              `Create returned: ${created ? "true" : "false"}`,
              `Open maps: ${openMaps.length}`,
              activeMap
                ? `Active map: ${activeMap.name} (${activeMap.width} × ${activeMap.height}, ${activeMap.tileset})`
                : "Active map: none",
              "",
              `Tileset graphics loaded: ${loaded ? "yes" : "no"}`,
              `Available flat terrain types: ${terrainTypes.length}`,
              ...terrainTypes.map(
                (terrain) =>
                  `- ${terrain.name} (id ${terrain.id}, height ${terrain.height}, buildable ${terrain.buildable ? "yes" : "no"})`,
              ),
              "",
              "ISOM DIAGNOSTICS",
              isomReport
                ? `Rectangles: ${isomReport.rects}; mismatched: ${isomReport.mismatched}; inherent: ${isomReport.inherent}; stale: ${isomReport.stale}`
                : "No ISOM report available.",
              !loaded
                ? "Configure StarCraft game data in Help → Game Data… and retry."
                : "",
            ].filter(Boolean);

            await api.ui.alert(lines.join("\n"), {
              title: "Terrain integration test",
            });
            return true;
          } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            await api.ui.alert(
              `The test map could not be created or inspected.\n\n${detail}`,
              { title: "Terrain integration error" },
            );
            return false;
          }
        },
      },
    ],
  });
  closeDialog = () => dialog.close();
}

export default function activate(api: PluginApi): void {
  let previewCanvas: HTMLCanvasElement | null = null;
  let previewModel: TerrainModel | null = null;

  const previewView = api.ui.mapView({
    title: "Terrain Preview",
    mount(element) {
      element.style.position = "relative";
      element.style.display = "flex";
      element.style.alignItems = "center";
      element.style.justifyContent = "center";
      element.style.overflow = "hidden";
      element.style.background = "#17232b";

      previewCanvas = document.createElement("canvas");
      previewCanvas.style.maxWidth = "100%";
      previewCanvas.style.maxHeight = "100%";
      previewCanvas.style.width = "auto";
      previewCanvas.style.height = "auto";
      previewCanvas.style.imageRendering = "pixelated";

      const legend = document.createElement("div");
      legend.textContent =
        "Water  •  Ground  •  Raised  •  Ridge";
      legend.style.position = "absolute";
      legend.style.left = "12px";
      legend.style.bottom = "12px";
      legend.style.padding = "8px 10px";
      legend.style.borderRadius = "6px";
      legend.style.background = "rgba(0, 0, 0, 0.72)";
      legend.style.color = "#ffffff";
      legend.style.font = "12px sans-serif";

      element.append(previewCanvas, legend);
      renderTerrainPreview(previewCanvas, previewModel);
    },
  });

  api.menu.add("Tools", {
    label: "Random Terrain Generator…",
    run: () =>
      openGeneratorDialog(
        api,
        previewView,
        (model) => {
          previewModel = model;
          renderTerrainPreview(previewCanvas, previewModel);
        },
      ),
  });
}
