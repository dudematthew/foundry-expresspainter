# Roadmap

What is planned, in order. Plans change with what turns out to slow GMs down in real sessions.

## 0.3: Everyday editing

- [ ] Fixes from the first real sessions
- [x] Rotate and resize with the Move tool
- [x] Lasso: a *Box / Lasso* switch in the Move tool, for selecting whole items
- [x] Copy, cut and paste (Ctrl+C, X, V), also to another layer or scene, scaled to its grid
- [x] Layer colors, set where you rename a layer
- [x] Eyedropper
- [x] Change the color or texture of something already drawn
- [x] Clean up after the eraser: drop strokes that are completely erased, and eraser strokes with nothing left to erase
- [ ] Flatten layer: turn a layer's strokes into one image, to keep scenes small. With a quiet hint when a layer gets heavy
- [ ] Use less memory: keep only the layer being edited in full, and free parts of a large floor that were erased

Copying works with *clips*: a group of items with their positions, eraser marks and grid size. Stamps build on the same thing, so rotating and resizing come first, then clips.

**Why flattening is a button and not a type of layer.** All layers start out the same, and flattening is something you do when you are done with one:

- Choosing up front means deciding "will I need to move this later?" before drawing, while the players wait. A wrong guess leaves the table stuck in the floor.
- A stroke is about 300 bytes. A flattened layer is an image of hundreds of KB that every player downloads each time it changes. That pays off once, after many strokes, not all the time.
- It makes the scene smaller, but not the picture on screen. The memory item above takes care of that for every layer, with nothing to choose.

A flattened layer can still be painted on, erased, moved as a whole, converted to a tile and given walls around it. Only its single items are gone: they can't be moved, recolored or turned into walls along their lines.

## 0.4: Stamps

- [ ] Save a clip (a table, a tree, a campfire) as a stamp with a name and a thumbnail
- [ ] A stamp panel: pick one, then click to place it on any scene

## 0.5: Foundry 14

- [ ] Check draw order, tiles, walls and saving against version 14
- [ ] Raise the version limit in `src/module.json`

## After 0.5

- [ ] Dungeon brush: corridors and rooms that join up, with walls around the outside only
- [ ] Cut through items: select part of a floor and move or copy only that part
- [ ] Scatter brush: trees, rocks and rubble with random size and rotation
- [ ] Doors: turn a piece of a built wall into a door
- [ ] Duplicate and merge layers
- [ ] Bucket fill
- [ ] Text labels

## 0.7: Drawing tablets

Pen pressure already works for Ink, Pencil and Chalk. Nice to have on top:

- [ ] Erase with the eraser end of the pen
- [ ] A setting for light and firm hands
- [ ] Optional pressure for Paint and the eraser, off by default
- [ ] Pressure changes opacity

## Ideas, not planned yet

- A per-layer switch to flatten automatically, if sessions show the same kind of layer being flattened every time
- Reveal layers: hide a room and uncover it as the party explores
- Players drawing, with the GM's permission
- Paint as lights or regions, such as lava that glows and hurts
- Walls that move with the paint
- Animated water and lava

## Known limits

- **Browsers:** tested in Chrome only. Firefox, Safari and touch screens are unknown, and soft edges may be missing in older versions of Safari.
- **Memory:** a layer painted from edge to edge takes roughly 200 MB, half of it graphics memory, however few strokes it has. Areas without paint take nothing, but an erased part of a large floor still counts until the whole floor is gone. The memory item in 0.3 is meant to reduce this.
- **Scene size:** strokes are saved in the scene, about half a megabyte per 2,000, and Foundry loads every scene when the world starts. *Flatten layer* is meant to solve this.
- **Secrecy:** GM-only layers aren't drawn for players, but their data reaches the players' browsers. Fixing that means storing them somewhere else.
- **Undo** is forgotten when the page is reloaded.
- **Players** see something jump when it is moved, not while it is being dragged.

## Out of scope

Blend modes, filters and other tools for polishing a picture. Express Painter is for drawing a scene while the players are waiting.
