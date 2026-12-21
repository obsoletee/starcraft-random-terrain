import type { PluginApi } from "@scm-js/plugin-api";
import { generateNaturalTerrain, type TerrainModel } from "./src/core/terrain.js";

const BIOME_COLOURS: Record<string, string> = {
  water: "#285f86",
  lowland: "#b7a36d",
  forest: "#477443",
  highland: "#92976b",
  mountain: "#d0d0c5",
};

const MAP_WIDTH = 128;
const MAP_HEIGHT = 128;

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
      context.fillStyle = BIOME_COLOURS[cell.biome] ?? "#ff00ff";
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
    const model = generateNaturalTerrain(
      MAP_WIDTH,
      MAP_HEIGHT,
      Number(seedInput.value),
      { seaLevel: 0.30 },
    );
    setModel(model);
    const counts = model.cells.reduce<Record<string, number>>((result, cell) => {
      result[cell.biome] = (result[cell.biome] ?? 0) + 1;
      return result;
    }, {});
    const percentage = (biome: string): string =>
      `${Math.round(((counts[biome] ?? 0) / model.cells.length) * 100)}%`;

    summary.textContent = [
      "CURRENT DOCUMENT",
      ...currentInfo,
      "",
      `TERRAIN MODEL (${MAP_WIDTH} × ${MAP_HEIGHT})`,
      `Seed: ${seedInput.value}`,
      "Water: " + percentage("water"),
      "Lowland: " + percentage("lowland"),
      "Forest: " + percentage("forest"),
      "Highland: " + percentage("highland"),
      "Mountain: " + percentage("mountain"),
      `Cells: ${model.cells.length}`,
    ].join("\n");
  };

  refreshPreview();
  seedInput.addEventListener("change", refreshPreview);

  let closeDialog = (): void => undefined;
  const dialog = api.ui.dialog({
    title: "Random Terrain Generator",
    size: "lg",
    mount(body) {
      body.append(
        w.group("Generation", w.form([{ label: "Seed", field: seedInput }]), summary),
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
              MAP_WIDTH,
              MAP_HEIGHT,
              Number(seedInput.value),
              { seaLevel: 0.30 },
            );

            // Always create a new document. Never paint the user's active map.
            const created = await api.document.create({
              width: MAP_WIDTH,
              height: MAP_HEIGHT,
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
            const findTerrain = (name: string) =>
              types.find((terrain) => terrain.name.toLowerCase() === name.toLowerCase());

            // Use named ISOM terrain types from the loaded Jungle tileset.
            // Never guess MTXM tile numbers: paintIsom asks scmJS to build the
            // authentic edge, shore and cliff tiles for each terrain transition.
            const terrainByBiome = {
              water: findTerrain("Water"),
              lowland: findTerrain("Dirt"),
              forest: findTerrain("Jungle"),
              highland: findTerrain("High Dirt"),
              mountain: findTerrain("High Raised Jungle") ?? findTerrain("High Jungle"),
            };
            const missing = Object.entries(terrainByBiome)
              .filter(([, terrain]) => !terrain)
              .map(([biome]) => biome);
            if (missing.length > 0) {
              await api.ui.alert(
                `The Jungle tileset is missing terrain types required for: ${missing.join(", ")}.\n\nAvailable types:\n${types.map((terrain) => `${terrain.name} (id ${terrain.id})`).join("\n")}\n\nNo terrain was painted.`,
                { title: "Terrain types unavailable" },
              );
              return false;
            }

            const diamonds = api.terrain.diamondsIn({
              x0: 0,
              y0: 0,
              x1: MAP_WIDTH,
              y1: MAP_HEIGHT,
            });
            const counters = { painted: 0, skipped: 0 };
            const mapInfo = api.document.info();
            if (!mapInfo || mapInfo.width !== MAP_WIDTH || mapInfo.height !== MAP_HEIGHT || mapInfo.tileset !== "jungle") {
              throw new Error("The newly created Jungle map is not the active document; painting was stopped.");
            }

            api.document.edit("Generate natural Jungle terrain", (tx) => {
              for (const diamond of diamonds) {
                // An ISOM diamond is centred at pixel (64*x, 32*y), which
                // corresponds to model tile (2*x, y).
                const modelX = Math.min(MAP_WIDTH - 1, diamond.x * 2);
                const modelY = Math.min(MAP_HEIGHT - 1, diamond.y);
                const cell = model.cells[modelY * MAP_WIDTH + modelX];
                const terrain = terrainByBiome[cell.biome];
                if (terrain && tx.paintIsom(diamond, terrain.id)) {
                  counters.painted += 1;
                } else {
                  counters.skipped += 1;
                }
              }
            });

            const report = await api.terrain.checkIsom();
            const lines = [
              "REAL JUNGLE TERRAIN GENERATED",
              `Seed: ${model.seed}`,
              `ISOM diamonds: ${diamonds.length}`,
              `Painted: ${counters.painted}`,
              `Skipped: ${counters.skipped}`,
              `ISOM mismatches: ${report?.mismatched ?? "not available"}`,
              `ISOM stale: ${report?.stale ?? "not available"}`,
              "",
              "Terrain mapping:",
              ...Object.entries(terrainByBiome).map(([biome, terrain]) =>
                `${biome}: ${terrain?.name ?? "missing"} (id ${terrain?.id ?? "—"})`,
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
              width: MAP_WIDTH,
              height: MAP_HEIGHT,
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
        "Water  •  Lowland  •  Forest  •  Highland  •  Mountain";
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
