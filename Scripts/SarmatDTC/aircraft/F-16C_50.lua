-- F-16C: a picture of the SARMAT server for the HSD and the avionics tables.
--   GEO LINES (steerpoints 31..55): L1 front, L2 red sector nearest to the front, L3 blue one,
--             L4 tanker patrol box; sectors sharing an edge also share its points
--   DEST      (82..100): own AWACS, tanker patrol centre, enemy main airfields ("fighter" icon on the
--             map), enemy objectives near the front, own objectives with enemy next to them
--   THREAT PTS (56..70): enemy SAM rings, then own long-range SAM rings (text F + type)
--   ROE and ELINT RWR tables, the colours of the four lines (COLORS option)
-- Format: CoreMods/aircraft/F-16C/DTC/MPD/{GEO_LINES,DEST,THREAT_PTS,ROE}.lua, ELINT/RWR, COLR.
-- MPD is imported only on matching terrain. mirror_* = false: use our data instead of the mission's.
-- setData takes ROE.List and ELINT.RWR as a whole, so the DCS defaults are read and changed.

-- ED threat name -> index in THREAT_PTS_defs (MPD/THREAT_PTS_defs.lua, 1 = Custom)
local DEF_NUM = {
    ["Custom"] = 1, ["LPWS C-RAM"] = 3, ["SAM Avenger"] = 4, ["SAM Chaparrel"] = 5, ["SAM Hawk"] = 6,
    ["SAM HQ-7"] = 7, ["SAM IRIS-T SLM"] = 8, ["SAM NASAMS"] = 9, ["SAM Patriot"] = 10, ["SAM Rapier"] = 11,
    ["SAM Roland"] = 12, ["SAM SA-2 'Guideline'"] = 13, ["SAM SA-3 'Goa'"] = 14, ["SAM SA-5 'Gammon'"] = 15,
    ["SAM SA-6 'Gainful'"] = 16, ["SAM SA-8 'Gecko'"] = 17, ["SAM SA-9 'Gaskin'"] = 18,
    ["SAM SA-10 'Grumble'"] = 19, ["SAM SA-11 'Gadfly'"] = 20, ["SAM SA-13 'Gopher'"] = 21,
    ["SAM SA-15 'Gauntlet'"] = 22, ["SAM SA-19 'Grison'"] = 24, ["SAM SA-22 'Greyhound'"] = 25,
    ["SPAAA Gepard"] = 26, ["SPAAA Vulcan"] = 27, ["SPAAA ZSU-23-4"] = 28, ["SPAAA ZSU-57-2"] = 29,
}

local TYPE     = "F-16C_50"
local ROE_FRIENDLY, ROE_HOSTILE = 1, 2      -- MPD/ROE_defs.lua sovereigntyName
local COLOR    = { White = 1, Red = 2, Green = 3, Blue = 7 }   -- COLR/COLR_defs.lua colorName
local RWR_TOP  = { ["R-77"] = true, ["SD-10"] = true, ["AIM-54"] = true, ["MICA RF"] = true,
    ["AIM-120"] = true, ["Unknown radar"] = true }   -- missiles in flight stay on top and on display
local NOTE_LEN = 30

-- Sector rings as point lists (closed) that may share points. Two rings with a common edge get it first,
-- in one direction, and one common closing point, so L2 and L3 together take 3 points less.
-- Returns list of { x, z, red, blue }.
local function sectorPoints(lib, red, blue)
    local function plain(sec, flag)
        local out = {}
        for i, p in ipairs(lib.closedRing(sec.ring)) do out[i] = { x = p.x, z = p.z, [flag] = true } end
        return out
    end
    if not (red and blue) then return red and plain(red, "red") or (blue and plain(blue, "blue")) or {} end
    local function same(a, b) return a.x == b.x and a.z == b.z end
    -- ring turned to start with vertices a, b (adjacent, any direction), nil if they are not adjacent
    local function rotated(ring, a, b)
        local n = #ring
        for i = 1, n do
            if same(ring[i], a) then
                local step = same(ring[i % n + 1], b) and 1 or (same(ring[(i - 2) % n + 1], b) and -1 or nil)
                if not step then return nil end
                local out = {}
                for k = 0, n - 1 do out[k + 1] = ring[(i - 1 + step * k) % n + 1] end
                return out
            end
        end
        return nil
    end
    local n = #red.ring
    for i = 1, n do
        local a, b = red.ring[i], red.ring[i % n + 1]
        local r1, r2 = rotated(red.ring, a, b), rotated(blue.ring, a, b)
        if r1 and r2 then
            local out = { { x = a.x, z = a.z, red = true, blue = true }, { x = b.x, z = b.z, red = true, blue = true } }
            for k = 3, #r1 do out[#out + 1] = { x = r1[k].x, z = r1[k].z, red = true } end
            for k = 3, #r2 do out[#out + 1] = { x = r2[k].x, z = r2[k].z, blue = true } end
            out[#out + 1] = { x = a.x, z = a.z, red = true, blue = true }
            return out
        end
    end
    local out = plain(red, "red")
    for _, p in ipairs(plain(blue, "blue")) do out[#out + 1] = p end
    return out
end

-- GEO LINES: the front takes the points the other lines leave. Returns points, stats.
local function geoLines(s, lib, opt)
    local red, blue = lib.nearestSector(s, "red"), lib.nearestSector(s, "blue")
    local sectors = sectorPoints(lib, red, blue)
    local zone = lib.patrolZone(s, s.tankers[1], opt.TANKER_LEG_M, opt.TANKER_WIDTH_M)
    local tanker = zone and lib.closedRing(zone.corners) or {}
    local frontMax = #s.front >= 2 and 2 or 0
    if opt.POINTS - frontMax < #sectors + #tanker then tanker = {} end      -- POINTS set low in config.lua
    if opt.POINTS - frontMax < #sectors then sectors, red, blue = {}, nil, nil end
    frontMax = #s.front >= 2 and (opt.POINTS - #sectors - #tanker) or 0

    local pts = {}
    local function add(p, flags, note)
        local i = #pts + 1
        pts[i] = { alt = lib.elevation(s.env, p.x, p.z), id = "GEO_LINES" .. (30 + i), number = i,
            L1 = flags.L1 == true, L2 = flags.L2 == true, L3 = flags.L3 == true, L4 = flags.L4 == true,
            note = note, x = lib.round(p.x), y = lib.round(p.z) }
    end
    if frontMax > 0 then
        for _, p in ipairs(lib.simplify(s.front, frontMax)) do add(p, { L1 = true }, "FRONT") end
    end
    local nFront = #pts
    for _, p in ipairs(sectors) do
        local note = (p.red and p.blue) and "SECTOR EDGE"
            or (p.red and ("RED SECTOR " .. red.name) or ("BLUE SECTOR " .. blue.name))
        add(p, { L2 = p.red, L3 = p.blue }, note)
    end
    for _, p in ipairs(tanker) do add(p, { L4 = true }, "TANKER PATROL") end
    return pts, { front = nFront, sectors = #sectors, tanker = #tanker }
end

-- DEST by priority: own AWACS, tanker patrol centre, enemy main airfields, enemy objectives
-- near the front, own objectives with enemy next to them. Returns points.
local function destPoints(s, lib, opt)
    local up = lib.asciiUpper
    local front = function(p) return lib.distToPolyline(p.x, p.z, s.front) end
    local list, seen = {}, {}
    local function add(p, text, note)
        if #list < opt.DEST and not seen[p] then
            seen[p] = true
            local i = #list + 1
            list[i] = { id = "DEST" .. (81 + i), number = i, x = lib.round(p.x), y = lib.round(p.z),
                alt = lib.elevation(s.env, p.x, p.z), text = text, note = up(note, NOTE_LEN) }
        end
    end
    if s.awacs[1] then add(s.awacs[1], "AWC", "OWN AWACS " .. s.awacs[1].name) end
    local zone = lib.patrolZone(s, s.tankers[1], opt.TANKER_LEG_M, opt.TANKER_WIDTH_M)
    if zone then add(zone, "TNK", "TANKER PATROL " .. zone.name) end
    local byFront = lib.byScore(s.objectives, front)
    for _, o in ipairs(byFront) do
        if not o.friendly and o.main then add(o, o.code, "ENEMY MAIN AF " .. o.name) end
    end
    for _, o in ipairs(byFront) do
        if not o.friendly and front(o) <= opt.ENEMY_FRONT_M then add(o, o.code, "ENEMY " .. o.label) end
    end
    for _, o in ipairs(byFront) do
        if o.friendly and lib.enemyNear(s, o, opt.OWN_CONTACT_M) then add(o, o.code, "OWN " .. o.label) end
    end
    return list
end

-- THREAT PTS: enemy rings first, the own long-range ones take the rest (up to OWN_THREATS).
local function threatPoints(s, lib, opt)
    local own = lib.ownLongRangeAD(s, math.min(opt.OWN_THREATS, opt.THREATS), opt)
    local list = lib.enemyThreats(s, opt.THREATS - #own, opt)
    local nEnemy = #list
    for _, t in ipairs(own) do
        t.text = string.sub("F" .. t.text, 1, 3)
        list[#list + 1] = t
    end
    local threats = {}
    for i, t in ipairs(list) do
        threats[i] = { number = i, id = "THREAT_PTS" .. (55 + i), x = lib.round(t.x), y = lib.round(t.z),
            threatName = t.name, def_num = DEF_NUM[t.name] or 1, radius = t.range, alt = t.alt,
            elev = lib.elevation(s.env, t.x, t.z), text = t.text, ring = true }
    end
    return threats, nEnemy, #own
end

-- ROE: types of the own coalition FRIENDLY, of the other HOSTILE, the rest stays UNKNOWN.
local function roeTable(s, lib)
    local roe = lib.readDefs("F-16C/DTC/MPD/ROE_defs.lua", "ROE")
    if not roe then return nil end
    local friends, foes = lib.setOf(lib.ROE_GROUPS[s.side]), lib.setOf(lib.ROE_GROUPS[lib.otherSide(s.side)])
    for _, e in ipairs(roe.List) do
        if friends[e.group_name] then e.sovereignty = ROE_FRIENDLY
        elseif foes[e.group_name] then e.sovereignty = ROE_HOSTILE end
    end
    return roe
end

-- RWR tables HIGH and LOW: missiles and unknown radars, enemy emitters of the server, emitters not on
-- the server, own coalition last and (RWR_SHOW_OWN = false) off the display; default order inside each.
local function rwrTable(s, lib, opt)
    local rwr = lib.readDefs("F-16C/DTC/ELINT/RWR/RWR_defs.lua", "RWR")
    if not rwr then return nil end
    local friends, foes = lib.setOf(lib.RWR_EMITTERS[s.side]), lib.setOf(lib.RWR_EMITTERS[lib.otherSide(s.side)])
    for _, tableName in ipairs({ "HIGH", "LOW" }) do
        local names = {}
        for name in pairs(rwr[tableName]) do names[#names + 1] = name end
        local function rank(name)
            return RWR_TOP[name] and 0 or (foes[name] and 1) or (friends[name] and 3) or 2
        end
        table.sort(names, function(a, b)
            local ra, rb = rank(a), rank(b)
            if ra ~= rb then return ra < rb end
            return rwr[tableName][a].PRI < rwr[tableName][b].PRI
        end)
        for i, name in ipairs(names) do
            local e = rwr[tableName][name]
            e.PRI = i
            if friends[name] then e.display = opt.RWR_SHOW_OWN end
        end
    end
    return rwr
end

return {
    type = TYPE,
    base = { terrainPaths = { "MPD.NAV_PTS", "MPD.DEST", "MPD.GEO_LINES", "MPD.THREAT_PTS", "MPD.VIPVRP" } },
    options = {
        POINTS        = 25,     -- GEO LINES, all four lines together
        DEST          = 19,     -- DEST points
        ENEMY_FRONT_M = 70000,  -- [m] enemy objectives this close to the front go to DEST
        OWN_CONTACT_M = 10000,  -- [m] own objectives with enemy this close go to DEST
        TANKER_LEG_M  = 35000,  -- [m] patrol box where lib.TANKER_ZONES has none: along the front around the tanker
        TANKER_WIDTH_M = 9260,  -- [m] its width (5 NM)
        THREATS       = 15,     -- THREAT PTS in total (0 = keep the mission's threats)
        OWN_THREATS   = 5,      -- of them own long-range SAMs
        MIN_RANGE     = 6000,   -- [m] skip short-range enemy AD (AAA, MANPADS, SA-9/13, Avenger)
        DEDUP_M       = 5000,   -- one ring per threat type within this distance
        RWR_SHOW_OWN  = false,  -- show emitters of the own coalition on the RWR
        ROE           = true,   -- fill the ROE table
        RWR           = true,   -- fill the ELINT RWR tables
        -- COLR entries (COLR/COLR_defs.lua: 1 White, 2 Red, 3 Green, 4 Cyan, 5 Yellow, 6 Magenta, 7 Blue, 8 Gray)
        COLORS = { HSDHAD_GeographicLine1 = COLOR.White, HSDHAD_GeographicLine2 = COLOR.Red,
            HSDHAD_GeographicLine3 = COLOR.Blue, HSDHAD_GeographicLine4 = COLOR.Green },
    },
    -- config.lua values outside these are clamped (GEO LINES 31..55, DEST 82..100, THREAT PTS 56..70)
    limits = {
        POINTS = { 2, 25, int = true }, DEST = { 0, 19, int = true }, ENEMY_FRONT_M = { 0 }, OWN_CONTACT_M = { 0 },
        TANKER_LEG_M = { 1000 }, TANKER_WIDTH_M = { 1000 },
        THREATS = { 0, 15, int = true }, OWN_THREATS = { 0, 15, int = true }, MIN_RANGE = { 0 }, DEDUP_M = { 0 },
    },

    build = function(s, lib, opt)
        local pts, lineStats = geoLines(s, lib, opt)
        local dest = destPoints(s, lib, opt)
        local threats, nEnemy, nOwn = threatPoints(s, lib, opt)

        local data = lib.cartridge(TYPE, s.env)
        data.MPD = { terrain = s.env.terrain, mirror_GEO_LINES = false, GEO_LINES = pts }
        if #dest > 0 then
            data.MPD.mirror_DEST = false
            data.MPD.DEST = dest
        end
        if opt.THREATS > 0 then
            data.MPD.mirror_THREAT_PTS = false
            data.MPD.THREAT_PTS = threats
        end
        local roe = opt.ROE and roeTable(s, lib)
        if roe then data.MPD.ROE = roe end
        local rwr = opt.RWR and rwrTable(s, lib, opt)
        if rwr then data.ELINT = { RWR = rwr } end
        if type(opt.COLORS) == "table" then data.COLR = opt.COLORS end
        return data, { points = #pts, front = lineStats.front, sectors = lineStats.sectors, tanker = lineStats.tanker,
            dest = #dest, threats = nEnemy, ownThreats = nOwn, roe = roe and 1 or 0, rwr = rwr and 1 or 0 }
    end,
}
