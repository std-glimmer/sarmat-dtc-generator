-- F/A-18C: a picture of the SARMAT server for the SA page.
--   SA CORRIDORS  corridor 1 = front line (default)
--   SA FLOT       line 1 = blue sector nearest to the front (default)
--   SA FAOR       line 1 = red sector nearest to the front (default)
--   SA CAP PTS    point 1 = own tanker patrol (default), see core.patrolZone
--   SA MEZ THRTS  enemy SAMs and own long-range SAMs (text F + type), layer 1 = LAYER1 types (default
--                 layer), layer 2 = the rest
--   GPS WYPT      all airfields, FARPs, FOBs and strongholds, text "B HAT" / "R HAT" (coalition + code)
--   ALR-67 RWR    NORM table: emitters of the own coalition are FRIEND
-- Format: CoreMods/aircraft/FA-18C/DTC/SA/*.lua, GPS WYPT/*, ALR67/RWR*; setData takes ALR67.RWR as
-- a whole, so the DCS defaults are read and changed. mirror_MEZ_THRTS is copied as is and is always
-- written: false = our threats, true = the mission's.

local TYPE = "FA-18C_hornet"
local NOTE_LEN = 30

-- MEZ layer 1 (the default one), everything else goes to layer 2
local LAYER1 = { PATRIOT = true, HAWK = true, NASAMS = true, ["IRIS-T"] = true, ["SA-10"] = true,
    ["SA-11"] = true, ["SA-6"] = true, PANTSIR = true, ["SA-15"] = true }

-- SA line record (FLOT, FAOR, CORRIDORS share the shape).
local function saLine(lib, prefix, num, note, points)
    local list = {}
    local id = prefix .. "_" .. num
    for j, p in ipairs(points) do
        list[j] = { id = id .. "_PT_" .. j, x = lib.round(p.x), y = lib.round(p.z) }
    end
    return { id = id, note = note, num = num, points = list }
end

-- A sector as one closed line of at most maxPts points; nil without the sector.
local function sectorLine(s, lib, prefix, sector, note, maxPts)
    if not sector then return nil end
    return saLine(lib, prefix, 1, note .. " " .. sector.name, lib.simplify(lib.closedRing(sector.ring), maxPts))
end

local function mezList(s, lib, opt)
    local own = lib.ownLongRangeAD(s, math.min(opt.OWN_THREATS, opt.THREATS), opt)
    local list = lib.enemyThreats(s, opt.THREATS - #own, opt)
    local nEnemy = #list
    for _, t in ipairs(own) do
        t.text = string.sub("F" .. t.text, 1, 3)
        list[#list + 1] = t
    end
    local mez, layer1 = {}, 0
    for i, t in ipairs(list) do
        local level = LAYER1[t.key] and 1 or 2
        if level == 1 then layer1 = layer1 + 1 end
        mez[i] = { id = "MEZ_THRTS_" .. i, num = i, x = lib.round(t.x), y = lib.round(t.z), text = t.text,
            threat_type = t.name, threat_ring_radius = lib.round(t.range / 1852, 0.01),   -- [NM]
            threat_level = level }
    end
    return mez, nEnemy, #own, layer1
end

-- All objectives, enemy first, each side by distance to the front.
local function gpsPoints(s, lib, opt)
    local side = s.side == "red" and { own = "R", other = "B" } or { own = "B", other = "R" }
    local score = function(o)
        return lib.distToPolyline(o.x, o.z, s.front) + (o.friendly and 1e9 or 0)
    end
    local list = {}
    for i, o in ipairs(lib.byScore(s.objectives, score, opt.GPS)) do
        local mark = o.friendly and side.own or side.other
        list[i] = { id = "GPS_WYPT" .. i, wypt_num = i, x = lib.round(o.x), y = lib.round(o.z),
            alt = lib.elevation(s.env, o.x, o.z), text = mark .. " " .. o.code,
            note = lib.asciiUpper((mark == "B" and "BLUE " or "RED ") .. o.label, NOTE_LEN) }
    end
    return list
end

-- ALR-67 tables with FRIEND in NORM for the own coalition; missiles in flight stay hostile.
local function rwrTable(s, lib)
    local rwr = lib.readDefs("FA-18C/DTC/ALR67/RWR_defs.lua", "RWR")
    if not rwr then return nil, 0 end
    local n = 0
    for _, name in ipairs(lib.RWR_EMITTERS[s.side]) do
        if rwr.NORM[name] then
            rwr.NORM[name].friend = true
            n = n + 1
        end
    end
    return rwr, n
end

return {
    type = TYPE,
    base = { terrainPaths = { "WYPT", "GPS_WYPT", "TCN", "SA.CAP_PTS", "SA.CORRIDORS", "SA.FAOR_FLOT", "SA.MEZ_THRTS" } },
    options = {
        CORRIDOR_PTS = 14,      -- front line as corridor 1
        LINE_PTS     = 7,       -- FLOT and FAOR line, closed
        THREATS      = 40,      -- MEZ THRTS in total (0 = keep the mission's threats)
        OWN_THREATS  = 10,      -- of them own long-range SAMs
        MIN_RANGE    = 6000,    -- [m] skip short-range enemy AD (AAA, MANPADS, SA-9/13, Avenger)
        DEDUP_M      = 5000,    -- one ring per threat type within this distance
        GPS          = 200,     -- GPS WYPT
        TANKER_LEG_M = 35000,   -- [m] CAP length where lib.TANKER_ZONES has none
        TANKER_WIDTH_M = 9260,  -- [m] CAP diameter (5 NM)
        RWR          = true,    -- fill the ALR-67 tables
    },
    -- config.lua values outside these are clamped (the editor's MAX_*)
    limits = {
        CORRIDOR_PTS = { 2, 14, int = true }, LINE_PTS = { 3, 7, int = true }, THREATS = { 0, 40, int = true },
        OWN_THREATS = { 0, 40, int = true }, MIN_RANGE = { 0 }, DEDUP_M = { 0 }, GPS = { 0, 200, int = true },
        TANKER_LEG_M = { 1000 }, TANKER_WIDTH_M = { 1000 },
    },

    build = function(s, lib, opt)
        local sa = {}
        if #s.front >= 2 then
            sa.CORRIDORS = { saLine(lib, "CORR", 1, "FRONT", lib.simplify(s.front, opt.CORRIDOR_PTS)) }
            sa.Default_CORRIDORS_Point = 1
        end
        local flot = sectorLine(s, lib, "FLOT", lib.nearestSector(s, "blue"), "BLUE SECTOR", opt.LINE_PTS)
        local faor = sectorLine(s, lib, "FAOR", lib.nearestSector(s, "red"), "RED SECTOR", opt.LINE_PTS)
        sa.FAOR_FLOT = { FAOR = { faor }, FLOT = { flot } }
        if flot then sa.Default_FLOT_Line = 1 end
        if faor then sa.Default_FAOR_Line = 1 end

        local zone = lib.patrolZone(s, s.tankers[1], opt.TANKER_LEG_M, opt.TANKER_WIDTH_M)
        if zone then
            sa.CAP_PTS = { { id = "CAP_PTS_1", num = 1, note = lib.asciiUpper("TANKER " .. zone.name, NOTE_LEN),
                x = lib.round(zone.x), y = lib.round(zone.z), course = zone.course,
                length = zone.length, diameter = zone.width, turn_direction = "Left" } }
            sa.Default_CAP_Point = 1
        end

        local nEnemy, nOwn, layer1 = 0, 0, 0
        sa.mirror_MEZ_THRTS = true
        if opt.THREATS > 0 then
            sa.mirror_MEZ_THRTS = false
            sa.MEZ_THRTS, nEnemy, nOwn, layer1 = mezList(s, lib, opt)
            sa.Default_MEZ_THRTS_Level = 1
        end

        local data = lib.cartridge(TYPE, s.env)
        data.SA = sa
        data.GPS_WYPT = gpsPoints(s, lib, opt)
        local rwr, friends
        if opt.RWR then rwr, friends = rwrTable(s, lib) end
        if rwr then data.ALR67 = { RWR = rwr } end
        return data, { corridor = sa.CORRIDORS and #sa.CORRIDORS[1].points or 0, flot = flot and 1 or 0,
            faor = faor and 1 or 0, cap = zone and 1 or 0, threats = nEnemy, ownThreats = nOwn, layer1 = layer1,
            gps = #data.GPS_WYPT, rwrFriends = friends or 0 }
    end,
}
