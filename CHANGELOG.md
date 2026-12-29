# Changelog

## 0.6.0

- New tool *Travel* (H): drag the ground along under the tokens, for chases, ships and trains. Everything on layers that aren't locked moves, players see it glide, and walls go along with *Walls* on. Shift+wheel turns the ground around the pointer
- Layers can repeat: what leaves the map on one side comes back on the other, for a road or a sea that never ends
- A layer says when something on it is off the map, and can remove it
- New tool *Dungeon* (U): draw corridors and rooms square by square. They join up into one floor, and with *Walls* on, only the outside gets walls. Alt+drag fills in again
- Doors and windows can close an opening between two walls, such as where a corridor leaves a room
- Moving a slider or choosing a color, texture, brush, font or stamp shows the result in the middle of the screen, above everything else: a dab for the size, a stroke for opacity and softness, a shaky line for smoothing
- Large brushes with a soft edge no longer lag
- Scatter stamps like paint: press T again and drag. Mix as many of your stamps as you like, and set the width, density, size and rotation, how much those vary and whether they follow the line
- Built-in stamps: trees, pines, bushes, grass, rocks and rubble, each a little different every time and in any color or texture
- Turn a drawing into a token: select it and drop an actor on it, from the sidebar or a compendium. The token looks like the drawing, is as many squares large and stands in the same place, and everything else comes from the actor. Undo brings the drawing back
- If a tile can't be made because the game system or another module refuses it, the layer comes back by itself

## 0.5.0

- New tool *Fill* (K): click inside an outline, on a floor or on the open map. It goes under the lines, closes the small gaps in hand-drawn outlines and stops at doorways. Lines on other layers count too, and walls while *Walls* is on
- New tool *Text* (X): click the map and type, with any font Foundry offers. Click a text to change it
- Paint only inside a selection: select something and press Q. Works with brushes, the eraser, shapes and the bucket
- Duplicate a layer, or merge it with the one below
- Stamps are now in every world of your server. They are kept in a compendium that comes with the module and survives its updates, and its folders show up in the Stamp tool. Stamps you already have are copied there
- Export stamps as a file, as a backup or for other GMs, along with the pictures they use
- Find stamps by name or folder once there are more than a dozen
- Ctrl+Z brings back a selection that you gave up by mistake
- What you changed in the Walls controls can still be undone there after the room was moved, turned or resized, and undoing the move keeps later changes to its walls
- Rooms that nearly touch share the wall between them
- Doors and windows drawn with Shift start and end exactly where you say
- Fixed: a stamp in your hand could be missing a texture that loaded late
- Fixed: a soft eraser mark on something that was turned could be cut off

## 0.4.0

- **Walls** switch (Shift+W), which replaces *Build walls*. While it is on you see the scene's walls, and your tools work on them along with the paint: shapes get walls, the eraser cuts them, and what you select takes its walls along when it is moved, turned, resized, copied or deleted. While it is off, walls are left alone
- Choose what kind of walls shapes get: basic, terrain, invisible, ethereal or window
- New tool *Doors and windows* (G): click a wall for an opening one square wide, or drag for another width. Works on any wall in the scene, and draws the door or window where the wall runs over your paint
- Stamps keep their walls and doors, so a whole house can be a stamp
- If walls stay behind when you move or delete paint, the panel says so and offers to take them along
- Escape puts a stamp away, and so does clicking it again in the panel
- Click a layer and press Delete to remove it. Only until you touch the map again, so Delete never takes a layer by surprise
- Building walls twice in the same place no longer makes doubles, and rooms side by side share the wall between them

## 0.3.0

- The Move tool is now *Select and move*: drag a box or a lasso around any part of the picture and move, copy, turn, resize or erase just that, straight through whatever it was drawn with
- *Whole strokes* (Shift+V) selects strokes and shapes as you drew them, as the Move tool did, and lets you change their color, texture, fill or outline
- Resizing and turning, with handles, Shift+wheel or the `[` and `]` keys. Floors keep their texture and outline at the same scale
- Copy, cut and paste with Ctrl+C, X and V, also to other layers and scenes. Ctrl+Shift+V pastes in the same place
- Stamps: save part of a picture and place it with a click, on any scene of the world
- Flatten a layer: all its strokes become one picture, which keeps the scene small
- Hovering a tool shows a short video and its controls, like Foundry's own tools. The same Foundry setting turns it off
- Ctrl+A selects everything on the layer, whichever painting tool is active
- Strokes no longer start in the gaps between Foundry's buttons
- Undoing a converted tile takes one step instead of two, also from the Tiles controls
- Eyedropper: Alt+click with the brush, or press I and click. It takes colors from the map image too
- Give layers a color, in the same place where you rename them
- What you erase completely is really removed, which keeps scenes small and frees memory. Undo still brings it back
- The panel scrolls on small screens instead of being cut off
- Moving a large number of things with eraser marks on them is about twice as fast

## 0.2.0

- New Move tool (V): drag anything you have painted, on whichever layer it is
- Shift+click or Shift+drag a box to select several things. Alt+drag or Ctrl+D copies them, Delete removes them, arrow keys nudge them
- Ctrl+drag moves a whole layer
- Fixed: switching to another scene in the middle of a stroke could cause an error
- Fixed: textures of a scene's paint were not released right away when leaving it

## 0.1.0

First version.

- Paint layers above or below tiles, drawings, tokens and the foreground. Each can be hidden, locked, faded or made GM-only
- Pencil, ink, paint and chalk brushes with smoothing and pen pressure, and an eraser
- Line, rectangle, ellipse, polygon and freeform shapes, optionally with walls
- Nine terrain textures, and your own images
- Layers convert to a tile, to walls along the lines, or to walls around the painted area
- Undo and redo for everything drawn and converted
- Players see strokes while they are being drawn
