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
  const seedInput = w.number({ value: 20261221, min: 0, max: 4294967295 });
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
      Number(seedInput.value),
      {
        waterRatio: 0.07,
        ridgeRatio: 0.13,
        raisedRatio: 0.30,
        waterLayout: waterLayoutForSeed(Number(seedInput.value)),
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
      `Seed: ${seedInput.value}`,
      `Water layout: ${waterLayoutForSeed(Number(seedInput.value))}`,
      "Water: " + percentage("water"),
      "Ground: " + percentage("ground"),
      "Raised: " + percentage("raised"),
      "Ridges: " + percentage("ridge"),
      `Cells: ${model.cells.length}`,
    ].join("\n");
  };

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
          w.form([
            { label: "Seed", field: seedInput },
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
              Number(seedInput.value),
              {
                waterRatio: 0.07,
                ridgeRatio: 0.13,
                raisedRatio: 0.30,
                waterLayout: waterLayoutForSeed(Number(seedInput.value)),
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
            const templeByHeight = new Map<number, typeof types[number]>();
            const nonBuildableByHeight = new Map<number, typeof types[number]>();
            for (const terrain of types) {
              if (terrain.buildable) continue;
              const group = nonBuildableByHeight.get(terrain.height);
              if (!group) nonBuildableByHeight.set(terrain.height, terrain);
              if (terrain.name.toLowerCase().includes("temple")) {
                templeByHeight.set(terrain.height, terrain);
              }
            }
            // Mud is a deliberate road surface, not a random biome. It may be
            // non-buildable in the tileset, so resolve it separately from the
            // ordinary buildable terrain palette.
            const mudByHeight = new Map<number, typeof types[number]>();
            for (const terrain of types) {
              if (terrain.name.toLowerCase().includes("mud")) {
                mudByHeight.set(terrain.height, terrain);
              }
            }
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
                const terrain = cell.temple
                  ? templeByHeight.get(actualHeight) ??
                    nonBuildableByHeight.get(actualHeight) ??
                    chooseGroundTerrain(actualHeight, cell.surface)
                  : cell.route
                    ? mudByHeight.get(actualHeight) ?? chooseGroundTerrain(actualHeight, cell.surface)
                    : chooseGroundTerrain(actualHeight, cell.surface);
                if (terrain && tx.paintIsom(diamond, terrain.id)) {
                  counters.painted += 1;
                } else {
                  counters.skipped += 1;
                }
              }
            });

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

            // Ramps are only attempted around planned base plateaus. Their
            // exact CV5 ground requirements are checked by scmJS after terrain
            // painting; no ramp is forced onto an incompatible cliff shape.
            const rampCandidates = strategicDoodads
              .filter((doodad) => doodad.ramp)
              .sort((a, b) => a.width * a.height - b.width * b.height);
            const rampPlacements: Array<{ base: number; doodad: number; x: number; y: number }> = [];
            const bridgePlacements: Array<{ doodad: number; x: number; y: number; waterCells: number }> = [];
            const compactMap = model.width * model.height < 96 * 96;
            const baseCenters = compactMap
              ? [[0.72, 0.5]] as const
              : [[0.22, 0.22], [0.78, 0.22], [0.22, 0.78], [0.78, 0.78]] as const;
            const bridgeLimit = Math.min(6, Math.max(1,
              Math.floor((model.width * model.height) / (64 * 64)),
            ));
            if (rampCandidates.length > 0) {
              api.document.edit("Place ramps at base plateaus", (tx) => {
                for (let base = 0; base < baseCenters.length; base += 1) {
                  const [cx, cy] = baseCenters[base];
                  const centerX = Math.round(cx * (mapWidth - 1));
                  const centerY = Math.round(cy * (mapHeight - 1));
                  let placed = false;
                  for (const ramp of rampCandidates) {
                    for (let y = Math.max(0, centerY - 12); y <= Math.min(mapHeight - ramp.height, centerY + 8) && !placed; y += 2) {
                      for (let x = Math.max(0, centerX - 12); x <= Math.min(mapWidth - ramp.width, centerX + 8); x += 2) {
                        const verdict = api.query.doodadPlacement(ramp.id, x, y);
                        if (!verdict?.ok) continue;
                        const index = tx.placeDoodad(ramp.id, x, y);
                        if (index >= 0) {
                          rampPlacements.push({ base: base + 1, doodad: ramp.id, x, y });
                          placed = true;
                          break;
                        }
                      }
                    }
                    if (placed) break;
                  }
                }
              });
            }

            // Bridges are only considered where the abstract model marks a
            // route crossing water and where the doodad's own required CV5
            // ground pattern accepts the exact painted terrain.
            const bridgeCandidates = strategicDoodads
              .filter((doodad) => doodad.category.toLowerCase().includes("bridge"))
              .sort((a, b) => b.width * b.height - a.width * a.height);
            if (bridgeCandidates.length > 0) {
              api.document.edit("Place bridges at route crossings", (tx) => {
                for (const bridge of bridgeCandidates) {
                  if (bridgePlacements.length >= bridgeLimit) break;
                  const step = 2;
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
                      const horizontal = bridge.width >= bridge.height;
                      const crossesBanks = horizontal
                        ? model.cells[(y + Math.floor(bridge.height / 2)) * mapWidth + x]?.water === false &&
                          model.cells[(y + Math.floor(bridge.height / 2)) * mapWidth + x + bridge.width - 1]?.water === false
                        : model.cells[y * mapWidth + x + Math.floor(bridge.width / 2)]?.water === false &&
                          model.cells[(y + bridge.height - 1) * mapWidth + x + Math.floor(bridge.width / 2)]?.water === false;
                      if (!crossesBanks) continue;
                      const verdict = api.query.doodadPlacement(bridge.id, x, y);
                      if (!verdict?.ok) continue;
                      const index = tx.placeDoodad(bridge.id, x, y);
                      if (index >= 0) bridgePlacements.push({ doodad: bridge.id, x, y, waterCells });
                    }
                  }
                }
              });
            }

            const lines = [
              "REAL JUNGLE TERRAIN GENERATED",
              `Seed: ${model.seed}`,
              `Water layout: ${waterLayoutForSeed(model.seed)}`,
              `Base plateau cells: ${model.cells.filter((cell) => cell.basePlateau).length}`,
              `Temple / non-buildable edging cells: ${model.cells.filter((cell) => cell.temple).length}`,
              `Temple terrain types available: ${templeByHeight.size}`,
              `Non-buildable terrain heights available: ${nonBuildableByHeight.size}`,
              `Ramp doodads placed at base plateaus: ${rampPlacements.length}`,
              ...rampPlacements.map((placement) =>
                `  Base ${placement.base}: doodad #${placement.doodad} at (${placement.x}, ${placement.y})`,
              ),
              `Bridge doodads placed at route-water crossings: ${bridgePlacements.length}`,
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
              "Surface styles: dry / lush / muddy; Mud terrain is preferred on marked strategic routes when available.",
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
