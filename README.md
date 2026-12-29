<div align="center">

<img src="build/icon.svg" width="120" alt="">

# Tuckflap

**Draw a box flat, watch it fold.**

Free, open source packaging design for macOS and Windows

[Get the app](#get-the-app) · [Three ways to work](#three-ways-to-work) · [Keys](#keys) · [Output](#output) · [License](#license)

<img src="docs/images/folding.webp" width="100%" alt="Tuckflap with a flat mailer box drawing on the left. On the right, the same box folds up in 3D around a plain block until the lid closes.">

</div>

Draw a dieline or start from a box template, see it fold around your product in 3D, and save it as a PDF that people and software can both read. The product is a plain block of any size.

- **Fits your product.** Type its size and the template works out the box, including the thickness of the board.
- **Catches mistakes before you cut.** It warns you when the product does not fit or panels collide.
- **Works with Illustrator.** Save there and the 3D view updates here.
- **Ready to make.** Print a paper template at full size, or export DXF and SVG for a cutter.

## Get the app

There is no download yet, so you build it yourself. It takes a few minutes, mostly waiting.

1. Install [Node.js](https://nodejs.org) 24 (LTS) or newer, and [Git](https://git-scm.com/downloads).
2. Open Terminal (macOS) or Command Prompt (Windows) and run these one at a time:

   ```sh
   git clone https://github.com/Florraaa/tuckflap.git
   cd tuckflap
   npm install
   npm run app
   ```

3. Open the app from the new `release` folder:
   - **macOS**: `release/mac-arm64/Tuckflap.app` (or `release/mac/` on Intel). Drag it to Applications if you like.
   - **Windows**: `release/win-unpacked/Tuckflap.exe`. Keep it in its folder, because it needs the files next to it.

To update later, run `git pull`, `npm install` and `npm run app` in the same folder.

## Three ways to work

**Start from a template.** Enter the block size, board and clearance, and pick a box. Change any number, or the box type, and the box follows, also after saving and reopening. Cutting a hole or moving a line fixes the size; the app says so and offers Undo.

<img src="docs/images/templates.webp" width="100%" alt="The start screen: product size and board on the left, and seven box templates on the right: mailer, base and lid, tray and sleeve, two tuck cartons, tray, and sleeve.">

**Draw it here.** Two ways to begin:

- **Draw from a base panel** puts down the panel your block stands on, already sized for the clearance and the board. Press **Add 4 walls**, then select the top edge of a wall and press **Add panel** for a lid. Other edges offer a glue flap or a tuck flap. The suggested lengths include what each fold uses up, and corners get relief.
- **Blank sheet**: draw the bottom of the box with the rectangle tool, or the circle tool with a number of sides, then press **Add walls**. Type a number while drawing to set an exact length (`120x60` for a rectangle). A line aimed roughly straight is drawn exactly straight. Any straight outside edge can grow a panel the same way.

**Draw it in Illustrator.** Open a PDF, AI, SVG or DXF, or press **Edit in Illustrator**. Each time you save there, the 3D view here updates. The line styles are under Help, and in full in [docs/DIELINE-RULES.md](docs/DIELINE-RULES.md); the quickest start is to open a file from `examples/` and copy its lines.

## Keys

| Key | Tool | Key | Action |
|---|---|---|---|
| V | Select | 1 to 6 | Cut, valley, mountain, perforation, added piece, peeled area |
| S | Stretch points | Arrows | Move 1 mm (Shift 10, Option/Alt 0.1) |
| L, R, C | Line, rectangle, circle | Shift | Keep lines straight |
| M | Measure | Space + drag | Pan |
| A | Add or take away | X | Turn the piece before placing it |
| B | Mark the base panel | Pinch or Cmd/Ctrl + scroll | Zoom |
| G | Mark a glue flap | Cmd/Ctrl + Return/Enter | Fold or unfold |

Double-click a line to select everything joined to it. Drag one line and the lines joined to it follow; hold Cmd (Mac) or Ctrl (Windows) to pull it off, or Option/Alt to drag a copy. Lengths can be typed in mm, cm or inches.

**To make a box longer by hand:** press S, drag around the points on one side, and type the distance.

## Strips, tape, peeling and tearing

<img src="docs/images/seal-and-tear.webp" width="100%" alt="One mailer in three steps: the lid closing over the product, the box closed with a sticker seal, and the tear strip pulled off the front.">

Press **A** and pick something, then click on the box:

- **Stick on:** reinforcing strip, foam, double-sided tape, sticker, a seal that folds over an edge, clear film, ribbon, magnet, or another packed item such as a cable or manual.
- **Take away:** peeled area, tear strip, window, hole, slot, thumb notch, hang hole, hand hole. Notches and holes trim the edges and folds they touch.

Click a piece to change its material, thickness, side, size or the step at which it happens. Click a panel to name it, reinforce it, cover it with paper, peel it, or mark it to be torn off.

On a template, added pieces follow when you change the block size: large ones stretch with their panel, small ones keep their size. Holes, notches and tear strips change the board itself, so set the size first.

**Materials.** Each part can have its own board. Choose **New material…** to add yours.

**Folds** can be creased, half cut or V-grooved, each with the right inside size.

## Checks

The line at the bottom of the side panel always says whether the box is all right, and Save and Export repeat it when something is wrong. After every change the app reports the space on each side of the block, how many layers stand on that side, the outside size, panels or pieces that collide, thick pieces laid across a fold, folds that run the wrong way for the flutes or grain, folds that do not reach an edge, open outlines, and a board that differs from the one the lines were drawn for. In a box you drew yourself it also says how much wider or deeper to make it when the block does not fit. Point at a panel to see its size between the folds and between its walls. Click a problem to see where it is.

**Strength, rough estimate** names the weakest side, works out what the bottom box of a stack carries, and compares E-, B- and C-flute of the same grade: stacking strength goes with the square root of the thickness, stiffness with its square. It gives no load limit.

## Output

- **PDF**: page 1 is the 1:1 dieline. The next pages show every step, then a cut list with the extra pieces at 1:1. Illustrator keeps only page 1; saving from the app adds the others again.
- **Paper template**: the drawing at full size on A4 or Letter pages, to print at 100% and tape together.
- **Cutting files**: DXF or SVG, one layer per operation, with a note on what to cut and what to score. Stuck-on pieces are laid out separately, never cut into the board.
- **Production** panel: weight, knife travel, and how many blanks fit on your stock sheet.
- **Compare**: View > Hold This Version keeps the current shape as a purple outline while you change it. Compare with File does the same with another file.
- **Picture**: PNG of the 3D view.
- **3D**: GLB, OBJ or STL at the fold position on screen. The block is a separate object in GLB and OBJ, and is left out of STL.

## Limits

- Panels are rigid. The app does not simulate bending, bulging or friction.
- Curved folds stay flat.
- Added walls are plain rectangles, and an added tuck flap lies outside the wall it meets unless the lid is made shorter. Their lengths assume creases, not half cuts or V grooves.
- PDF labels hold Western European letters only; others are saved as `_`.
- Weights use typical densities, and sheet counts use straight rows, not interlocking blanks. Treat both as estimates.
- Strength is a comparison between boards, not a rating, and says nothing about drops.
- A template box with a hole cut in it cannot be resized by its numbers any more.
- If folds form a closed ring, as in a folded web corner, the finished shape is checked but the panels can drift apart partway through the animation.
- Spot colour names are not read, only their colour.

## Working on the code

```sh
npm run dev        # run Electron with Vite hot reload
npm start          # build and run
npm run check      # type-check source, tests and build configs
npm test           # geometry, PDF and template tests
npm run test:app   # drives the real app
npm run dist:mac   # build a macOS DMG into release/
npm run dist:win   # build a Windows installer into release/ (on Windows)
```

- `src/core/` holds the document model in `types.ts`. Follow a drawing through `sheet.ts` for panel geometry, `layers.ts` for materials and `fold.ts` for 3D placement and fit checks.
- `src/ui/store.ts` manages editing and undo. `Sheet2D.tsx` handles drawing, `stage.ts` renders the 3D preview and `files.ts` coordinates opening and saving.
- `electron/` handles native menus, file access and the preload bridge. Restart `npm run dev` after changes here.
- `tests/` contains unit tests and Playwright tests. Run one suite with `npm test -- tests/core.test.ts`. The Electron tests use temporary profiles and write screenshots to `test-results/`.

`src/core` has no UI: `sheet.ts` turns lines into panels, `fold.ts` folds and checks them, `interpret.ts` holds the drawing rules, `pdf-read.ts` and `pdf-write.ts` handle files, `templates.ts` the boxes, `grow.ts` panels added to an edge, `mirror.ts` mirroring and turning, `layers.ts` everything stuck on or peeled off, `extras.ts` the palette, `strength.ts` the board comparison, `tiles.ts` the paper template, `units.ts` typed lengths, `cutfile.ts` DXF and SVG, `production.ts` the cut list. `src/ui` is the interface, with every check in `checks.ts`, and `electron/` the desktop shell.

## License

Copyright (C) 2026 Mingzhou Gu

Tuckflap is free software under the [GNU Affero General Public License](LICENSE), version 3 or any later version. You may use, change and share it, including commercially. If you distribute a modified version, or let people use one over a network, you must offer them its source code under the same license. It comes with no warranty.

The boxes you design with Tuckflap are yours. The license covers the app, not your designs.
