# Changelog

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
