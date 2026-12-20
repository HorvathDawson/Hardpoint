# Hardpoint ↔ Onshape

One loop, with the hardpoints owned by Hardpoint and everything else owned by Onshape:

```
Hardpoint (.susp)  --File › Onshape link › Download CSV-->  Onshape Variable Studio (imported CSV)
        ^                                                          |
        |                                                          v
   paste values  <--Hardpoint export (console)--  Part Studio "00 MASTER": Hardpoint layout feature
                                                   (planes, HP- mate connectors, layout lines)
```

## Frame

Origin on the front axle line at the car centreline. +x is the car's **left**, +y is rearward, +z is
up. z = 0 can be any horizontal datum (the A40 uses the rail underside); the link's ground values say
where the ground is at each axle (`ground_f`, `ground_r`, e.g. −81 and −109), so a raked car works.

## Names

Every hardpoint is three variables, `<stem>_x`, `<stem>_y`, `<stem>_z`, left side only when the link
mirrors (right = −x), else also `<stem>_R_x` …. Default stems are the end letter plus:

| stem | point | stem | point |
|---|---|---|---|
| u1 / u2 | upper arm front / rear pivot | l1 / l2 | lower arm front / rear pivot |
| uo / lo | upper / lower ball joint | st / sb | strut top / bottom |
| ti / to | tie rod inner / outer | su / sl | shock top / bottom |
| pu / pl | spring seat top / bottom | ba / bf | anti-roll bar arm / frame end |

so `fu1` is the front upper arm's front pivot and `rlo` the rear lower ball joint. Mate connectors are
`HP-FU1-L`, `HP-FU1-R`. Every name can be changed in File › Onshape link; the link is saved in the
`.susp` (`onshape` member, see docs/FILE-FORMAT.md).

## Set up once

1. In Hardpoint: File › Onshape link…, set the ground z values (and the wheelbase if the CAD's differs),
   Save link, then Download CSV.
2. In Onshape: import the CSV into the document. In the Variable Studio, add the variables
   "From import" by label (one per row; the second column is mm).
3. New Feature Studio: paste `HardpointLayout.fs`, then add the "Hardpoint layout" feature at the top
   of the 00 MASTER Part Studio.

To update: download a new CSV and update the imported tab; the Variable Studio and layout follow.
To bring CAD changes back: add "Hardpoint export" to the Part Studio, open the FeatureScript console,
copy the lines and paste them into File › Onshape link › From Onshape.

The FeatureScript has not been run in Onshape yet; the Variable Studio "From import" step is from
Onshape's help and needs checking on a real document.
