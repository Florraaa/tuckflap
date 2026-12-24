# Dieline rules

How to draw a box in Illustrator (or anything that writes PDF or SVG) so that Packaging Composer can fold it. Files saved by the app already follow these rules.

The drawing is the only source. Nothing is hidden in the file: whatever the app reads, you can see on page 1.

## Lines

| Meaning | Colour | Dash | What it does |
|---|---|---|---|
| Cut | Black | Solid | Outline, slots, windows |
| Valley fold | Blue `#0000FF` | Dashed, 3 / 1.5 mm | Panel folds up, towards you |
| Mountain fold | Red `#FF0000` | Dash-dot, 4 / 1.2 / 0.6 / 1.2 mm | Panel folds down, away from you |
| Perforation | Green `#00A651` | Dotted, 0.5 / 1 mm | Panels stay flat and joined |
| Added piece | Orange `#FF8000` | Long dash, 6 / 1.5 mm | Closed outline of something stuck on the board |
| Peeled area | Magenta `#E000A0` | Short dash, 1.5 / 1.5 mm | Closed outline of a layer stripped off the board |

1. Draw at 1:1.
2. Draw the **inside** of the box facing you. Most folds are then valley folds.
3. Use strokes. Fills, images and gradients are ignored, so artwork and legends can stay in the file. Pale grey strokes are ignored too, for guides and dimensions.
4. Outlines must close. Ends within 0.1 mm count as joined; **Drawing > Close Small Gaps** joins ends up to 1 mm apart.
5. Folds must run from edge to edge of the board, and must be straight. Curved folds stay flat.
6. Stroke width does not matter.

Close matches work. Blue converted to CMYK is still read as blue. In an all-black drawing the dash pattern alone decides: solid is a cut, dashed a valley, dash-dot a mountain, dotted a perforation.

A layer name takes priority over colour and dash when it is exactly `Cut`, `Valley`, `Mountain`, `Fold`, `Crease`, `Perf`, `Add` or `Peel`. Layers named `Notes`, `Dimensions`, `Guides`, `Legend`, `Text` or `Artwork` are skipped, and so are hidden layers.

When a style is unclear, such as a solid red or magenta line, the app lists it under **Lines in this file** and asks you what it means. It remembers the answer for unclear styles, marks it as **Same answer as last time** in the next file, and lets you forget it.

## Labels

Plain text, not outlined. Labels must match exactly, with `ADD`, `PEEL`, `TEAR`, `NAME`, `TEMPLATE`, `DRAWN FOR` and `WEIGHT` in capitals; any other text is ignored, so your own notes are safe.

| Text | Where | Meaning |
|---|---|---|
| `120°` | On a fold | Fold angle. 90° when there is no label. 180° folds flat onto itself. |
| `#2` | On a fold | Fold order. Folds with the same number move together. |
| `120° #2` | On a fold | Both |
| `HALFCUT` or `VGROOVE` | On a fold, after the angle and order | How the fold is made, see Thickness |
| `BASE` | In a panel | The panel that stays on the table. Otherwise the largest panel. |
| `GLUE` | In a panel | Marks a glue flap |
| `TEAR` or `TEAR #9` | In a panel | Torn off by hand to open the box. Happens last when it has no number. |
| `NAME Lid` | In a panel | What to call the panel in checks, steps and 3D files |
| `ADD 2 mm Greyboard INSIDE #3` | In an orange outline | What is stuck on |
| `PEEL 0.8 mm OUTSIDE` | In a magenta outline | How much is peeled off, and from which face |
| `BOARD 1.5 mm E-flute` | Outside the drawing | Board for the whole sheet. `GRAIN 90°` at the end sets the flute or grain direction, 0° being left to right. |
| `BOARD 3 mm B-flute` | In a panel | Board for that part only |
| `BLOCK 100 x 80 x 30 mm` | Anywhere | The product, as width x depth x height |
| `TEMPLATE Mailer, clearance 1 mm` | Anywhere | The app's template this box still follows, with `insert` and `padding` when used. Its size can then be changed by numbers again. Ignored once a line of the board has been changed. |
| `DRAWN FOR 1.5 mm` | Anywhere | The board the slots and folds were drawn for, when `BOARD` now says another thickness |
| `WEIGHT 600 g, STACK 10` | Anywhere | Weight of the product, and how many boxes stand on each other |

A fold label belongs to the nearest fold within 6 mm of its centre.

## Added and peeled pieces

Draw the outline where the piece sits on the flat sheet, and put the label on the piece.

- Every word after `ADD` is optional. Without a thickness and material it is the same board as the part, on the inside, stuck on before folding.
- `#3` sticks it on (or peels it) at that step. Pieces drawn first go on first, and later ones stack on top.
- An outline without a label inside another one is a hole in it.
- **Thin pieces may cross folds** and will wrap around them. Anything over 0.6 mm is reported, because it would not bend.
- **A piece may hang over an edge.** To wrap it round, draw a fold line on the piece along that edge. That is how a seal works.
- Material names can be anything. Known ones, such as `Foam`, `Sticker`, `Clear film` or `Magnet`, bring their usual thickness, colour and weight.

## Boxes with several parts

Draw the parts side by side. They are assembled from left to right. The first part stays put, and each other part says where it goes, in its `BASE` label:

`BASE @0,0,32.5 R180,0,0`

- `@x,y,z` moves the centre of that base panel, in mm, measured from the centre of the first part's base panel.
- `Rx,y,z` turns it, in degrees. `R180,0,0` turns a lid upside down.
- `#7` sets the step at which the part is placed. Without it, parts go in after the last fold.
- `VIA X` or `VIA Y` slides it in sideways instead of from above.
- On `BLOCK`, `@x,y,z` shifts the product the same way.

It is easier to set these under **Assembly** in the app, which writes the label for you.

## Thickness

Fold lines are the middle of the board. Between two 90° folds that are `C` apart, on board `t` thick:

- inside size = `C - t`
- outside size = `C + t`

That is for a normal crease. The other two methods turn on the skin that is left:

| Method | Inside | Outside | Use |
|---|---|---|---|
| Crease | `C - t` | `C + t` | Most boxes |
| `HALFCUT` | `C` | `C + 2t` | Quick samples: cut half way from the outside, fold away from the cut |
| `VGROOVE` | `C - 2t` | `C` | Rigid greyboard boxes with sharp corners |

Real board gives and springs back, so test a first sample before ordering tooling.

## DXF

Units are read from the file. A DXF or SVG that states none is opened at a guess, and the app asks for the unit under **Lines in this file**. The app writes these layers and reads them back:

| Layer | Cut it? |
|---|---|
| `CUT`, `PERF` | Yes |
| `CREASE_VALLEY`, `CREASE_MOUNTAIN` | Crease |
| `HALFCUT_...`, `VGROOVE_...` | Part-way |
| `PEEL` | Half way, then strip by hand |
| `PLACEMENT`, `PLACEMENT_VALLEY`, `PLACEMENT_MOUNTAIN` | **No.** They show where pieces are stuck on, and where a piece such as a seal folds over an edge. |
| `EXTRA_...` | The pieces themselves, laid out below the board, one layer per material |
| `NOTES` | No |
