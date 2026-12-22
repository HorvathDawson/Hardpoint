# Hardpoint ↔ Onshape

One loop. Hardpoint holds the suspension points; Onshape holds everything else and can move a
point too, as an override that goes back to Hardpoint:

```
Hardpoint (.susp)  --File › Onshape link › Download CSV-->  CSV tab in the Onshape document
        ^                                                          |
        |                                                          v
   paste values  <--Hardpoint export (console)--  Part Studio "00 MASTER": Hardpoint layout feature
                                                   (reads the CSV tab + your overrides; builds planes,
                                                    HP- mate connectors, layout lines)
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
`HP-FU1-L`, `HP-FU1-R`. They are all owned by one small solid, `HP-SKELETON` (a 5 mm ball at the
origin), because an assembly only shows connectors owned by a part: insert HP-SKELETON, fix it, and
mate to its connectors. Arm pivot connectors (u1, u2, l1, l2) have their z axis along the arm's pivot
axis, so a revolute mate swings the arm the right way; the others have z up.

Each arm also gets `AXIS-FU-L`, `AXIS-FL-L`, `AXIS-RU-L`, `AXIS-RL-L` (and `-R`): the point on its pivot
axis square to its ball joint, z along the axis, x towards the ball joint. Put the matching connector
on the CAD arm (on its pivot axis, square to its ball joint) and one revolute there puts the ball joint
on its hardpoint, even when the CAD arm's bushing spacing differs from the hardpoints. Hardpoint export
skips them.

Every name can be changed in File › Onshape link; the link is saved in the
`.susp` (`onshape` member, see docs/FILE-FORMAT.md).

## Set up once

1. In Hardpoint: File › Onshape link…, set the ground z values (and the wheelbase if the CAD's differs),
   Save link, then Download CSV.
2. In Onshape: drag the CSV into the document (or + › Import). It becomes its own tab.
3. Create a Feature Studio tab, paste `HardpointLayout.fs`, and commit it. The five features (layout, export, tires, envelopes, CSV variables) appear in the
   toolbar's custom features.
4. In the 00 MASTER Part Studio, add "Hardpoint layout" as the first feature and pick the CSV tab under
   "Hardpoint CSV".

## Envelopes (05 ENVELOPES Part Studio)

The CSV also carries poses, so Onshape can build keep-outs from the same kinematics:

- `ftire_d`, `ftire_w`, `fw<k>_x … _az`, `fw_n`: wheel centre and spin axis at 25 front poses (droop ..
  bump × lock both ways) and 5 rear. **Hardpoint tires** builds `TIRE-FL` … and `ENV-TIRE-FL` ….
- `<stem>_<k>_x/y/z`, `fp_n`: every point that moves (ball joints, tie rod ends, lower shock eye, spring
  seat) at 45 front poses (9 heave steps × 5 steer) and 9 rear. **Hardpoint envelopes** builds
  `ENV-UA-FL` (upper arm), `ENV-LA-FL`, `ENV-TR-FL` (tie rod), `ENV-SH-FL` (shock), `ENV-SP-FL` (spring)
  as round bars of a radius you set at every pose, joined per corner.

Travel (bump, droop, rack) is set in File › Onshape link.

## CSV variables

Not part of the suspension loop. The **CSV variables** feature reads a CSV tab with the columns
`name,value,unit,description` and sets a `#variable` for each row (units: mm, cm, m, in, ft, deg, rad, or
empty for a plain number) in the Part Studio it is added to. Add it at the top of each Part Studio that needs
those numbers; every copy reads the same tab, so updating the tab updates them all.

## Day to day

- **Moving a point in Hardpoint:** Download CSV again, then right-click the CSV tab in Onshape and choose
  Update to load the new file. Everything built on the HP- connectors follows.
- **Moving a point in Onshape:** edit "Hardpoint layout" and add the point under "Overrides" (left
  side, absolute; the right side mirrors). To send it back, add "Hardpoint export", open the
  FeatureScript console, copy the lines and paste them into File › Onshape link › From Onshape. Once
  Hardpoint's next CSV has the point, delete the override.
- Without a CSV the feature reads `#fu1_x`-style variables instead (a Variable Studio, or the Part
  Studio's variable table), for a car with no Hardpoint file yet.

The FeatureScript has not been run in Onshape yet. Picking a CSV in a feature (`TableData`
parameter) and importing CSV tabs come from Onshape's FeatureScript docs and forum examples.
