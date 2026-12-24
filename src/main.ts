import { LAYER_NAME, MODULE_ID } from "./foundry/constants";
import { listenLive } from "./foundry/live";
import { PaintLayer } from "./foundry/paint-layer";
import { registerKeybindings, registerSettings, restoreOptions } from "./foundry/settings";
import { PACK } from "./foundry/stamp-library";
import { stamps } from "./foundry/stamps";
import { PaintStore } from "./foundry/store";

Hooks.once("init", () => {
  registerSettings();
  registerKeybindings();
  // Foundry creates the layer, draws it with every scene and asks it for its scene controls.
  Object.assign(CONFIG.Canvas.layers, { [LAYER_NAME]: { layerClass: PaintLayer, group: "interface" } });
});

Hooks.once("setup", restoreOptions);

Hooks.once("ready", () => {
  listenLive((message) => PaintLayer.current?.painter.receive(message));
  stamps.open();
});

// Entries and folders of the stamp compendium can also be changed in Foundry's own windows, and by other GMs.
for (const event of ["createJournalEntry", "updateJournalEntry", "deleteJournalEntry", "createFolder", "updateFolder", "deleteFolder"] as const) {
  Hooks.on(event, (document: { pack: string | null }) => {
    if (document.pack === PACK && game.user.isGM) stamps.changed();
  });
}

Hooks.on("updateScene", (scene, changed, _options, userId) => {
  PaintStore.onUpdateScene(scene, changed, userId);
  if (scene === canvas.scene && "foregroundElevation" in changed) PaintLayer.current?.painter.refresh();
});

Hooks.on("deleteTile", (tile, options, userId) => {
  if (userId === game.userId && (options as { isUndo?: boolean }).isUndo) PaintStore.onUndoTile(tile.parent, tile.id!);
});

for (const event of ["createWall", "updateWall", "deleteWall"] as const) {
  Hooks.on(event, (wall: WallDocument.Implementation) => PaintStore.onWalls(wall.parent));
}

// Fires for every client-side pan and zoom.
Hooks.on("canvasPan", () => PaintLayer.current?.painter.onPan());

console.debug(`${MODULE_ID} | loaded`);
