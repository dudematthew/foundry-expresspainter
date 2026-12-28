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
| V | Select and move |
| G | Doors and windows |
| T | Stamp |
| Shift+W | See the walls and work on them, or not |
| B, E | Brush, eraser |
| L, R, O, P, F | Line, rectangle, ellipse, polygon, freeform area |
| U | Dungeon: corridors and rooms. U again switches between them |
| K | Fill, the paint bucket |
| X | Text |
| H | Travel: move the ground under the tokens |
| Q | Paint only inside the selection, or everywhere again |
| `[` `]` or Shift+wheel | Size, or turn what is selected or the stamp |
| Shift+click (brush, eraser) | Straight line from the last stroke |
| Alt+click (brush), or I and a click | Eyedropper: take a color or texture from the map |
| Alt, Shift (line, rectangle, ellipse) | Keep proportions or angle, ignore the grid |
| Ctrl+Z, Ctrl+Shift+Z | Undo, redo. Ctrl+Z also brings back a selection you gave up by mistake |
| Right-click or Escape while drawing or dragging | Cancel |

The keys only work while painting, and you can change them in Foundry's Configure Controls. Panning and zooming work as always.

Hover a tool to see a short video of it with its controls. Foundry's own *Show Toolclips* setting turns these off.

**Moving things.** Press V and drag a box around any part of the picture. It is cut out exactly there, straight through floors and lines, and you can drag it somewhere else. While it stays selected it is loose, so you can put it on something and pick it up again. If the selected layer has no paint there, the topmost layer that does is used.

| | |
| --- | --- |
| V again | Switch between box and lasso |
| Drag inside the selection | Move it. Near the grid it clicks into place |
| Alt+drag, Ctrl+D | Copy |
| Ctrl+C, X, V | Copy, cut, and paste at the pointer |
| Ctrl+Shift+V | Paste in the same place, for moving things to another layer |
| Ctrl+drag | Move the whole layer |
| White handles | Resize. Alt keeps the proportions |
| Orange handle | Turn, in steps of 15°. Shift turns freely |
| Arrow keys, with Shift | One square, a tenth of a square |
| Hold Shift while dragging | Ignore the grid and the steps |
| Delete, Escape | Erase, let go |
| Ctrl+A | Select all. Works with every painting tool |

A floor that is resized shows more floor instead of bigger slabs, and its outline keeps its width. Things drawn by hand get thicker or thinner lines along with their size.

Pasting also works in another scene. With a different grid there, things are scaled to cover as many squares as before. What you copied is kept until you reload the page.

**Dungeons.** Press U and drag. A corridor follows your pointer from square to square, and a room goes from one corner to the other. Wherever they touch, they become one floor, with the outline and the walls around the outside only. Alt+drag fills squares in again, for a pillar or a dead end.

Floors join if they have the same fill and outline. That includes rooms from the rectangle tool, and rooms you have moved. Those that look different stay apart, with a line and a wall in between. A door you had already put into a wall stays when you lead a corridor to it.

**Chases and journeys.** When everything moves fast, let the vehicles stay and move the ground instead. Press H and drag: all layers go along, except locked ones. So draw a vehicle on a layer of its own and lock that. Players see the ground glide while you drag, and you can stop wherever something happens.

| | |
| --- | --- |
| Drag | Move the ground by whole squares. Hold Shift to ignore the grid |
| Arrow keys | One square |
| Shift+wheel, `[` `]` | Turn it around the pointer, in steps of 15° |
| Click a token | It stands on the ground and goes along, until you click it again |
| Repeat button of a layer | It starts over at the edges of the map, so it never ends |

Trees and wrecks pass by once, and stay saved beyond the edge in case you turn back. For the land itself, use a layer that repeats. The bucket (K) on an empty map gives you ground without an outline, which would show where it starts over. A road or river goes on smoothly if it leaves the map where it came in. While *Travel* is in hand, every layer has the button. With *Walls* on, walls go along with the paint they stand on, but they never repeat.

**Filling.** Press K and click: the inside of an outline, a floor between two lines, or the open map. The fill goes under the lines around it. Outlines you draw by hand don't have to close, and if the fill would run out through a doorway, it stops there. What counts is what you see, so lines on other layers stop it too, and so do walls while *Walls* is on. Clicking a floor with another texture replaces it.

**Sliders.** While you move one, or choose a color, a texture or a brush, the middle of the screen shows the result: the brush at its real size, a stroke for opacity and softness, a shaky line for smoothing, a few scattered stamps. It is only a preview and goes away by itself.

**Scattering.** Choose *Scatter* in the Stamp tool, or press T again, and drag to spread stamps like paint. Click several stamps to mix them, and set how often each one comes up. Six kinds of nature are built in, from trees to rubble. Each is drawn a little differently every time and can have any color or texture.

| Setting | What it does |
| --- | --- |
| Width | How wide the brush is (Shift+wheel). At 0 they land in single file, for a fence or a row of torches |
| Density | How close together. Large stamps get more room than small ones |
| Size, Vary size | How large they are, and how different from each other |
| Angle, Vary angle | How far they are turned, and how much of that is up to chance |
| Follow the line | Each one turns the way you draw, for tracks and hedges |

A click puts down the one you see under the pointer. Going over the same spot fills the gaps and then stops, and Shift+click goes in a straight line from the last one. A stroke is one thing on the layer: undo takes it back as a whole, and you can erase, move or cut it like paint. With *Walls* on, stamps bring their walls. The bucket paints the ground under them.

**Painting inside an area.** Select something and press Q, or the brush button in the panel. From then on, brushes, the eraser, shapes and the bucket only have an effect inside the dashed line. Q or Escape ends that, and V turns the area into a normal selection again.

**Text.** Press X, click the map and type. Enter finishes, Shift+Enter starts a new line and Escape cancels. Click a text to change it, or delete all of it to remove it. Text is on a layer like everything else, so you can move, turn, resize and erase it.

**Whole strokes.** Tick *Whole strokes* (Shift+V) to work with strokes and shapes as you drew them. Click one to select it, on any layer that isn't locked or hidden, and Shift+click or Shift+drag to select several. The palette then shows what they are painted with: click another color or texture to repaint them, or untick *Fill* or *Outline* to leave that out.

Marks made with the eraser go along with the thing they are on.

**Stamps.** Select a table, a tree or a campfire and press the stamp button. From then on it is in the Stamp tool (T), in every scene: pick it and click wherever you want one. Escape puts it away.

Stamps are in every world on your Foundry server that uses this module. They are kept in a compendium, *Express Painter Stamps*, which you can also open with the book button in the Stamp tool. Sort them into folders there, and the folders show up as headings in the panel, where a click folds them up. With more than a dozen stamps there is a search field, which finds names and folders.

Updating the module doesn't touch them, but uninstalling it deletes them, as Foundry will warn you. *Export all* saves them as a file, as a backup or to give to other GMs, and *Import* reads it. Importing the same file twice does no harm.

**Flattening.** When a layer is done, *Flatten* turns all its strokes into one picture. That keeps the scene small, and you can still paint on it and cut it up. Only the single strokes are gone, until you undo it.

**Drawing a token.** Draw a monster, select it, then drag an actor from the sidebar or a compendium and drop it on the drawing. The drawing becomes a token of that actor: same look, same place, and as many squares large as you drew it. Name, bars, vision and disposition come from the actor, which itself stays as it is. Hold Alt while dropping for a hidden token. Undo brings the drawing back.

**Layers.** Drag a layer above or below Tiles, Tokens and the rest. The eye hides it for everyone, the people icon makes it GM-only, and a double click lets you change its name and give it a color. Below the list you can duplicate a layer, or merge it with the paint layer right below.

**Walls.** One switch in the panel decides whether you work on walls. The rule is simple: if you can see the walls, your tools touch them.

| | Walls off | Walls on |
| --- | --- | --- |
| Shapes | Paint only | Get walls, of the kind you choose next to the switch |
| Eraser | Erases paint | Also cuts the walls it passes over |
| Moving, copying, deleting, stamps | Paint only | Also the walls inside the selection, cut at its edge |

They are ordinary Foundry walls, and nothing links them to the paint. So this works just as well on walls you drew by hand, and in the Walls controls you can change anything about them. The brush never builds walls, or every bit of grass would block the view. Walls don't belong to a layer either: if walls are left behind when you move paint or delete a layer, the panel tells you and offers to deal with them. Players never see the lines.

**Doors and windows.** Press G and click a wall. The opening is one square wide, or as wide as you drag. Between two walls, as in a corridor or where it leaves a room, the door closes the gap. Clicking a door or window again changes it to what is chosen in the panel, and *Wall* closes it. For locks, sounds and the like, double-click the door in the Walls controls.

**Undo.** As everywhere in Foundry, Ctrl+Z belongs to the tool you are in. While painting it undoes what you painted, along with the walls that went with it. What you did in the Walls controls is undone there, also after the room was moved. Only a wall that painting has cut or deleted can't be undone there until you undo the cut.

**A room with walls in one drag.** Switch on *Walls*, pick the rectangle and drag.

**A cave.** Paint the floor with a big brush, then press *Build walls around the painted area*.

## Good to know

- Paint is saved in the scene itself, so it is copied and exported with it. 2,000 strokes take about half a megabyte. If a scene gets far beyond that, flatten finished layers.
- GM-only layers are not drawn for players, but the data does reach their browser, as with hidden tokens. Someone who opens the developer tools could find it.
- "Above tokens" sits at the scene's foreground elevation, so a token flying higher than that is drawn over it.
- A merged layer keeps its strokes. If one of the two is see-through, or was erased with a soft edge, it becomes a picture instead, because only then it looks the same.
- Fonts are the ones Foundry offers. Add your own in its settings under *Additional Fonts*.
- Flattened layers, and the pictures of tiles and tokens made from paint, are saved in `worlds/<world>/express-painter`. Stamps are in `modules/express-painter/storage`.
- On a server where modules can't save anything of their own, stamps stay in the world, as they did before version 0.5.

What comes next, and what the module can't do yet, is in the [roadmap](ROADMAP.md).

## Development

You need Node 22.12 or newer (20.19+ also works) and Git.

1. `npm install`
2. Copy `.env.example` to `.env` and set `FOUNDRY_DATA_PATH` to your Foundry data folder, for example `V:/FoundryVTT`.
3. `npm run build`
4. The first time, and whenever `src/module.json` changes: quit Foundry and start it again, then enable the module in your world.

| Command | What it does |
| --- | --- |
| `npm run build` | Builds straight into `Data/modules/express-painter` |
| `npm run dev` | The same, again after every change you save. Press F5 in Foundry to load it |
| `npm run check` | Type checks and tests |
| `npm run package` | Makes the release files in `dist` |

Development builds record how fast every stroke was and what went wrong. If something lags or breaks, press *Copy dev log* at the bottom of the panel and paste it into an issue. Releases contain none of this.

### Releasing

1. Describe the changes in `CHANGELOG.md` and commit.
2. `npm version patch` (or `minor`, `major`). This sets the version and makes the tag.
3. `git push --follow-tags`

GitHub then checks, builds and publishes the release, and Foundry offers the update to everyone who has the module. Once the package is listed on foundryvtt.com, add its Package Release Token as a repository secret named `FOUNDRY_RELEASE_TOKEN` and new versions are announced there too.

### How it is built

`src/core` is the paint engine and knows nothing about Foundry. `src/tools` holds one small class per tool. `src/foundry` connects them to the canvas, saving and multiplayer. `src/ui` is the Svelte panel. What was learned about Foundry's internals is in [docs/foundry-13.md](docs/foundry-13.md).

- **A new tool:** a class in `src/tools`, an entry in `src/tools/index.ts`, two texts in `en.json`, and its controls in `src/foundry/toolclips.ts` with a short video in `public/toolclips`. The toolbar and shortcut follow.
- **A new terrain:** a seamless image in `public/materials`, a line in `src/core/materials.ts`, a name in `en.json`.
- **A new layer conversion:** a function in `src/foundry/convert.ts`, a method on `Painter`, a button in `LayerStack.svelte`.

## License

[MIT](LICENSE). The libraries bundled into a release keep their own licenses, listed in `THIRD-PARTY-LICENSES.md` inside the zip.
