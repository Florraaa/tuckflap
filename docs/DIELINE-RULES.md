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

1. Draw at 1:1.
2. Draw the **inside** of the box facing you. Most folds are then valley folds.
3. Use strokes. Fills, images and gradients are ignored, so artwork and legends can stay in the file. Pale grey strokes are ignored too, for guides and dimensions.
4. Outlines must close. Ends within 0.1 mm count as joined; **Drawing > Close Small Gaps** joins ends up to 1 mm apart.
5. Folds must run from edge to edge of the board, and must be straight. Curved folds stay flat.
6. Stroke width does not matter.

Close matches work. Blue converted to CMYK is still read as blue. In an all-black drawing the dash pattern alone decides: solid is a cut, dashed a valley, dash-dot a mountain, dotted a perforation.

A layer name takes priority over colour and dash when it is exactly `Cut`, `Valley`, `Mountain`, `Fold`, `Crease` or `Perf`. Layers named `Notes`, `Dimensions`, `Guides`, `Legend`, `Text` or `Artwork` are skipped, and so are hidden layers.

When a style is unclear, such as a solid red or magenta line, the app lists it under **Lines in this file** and asks you what it means. It remembers the answer.

## Labels

Plain text, not outlined. Text the app does not recognise is ignored.

| Text | Where | Meaning |
|---|---|---|
| `120°` | On a fold | Fold angle. 90° when there is no label. 180° folds flat onto itself. |
| `#2` | On a fold | Fold order. Folds with the same number move together. |
| `120° #2` | On a fold | Both |
| `BASE` | In a panel | The panel that stays on the table. Otherwise the largest panel. |
| `GLUE` | In a panel | Marks a glue flap |
| `BOARD 1.5 mm` | Anywhere | Board thickness |
| `BLOCK 100 x 80 x 30 mm` | Anywhere | The product, as width x depth x height |

A fold label belongs to the nearest fold within 6 mm of its centre.

## Boxes with several parts

Draw the parts side by side. They are assembled from left to right. The first part stays put, and each other part says where it goes, in its `BASE` label:

`BASE @0,0,32.5 R180,0,0`

- `@x,y,z` moves the centre of that base panel, in mm, measured from the centre of the first part's base panel.
- `Rx,y,z` turns it, in degrees. `R180,0,0` turns a lid upside down.
- `VIA X` or `VIA Y` slides it in sideways instead of from above.
- On `BLOCK`, `@x,y,z` shifts the product the same way.

It is easier to set these under **Assembly** in the app, which writes the label for you.

## Thickness

Fold lines are the middle of the board. Between two 90° folds that are `C` apart, on board `t` thick:

- inside size = `C - t`
- outside size = `C + t`

Real board gives and springs back, so test a first sample before ordering tooling.
