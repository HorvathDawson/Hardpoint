# Hardpoint document format (`.susp`, schema 2)

Hardpoint's own file format. It is what the app saves. Suspension Analyzer `.sa` files still open,
and the app can still write them (File › Export › Suspension Analyzer .sa).

| | |
|---|---|
| Extension | `.susp` |
| Media type | `application/vnd.suspension-analyzer+json` (`application/json` in pickers) |
| Encoding | UTF-8 JSON (RFC 8259). No BOM is written; a BOM is accepted on read. |
| Identity | top-level `"format": "suspension-analyzer"` plus an integer `"schema"` (currently `1`) |
| Code | `packages/core/src/format/` (`toNative`, `fromNative`, `detectFormat`, `migrate`, `validateNative`, `toSa`, `readDocument`; design links in `link.ts`) |
| Tests | `packages/core/src/format/format.test.ts`, `link.test.ts`; notes and optimizer setup in `session/docText.test.ts` |

## 1. Example (abridged)

This is the `Lefthander 2002.sa` example after import. `…` marks omitted members; the real file
has every named field.

```json
{
  "format": "suspension-analyzer",
  "schema": 2,
  "generator": "Hardpoint web",
  "units": {"length": "in", "angle": "deg", "force": "lb", "mass": "lb", "springRate": "lb/in"},
  "vehicle": {
    "cgHeight": 16,
    "frontBrakingPct": 75,
    "wheelbase": 108,
    "chassis": null,
    "customer": null,
    "frontDriveTractionPct": 0,
    "analyzedEnds": 2,
    "cornerWeights": {"LF": 700, "RF": 700, "LR": 925, "RR": 475}
  },
  "front": {
    "type": {"code": 0, "name": "Double A Arm (wishbone)"},
    "specs": {"steering": 0, "springs": 1, "rollBar": 1, "rollBarRate": 200, "…": "…", "unsprungWeight": null},
    "setup": {
      "springRate": {"L": 345, "R": 350},
      "track": {"L": 32.5, "R": 32.5},
      "camber": {"L": 2.8, "R": -1.7},
      "…": "…"
    },
    "hardpoints": {
      "upperBallJoint": {"L": [22.85, 19.25, 0.375], "R": [22.812, 18.625, 1.343]},
      "lowerBallJoint": {"L": [25.712, 6.625, 0], "R": [25.5, 7.25, 0]},
      "…": "…"
    }
  },
  "rear": {
    "type": {"code": 4, "name": "3 Link, top link Right side Live Axle"},
    "…": "…",
    "hardpoints": {
      "upperLinkFrameMount": {"L": [null, null, null], "R": [0, 20.75, 18]},
      "panHardBarFrameRtSide": {"L": [15, 10, 5], "R": [20, 12, 6]},
      "…": "…"
    }
  },
  "comments": "2002 Lefthander Perimeter Chassis with 3 Link Rear running ReMax Series.  Many measurements are approximate.",
  "notes": "Corner weights re-scaled 3/2024",
  "workspace": {"activeEnd": "front", "datum": {"preset": "file", "…": "…"}, "motion": {"dive": 0, "roll": 0, "steer": 0, "squat": 0, "rearRoll": 0, "linkRoll": true}, "symmetric": false},
  "source": {"format": "sa", "firstLine": "SA-PTI*1.2"},
  "legacy": {
    "header": {"0": "Roll Center Ht: 10.87", "1": "Roll Center Right: .25", "89": "Text1", "…": "…"},
    "grid": {
      "rear": {"74": {"title": "Pinion Angle", "cells": [null, null, null, "5", null, null]}, "…": "…"}
    },
    "typedText": {
      "/rear/type/code": " 4",
      "/front/hardpoints/upperBallJoint/L/2": ".375",
      "/front/setup/toeIn": ".00"
    },
    "paths": {"file": "C:\\VB98\\projects6\\SuspAnzr\\3D-Data\\four link\\ReMAX1.dat", "…": "…"},
    "sa": {"reset": {"51": "", "52": "", "81": "2", "83": "2"}, "rearTypeRaw": "3"}
  }
}
```

The bundled examples come to 4.7–13.5 KB as `.susp`, against 2.5–4.8 KB as `.sa`. Parsing is a
single `JSON.parse` followed by a linear pass.

## 2. Why this format ("optimal")

Each criterion and how the format meets it:

| Criterion | How |
|---|---|
| Correctness | Values are JSON numbers in the file's own units. The units are declared and validated. Hardpoints are named, so a row-number mix-up cannot happen. Errors give the path of the bad field. |
| Losslessness | Every header string and grid cell is either a named field or kept verbatim in `legacy`. The exact typed text is kept too (`legacy.typedText`), along with everything the `.sa` loader discarded (`legacy.sa`). `.sa → .susp → .sa` is byte-identical on all 14 bundled examples. `.sa → .susp → SuspensionFile` deep-equals the parsed `.sa` and gives identical `analyze()` output. |
| Human-readable | Fields have plain camelCase names. One hardpoint per line, with units at the top. Machine detail is grouped under `legacy` at the end. |
| Diffable | Key order is deterministic and the file is pretty-printed. Flat values of 100 characters or less stay on one line. A hardpoint edit is a one-line diff. Writing the same model always gives the same bytes. |
| Forward / backward compatible | The integer schema has a migration chain. Additive changes need no bump. Unknown fields are kept and reported, never dropped. A reader refuses a newer schema rather than misreading it. |
| Size / parse speed | Plain JSON, roughly 2–3× the `.sa` size and still a few KB. No dependency and no decompression. |

**Rejected alternatives**

- **Binary** (custom, CBOR, MessagePack, protobuf): not readable and not diffable. Hand-repair needs tools. The documents are a few KB, so there is nothing to gain.
- **Zip container** (a JSON document plus attachments, like `.docx` or `.3mf`): it breaks text diffs and adds a dependency. There is nothing binary to attach. If attachments (photos, CAD) are needed later, a container could wrap this same JSON as its main part.
- **TOML / YAML / JSON5**:
  - YAML's implicit typing turns `no`, `1e3` and `.5` into surprises, and its parsers are large.
  - TOML handles arrays of 3-D points and deep nesting poorly.
  - JSON5 / JSONC (comments) is not readable with the platform's `JSON.parse`.
  - Each of them needs a runtime dependency. Plain JSON is native in every browser and in Node.
- **SQLite**: a binary file that does not diff and needs a WASM engine of about 1 MB. It is built for many records with queries, not for one small document.

## 3. Specification

### 3.1 Syntax and writing rules

- The file is one JSON object, with LF line endings and a final newline. Indentation is 2 spaces.
- A *flat* value stays on one line when its compact form is 100 characters or less. Flat values are:
  - an array of primitives, or
  - an object whose members are primitives or arrays of primitives.
- Everything else is written with one member per line.
- Members are written in the order this document lists them. Unknown members carried over from the
  loaded document come after the known ones.
- Numbers are written in JavaScript's shortest round-trip form (full double precision). Non-finite
  numbers are not allowed.
- `null` means empty: a blank cell.
- Readers must not depend on formatting or member order.

### 3.2 Top level

| Member | Type | Req. | Meaning |
|---|---|---|---|
| `format` | `"suspension-analyzer"` | yes | format identity |
| `schema` | integer | yes | schema version (§5) |
| `generator` | string | no | writer name (informative) |
| `savedWith` | `{corrections}` | no | retired (§7): accepted on load, dropped on save. |
| `units` | object | yes | §3.3 |
| `vehicle` | object | yes | §3.4 |
| `front`, `rear` | object | yes | §3.5. Both ends are always present, as in the `.sa`. `vehicle.analyzedEnds` says which ones are analysed. |
| `comments` | string | no | vehicle comments (the `.sa`'s first text block), lines joined with `\n`. Edited in Edit › Document notes…; written to `.sa` too. |
| `notes` | string | no | per-document notes, lines joined with `\n`. App-only; not written to `.sa`. Edited in Edit › Document notes…; omitted when empty. |
| `savedResults` | object | no | the `.sa` main-screen results as last saved (header 0–3), verbatim text: `rollCenterHeight` ("Roll Center Ht: 5.78"), `rollCenterLateral` ("Roll Center Right: .40"), `caster.R` / `caster.L`. The app recomputes every result; these are kept for the record and for `.sa` export. Schema 2. |
| `calculatorMemory` | string \| null | no | the `.sa` calculators' input memory (header 13), verbatim `" ~ "`-joined text. Schema 2. |
| `workspace` | object | no | app state saved with the document (§3.6) |
| `onshape` | object | no | link to an Onshape master layout (§3.9) |
| `source` | object | no | where the document came from (§3.7) |
| `legacy` | object | no | everything without a named field (§3.8) |

A missing optional named field reads as `null` / empty, so a hand-written minimal document is
valid. Writers emit every named field.

### 3.3 `units`

Values are stored exactly as the `.sa` stores them: there is no conversion on import, so the
document is lossless. Schemas 1 and 2 allow exactly two unit sets:

| System | length | angle | force | mass | springRate |
|---|---|---|---|---|---|
| imperial | `in` | `deg` | `lb` (lbf) | `lb` | `lb/in` |
| metric (`.sa` metric files) | `cm` | `deg` | `kg` (kgf) | `kg` | `kg/cm` |

Any other combination is an error. A metric document is a `.sa` with `" Metric"` on line 1, and the
app opens it metric. Converting units is an edit (the app's unit conversion): it rewrites the
values and then this block. Display units are an app setting and are not stored here.

### 3.4 `vehicle`

The vehicle section of the header is item `30 + n`, file line `32 + n`.

| Field | Header index (line) | Kind | Caption |
|---|---|---|---|
| `cgHeight` | 30 (32) | number, length | CG height |
| `frontBrakingPct` | 31 (33) | number, % | Front brake share, % |
| `wheelbase` | 32 (34) | number, length | Wheelbase |
| `chassis` | 38 (40) | text | Chassis number |
| `customer` | 39 (41) | text | Customer |
| `frontDriveTractionPct` | 52 (54) | number, % | Front drive share, % |
| `analyzedEnds` | 57 (59) | code: 0 front only, 1 rear only, 2 both | Ends analysed |
| `cornerWeights.LF/RF/LR/RR` | 58–61 (60–63) | number, mass | Left front … right rear weight |
| `picturePath` | 12 (14) | text | the `.sa` picture path (schema 2) |

### 3.5 `front` / `rear`

**`type`**: `{"code": <number>, "name": <string>}`.

- `code` is the `.sa` suspension type code (v2.4 numbering), at header 46 for the
  front and 76 for the rear.
- `name` is the type's display name. It is informative: a mismatch is a warning, and the code
  wins.

**`specs`**: per-end specs at header `base + n`, where `base` is 30 for the front and 60 for the
rear. The value is a number or `null`. Code fields hold the `.sa` choice index.

| id | n | caption | id | n | caption |
|---|---|---|---|---|---|
| `steering` | 3 | Steering | `rideHeightRightFromCenterline` | 14 | Right ride-height point, from centerline |
| `springs` | 4 | Springs | `rideHeightRightFromWheelCenter` | 15 | Right ride-height point, from wheel center (toward the car middle) |
| `rollBar` | 5 | Roll bar | `frontOrRear` | 17 | Front or rear |
| `rollBarRate` | 6 | Roll bar rate (springRate) | `lateralLocator` | 18 | Lateral locator |
| `bumpSpring` | 7 | Bump spring fitted | `driveshaftUJoints` | 19 | Driveshaft U-joints |
| `travelSensor` | 10 | Travel sensor | `springsAttachTo` | 20 | Springs act on |
| `steerSensor` | 11 | Steering sensor | `inboardBrakes` | 21 | Inboard brakes |
| `rideHeightLeftFromCenterline` | 12 | Left ride-height point, from centerline | `unsprungWeight` | 23 | Unsprung weight (mass) |
| `rideHeightLeftFromWheelCenter` | 13 | Left ride-height point, from wheel center (toward the car middle) | | | |

**`setup`**: scalar inputs. Each is `{"L": n, "R": n}`: the first grid column of each side, in aArm-layout
grid rows. The rows' other columns are computed outputs and go to `legacy.grid`.

| id | row | quantity | id | row | quantity |
|---|---|---|---|---|---|
| `springRate` | 33 | springRate | `treadWidth` | 38 | length |
| `track` | 36 | length (half track: centerline to tire center) | `camber` | 39 | deg |
| `tireCircumference` | 37 | length | `toeIn` | 42 | deg |

**`hardpoints`**: `{"<id>": {"L": [x, y, z], "R": [x, y, z]}}`.

- Each coordinate is a number or `null`. A hardpoint with all six cells empty is omitted.
- **Frame:** the `.sa` per-corner frame, as stored in the file:
  - x is outboard from the car centerline, mirrored so that it is + outboard on both sides;
  - y is height above the ground;
  - z is fore-aft from that end's axle line: + rearward at the front, + forward at the rear.
- `R` is side 1 (first grid columns); `L` is side 2.
- **Ids:** each row layout (chosen from this end's type and lateral locator, `rowLayoutKey`) has a
  fixed id per grid row in `fields.ts` `HARDPOINT_IDS`. The ids are frozen: renaming a row's label
  never changes its id, so older documents keep opening. Example: the Panhard frame end is
  `panHardBarFrameRtSide`.
- **McPherson strut** (code 1): row 1 is `strutTop` and row 3 is `strutBottom`, not the A-arm ids
  of the shared layout.
- **No id, kept in `legacy.grid`:**
  - unused rows (blank label);
  - a second row with the same title (C3 row 15, "Steering Sensor");
  - every row of a combination with no row layout: a front solid axle with Watts or
    Jacobs ladder, or bird cage with Jacobs ladder.
- The id set therefore depends on `type.code` and `specs.lateralLocator`. An id that is not valid
  for them is an error, and the message lists the valid ids.

| Table (types) | ids by grid row |
|---|---|
| `aArm`: double A-arm front/rear (code 0) | 1 upperBallJoint, 3 upperFramePivotFront, 4 upperFramePivotRear, 5 lowerBallJoint, 7 lowerFramePivotFront, 8 lowerFramePivotRear, 9 tieRodOnRack, 10 tieRodOnSpindle, 11 steeringSwivelAxisUpper, 12 steeringSwivelAxisLower, 13 centerLinkPivots, 14 steeringSensorRackFrame, *common* |
| `aArm`, strut (code 1) | as `aArm`, with 1 strutTop and 3 strutBottom |
| `fiveLink`: 5 link (2) | 1 upperBallJointFront, 2 upperBallJointRear, 3 upperFramePivotFront, 4 upperFramePivotRear, 5 lowerBallJointFront, 6 lowerBallJointRear, 7 lowerFramePivotFront, 8 lowerFramePivotRear, 9–14 as `aArm`, *common* |
| `fourLink`: 4-link / 3-link / ladder bar / truck arm / torque arm / torque tube / De Dion with Panhard (3–8, 12, 13, 17) | 3 upperLinkFrameMount, 4 upperLinkAxleMount, 7 lowerLinkFrameMount, 8 lowerLinkAxleMount, 9 panHardBarFrameRtSide, 10 wattsLinkOnCenterLink, *common* |
| `watts` / `jacobs`: the same with Watts (locator 2, 3) / Jacobs ladder (4, 5) | 3, 4, 7, 8 as `fourLink`; 9 wattsLinkMountsOnFrame / jLadderLinkMountsOnFrame, 10 wattsLinkPivotBarOnAxle / jLadderLinkPivotBarOnAxle, 11 wattsLinkPivotBarPivot / jLadderPivotBarPivot, *common* |
| `fourLinkBirdCage` / `wattsBirdCage`: bird cage (14) | as `fourLink` / `watts` + 5 torqueBeamMountOnFrame |
| `c3`: Corvette IRS (9) | 1 outerUJoint, 3 trailingArmFrontMount, 4 innerUJoint, 5 camberStrutOnControlArm, 8 camberStrutOnFrame, 11 steeringSwivelAxisUpper, 12 steeringSwivelAxisLower, 13 centerLinkPivots, 14 steeringSensor, *common* |
| `semiTrailing`: semi-trailing (15) | as `c3` with 3 outerAttachmentOfFrame, 4 innerAttachmentOfFrame |
| `irs`: IRS with lower H arm (10) | 1 upperArmPivotOnSpindle, 3 upperArmPivotOnFrame, 4 upperFramePivotRear, 5 lowerHArmOnSpindleFront, 7 lowerHArmOnFrameFront, 8 lowerHArmOnFrameRear, 9 tieRodOnRack, 10 lowerHArmOnSpindleRear, 11–14 as `aArm`, *common* |
| `leaf` / `leafWatts`: leaf springs (11, 16) | 1, 3, 4, 5 as `irs`; Panhard: 7, 8 as `irs`, 9 panHardBarFrameRtSide, 10 wattsLinkOnCenterLink. Watts: 9–11 as `watts`. Then 16 springMountOnAxle, 17 frontSpringMount, 18 rearSpringMount, 19–28 *common* |
| *common* (rows 17–28) | 17 upperSpringPad, 18 lowerSpringPad, 19 upperShockMount, 20 lowerShockMount, 21 upperSensorMount, 22 lowerSensorMount, 23 bellcrankAxisFront, 24 bellcrankAxisRear, 25 springMountOnBellcrank, 26 pushrodMountOnBellcrank, 27 rollBarOnArms, 28 rollBarOnFrame |

`fields.ts` `hardpointRows(end, code, locator)` is the normative table. A test checks that it is
non-empty and unique for every type and locator that has a row layout.

#### 3.5.1 `rear.bracketHoles` (schema 2)

The rear link bracket holes (Edit › Brackets tables; `rear/bracketHoles.ts` uses them):
`{"<link>": {"R"|"L": {"selected": n, "holes": [[z, y], ...]}}}`. Links, by grid row: `upperLinkFrame` (3),
`upperLinkAxle` (4), `lowerLinkFrame` (7), `lowerLinkAxle` (8). `selected` is the 0-based hole in use; each hole
is [fore-aft z, height y] in file units, up to 15. Numbers keep their typed text in `legacy.typedText` (§4).

In the `.sa` each record is one header string (index 250 − 2k + 1 + e for link k = 1..4, e = 1 for R, 0 for L;
lines 245–252): `(holes − 1) ~ selected ~ 15 z slots ~ 15 y slots ~ 2 spare ~ ` (`format/records.ts`).
A record that this canonical form does not rebuild byte for byte (for example a stale slot past the hole count)
is not named and stays verbatim in `legacy.header`; giving the same record in both places is an error.

### 3.6 `workspace` (optional app state)

| Member | Meaning |
|---|---|
| `activeEnd` | `"front"` / `"rear"` |
| `datum` | the measurement datum (core `Datum`: preset, params, origin, axis modes, order, unit). Applied on open; its display unit follows the app's unit settings. |
| `motion` | `{dive, roll, steer, squat, rearRoll, linkRoll}` in file units. Clamped to the slider ranges on open. |
| `symmetric` | symmetric editing on or off |
| `optimizer` | `{smart?, classic?}`: the Optimizer panel's setups (§3.6.1). Each is written only when it differs from the defaults. |

Workspace problems are **warnings**: the bad member is ignored. App state never makes a document
unreadable.

#### 3.6.1 `workspace.optimizer`

The format validator only checks that `optimizer` is an object. The optimizer reads it on open
(`readOptimizerSetups` in `panels/optimizerSetup.ts`), member by member: a bad member falls back
to its default, and an unknown hard point or target is dropped, each with a warning
(`/workspace/optimizer/smart/variables/1/point: unknown hard point "x" (dropped); …`). A
document without `optimizer` opens with the default setup.

`smart` (the CMA-ES / Pareto panel), the core `SmartSetup`:

| Member | Meaning |
|---|---|
| `variables` | free hard points: `[{id, point, side, axes: {x, y, z: {free, min, max}}}]`. `point` is an optimizer hard-point id (`lfpr`, `lfpf`, `trRack`, `ufpr`, `ufpf`, `lbj`, `trSpindle`, `ubj`, `upperSpring`, `lowerSpring`, `strutTop`, `strutBottom`). `side` is `"both"`, `"L"` or `"R"`. `min` / `max` are offsets in file units. A point the file's front type lacks is kept and reported by the panel. |
| `objectives` | targets: `[{id, metric, side, target, weight, enabled}]`. `metric` is one of `METRICS` (`camberGain`, `bumpSteer`, `rcHeightMigration`, …). |
| `sweep` | `{dive: [file units], roll: [deg]}` positions the targets are evaluated over |
| `budget` | `"quick"`, `"normal"` or `"thorough"` |
| `seed` | whole number (search seed) |
| `prefer` | `"auto"` (WebGPU when available) or `"cpu"` |
| `nextId` | next id number for new rows. On read it is raised above every saved id. |

`classic` (the one-parameter-at-a-time optimizer), the core `ClassicSettings`: the combo indices
`group`, `increment`, `dive`, `roll`, `objective` (range-checked against the dialog's lists) and
the distances `maxRight`, `maxLeft`, `maxUp`, `maxDown`, `maxBack`, `maxForward`,
`targetVertical`, `targetHorizontal` (file units).

The setups are app state, like the datum: changing them does not mark the document unsaved, but
the next Save writes them. Autosave keeps them, and so do share links.

### 3.7 `source`

`{"format": "sa", "firstLine": "SA-PTI*2.4"}` is present when the document was imported from a
`.sa`. `firstLine` is the source line 1 (`SA-PTI*1.2`, `SA-PTI*2.4` or `SA-PTI*2.4B`, optionally
with `" Metric"`). It selects the layout used to rebuild the source file. A document created in
the app has no `source`.

### 3.8 `legacy`: unmapped data, kept verbatim

| Member | Content |
|---|---|
| `header` | `{"<index>": "<raw string>"}`: non-empty header strings without a named field (index = file line − 2). Since schema 2 the `.sa` records are named (`savedResults`, `vehicle.picturePath`, `calculatorMemory`, `rear.bracketHoles`); a bracket record stays here only when it cannot be named losslessly (§3.5.1). Naming an index that has a named field is an error. |
| `grid` | `{"front"\|"rear": {"<row>": {"title"?, "cells": [6 × string\|null]}}}`: non-empty grid cells without a named field. `cells` are in grid order (R x, y, z, L x, y, z); `null` means stored elsewhere or empty. `title` is informative and ignored on read. Mostly computed output rows (e.g. Pinion Angle and Driveshaft Length on 4-link rears) and rows that are unused for the type. |
| `typedText` | exact text of named numeric values (§4) |
| `textBlocks` | `{head?, engine?}`: the `.sa`'s second and third text blocks (raw, CRLF line ends). `comments?` holds the raw first block, only when `comments` cannot express it. |
| `paths` | `{file?, head?, engine?}`: the three path lines of the `.sa` |
| `sa` | what rewriting the source `.sa` byte for byte needs besides the model (§6.2) |

### 3.9 `onshape` (optional)

Link to an Onshape master layout (`packages/core/src/onshape/link.ts`, `onshape/README.md`):

```json
"onshape": {"units": "mm", "wheelbase": null, "ground": {"front": -81, "rear": -109}, "mirror": true,
            "names": {"front": {"upperFramePivotFront": "fu1", "upperBallJoint": "fuo"}, "rear": {}}}
```

| member | meaning |
|---|---|
| `units` | `mm`, `cm` or `in`: unit of the Onshape variables |
| `wheelbase` | in `units`; `null` = `vehicle.wheelbase` converted |
| `ground` | Onshape z of the ground under the front and rear axle lines (`units`) |
| `mirror` | variables hold the left side only; the right side is its mirror image |
| `names` | per end, hardpoint id → variable stem (`<stem>_x`, `_y`, `_z`; `<stem>_R_x` … when not mirrored) |

Onshape frame: origin on the front axle line at the centreline, +x left, +y rearward, +z up. A
malformed member is a warning and is ignored. It is not written to `.sa`.

## 4. Typed text (".375", "108.", ".")

A `.sa` stores every cell as the string the user typed. The bundled files contain `.375`,
`108.`, `64.0`, `.00`, `" 4"` (number with a leading sign space), and `"."` for blank numeric cells. The document stores
the **number** (0.375, 108, 64, 0, 4, `null`) as the value.

**Does display-as-typed matter?** No. Nothing in the app shows the raw text:

- the grid, inspector, reports and exports format numbers in the chosen datum and units;
- the analysis reads numbers (`Number` of the text, which give the same value for `.375` and
  `0.375`).

The text matters only for writing the `.sa` back byte for byte, and for the two rare cases where
the text is not a clean number (`"."`, or a non-numeric string in a numeric cell).

**Is it kept?** Yes, but outside the values. `legacy.typedText` maps a JSON pointer to the exact
text, only where the text differs from the number's canonical form (`String(n)`; `""` for
`null`). The rules:

- **Guarded.** An entry applies only while it still parses to the stored value. If the number is
  edited, by hand or by the app, the stale entry is ignored and the number wins, with a warning.
  Old text can therefore never override a new value.
- **Container entries.** An entry may name an enclosing object or array, such as a hardpoint or a
  setup pair. It applies to every value below it that it parses to; the deepest matching entry
  wins. The writer uses this when several values of one hardpoint share a text and every value
  that text would match was typed that way. Example: `"/front/hardpoints/steeringSwivelAxisUpper": "."`
  stands for six blank cells typed `.`.
- **New edits.** Values edited in the app are written as the app's canonical text (`cellText`: up
  to 6 decimals). These are canonical numbers, so they create no entries.

## 5. Versioning and migration

- `schema` is an integer. A reader of schema *N*:
  - reads documents with `schema` ≤ *N*, running `migrate`: `MIGRATIONS[k]` turns schema *k* into
    *k*+1, applied in order, never mutating its input;
  - refuses documents with `schema` > *N*, with the error "written by a newer version of the app".
- **Additive changes do not bump the schema.** These are new optional members, or new optional
  objects. Readers report unknown members as warnings and the app **writes them back unchanged**
  on save, at every level the schema defines. The exception is `hardpoints`, whose keys are
  validated ids.
- **Breaking changes bump the schema and add a migration.** They include:
  - renaming, removing or retyping a field;
  - new required data;
  - **moving data between `legacy` and named fields**, for example naming a `legacy.header` slot.
    An older reader would otherwise see the value in neither place, or in both.
- `MIGRATIONS[1]` (schema 1 → 2) moves the `.sa` records out of `legacy.header`: header 0–3 to
  `savedResults`, 12 to `vehicle.picturePath`, 13 to `calculatorMemory` (verbatim text) and 243–250 to
  `rear.bracketHoles` (structured, typed text into `legacy.typedText`; a record that would not rebuild
  byte for byte stays in legacy). Tested on the bundled bracket-hole example: the migrated schema-1
  document equals the schema-2 one and still exports the source `.sa` byte for byte. The chain is
  also tested with a synthetic schema 0, injected through `migrate(doc, {migrations})`.

## 6. The Suspension Analyzer `.sa` format

### 6.1 Opening

- `detectFormat` decides the format from content first: a `{` (after an optional BOM or whitespace)
  means `.susp`; `SA-PTI*` or `RCP-PTI*` means `.sa`. Only then does it look at the extension.
- `.sa` is decoded as latin1 bytes (1:1), `.susp` as UTF-8.
- `.sa` is parsed by `saFile.ts`. The 1.2 and 2.4 layouts are converted to the in-memory 2.4B
  layout on load.

### 6.2 Exact round trip

`toNative` captures, from the file's own lines, everything the loader of its layout discarded or
normalised (`legacy.sa`):

- `reset`: header slots the 1.2/2.4 loader overwrites (51, 52, 81 → "0"; 53, 83, 12 → ""), with
  their source text. In those versions these slots held other data.
- `rearTypeRaw`: the raw v1.2 rear type, which the loader renumbers (code > 1 → code + 1).
- `dropped`: the two trailing grid rows per end that v1.2 reads and discards.
- `compactTextBlocks`: the text blocks lack the blank line that the 2.4C saver writes before
  `-9999` (files from older versions).
- `lines`: header and grid lines the writer does not reproduce, each `{line, expect, text}`. An
  example is a cell the reader trimmed. None of the bundled examples needs one.
- `tail`: replacement lines after the grid, guarded by a hash of what the writer produced at
  capture. None of the bundled examples needs one.

`toSa(file, {layout: 'source'})` writes the source layout: it inverts the loader (rear rows 72–76
back to 43–47, v1.2 row skipping and renumbering) and then applies the guarded restore data. A line
patch or tail applies only while the writer still produces the text it was captured against, so an
edited value is never replaced by old text. For an unedited document the output is byte-identical
to the source on all 14 bundled examples. Content the older layout cannot hold is reported as a
warning:

- 2.4B-only header fields;
- grid rows beyond 51 or 53;
- rear type 2 in a v1.2 file.

`toSa(file, {layout: '2.4B'})` always writes the 2.4B layout. This is what
File › Export › **Suspension Analyzer .sa** writes. It equals `serializeSuspensionFile`.

Not in `.sa`: `workspace`, `notes`, unknown fields. Characters outside latin1 become `?`, with a
warning.

### 6.3 What the app does

- **Open** accepts `.susp` and `.sa`, and so do Open recent, Compare and autosave. Autosave now
  stores the document as `.susp` text (snapshot v2); v1 snapshots holding `.sa` text are still
  restored. There is no drag-and-drop in the app.
- **Save** always writes `.susp`. The save name is the document name with a `.susp` extension, so
  a document opened from `X.sa` is **never written to `X.sa`**:
  - its first Save opens the save dialog suggesting `X.susp` (a download where the browser has no
    save dialog), and the notice says the `.sa` was not changed;
  - from then on the document is `X.susp`, and Save writes it in place.
- Save as… always asks.
- **File › Export › Suspension Analyzer .sa** writes `X.sa` through a save dialog or download. The
  open document keeps its name and handle.
- New-from-template documents are named `Untitled (<template>).susp`.
- The bundled examples stay `.sa`.

## 7. Retired: `savedWith`

Documents written by earlier versions may carry `savedWith: {corrections: ...}`, a record of the maths
corrections in force when they were saved. The app no longer has corrections (its engine and calculators
are the only maths), so the member is accepted silently on load and dropped on the next save.

## 8. Validation

`validateNative(doc)` is hand-written and has no dependency. It returns `{ok, errors, warnings}`.
Each issue is `{path, message}`, where `path` is a JSON Pointer. `fromNative` throws
`NativeFormatError` listing every error. Examples:

```
/front/hardpoints/lowerBallJoint/L/1: expected a number or null, found string "6.625"
/front/hardpoints/upperBallJiont: unknown hardpoint for this front type; valid ids: upperBallJoint, upperFramePivotFront, …
/units: must be the imperial set {…} or the metric set {…}; found {"length":"mm",…}
/schema: this document uses schema 3, written by a newer version of the app; this version reads schema 2 and older
```

| Errors (document refused) | Warnings (document opens) |
|---|---|
| not JSON or not an object, wrong `format`, bad or newer `schema` | unknown member (kept on save) |
| bad `units`; missing `vehicle` / `front` / `rear` / `type` | `type.name` disagrees with `type.code` |
| a named value that is not a number / `null` (string / `null` for text) | stale or dangling `typedText` entry (ignored) |
| unknown hardpoint id, or a side that is not `[x, y, z]` | bad `workspace` member (ignored) |
| malformed `legacy` member, or a `legacy.header` slot that has a named field | |

## 9. Open points

- **Not named yet, so kept in `legacy`:** unknown header slots and the grid's output rows. Naming
  any of these is a schema bump (§5). (Schema 2 named the bracket holes, calculator memory, saved
  results and picture path.)
- **Not byte-exact:** a `.sa` with LF-only line ends (`.sa` files use CRLF) or truncated
  before the end of the grid re-exports with CRLF and padded lines.
- **Links:** a `?file=` server must send CORS headers (`Access-Control-Allow-Origin`) unless it is
  the app's own origin. After a link replaced unsaved work, the status bar offers "Restore previous"
  (the kept copy, also in File › Open recent, §10.3).

## 10. Design links

A design can be opened from a URL, in two ways. Code: `format/link.ts` (encoding, URL parsing,
limits) and `workbench/share.ts` (share link, open plan, messages); the browser adapter only reads
the address bar, fetches, and writes the clipboard.

### 10.1 Self-contained link (`#susp=`)

```
https://<app>/#susp=1.<payload>
```

- **Fragment, not query:** browsers never send the fragment to a server, so the design stays on the
  user's machine. Opening the link needs no server beyond the app itself.
- **`1.`** is the link-encoding version (the integer before the first `.`). A reader refuses other
  versions: "this link was made by a newer version of the app (link format 2; this version reads
  format 1)". The `.susp` `schema` inside is versioned separately (§5), so a format-1 link carrying
  an older schema is migrated as usual.
- **Payload (format 1):** `base64url(deflate-raw(UTF-8(JSON)))`, unpadded base64url (RFC 4648 §5).
  The JSON is `{"name": "<document name without extension>", "doc": <document>}`, compact (no
  whitespace).
- **The document** is the `.susp` the app would save (`nativeDocOf`), with what only informs and is
  rebuilt on read left out (`linkDocument`):
  - `generator`, `front/rear.type.name`, `legacy.grid.*.title`;
  - `null` members of `vehicle` and `*.specs` (absent reads as empty), unless a `legacy.typedText`
    entry refers to them;
  - an empty `comments`.

  Everything that rebuilds the file stays: values, `legacy` (typed text, header slots, grid output
  rows, `.sa` restore data), `source`, `notes`, and the `workspace` (datum, motion, optimizer).
  A link therefore reopens the same car: on all 14 bundled examples the decoded document gives a
  `SuspensionFile` deep-equal to the source's, identical `analyze()` output (static and moved),
  and the source `.sa` bytes on export (`link.test.ts`).
  `linkDocument(doc, {workspace: false})` drops the app state too (about 190 characters less); the
  app does not use it.
- **Compression** uses the platform's `CompressionStream('deflate-raw')` (browsers; Node 18+).
  Core's TypeScript library has no DOM, so the host passes the stream classes in (`StreamApi`,
  `globalThis` in the app and the tests).
- **Reading limits:** at most 1,000,000 payload characters and 4 MB unpacked (a decompression bomb
  stops reading at the limit). Damage gives a plain reason: an impossible length or a character
  outside the alphabet, "damaged or incomplete (… was it cut off when copied?)" when deflate
  fails, "not a document", or the document's own validation errors.
- **Name:** the document opens as `<name>.susp` (`Shared design.susp` when the link has no name),
  with no file handle, so the first Save asks where to save.

Sizes of the share link payload for the bundled examples (characters after `#susp=`; the whole
link adds the app's address, 28 characters on `http://localhost:5191/`):

| Example | `.sa` bytes | `.susp` bytes | link payload | without workspace |
|---|---|---|---|---|
| 1968 Mustang | 2,647 | 6,351 | 2,094 | 1,905 |
| 1999 Ford Mustang | 3,287 | 7,569 | 2,600 | 2,405 |
| 4 Link Rear w Watts Link and Bracket Holes | 4,458 | 13,876 | 3,478 | 3,293 |
| 5 Link Rear | 3,266 | 10,275 | 2,842 | 2,649 |
| Bird Cage Rear w Brackets | 4,458 | 13,941 | 3,508 | 3,316 |
| Lefthander 2002 | 2,723 | 6,671 | 2,228 | 2,033 |
| Lucas Oil Pro2 Truck | 4,802 | 8,128 | 2,405 | 2,224 |
| McPhearson | 2,951 | 6,573 | 2,389 | 2,197 |
| Metric Rear | 2,486 | 5,099 | 1,881 | 1,702 |
| Pass Legal-CRA Super Late Model | 3,194 | 6,799 | 2,616 | 2,416 |
| Shock Sensors Front and Rear (v2.4B resave) | 4,042 | 7,370 | 2,592 | 2,396 |
| Shock Sensors Front and Rear | 3,099 | 7,330 | 2,568 | 2,372 |
| Torque Arm | 2,772 | 6,250 | 2,118 | 1,928 |
| Torque Tube | 2,783 | 6,347 | 2,130 | 1,941 |

All are well under the 8,000-character warning (§10.4), so the link keeps `legacy` and the
workspace. Notes add roughly their own length (they compress like any text).

### 10.2 Remote file (`?file=`)

```
https://<app>/?file=<URL-encoded http(s) address of a .susp or .sa>
```

- Only `http:` and `https:` are fetched; a relative address resolves against the app's page.
- The host fetches the bytes without credentials. The format is detected from the content
  (`detectFormat`), then the name: the last path segment of the address.
- Failures give a notice and leave the open document alone: an HTTP status ("the server answered
  404 Not Found"), a network or CORS failure ("… the server must also allow this app to read the
  file (CORS: Access-Control-Allow-Origin)"), a web page instead of a document (servers that answer
  every path with their index page), or the document's own read errors.

### 10.3 Opening behaviour

- On start-up the app opens a design in the URL as the current document ("Opened X from link" /
  "Opened X.sa from example.com"), after the autosave was restored. A new link pasted into an open
  tab (`hashchange`) opens the same way.
- **Unsaved work is never dropped.** If the open document has unsaved changes, it is first stored
  in File › Open recent as `<name> (unsaved changes).susp` (the `.susp` Save would write, with its
  notes and workspace), and the notice says so. Chosen over a "Restore previous" button because it
  needs no new UI state, survives a reload, and reuses the recent-files store.
- After a successful open the design parameters are removed from the address bar
  (`history.replaceState`, other parameters kept), so a reload restores the autosave with later
  edits instead of reapplying the link. A failed open leaves the address as it was, so a reload
  retries (useful after a network error).

### 10.4 File › Copy share link

Copies `https://<app>/#susp=1.<payload>` for the open document (current file, notes and workspace)
and reports its length: "Share link for X copied (2,701 characters). Anyone opening it gets this
design; nothing is uploaded." Above 8,000 characters the notice warns that some chat apps and mail
clients cut long links and suggests Save + `?file=`. If the clipboard is unavailable, the link is
shown in a prompt to copy by hand.
