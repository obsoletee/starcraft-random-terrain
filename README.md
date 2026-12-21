# StarCraft Random Terrain

Procedural natural-terrain generation for StarCraft: Brood War maps.

The project is built around an editor-independent terrain model and a thin scmJS Desktop plugin adapter. The first milestone validates the plugin lifecycle and map-creation API before any existing map is modified.

## Current milestone: 0.1 foundation

- Add a **Tools → Random Terrain Generator…** command in scmJS Desktop.
- Show current-document diagnostics and terrain-model statistics.
- Create a separate blank Jungle 128×128 test map in a new tab.
- Load the tileset and inspect available terrain types and ISOM diagnostics.
- Implement deterministic seeded noise and an editor-independent natural terrain model.
- Run type checking, unit tests, and a production build in CI.

**This milestone does not paint terrain or modify the currently open map.**

## Requirements

- Node.js 22 or newer
- npm
- scmJS Desktop
- StarCraft: Brood War game data configured in scmJS (for tileset graphics)

## Development

```bash
npm install
npm run typecheck
npm test
npm run build
```

For local plugin development, use the scmJS plugin development workflow:

```bash
npx @scm-js/cli plugin dev
```

## Safety

The diagnostic plugin creates its test map with `into: "new"`. It does not write to the active document. Terrain painting will be introduced only after the coordinate mapping and terrain APIs have been verified against real maps.

## Architecture

- `src/core`: deterministic random, noise, and terrain model.
- `plugin.ts`: scmJS menu command and diagnostic dialog.
- `tests`: deterministic model tests.
