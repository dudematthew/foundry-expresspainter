# Roadmap

What is planned, in order. Plans change with what turns out to slow GMs down in real sessions.

## 0.3: Everyday editing

- [x] Fixes from the first real test: undoing tiles, drawing between Foundry's buttons, Ctrl+A, toolclips
- [x] Select paint instead of strokes: a box or lasso cuts out exactly what is inside. *Whole strokes* is there for those who want them
- [x] Rotate and resize
- [x] Lasso: a *Box / Lasso* switch, also for whole strokes
- [x] Copy, cut and paste (Ctrl+C, X, V), also to another layer or scene, scaled to its grid
- [x] Layer colors, set where you rename a layer
- [x] Eyedropper
- [x] Change the color or texture of something already drawn
- [x] Clean up after the eraser: drop strokes that are completely erased, and eraser strokes with nothing left to erase
- [x] Flatten layer: turn a layer's strokes into one image, to keep scenes small. With a quiet hint when a layer gets heavy
- [x] Free the memory of parts of a large floor that were erased

**Paint comes first.** Everything is stored as strokes, which is what makes undo, sharp edges and small scenes possible. But the GM should never have to think about that. A tool that works on the picture is the default, and working with single strokes is something you ask for.

Copying works with *clips*: a group of items with their positions, eraser marks and grid size. Stamps build on the same thing, so rotating and resizing come first, then clips.

**Why flattening is a button and not a type of layer.** All layers start out the same, and flattening is something you do when you are done with one:

- Choosing up front means deciding "will I need to move this later?" before drawing, while the players wait. A wrong guess leaves the table stuck in the floor.
- A stroke is about 300 bytes. A flattened layer is an image of hundreds of KB that every player downloads each time it changes. That pays off once, after many strokes, not all the time.
- It makes the scene smaller, but not the picture on screen. Memory is dealt with for every layer alike, with nothing to choose.

A flattened layer can still be painted on, erased, moved as a whole, converted to a tile and given walls around it. Only its single items are gone: they can't be picked up as *Whole strokes*, recolored or turned into walls along their lines.

## Stamps (released with 0.3)

- [x] Save a clip (a table, a tree, a campfire) as a stamp with a name and a thumbnail
- [x] A stamp panel: pick one, then click to place it on any scene

## 0.4: Walls

- [x] A *Walls* switch: see the walls, and let every tool work on them along with the paint
- [x] The eraser cuts walls, and a selection takes them along, also as a copy or a stamp
- [x] Choose the kind of wall that shapes get
- [x] A tool for doors and windows, for any wall in the scene
- [x] Say so when walls are left behind, and offer to take them along

**Position, not memory.** Nothing remembers which wall belongs to which paint. Walls are things lying on the map, and a tool affects whatever is under it. A link would have to be kept up to date through every change in Foundry's own Walls controls, and would sooner or later promise something that isn't true. So there is one rule to learn: if you can see the walls, your tools touch them. Everything else about walls is left to Foundry.

## 0.5: Small things

- [x] Bucket fill, which understands gaps in outlines and doorways
- [x] Duplicate and merge layers
- [x] Paint only inside a selection, as with a stencil
- [x] Text labels
- [x] Stamps in every world, kept in a compendium, and as a file for others

**The bucket fills what you see.** It looks at the picture and not at what it was drawn with, across all layers. What it adds is a shape like any other, placed under the lines, so it can be moved, cut and undone like the rest.

## Next

- [ ] Drawing to token: select something you drew and drop an actor from the sidebar on it
- [ ] Scatter brush: trees, rocks and rubble with random size and rotation
- [ ] Use less memory: keep only the layer being edited in full
- [ ] Dungeon brush: corridors and rooms that join up, with walls around the outside only

**A drawn monster is still a monster.** The token comes from the actor, with its name, hit points, vision and everything else. Only its picture and size come from the drawing. The actor itself and its other tokens stay as they are.

- `actor.getTokenDocument({texture, width, height, x, y})` does most of it: it starts from the actor's own token settings and takes over what we pass. No game system has to be treated specially.
- The hook `dropCanvasData` tells us when an actor is dropped on the map. If it lands on a selection, the painter handles it. Anywhere else, Foundry does what it always does.
- The picture is made as for *Convert to a tile*, cut to the selection. The size is rounded to whole squares (or half a square for tiny ones), with an option to keep it exact, because movement and range count in squares. The drawing keeps its proportions inside that.
- Token rings and random pictures in the actor's settings have to be switched off for this token, or they would cover the drawing.
- One undo step has to remove the token and bring the paint back.
- To decide: what to do about walls in the selection. They would stay behind when the token moves. Modules like Token Attacher move walls along with a token, so for a ship or a wagon it may be enough to work well together with those.
- To decide: tokens need a picture file, and Foundry can't delete files. Pictures with the same content should share one file.

## 0.7: Drawing tablets

Pen pressure already works for Ink, Pencil and Chalk. Nice to have on top:

- [ ] Erase with the eraser end of the pen
- [ ] A setting for light and firm hands
- [ ] Optional pressure for Paint and the eraser, off by default
- [ ] Pressure changes opacity

## Last: Foundry 14

Express Painter is made for our own game first, and that runs on version 13. Version 14 comes when we move there, or before promoting the module to others.

- [ ] Decide which floor paint belongs to, now that scenes can have levels
- [ ] Check draw order, tiles, walls and saving against version 14
- [ ] Raise the version limit in `src/module.json`

## Ideas, not planned yet

- A per-layer switch to flatten automatically, if sessions show the same kind of layer being flattened every time
- Reveal layers: hide a room and uncover it as the party explores
- Players drawing, with the GM's permission
- Paint as lights or regions, such as lava that glows and hurts
- Animated water and lava

## Known limits

- **Browsers:** tested in Chrome only. Firefox, Safari and touch screens are unknown, and soft edges may be missing in older versions of Safari.
- **Memory:** a layer painted from edge to edge takes roughly 200 MB, half of it graphics memory, however few strokes it has. Areas without paint take nothing. Keeping only the layer being edited in full could halve this, see *Next*.
- **Scene size:** strokes are saved in the scene, about half a megabyte per 2,000, and Foundry loads every scene when the world starts. *Flatten* solves this for finished layers.
- **Secrecy:** GM-only layers aren't drawn for players, but their data reaches the players' browsers. Fixing that means storing them somewhere else.
- **Undo** is forgotten when the page is reloaded.
- **Players** see something jump when it is moved, not while it is being dragged.

## Out of scope

Blend modes, filters and other tools for polishing a picture. Express Painter is for drawing a scene while the players are waiting.
