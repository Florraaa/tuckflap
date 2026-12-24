# Packaging Composer

Draw a cardboard box flat, watch it fold in 3D, and save it as a PDF that people and software can both read. The product inside is a plain block of any size.

## Run it

Built app: `release/mac-arm64/Packaging Composer.app`. Drag it to Applications if you like.

From source:

```sh
npm install
npm start          # build and run
npm run app        # rebuild the Mac app into release/
npm test           # geometry, PDF and template tests
npm run test:app   # drives the real app
```

## Three ways to work

**Start from a template.** Enter the block size, board and clearance, and pick a box. Change any number and the box follows, until you edit a line by hand.

**Draw it here.** Choose Blank sheet, draw a closed outline in Cut, then add folds. Type a number while drawing to set an exact length (`120x60` for a rectangle).

**Draw it in Illustrator.** Open a PDF, AI or SVG, or press **Edit in Illustrator**. Each time you save there, the 3D view here updates. The line styles are in [docs/DIELINE-RULES.md](docs/DIELINE-RULES.md); the quickest start is to open a file from `examples/` and copy its lines.

## Keys

| Key | Tool | Key | Action |
|---|---|---|---|
| V | Select | 1 to 4 | Cut, valley, mountain, perforation |
| S | Stretch points | Arrows | Move 1 mm (Shift 10, Option 0.1) |
| L, R, C | Line, rectangle, circle | Shift | Keep lines straight |
| M | Measure | Space + drag | Pan |
| B | Mark the base panel | Pinch or Cmd + scroll | Zoom |
| G | Mark a glue flap | Cmd + Return | Fold or unfold |

Double-click a line to select everything joined to it.

**To make a box longer by hand:** press S, drag around the points on one side, and type the distance.

## Checks

After every change the app reports the space on each side of the block, the outside size, panels that collide, folds that do not reach an edge, and open outlines. Click a problem to see where it is.

## Output

- **PDF**: page 1 is the 1:1 dieline, page 2 shows the folding sequence. Illustrator keeps only page 1; saving from the app adds page 2 again.
- **3D**: GLB, OBJ or STL at the fold position on screen. The block is a separate object in GLB and OBJ, and is left out of STL.

## Limits

- Panels are rigid. The app does not simulate bending, bulging or friction.
- Curved folds stay flat.
- If folds form a closed ring, as in a folded web corner, the finished shape is checked but the panels can drift apart partway through the animation.
- Spot colour names are not read, only their colour.

## Code

`src/core` has no UI: `sheet.ts` turns lines into panels, `fold.ts` folds and checks them, `interpret.ts` holds the drawing rules, `pdf-read.ts` and `pdf-write.ts` handle files, `templates.ts` the boxes. `src/ui` is the interface and `electron/` the Mac shell.
