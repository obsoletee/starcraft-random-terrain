import type { PluginApi } from "@scm-js/plugin-api";
import { generateNaturalTerrain } from "./src/core/terrain.js";

function formatTileset(value: string | undefined): string {
  return value ?? "—";
}

export default function activate(api: PluginApi): void {
  api.menu.add("Tools", {
    label: "Random Terrain Generator…",
    run: () => openGeneratorDialog(api),
  });
}

function openGeneratorDialog(api: PluginApi): void {
  const w = api.ui.widgets;
  const seedInput = w.number({ value: 20261221, min: 0, max: 4294967295 });
  const preview = generateNaturalTerrain(64, 64, Number(seedInput.value));
  const waterPercent = Math.round(
    (preview.cells.filter((cell) => cell.water).length / preview.cells.length) * 100,
  );

  const current = api.document.info();
  const currentInfo = current
    ? [
        `Name: ${current.name}`,
        `Size: ${current.width} × ${current.height}`,
        `Tileset: ${formatTileset(current.tileset)}`,
        `Modified: ${current.modified ? "yes" : "no"}`,
      ]
    : ["No map is currently open."];

  const summary = api.ui.el(
    "pre",
    {
      style: {
        whiteSpace: "pre-wrap",
        fontFamily: "monospace",
        lineHeight: "1.5",
        padding: "10px",
        borderRadius: "6px",
        background: "var(--surface-2, rgba(127,127,127,.12))",
      },
    },
    [
      "CURRENT DOCUMENT",
      ...currentInfo,
      "",
      "MODEL PREVIEW (64 × 64)",
      `Seed: ${seedInput.value}`,
      `Water coverage: ${waterPercent}%`,
      `Cells: ${preview.cells.length}`,
    ].join("\n"),
  );

  const refreshPreview = (): void => {
    const model = generateNaturalTerrain(64, 64, Number(seedInput.value));
    const water = model.cells.filter((cell) => cell.water).length;
    summary.textContent = [
      "CURRENT DOCUMENT",
      ...currentInfo,
      "",
      "MODEL PREVIEW (64 × 64)",
      `Seed: ${seedInput.value}`,
      `Water coverage: ${Math.round((water / model.cells.length) * 100)}%`,
      `Cells: ${model.cells.length}`,
    ].join("\n");
  };

  seedInput.addEventListener("change", refreshPreview);

  api.ui.dialog({
    title: "Random Terrain Generator — diagnostics",
    size: "lg",
    mount(body) {
      body.append(
        w.group("Generator preview", w.form([{ label: "Seed", field: seedInput }]), summary),
        w.hint(
          "This milestone only validates the editor integration and terrain model. It does not paint or modify any map.",
        ),
      );
    },
    buttons: [
      { label: "Close" },
      {
        label: "Create blank Jungle test map",
        primary: true,
        run: async () => {
          try {
            await api.document.create({
              width: 128,
              height: 128,
              tileset: "jungle",
              name: "Terrain Generator Test",
              into: "new",
            });

            const loaded = await api.tileset.load();
            const terrainTypes = loaded ? api.terrain.types() : [];
            const isomReport = loaded ? await api.terrain.checkIsom() : null;

            const lines = [
              "TEST MAP CREATED",
              "Size: 128 × 128",
              "Tileset: Jungle",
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
          }
        },
      },
    ],
  });
}
