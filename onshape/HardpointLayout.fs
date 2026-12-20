FeatureScript 2384;
import(path : "onshape/std/geometry.fs", version : "2384.0");

// Hardpoint master layout for Onshape.
//
// Frame (the one Hardpoint's Onshape link uses): origin on the front axle line at the car
// centreline, +x to the car's LEFT, +y rearward, +z up. Each hardpoint is three variables
// <stem>_x, <stem>_y, <stem>_z for the left side (right side = mirror, or <stem>_R_x ... when
// "Mirror right side" is off). wb, ground_f and ground_r place the axle and ground planes.
//
// Fill the variables from Hardpoint's CSV (File > Onshape link > Download CSV) imported into a
// Variable Studio, or from #variables in the Part Studio. Values without units are read as mm.
//
// "Hardpoint layout" builds planes, a point + mate connector per hardpoint (HP-FU1-L ...) and
// layout lines (arms, tie rod, shock, spring). "Hardpoint export" reads every HP- mate connector
// in the Part Studio and prints name,value lines (mm) to the FeatureScript console, ready to paste
// into Hardpoint (File > Onshape link > From Onshape).

// Pairs drawn as layout lines, without the end letter (f / r).
const LINE_PAIRS = [["u1", "uo"], ["u2", "uo"], ["l1", "lo"], ["l2", "lo"], ["ti", "to"], ["su", "sl"], ["pu", "pl"], ["st", "sb"]];

/** A variable as a length, or undefined when it does not exist. Plain numbers are mm. */
function lengthVar(context is Context, name is string)
{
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
function stemPoint(context is Context, stem is string, right is boolean, mirror is boolean)
{
    const base = (right && !mirror) ? stem ~ "_R" : stem;
    const x = lengthVar(context, base ~ "_x");
    const y = lengthVar(context, base ~ "_y");
    const z = lengthVar(context, base ~ "_z");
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

        annotation { "Name" : "Mirror right side", "Default" : true }
        definition.mirror is boolean;

        annotation { "Name" : "Planes (ground, axles, centreline)", "Default" : true }
        definition.planes is boolean;

        annotation { "Name" : "Layout lines", "Default" : true }
        definition.lines is boolean;
    }
    {
        const wb = lengthVar(context, "wb");
        const gf = lengthVar(context, "ground_f");
        const gr = lengthVar(context, "ground_r");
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
        var made = 0;
        var missing = "";
        for (var stem in splitStems(definition.stems))
        {
            for (var right in [false, true])
            {
                const p = stemPoint(context, stem, right, definition.mirror);
                if (p == undefined)
                {
                    if (!right)
                        missing = missing ~ (missing == "" ? "" : ", ") ~ stem;
                    break;
                }
                const name = connectorName(stem, right);
                points[name] = p;
                const pid = id + ("pt" ~ made);
                opPoint(context, pid, { "point" : p });
                setProperty(context, { "entities" : qCreatedBy(pid, EntityType.BODY), "propertyType" : PropertyType.NAME, "value" : name });
                const mid = id + ("mc" ~ made);
                opMateConnector(context, mid, {
                            "coordSystem" : coordSystem(p, vector(1, 0, 0), vector(0, 0, 1)),
                            "owner" : qCreatedBy(pid, EntityType.BODY)
                        });
                setProperty(context, { "entities" : qCreatedBy(mid, EntityType.BODY), "propertyType" : PropertyType.NAME, "value" : name });
                made += 1;
            }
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
            throw regenError("No hardpoint variables found (expected e.g. #fu1_x, #fu1_y, #fu1_z)");
        if (missing != "")
            reportFeatureInfo(context, id, "Built " ~ made ~ " points. No variables for: " ~ missing);
    });

annotation { "Feature Type Name" : "Hardpoint export", "Feature Type Description" : "Print every HP- mate connector as name,value lines (mm) for Hardpoint" }
export const hardpointExport = defineFeature(function(context is Context, id is Id, definition is map)
    precondition
    {
        annotation { "Name" : "Include ground and wheelbase variables", "Default" : true }
        definition.globals is boolean;
    }
    {
        var lines = ["name,mm"];
        if (definition.globals)
            for (var g in ["wb", "ground_f", "ground_r"])
            {
                const v = lengthVar(context, g);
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
