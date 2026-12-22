FeatureScript 2384;
import(path : "onshape/std/geometry.fs", version : "2384.0");

// Hardpoint master layout for Onshape.
//
// Frame (the one Hardpoint's Onshape link uses): origin on the front axle line at the car
// centreline, +x to the car's LEFT, +y rearward, +z up. Each hardpoint is three values
// <stem>_x, <stem>_y, <stem>_z for the left side (right side = mirror, or <stem>_R_x ... when
// "Mirror right side" is off). wb, ground_f and ground_r place the axle and ground planes.
//
// Where the values come from, first match wins:
//   1. "Overrides" in the feature: points you move in Onshape (absolute, left side).
//   2. "Hardpoint CSV": the CSV from Hardpoint (File > Onshape link > Download CSV), dragged into
//      the document as a tab and picked in the feature. Right-click the tab > Update to load a new one.
//   3. #variables of the same names (Variable Studio or the Part Studio's variable table).
// Values without units are mm (a CSV header "name,in" means inches).
//
// "Hardpoint layout" builds planes, a point + mate connector per hardpoint (HP-FU1-L ...), the
// HP-SKELETON solid that owns the connectors, and
// layout lines (arms, tie rod, shock, spring). "Hardpoint export" reads every HP- mate connector
// in the Part Studio and prints name,value lines (mm) to the FeatureScript console, ready to paste
// into Hardpoint (File > Onshape link > From Onshape). Overrides show up there, so a point moved
// in Onshape goes back to Hardpoint; once Hardpoint's next CSV has it, delete the override.
//
// "Hardpoint tires" (use it in the 05 ENVELOPES Part Studio) reads the tire size and the wheel poses
// Hardpoint writes into the same CSV (ftire_d free diameter, ftire_rl loaded radius, ftire_w, fw0_x ... fw0_az, fw_n; r... for the rear;
// pose 0 = ride height) and builds the tire at ride (TIRE-FL ...) and the keep-out envelope, the
// union of the tire at every pose through bump, droop and lock (ENV-TIRE-FL ...).
//
// "Hardpoint envelopes" (also in 05 ENVELOPES) reads the moving points at every pose
// (<stem>_<k>_x ..., fp_n) and builds keep-outs for the arms, tie rods, shocks and springs
// (ENV-UA-FL, ENV-LA-FL, ENV-TR-FL, ENV-SH-FL, ENV-SP-FL).
//
// Each arm also gets an AXIS- connector (AXIS-FL-L = front lower arm, left): the point on the arm's
// pivot axis square to its ball joint, z along the axis, x towards the ball joint. Mate an arm with
// one revolute there: the ball joint then lands on its hardpoint even when the CAD arm's bushing
// spacing doesn't match the hardpoints. "Hardpoint export" skips AXIS- connectors.
//
// "CSV variables" is separate from the suspension: it turns any name,value,unit,description CSV tab
// into #variables in the Part Studio it is used in.
//
// The HP- connectors are owned by one small solid, HP-SKELETON: an assembly only shows connectors
// owned by a part. Insert HP-SKELETON into an assembly, fix it, and mate parts to its connectors.

// Pairs drawn as layout lines, without the end letter (f / r).
const LINE_PAIRS = [["u1", "uo"], ["u2", "uo"], ["l1", "lo"], ["l2", "lo"], ["ti", "to"], ["su", "sl"], ["pu", "pl"], ["st", "sb"]];

/** Values from the picked CSV, as plain numbers by name, plus the file's length unit. */
function csvNumbers(table) returns map
{
    var out = {};
    var unit = millimeter;
    if (table == undefined || !(table is map) || table.csvData == undefined)
        return { "values" : out, "unit" : unit };
    for (var row in table.csvData)
    {
        if (!(row is array) || size(row) < 2 || !(row[0] is string))
            continue;
        var v = row[1];
        if (row[0] == "name")
        {
            if (v == "in")
                unit = inch;
            else if (v == "cm")
                unit = centimeter;
            else if (v == "m")
                unit = meter;
            continue;
        }
        if (v is string)
            v = try silent(stringToNumber(v));
        if (v is number)
            out[row[0]] = v;
    }
    return { "values" : out, "unit" : unit };
}

/** Values from the picked CSV, as lengths by name ({} when no file is picked). */
function csvValues(table) returns map
{
    const n = csvNumbers(table);
    var out = {};
    for (var entry in n.values)
        out[entry.key] = entry.value * n.unit;
    return out;
}

/** A value from the CSV, else a variable, as a length; undefined when neither exists. Plain numbers are mm. */
function lengthVar(context is Context, csv is map, name is string)
{
    if (csv[name] != undefined)
        return csv[name];
    const v = try silent(getVariable(context, name));
    if (v == undefined)
        return undefined;
    if (v is number)
        return v * millimeter;
    if (isLength(v))
        return v;
    return undefined;
}

/** Left (or right) point of a stem, or undefined when any coordinate is missing. */
function stemPoint(context is Context, csv is map, stem is string, right is boolean, mirror is boolean)
{
    const base = (right && !mirror) ? stem ~ "_R" : stem;
    const x = lengthVar(context, csv, base ~ "_x");
    const y = lengthVar(context, csv, base ~ "_y");
    const z = lengthVar(context, csv, base ~ "_z");
    if (x == undefined || y == undefined || z == undefined)
        return undefined;
    return vector((right && mirror) ? -x : x, y, z);
}

function splitStems(text is string) returns array
{
    // stems separated by commas, spaces or new lines
    var out = [];
    var cur = "";
    for (var c in splitIntoCharacters(text ~ ","))
    {
        if (c == "," || c == " " || c == "\n" || c == "\t")
        {
            if (cur != "")
                out = append(out, cur);
            cur = "";
        }
        else
            cur = cur ~ c;
    }
    return out;
}

function connectorName(stem is string, right is boolean) returns string
{
    return "HP-" ~ toUpperCase(stem) ~ (right ? "-R" : "-L");
}

function toUpperCase(s is string) returns string
{
    const lower = "abcdefghijklmnopqrstuvwxyz";
    const upper = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    var out = "";
    for (var c in splitIntoCharacters(s))
    {
        var u = c;
        for (var i = 0; i < 26; i += 1)
            if (splitIntoCharacters(lower)[i] == c)
                u = splitIntoCharacters(upper)[i];
        out = out ~ u;
    }
    return out;
}

annotation { "Feature Type Name" : "Hardpoint layout", "Feature Type Description" : "Planes, HP- mate connectors and layout lines from hardpoint variables" }
export const hardpointLayout = defineFeature(function(context is Context, id is Id, definition is map)
    precondition
    {
        annotation { "Name" : "Points (variable stems)", "Default" : "fu1, fu2, fuo, fl1, fl2, flo, fti, fto, fsu, fsl, fpu, fpl, fst, fsb, ru1, ru2, ruo, rl1, rl2, rlo, rti, rto, rsu, rsl, rpu, rpl" }
        definition.stems is string;

        annotation { "Name" : "Hardpoint CSV (optional)" }
        definition.csv is TableData;

        annotation { "Name" : "Overrides (points moved in Onshape)", "Item name" : "point", "Item label template" : "#stem" }
        definition.overrides is array;
        for (var o in definition.overrides)
        {
            annotation { "Name" : "Point (e.g. fu1)", "Default" : "fu1" }
            o.stem is string;
            annotation { "Name" : "x (left side)" }
            isLength(o.x, LENGTH_BOUNDS);
            annotation { "Name" : "y" }
            isLength(o.y, LENGTH_BOUNDS);
            annotation { "Name" : "z" }
            isLength(o.z, LENGTH_BOUNDS);
        }

        annotation { "Name" : "Mirror right side", "Default" : true }
        definition.mirror is boolean;

        annotation { "Name" : "Planes (ground, axles, centreline)", "Default" : true }
        definition.planes is boolean;

        annotation { "Name" : "Layout lines", "Default" : true }
        definition.lines is boolean;
    }
    {
        const csv = csvValues(definition.csv);
        const wb = lengthVar(context, csv, "wb");
        const gf = lengthVar(context, csv, "ground_f");
        const gr = lengthVar(context, csv, "ground_r");
        // overrides by stem (left side; the right side is mirrored, or "<stem>_R" when not mirroring)
        var moved = {};
        for (var o in definition.overrides)
            if (o.stem != "")
                moved[o.stem] = vector(o.x, o.y, o.z);
        const groundF = gf == undefined ? 0 * millimeter : gf;
        const groundR = gr == undefined ? groundF : gr;

        if (definition.planes)
        {
            opPlane(context, id + "centreline", { "plane" : plane(vector(0, 0, 0) * meter, vector(1, 0, 0), vector(0, 1, 0)) });
            setProperty(context, { "entities" : qCreatedBy(id + "centreline", EntityType.BODY), "propertyType" : PropertyType.NAME, "value" : "HP centreline" });
            opPlane(context, id + "frontAxle", { "plane" : plane(vector(0, 0, 0) * meter, vector(0, 1, 0), vector(1, 0, 0)) });
            setProperty(context, { "entities" : qCreatedBy(id + "frontAxle", EntityType.BODY), "propertyType" : PropertyType.NAME, "value" : "HP front axle" });
            if (wb != undefined)
            {
                opPlane(context, id + "rearAxle", { "plane" : plane(vector(0 * meter, wb, 0 * meter), vector(0, 1, 0), vector(1, 0, 0)) });
                setProperty(context, { "entities" : qCreatedBy(id + "rearAxle", EntityType.BODY), "propertyType" : PropertyType.NAME, "value" : "HP rear axle" });
                // ground through z = ground_f at y = 0 and z = ground_r at y = wb (raked car)
                const along = normalize(vector(0 * meter, wb, groundR - groundF));
                const normal = cross(vector(1, 0, 0), along);
                opPlane(context, id + "ground", { "plane" : plane(vector(0 * meter, 0 * meter, groundF), normal, vector(1, 0, 0)) });
            }
            else
                opPlane(context, id + "ground", { "plane" : plane(vector(0 * meter, 0 * meter, groundF), vector(0, 0, 1), vector(1, 0, 0)) });
            setProperty(context, { "entities" : qCreatedBy(id + "ground", EntityType.BODY), "propertyType" : PropertyType.NAME, "value" : "HP ground" });
        }

        var points = {};
        var placed = [];
        var made = 0;
        var missing = "";
        for (var stem in splitStems(definition.stems))
        {
            for (var right in [false, true])
            {
                const own = right && !definition.mirror ? moved[stem ~ "_R"] : moved[stem];
                var p = stemPoint(context, csv, stem, right, definition.mirror);
                if (own != undefined)
                    p = (right && definition.mirror) ? vector(-own[0], own[1], own[2]) : own;
                if (p == undefined)
                {
                    if (!right)
                        missing = missing ~ (missing == "" ? "" : ", ") ~ stem;
                    break;
                }
                const name = connectorName(stem, right);
                points[name] = p;
                placed = append(placed, { "stem" : stem, "right" : right, "name" : name, "p" : p });
                const pid = id + ("pt" ~ made);
                opPoint(context, pid, { "point" : p });
                setProperty(context, { "entities" : qCreatedBy(pid, EntityType.BODY), "propertyType" : PropertyType.NAME, "value" : name });
                made += 1;
            }
        }

        // One small solid owns every connector: an assembly only shows connectors owned by a part.
        // Insert HP-SKELETON into an assembly, fix it, and mate to its HP- connectors.
        if (size(placed) > 0)
        {
            fSphere(context, id + "skeleton", { "center" : vector(0, 0, 0) * meter, "radius" : 5 * millimeter });
            setProperty(context, { "entities" : qCreatedBy(id + "skeleton", EntityType.BODY), "propertyType" : PropertyType.NAME, "value" : "HP-SKELETON" });
        }
        var k = 0;
        for (var c in placed)
        {
            // arm pivots point their z axis along the arm's pivot axis (u1 -> u2, l1 -> l2), so a
            // revolute mate to them swings the arm about the right axis; every other connector has z up
            var zAxis = vector(0, 0, 1);
            var xAxis = vector(1, 0, 0);
            const ch = splitIntoCharacters(c.stem);
            const n = size(ch);
            var tail = "";
            var head = "";
            if (n >= 2)
            {
                tail = ch[n - 2] ~ ch[n - 1];
                for (var i = 0; i < n - 2; i += 1)
                    head = head ~ ch[i];
            }
            var other = undefined;
            if (tail == "u1")
                other = points[connectorName(head ~ "u2", c.right)];
            else if (tail == "u2")
                other = points[connectorName(head ~ "u1", c.right)];
            else if (tail == "l1")
                other = points[connectorName(head ~ "l2", c.right)];
            else if (tail == "l2")
                other = points[connectorName(head ~ "l1", c.right)];
            if (other != undefined && norm(other - c.p) > 1 * millimeter)
            {
                zAxis = normalize(tail == "u1" || tail == "l1" ? other - c.p : c.p - other);
                xAxis = abs(dot(zAxis, vector(0, 0, 1))) > 0.9 ? normalize(cross(vector(1, 0, 0), zAxis)) : normalize(cross(vector(0, 0, 1), zAxis));
            }
            const mid = id + ("mc" ~ k);
            opMateConnector(context, mid, {
                        "coordSystem" : coordSystem(c.p, xAxis, zAxis),
                        "owner" : qCreatedBy(id + "skeleton", EntityType.BODY)
                    });
            setProperty(context, { "entities" : qCreatedBy(mid, EntityType.BODY), "propertyType" : PropertyType.NAME, "value" : c.name });
            k += 1;
        }

        // one connector per arm, on the pivot axis square to the ball joint
        var ax = 0;
        for (var endLetter in ["F", "R"])
            for (var arm in ["U", "L"])
                for (var side in ["-L", "-R"])
                {
                    const stem = "HP-" ~ endLetter ~ arm;
                    const p1 = points[stem ~ "1" ~ side];
                    const p2 = points[stem ~ "2" ~ side];
                    const ball = points[stem ~ "O" ~ side];
                    if (p1 == undefined || p2 == undefined || ball == undefined || norm(p2 - p1) < 1 * millimeter)
                        continue;
                    const along = normalize(p2 - p1);
                    const foot = p1 + along * dot(ball - p1, along);
                    if (norm(ball - foot) < 1 * millimeter)
                        continue;
                    const aid = id + ("axis" ~ ax);
                    opMateConnector(context, aid, {
                                "coordSystem" : coordSystem(foot, normalize(ball - foot), along),
                                "owner" : qCreatedBy(id + "skeleton", EntityType.BODY)
                            });
                    setProperty(context, { "entities" : qCreatedBy(aid, EntityType.BODY), "propertyType" : PropertyType.NAME,
                                "value" : "AXIS-" ~ endLetter ~ arm ~ side });
                    ax += 1;
                }

        if (definition.lines)
        {
            var n = 0;
            for (var endLetter in ["F", "R"])
                for (var pair in LINE_PAIRS)
                    for (var side in ["-L", "-R"])
                    {
                        const a = points["HP-" ~ endLetter ~ toUpperCase(pair[0]) ~ side];
                        const b = points["HP-" ~ endLetter ~ toUpperCase(pair[1]) ~ side];
                        if (a == undefined || b == undefined)
                            continue;
                        const lid = id + ("line" ~ n);
                        opFitSpline(context, lid, { "points" : [a, b] });
                        setProperty(context, { "entities" : qCreatedBy(lid, EntityType.BODY), "propertyType" : PropertyType.NAME,
                                    "value" : "HP " ~ endLetter ~ toUpperCase(pair[0]) ~ "-" ~ toUpperCase(pair[1]) ~ side });
                        n += 1;
                    }
        }

        if (made == 0)
            throw regenError("No hardpoints found: pick Hardpoint's CSV, or add variables like #fu1_x, #fu1_y, #fu1_z");
        var notes = [];
        if (missing != "")
            notes = append(notes, "No values for: " ~ missing);
        if (size(definition.overrides) > 0)
            notes = append(notes, size(definition.overrides) ~ " point(s) overridden here: run Hardpoint export and paste into Hardpoint, then delete the overrides once its CSV has them");
        if (size(notes) > 0)
        {
            var text = "Built " ~ made ~ " points.";
            for (var n in notes)
                text = text ~ " " ~ n ~ ".";
            reportFeatureInfo(context, id, text);
        }
    });

annotation { "Feature Type Name" : "Hardpoint export", "Feature Type Description" : "Print every HP- mate connector as name,value lines (mm) for Hardpoint" }
export const hardpointExport = defineFeature(function(context is Context, id is Id, definition is map)
    precondition
    {
        annotation { "Name" : "Include ground and wheelbase", "Default" : true }
        definition.globals is boolean;

        annotation { "Name" : "Hardpoint CSV (for ground and wheelbase, optional)" }
        definition.csv is TableData;
    }
    {
        var lines = ["name,mm"];
        if (definition.globals)
            for (var g in ["wb", "ground_f", "ground_r"])
            {
                const v = lengthVar(context, csvValues(definition.csv), g);
                if (v != undefined)
                    lines = append(lines, g ~ "," ~ roundToPrecision(v / millimeter, 2));
            }
        var count = 0;
        const connectors = qBodyType(qEverything(EntityType.BODY), BodyType.MATE_CONNECTOR);
        for (var mc in evaluateQuery(context, connectors))
        {
            const name = try silent(getProperty(context, { "entity" : mc, "propertyType" : PropertyType.NAME }));
            if (!(name is string) || length(name) < 6)
                continue;
            const chars = splitIntoCharacters(name);
            if (chars[0] != "H" || chars[1] != "P" || chars[2] != "-")
                continue;
            const sideTag = chars[size(chars) - 2] ~ chars[size(chars) - 1];
            if (sideTag != "-L" && sideTag != "-R")
                continue;
            var stem = "";
            for (var i = 3; i < size(chars) - 2; i += 1)
                stem = stem ~ chars[i];
            stem = toLowerCase(stem) ~ (sideTag == "-R" ? "_R" : "");
            const cs = evMateConnector(context, { "mateConnector" : mc });
            const o = cs.origin / millimeter;
            lines = append(lines, stem ~ "_x," ~ roundToPrecision(o[0], 2));
            lines = append(lines, stem ~ "_y," ~ roundToPrecision(o[1], 2));
            lines = append(lines, stem ~ "_z," ~ roundToPrecision(o[2], 2));
            count += 1;
        }
        for (var l in lines)
            println(l);
        reportFeatureInfo(context, id, count ~ " hardpoints printed to the FeatureScript console (mm). Copy them into Hardpoint.");
    });

function toLowerCase(s is string) returns string
{
    const lower = "abcdefghijklmnopqrstuvwxyz";
    const upper = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    var out = "";
    for (var c in splitIntoCharacters(s))
    {
        var u = c;
        for (var i = 0; i < 26; i += 1)
            if (splitIntoCharacters(upper)[i] == c)
                u = splitIntoCharacters(lower)[i];
        out = out ~ u;
    }
    return out;
}

annotation { "Feature Type Name" : "Hardpoint tires", "Feature Type Description" : "Tires at ride height and their keep-out envelopes (bump, droop, lock) from Hardpoint's CSV" }
export const hardpointTires = defineFeature(function(context is Context, id is Id, definition is map)
    precondition
    {
        annotation { "Name" : "Hardpoint CSV" }
        definition.csv is TableData;

        annotation { "Name" : "Tires at ride height", "Default" : true }
        definition.tires is boolean;

        annotation { "Name" : "Keep-out envelopes", "Default" : true }
        definition.envelopes is boolean;

        annotation { "Name" : "Clearance around the envelope" }
        isLength(definition.clearance, NONNEGATIVE_ZERO_DEFAULT_LENGTH_BOUNDS);
    }
    {
        const n = csvNumbers(definition.csv);
        const v = n.values;
        var made = 0;
        for (var e in ["f", "r"])
        {
            const count = v[e ~ "w_n"];
            const d = v[e ~ "tire_d"];
            const w = v[e ~ "tire_w"];
            if (count == undefined || d == undefined || w == undefined || count < 1)
                continue;
            const radius = d / 2 * n.unit;
            const width = w * n.unit;
            for (var right in [false, true])
            {
                const tag = toUpperCase(e) ~ (right ? "R" : "L");
                var poses = [];
                for (var k = 0; k < count; k += 1)
                {
                    const b = e ~ "w" ~ k;
                    if (v[b ~ "_x"] == undefined || v[b ~ "_ax"] == undefined)
                        continue;
                    const sx = right ? -1 : 1;
                    const c = vector(sx * v[b ~ "_x"], v[b ~ "_y"], v[b ~ "_z"]) * n.unit;
                    const a = normalize(vector(sx * v[b ~ "_ax"], v[b ~ "_ay"], v[b ~ "_az"]));
                    poses = append(poses, { "c" : c, "a" : a });
                }
                if (size(poses) == 0)
                    continue;
                if (definition.tires)
                {
                    const tid = id + ("tire" ~ tag);
                    const p = poses[0];
                    fCylinder(context, tid, { "bottomCenter" : p.c - p.a * width / 2, "topCenter" : p.c + p.a * width / 2, "radius" : radius });
                    try silent(opFillet(context, id + ("round" ~ tag), { "entities" : qCreatedBy(tid, EntityType.EDGE), "radius" : width * 0.2 }));
                    setProperty(context, { "entities" : qCreatedBy(tid, EntityType.BODY), "propertyType" : PropertyType.NAME, "value" : "TIRE-" ~ tag });
                    made += 1;
                }
                if (definition.envelopes)
                {
                    const r = radius + definition.clearance;
                    const half = width / 2 + definition.clearance;
                    var bodies = [];
                    for (var k = 0; k < size(poses); k += 1)
                    {
                        const pid = id + ("env" ~ tag ~ "p" ~ k);
                        fCylinder(context, pid, { "bottomCenter" : poses[k].c - poses[k].a * half, "topCenter" : poses[k].c + poses[k].a * half, "radius" : r });
                        bodies = append(bodies, qCreatedBy(pid, EntityType.BODY));
                    }
                    if (size(bodies) > 1)
                        opBoolean(context, id + ("env" ~ tag), { "tools" : qUnion(bodies), "operationType" : BooleanOperationType.UNION });
                    setProperty(context, { "entities" : qUnion(bodies), "propertyType" : PropertyType.NAME, "value" : "ENV-TIRE-" ~ tag });
                    made += 1;
                }
            }
        }
        if (made == 0)
            throw regenError("No tire data: pick a CSV downloaded from Hardpoint (File > Onshape link) that has ftire_d, fw0_x ...");
    });


// Moving-part envelopes: each group is a set of segments (stems without the end letter) drawn as
// round bars of the group's radius at every pose Hardpoint exported (<stem>_<k>_x ..., fp_n), then
// joined into one solid per corner: ENV-UA-FL (upper arm), ENV-LA-FL, ENV-TR-FL, ENV-SH-FL, ENV-SP-FL.
const ENVELOPE_GROUPS = [
    { "tag" : "UA", "pairs" : [["u1", "uo"], ["u2", "uo"]], "radius" : "arm" },
    { "tag" : "LA", "pairs" : [["l1", "lo"], ["l2", "lo"]], "radius" : "arm" },
    { "tag" : "TR", "pairs" : [["ti", "to"]], "radius" : "tieRod" },
    { "tag" : "SH", "pairs" : [["su", "sl"]], "radius" : "shock" },
    { "tag" : "SP", "pairs" : [["pu", "pl"]], "radius" : "spring" }
];

/** A point at pose k from the CSV (falls back to its ride value when it never moves), left side. */
function posePoint(v is map, unit, stem is string, k is number)
{
    const b = stem ~ "_" ~ k;
    if (v[b ~ "_x"] != undefined && v[b ~ "_y"] != undefined && v[b ~ "_z"] != undefined)
        return vector(v[b ~ "_x"], v[b ~ "_y"], v[b ~ "_z"]) * unit;
    if (v[stem ~ "_x"] != undefined && v[stem ~ "_y"] != undefined && v[stem ~ "_z"] != undefined)
        return vector(v[stem ~ "_x"], v[stem ~ "_y"], v[stem ~ "_z"]) * unit;
    return undefined;
}

annotation { "Feature Type Name" : "Hardpoint envelopes", "Feature Type Description" : "Keep-outs swept through bump, droop and lock for arms, tie rods, shocks and springs, from Hardpoint's CSV" }
export const hardpointEnvelopes = defineFeature(function(context is Context, id is Id, definition is map)
    precondition
    {
        annotation { "Name" : "Hardpoint CSV" }
        definition.csv is TableData;

        annotation { "Name" : "Arm radius (tube + bushing)" }
        isLength(definition.arm, { (millimeter) : [1, 20, 200] } as LengthBoundSpec);

        annotation { "Name" : "Tie rod radius" }
        isLength(definition.tieRod, { (millimeter) : [1, 12, 200] } as LengthBoundSpec);

        annotation { "Name" : "Shock body radius" }
        isLength(definition.shock, { (millimeter) : [1, 25, 200] } as LengthBoundSpec);

        annotation { "Name" : "Spring outside radius" }
        isLength(definition.spring, { (millimeter) : [1, 45, 300] } as LengthBoundSpec);

        annotation { "Name" : "Clearance added to every radius" }
        isLength(definition.clearance, NONNEGATIVE_ZERO_DEFAULT_LENGTH_BOUNDS);
    }
    {
        const n = csvNumbers(definition.csv);
        const v = n.values;
        var made = 0;
        for (var e in ["f", "r"])
        {
            const count = v[e ~ "p_n"];
            if (count == undefined || count < 1)
                continue;
            for (var g in ENVELOPE_GROUPS)
            {
                const r = definition[g.radius] + definition.clearance;
                for (var right in [false, true])
                {
                    const tag = g.tag ~ "-" ~ toUpperCase(e) ~ (right ? "R" : "L");
                    const flip = right ? vector(-1, 1, 1) : vector(1, 1, 1);
                    var bodies = [];
                    var done = [];
                    var j = 0;
                    for (var pair in g.pairs)
                    {
                        for (var k = 0; k < count; k += 1)
                        {
                            var a = posePoint(v, n.unit, e ~ pair[0], k);
                            var b = posePoint(v, n.unit, e ~ pair[1], k);
                            if (a == undefined || b == undefined || norm(b - a) < 1 * millimeter)
                                continue;
                            a = vector(a[0] * flip[0], a[1], a[2]);
                            b = vector(b[0] * flip[0], b[1], b[2]);
                            // skip a pose that puts this bar where an earlier pose already did (arms don't steer)
                            var seen = false;
                            for (var d in done)
                                if (norm(d[0] - a) < 0.5 * millimeter && norm(d[1] - b) < 0.5 * millimeter)
                                    seen = true;
                            if (seen)
                                continue;
                            done = append(done, [a, b]);
                            const cid = id + ("bar" ~ tag ~ "n" ~ j);
                            fCylinder(context, cid, { "bottomCenter" : a, "topCenter" : b, "radius" : r });
                            bodies = append(bodies, qCreatedBy(cid, EntityType.BODY));
                            for (var q in [a, b])
                            {
                                const sid = id + ("ball" ~ tag ~ "n" ~ j ~ "_" ~ size(bodies));
                                fSphere(context, sid, { "center" : q, "radius" : r });
                                bodies = append(bodies, qCreatedBy(sid, EntityType.BODY));
                            }
                            j += 1;
                        }
                    }
                    if (size(bodies) == 0)
                        continue;
                    if (size(bodies) > 1)
                        opBoolean(context, id + ("join" ~ tag), { "tools" : qUnion(bodies), "operationType" : BooleanOperationType.UNION });
                    setProperty(context, { "entities" : qUnion(bodies), "propertyType" : PropertyType.NAME, "value" : "ENV-" ~ tag });
                    made += 1;
                }
            }
        }
        if (made == 0)
            throw regenError("No moving-point data: pick a CSV downloaded from Hardpoint (File > Onshape link) that has fp_n and fuo_0_x ...");
    });

// Units a "CSV variables" row may use; an empty unit cell means a plain number.
const CSV_UNITS = { "mm" : millimeter, "cm" : centimeter, "m" : meter, "in" : inch, "ft" : foot, "deg" : degree, "rad" : radian };

annotation { "Feature Type Name" : "CSV variables", "Feature Type Description" : "Set a #variable for every name,value,unit,description row of a CSV tab" }
export const csvVariables = defineFeature(function(context is Context, id is Id, definition is map)
    precondition
    {
        annotation { "Name" : "CSV (name, value, unit, description)" }
        definition.csv is TableData;
    }
    {
        if (!(definition.csv is map) || definition.csv.csvData == undefined)
            throw regenError("Pick a CSV tab with columns name, value, unit, description");
        var made = 0;
        var skipped = "";
        for (var row in definition.csv.csvData)
        {
            if (!(row is array) || size(row) < 2 || row[0] == "name" || row[0] == "")
                continue;
            const name = toString(row[0]);
            var v = row[1];
            if (v is string)
                v = try silent(stringToNumber(v));
            const unitText = size(row) > 2 ? toString(row[2]) : "";
            const unit = unitText == "" ? 1 : CSV_UNITS[unitText];
            if (!(v is number) || unit == undefined || !match(name, "[A-Za-z][A-Za-z0-9_]*").hasMatch)
            {
                skipped = skipped ~ (skipped == "" ? "" : ", ") ~ name;
                continue;
            }
            setVariable(context, name, v * unit, size(row) > 3 ? toString(row[3]) : "");
            made += 1;
        }
        if (made == 0)
            throw regenError("No variables found: the CSV needs rows like rail_w,50.8,mm,Rail width");
        if (skipped != "")
            reportFeatureWarning(context, id, made ~ " variables set. Skipped (bad name, value or unit): " ~ skipped);
        else
            reportFeatureInfo(context, id, made ~ " variables set");
    });
