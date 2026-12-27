# Foundry 13 notes

Checked against the client source of 13.351, which every install has in `resources/app/client`. When something is unclear, look there first: it is readable, commented and exact. Paths below are relative to that folder.

## Draw order
- Everything on the map is a child of `canvas.primary`, sorted by `elevation`, `sortLayer`, `sort`, `zIndex` (`canvas/groups/primary.mjs`, `_compareObjects`).
- `sortLayer`: scene images 0, tiles 500, drawings 600, tokens 700, weather 1000.
- Any PIXI container can be added if it has `elevation`, `sortLayer` and `sort`. It then gets lighting, vision and fog for free.
- The foreground image and roofs sit at `scene.foregroundElevation`.
- The grid is in `canvas.interface`, above all of this.

## Canvas layers
- Register in `init`: `CONFIG.Canvas.layers.<name> = {layerClass, group: "interface"}`. It becomes `canvas.<name>`.
- `layerOptions.name`, the key above and the scene control's name must all be the same. `activate()` relies on it.
- Override `hookName`, or hooks will be named after a class name that a bundler may change.
- `options` on a layer is taken by Foundry.
- `_draw` and `_tearDown` run on every redraw, and `canvas.primary` is torn down on its own and first, so check `destroyed` before touching anything in it. It destroys your sprites but not their textures: keep a reference and destroy those yourself.

## Scene controls
- In v13 controls and tools are objects keyed by name, not arrays. Use `onChange`, not `onClick`.
- A layer's static `prepareSceneControls()` is called for you. The `getSceneControlButtons` hook is only for adding to other controls.

## Mouse
- `MouseInteractionManager` starts a drag after 10 px, limits it to one update per frame and pings on a long press. For drawing, take the pointer events yourself, in the capture phase on `window`.
- Arrow keys, Ctrl+A, Ctrl+D and Delete already mean something. A keybinding with `PRIORITY` that returns `false` when it has nothing to do lets Foundry have them.
- Wheel events with Ctrl may come from pinching a touchpad. Use Shift for shortcuts.

## Data
- `scene.update({"flags.<id>.a.b": value})` sends only the difference. Delete with `"flags.<id>.a.-=b": null`. Never delete a key and write below it in the same update.
- Updates are merged into what is there. Writing an object that lacks a key leaves the old value of that key in place, so write defaults out (see `PatchQueue.shift`).
- Updating flags does not redraw the canvas. The list of keys that do is in `documents/scene.mjs`, `_onUpdate`.
- `game.socket.on("module.<id>", (data, userId) => …)`: the server adds the sender's id, so it can be trusted. Needs `"socket": true` in the manifest. The sender doesn't get its own message.

## Walls and tiles
- `isUndo: true` in the options of a create, update or delete keeps it out of the layer's own undo history (`Scene#_preCreateDescendantDocuments` and friends). Without it, Ctrl+Z on the Walls layer would undo half of a change.
- Each layer keeps its own `history`, whose steps hold the old data of a wall. Once we have moved that wall, such a step would put it back in the wrong place, so `adaptHistory` in `scene-docs.ts` moves the step along. Steps about walls that were cut are taken out until our change is undone. Foundry says *No more tracked history* when none is left.
- `keepId: true` lets you choose the ids, so that undo can bring back the very same wall.
- Wall coordinates are whole pixels, counted from the corner of the canvas, not of the scene. A wall without length is refused.
- The properties of Foundry's own wall kinds are in `WallsLayer##getWallDataFromActiveTool`, their colors in `Wall#_getWallColor`.

## Interface
- `ApplicationV2` needs only `_renderHTML` and `_replaceHTML`, which is all it takes to mount a Svelte component.
- Escape closes every window with `close({closeKey: true})`.
- Foundry's CSS has `.hidden { display: none !important }`, and `--button-*` variables exist only on buttons.
- Module styles go in the `modules` CSS layer automatically and win over Foundry's without `!important`.

## Sharing between worlds
- The server knows three things to do with files: list them, make a folder and change a folder's options. **Files can't be deleted**, and an upload can only replace pictures, sounds and videos. So nothing that a user can delete should be a file.
- Compendiums are made for sharing, and their entries can be deleted. A module's compendium is in all worlds that use the module.
- An update deletes everything in the module's folder except `storage`, and that only with `"persistentStorage": true` in the manifest. The path of a compendium can be in there (`storage/stamps`), which is how the stamps survive. The database makes the folder itself.
- The compendiums of modules are locked until `pack.configure({locked: false})`, a setting of each world.
- `getDocuments()` always asks the server. The hooks of a document type also fire for entries of a compendium, with `document.pack` set.
- The index of a compendium goes to every player who joins, so don't add large fields to it.
- Foundry reads manifests when it starts. A change to `packs` needs a restart, not just F5.
- Paths from `browse` and `upload` are already URL-encoded. `upload` returns `false` or nothing when it fails, and shows the server's message itself.

## Text
- `FontConfig.getAvailableFonts()` lists the fonts that Foundry has loaded, including those the GM added.
- A canvas silently uses another font until the right one is there. Wait for `document.fonts.load()` before drawing.
- Keys go to a focused `textarea` and not to Foundry's shortcuts (`KeyboardManager#hasFocus`). A click on the canvas takes the focus away after `pointerdown`, so give it to a field on `pointerup`.

## PIXI
- Foundry has PIXI 7.4.3 as a global. Never bundle PIXI.
- `PIXI.Graphics` can't fill self-crossing outlines properly, and every freehand stroke crosses itself. Canvas 2D can, which is why strokes are drawn there and uploaded as textures.

## Tokens

- `Token#animate(to, {duration: 0, name})` moves a token on this client only, without saving. `stopAnimation()` puts it back. Travel uses this while the ground is on its way.
- An update with `isUndo: true` moves a token without checking for walls and without adding to its movement history.
- Leaving the Tokens controls releases all tokens, so other layers can't use Foundry's own selection.
- `Hooks.call("dropCanvasData", canvas, data, event)` runs before Foundry handles a drop. `data.x` and `data.y` are canvas coordinates. Returning false stops Foundry.
- Foundry's own steps are in `TokenLayer#_onDropActorData`: permission, `fromDropData`, importing from a compendium, `getTokenDocument`, `_getDropActorPosition`.
- `width` and `height` are in squares and count for movement and range, so a token gets whole squares. `texture.fit: "contain"` fits the picture into them, and `scaleX`/`scaleY` bring it back to the size it was drawn.
- The dynamic ring is drawn over the picture, so it is off for these tokens.
- Pathfinder 2e sets the size and scale from the creature unless `flags.pf2e.linkToActorSize` and `autoscale` are false.
- A system or module can refuse a document in `preCreateToken`. Then `createEmbeddedDocuments` returns without it and without an error.
