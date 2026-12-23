# Changelog

## 0.3.0

- Resize and turn what you have selected with the Move tool, with handles, Shift+wheel or the `[` and `]` keys
- Rooms and other shapes keep their texture and outline at the same scale when they are resized
- Lasso: switch the Move tool between box and lasso in the panel, or by pressing V again
- Copy, cut and paste with Ctrl+C, X and V, also to other layers and scenes. Ctrl+Shift+V pastes in the same place
- Change the color, texture, fill or outline of what you have selected
- Eyedropper: Alt+click with the brush, or press I and click. It takes colors from the map image too
- What you erase completely is really removed, which keeps scenes small and frees memory. Undo still brings it back
- The panel scrolls on small screens instead of being cut off
- Give layers a color, in the same place where you rename them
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
