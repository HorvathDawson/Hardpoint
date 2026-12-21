# Example file sources

These `.sa` files are the example suspensions that ship with **Suspension Analyzer v2.4** by
Performance Trends, Inc. (https://performancetrends.com). They are included so the app has real
cars to open and to test the `.sa` reader against. Hardpoint is not affiliated with Performance Trends.

| File | `.sa` version in its header | Used as |
| --- | --- | --- |
| `1968 Mustang.sa` | 1.2 | File > Open example |
| `1999 Ford Mustang.sa` | 2.4 | File > Open example |
| `4 Link Rear w Watts Link and Bracket Holes.sa` | 2.4 | File > Open example |
| `5 Link Rear.sa` | 2.4 | File > Open example |
| `Bird Cage Rear w Brackets.sa` | 2.4 | File > Open example |
| `Lefthander 2002.sa` | 1.2 | File > Open example |
| `Lucas Oil Pro2 Truck.sa` | 2.4B | File > Open example |
| `McPhearson.sa` | 1.2 | File > Open example |
| `Metric Rear.sa` | 1.2 | File > Open example |
| `Pass Legal-CRA Super Late Model.sa` | 2.4 | File > Open example |
| `Shock Sensors Front and Rear (v2.4B resave).sa` | 2.4B | round-trip test fixture, not offered in the app |
| `Shock Sensors Front and Rear.sa` | 1.2 | File > Open example |
| `Torque Arm.sa` | 2.4 | File > Open example |
| `Torque Tube.sa` | 2.4 | File > Open example |

Files named `(v2.4B resave)` were opened and saved again in Suspension Analyzer v2.4B to test round-tripping.

`Austin Miat-A40.susp` is not from that set: it is our own A40 (SR20, double wishbones front and rear), whose design (Onshape hardpoints at ride height + setup) is owned by the garage repo in content/a40/hardpoint/; `scripts/sync-a40.ts <garage checkout>` rebuilds this copy and records the garage commit. It is the document the app opens with.

`Mazda Miata NA.susp` is also our own: a stock MX-5 / Miata NA built by `scripts/make-example.ts` from `scripts/miata-points.csv` and `scripts/miata-setup.json`. The A40 uses Miata arms, knuckles and coil-overs, so the Miata is the A40's corners un-narrowed: the pivot spacing widened to the Miata front and rear tracks (the A40 pivots are Miata, only narrowed), with the rack at the stock spot measured on a scanned Miata front subframe, with the 2265 mm wheelbase and 185/60R14 tyres. Track and wheelbase specs from auto-data.net (MX-5 I NA 1.6). Weights, CG and ride height are placeholders.
