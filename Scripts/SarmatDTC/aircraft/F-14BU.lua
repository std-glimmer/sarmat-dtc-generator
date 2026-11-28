-- F-14B(U), navigation plan 1:
--   lines              the front, the red and the blue sector nearest to the front (closed lines)
--   additional points  bullseye first, then objectives and long-range SAMs by distance to the front;
--                      own ones count as OWN_FACTOR times further, so enemy objects come first.
--                      Objectives are named by the same codes as the F-16 DEST points
-- Format: CoreMods/aircraft/F14/DTC/F-14BU_DTC.lua: NAV_MAX_LINES 4, NAV_MAX_LINE_PTS 9, closed line 8,
-- at most 20 line points per plan (NAV_MAX_TOTAL_REFS), 50 points per plan in total; `elev` is in feet.

local TYPE       = "F-14BU"
local MAX_REFS   = 20    -- line points per plan
local MAX_POINTS = 50    -- line + additional points per plan
local MAX_CLOSED = 8     -- points of a closed line (the closing repeat is added by DCS)
local NAME_LEN   = 8

local function linePoint(s, lib, p)
    local lat, lon = lib.latLon(s.env, p.x, p.z)
    return { elev = math.floor(lib.elevation(s.env, p.x, p.z) * 3.28084 + 0.5), lat = lat, lon = lon,
        x = lib.round(p.x), y = lib.round(p.z) }
end

local function sectorLine(s, lib, sector)
    local points = {}
    for i, p in ipairs(lib.simplify(sector.ring, MAX_CLOSED)) do points[i] = linePoint(s, lib, p) end
    return { closed = true, points = points }
end

return {
    type = TYPE,
    -- plan 1 is ours, plans 2..12 come from the base file; the F-14 editor writes no terrain id,
    -- so a base without it keeps its navigation data
    base = { terrainPaths = { "NAV", "JDAM" }, byIndex = { "NAV" } },
    options = {
        FRONT_PTS  = 9,     -- front line
        POINTS     = 50,    -- additional points (cut to what the lines leave of the plan's 50)
        OWN_FACTOR = 3,     -- own objects count as this many times further from the front (1 = no preference)
        MIN_RANGE  = 6000,  -- [m] skip short-range enemy AD (AAA, MANPADS, SA-9/13, Avenger)
        DEDUP_M    = 5000,  -- one point per SAM type within this distance
    },
    -- config.lua values outside these are clamped (the editor's limits above)
    limits = { FRONT_PTS = { 2, 9, int = true }, POINTS = { 0, 50, int = true }, OWN_FACTOR = { 1 },
        MIN_RANGE = { 0 }, DEDUP_M = { 0 } },

    build = function(s, lib, opt)
        local lines = {}
        local red, blue = lib.nearestSector(s, "red"), lib.nearestSector(s, "blue")
        local sectors = {}
        if red then sectors[#sectors + 1] = sectorLine(s, lib, red) end
        if blue then sectors[#sectors + 1] = sectorLine(s, lib, blue) end
        local refs = 0
        for _, l in ipairs(sectors) do refs = refs + #l.points end
        if #s.front >= 2 then
            local points = {}
            for j, p in ipairs(lib.simplify(s.front, math.min(opt.FRONT_PTS, MAX_REFS - refs))) do
                points[j] = linePoint(s, lib, p)
            end
            lines[1] = { closed = false, points = points }
            refs = refs + #points
        end
        for _, l in ipairs(sectors) do lines[#lines + 1] = l end

        local candidates = {}
        for _, o in ipairs(s.objectives) do
            candidates[#candidates + 1] = { x = o.x, z = o.z, name = o.code, friendly = o.friendly }
        end
        for _, t in ipairs(lib.enemyThreats(s, 50, opt)) do
            candidates[#candidates + 1] = { x = t.x, z = t.z, name = t.key, friendly = false }
        end
        for _, t in ipairs(lib.ownLongRangeAD(s, 50, opt)) do
            candidates[#candidates + 1] = { x = t.x, z = t.z, name = t.key, friendly = true }
        end
        local room = math.min(opt.POINTS, MAX_POINTS - refs)
        local additional = {}
        local function add(p, name)
            local a = linePoint(s, lib, p)
            a.name = lib.asciiUpper(name, NAME_LEN)
            additional[#additional + 1] = a
        end
        if s.bullseye and room > 0 then add(s.bullseye, "BE") end
        local score = function(p)
            local d = lib.distToPolyline(p.x, p.z, s.front)
            return p.friendly and d * opt.OWN_FACTOR or d
        end
        local nEnemy = 0
        for _, p in ipairs(lib.byScore(candidates, score, room - #additional)) do
            add(p, p.name)
            if not p.friendly then nEnemy = nEnemy + 1 end
        end

        local data = lib.cartridge(TYPE, s.env)
        data.cartridge_name = lib.CARTRIDGE_NAME
        data.NAV = { { name = "SARMAT", waypoints = {}, lines = lines, additional_points = additional, route_as_line = false } }
        return data, { lines = #lines, linePoints = refs, points = #additional, enemy = nEnemy, bullseye = s.bullseye and 1 or 0 }
    end,
}
