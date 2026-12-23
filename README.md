# Express Painter

Photoshop-style paint layers for Foundry VTT 13. Made for GMs who improvise: draw a battlefield in seconds, stack layers between tiles and tokens, and turn any layer into a tile or walls.

By [dudematthew](https://github.com/dudematthew).

## Install

In Foundry's setup screen, open **Add-on Modules**, press **Install Module** and paste this as the manifest URL:

```
https://github.com/dudematthew/foundry-expresspainter/releases/latest/download/module.json
```

Then enable **Express Painter** in your world under Manage Modules. It needs Foundry 13.

## Painting

Click the palette in the scene controls on the left. The first stroke makes a layer for you.

| Key | |
| --- | --- |
| V | Move |
| B, E | Brush, eraser |
| L, R, O, P, F | Line, rectangle, ellipse, polygon, freeform area |
| `[` `]` or Shift+wheel | Size, or turn what is selected with the Move tool |
| Shift+click (brush, eraser) | Straight line from the last stroke |
| Alt+click (brush), or I and a click | Eyedropper: take a color or texture from the map |
| Alt, Shift (line, rectangle, ellipse) | Keep proportions or angle, ignore the grid |
| Ctrl+Z, Ctrl+Shift+Z | Undo, redo |
| Right-click or Escape while drawing or dragging | Cancel |

The keys only work while painting, and you can change them in Foundry's Configure Controls. Panning and zooming work as always.

**Moving things.** With the Move tool, drag anything you have painted. It finds the topmost thing under the pointer, on any layer that isn't locked or hidden.

| | |
| --- | --- |
| Shift+click, Shift+drag | Select several things on a layer, one by one or with a box or lasso |
| V again | Switch between box and lasso |
| Alt+drag, Ctrl+D | Copy |
| Ctrl+C, X, V | Copy, cut, and paste at the pointer |
| Ctrl+Shift+V | Paste in the same place, for moving things to another layer |
| Ctrl+drag | Move the whole layer |
| White handles | Resize. Alt keeps the proportions |
| Orange handle | Turn, in steps of 15°. Shift turns freely |
| Arrow keys, with Shift | One square, a tenth of a square |
| Hold Shift while dragging | Ignore the grid and the steps |
| Delete, Ctrl+A, Escape | Remove, select all, let go |

A room that is resized shows more floor instead of bigger slabs, and its outline keeps its width. Things drawn by hand get thicker or thinner lines along with their size.

Pasting also works in another scene. With a different grid there, things are scaled to cover as many squares as before. What you copied is kept until you reload the page.

**Changing colors.** Select something with the Move tool, and the palette shows what it is painted with. Click another color or texture to repaint it, or untick *Fill* or *Outline* to leave that out. The eyedropper works here too.

Marks made with the eraser go along with the thing they are on. Walls don't: they are separate from the paint.

**Layers.** Drag a layer above or below Tiles, Tokens and the rest. The eye hides it for everyone, the people icon makes it GM-only, and a double click lets you change its name and give it a color.

**A room with walls in one drag.** Pick the rectangle, tick *Build walls* and drag.

**A cave.** Paint the floor with a big brush, then press *Build walls around the painted area*.

## Good to know

- Paint is saved in the scene itself, so it is copied and exported with it. 2,000 strokes take about half a megabyte. If a scene gets far beyond that, convert finished layers to tiles.
- GM-only layers are not drawn for players, but the data does reach their browser, as with hidden tokens. Someone who opens the developer tools could find it.
- "Above tokens" sits at the scene's foreground elevation, so a token flying higher than that is drawn over it.
- Tiles made from layers are saved in `worlds/<world>/express-painter`.

What comes next, and what the module can't do yet, is in the [roadmap](ROADMAP.md).

## Development

You need Node 22.12 or newer (20.19+ also works) and Git.

1. `npm install`
2. Copy `.env.example` to `.env` and set `FOUNDRY_DATA_PATH` to your Foundry data folder, for example `V:/FoundryVTT`.
3. `npm run build`
4. The first time only: go back to Foundry's setup screen and into the world again, then enable the module.

| Command | What it does |
| --- | --- |
| `npm run build` | Builds straight into `Data/modules/express-painter` |
| `npm run dev` | The same, again after every change you save. Press F5 in Foundry to load it |
| `npm run check` | Type checks and tests |
| `npm run package` | Makes the release files in `dist` |

### Releasing

1. Describe the changes in `CHANGELOG.md` and commit.
2. `npm version patch` (or `minor`, `major`). This sets the version and makes the tag.
3. `git push --follow-tags`

GitHub then checks, builds and publishes the release, and Foundry offers the update to everyone who has the module. Once the package is listed on foundryvtt.com, add its Package Release Token as a repository secret named `FOUNDRY_RELEASE_TOKEN` and new versions are announced there too.

### How it is built

`src/core` is the paint engine and knows nothing about Foundry. `src/tools` holds one small class per tool. `src/foundry` connects them to the canvas, saving and multiplayer. `src/ui` is the Svelte panel. What was learned about Foundry's internals is in [docs/foundry-13.md](docs/foundry-13.md).

- **A new tool:** a class in `src/tools`, an entry in `src/tools/index.ts`, two texts in `en.json`. The toolbar and shortcut follow.
- **A new terrain:** a seamless image in `public/materials`, a line in `src/core/materials.ts`, a name in `en.json`.
- **A new layer conversion:** a function in `src/foundry/convert.ts`, a method on `Painter`, a button in `LayerStack.svelte`.

## License

[MIT](LICENSE). The libraries bundled into a release keep their own licenses, listed in `THIRD-PARTY-LICENSES.md` inside the zip.
