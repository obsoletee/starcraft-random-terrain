import type { PluginApi, TerrainModel } from "@scm-js/plugin-api";
import { generateNaturalTerrain } from "./src/core/terrain.js";

const BIOME_COLOURS: Record<string, string> = {
  water: "#285f86",
  lowland: "#b7a36d",
  forest: "#477443",
  highland: "#92976b",
  mountain: "#d0d0c5",
};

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
  getPreviewCanvas: () => HTMLCanvasElement | null,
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
    const model = generateNaturalTerrain(128, 128, Number(seedInput.value));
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
      "TERRAIN MODEL (128 × 128)",
      `Seed: ${seedInput.value}`,
      `Water: ${percentage("water")}`,
      `Lowland: ${percentage("lowland")}`,
      `Forest: ${percentage("forest")}`,
      `Highland: ${percentage("highland")}`,
      `Mountain: ${percentage("mountain")}`,
      `Cells: ${model.cells.length}`,
    ].join("\n");
  };

  refreshPreview();
  seedInput.addEventListener("change", refreshPreview);

  let closeDialog = (): void => undefined;
  const dialog = api.ui.dialog({
    title: "Random Terrain Generator — preview",
    size: "lg",
    mount(body) {
      body.append(
        w.group("Generator preview", w.form([{ label: "Seed", field: seedInput }]), summary),
        w.hint(
          "The preview is a separate read-only view. It does not paint or modify the map.",
        ),
      );
    },
    buttons: [
      { label: "Close" },
      {
        label: "Show terrain preview",
        primary: true,
        run: () => {
          if (api.document.id() === null) {
            void api.ui.alert("Open a map first to show the terrain preview.", {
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
        label: "Create blank Jungle test map",
        run: async () => {
          try {
            const created = await api.document.create({
              width: 128,
              height: 128,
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
              "",
              "No terrain was painted by this plugin.",
            ].filter(Boolean);

            await api.ui.alert(lines.join("\n"), {
              title: "Terrain integration test",
            });
          } catch (error) {
            const detail =
              error instanceof Error ? error.message : String(error);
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
        () => previewCanvas,
        (model) => {
          previewModel = model;
          renderTerrainPreview(previewCanvas, previewModel);
        },
      ),
  });
}
