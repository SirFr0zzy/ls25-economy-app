-- FS25_WirtschaftBridge
-- Schreibt Spielzeit und Datum regelmäßig nach
--   <Benutzerprofil>/modSettings/FS25_WirtschaftBridge/state.xml
-- Mods dürfen in LS25 keine Ports öffnen; die mitgelieferte Bridge (ls25-mod/bridge)
-- liest diese Datei und stellt sie als HTTP-API bereit.
--
-- Einstellungen: modSettings/FS25_WirtschaftBridge/settings.xml (wird beim ersten Start angelegt)
--   <settings intervalSeconds="5"/>

WirtschaftBridge = {}
WirtschaftBridge.DIR = getUserProfileAppPath() .. "modSettings/FS25_WirtschaftBridge/"
WirtschaftBridge.STATE_FILE = WirtschaftBridge.DIR .. "state.xml"
WirtschaftBridge.SETTINGS_FILE = WirtschaftBridge.DIR .. "settings.xml"
WirtschaftBridge.DEFAULT_INTERVAL_SECONDS = 5

WirtschaftBridge.intervalMs = WirtschaftBridge.DEFAULT_INTERVAL_SECONDS * 1000
WirtschaftBridge.timer = 0
WirtschaftBridge.errorLogged = false

local function log(text)
    print("[WirtschaftBridge] " .. text)
end

function WirtschaftBridge:loadMap(name)
    createFolder(getUserProfileAppPath() .. "modSettings/")
    createFolder(self.DIR)
    self:loadSettings()
    -- Direkt beim ersten update() schreiben
    self.timer = self.intervalMs
    log(string.format("aktiv – schreibe alle %d s nach %s", self.intervalMs / 1000, self.STATE_FILE))
end

function WirtschaftBridge:loadSettings()
    if fileExists(self.SETTINGS_FILE) then
        local xmlFile = XMLFile.load("wirtschaftBridgeSettings", self.SETTINGS_FILE)
        if xmlFile ~= nil then
            local seconds = xmlFile:getInt("settings#intervalSeconds")
            if seconds ~= nil and seconds >= 1 then
                self.intervalMs = seconds * 1000
            end
            xmlFile:delete()
        end
        return
    end

    local xmlFile = XMLFile.create("wirtschaftBridgeSettings", self.SETTINGS_FILE, "settings")
    if xmlFile ~= nil then
        xmlFile:setInt("settings#intervalSeconds", self.DEFAULT_INTERVAL_SECONDS)
        xmlFile:save()
        xmlFile:delete()
    end
end

function WirtschaftBridge:update(dt)
    self.timer = self.timer + dt
    if self.timer < self.intervalMs then
        return
    end
    self.timer = 0

    local ok, err = pcall(self.writeState, self)
    -- Fehler nur einmal loggen, damit das Log nicht vollläuft
    if not ok and not self.errorLogged then
        self.errorLogged = true
        log("Fehler beim Schreiben: " .. tostring(err))
    end
end

function WirtschaftBridge:writeState()
    local mission = g_currentMission
    local env = mission ~= nil and mission.environment or nil
    if env == nil then
        return
    end

    -- Erst alle Werte berechnen (hier können Fehler auftreten), dann die Datei öffnen –
    -- so bleibt bei einem Fehler kein XML-Handle offen.
    local dayTimeMs = math.floor(env.dayTime or 0)
    local totalMinutes = math.floor(dayTimeMs / 60000)
    local monotonicDay = env.currentMonotonicDay or 0
    local values = {
        { "setInt", "state#version", 1 },

        { "setInt", "state.time#hour", math.floor(totalMinutes / 60) % 24 },
        { "setInt", "state.time#minute", totalMinutes % 60 },
        { "setInt", "state.time#dayTimeMs", dayTimeMs },
        { "setFloat", "state.time#timeScale", mission:getEffectiveTimeScale() or 1 },

        -- Eine Periode ist ein Monat (Periode 1 = März)
        { "setInt", "state.date#day", env.currentDay or 0 },
        { "setInt", "state.date#monotonicDay", monotonicDay },
        { "setInt", "state.date#period", env.currentPeriod or 0 },
        { "setInt", "state.date#dayInPeriod", env:getDayInPeriodFromDay(monotonicDay) or 0 },
        { "setInt", "state.date#daysPerPeriod", env.daysPerPeriod or 1 },
        { "setInt", "state.date#year", env.currentYear or 0 },
    }

    local xmlFile = XMLFile.create("wirtschaftBridgeState", self.STATE_FILE, "state")
    if xmlFile == nil then
        return
    end
    for _, v in ipairs(values) do
        xmlFile[v[1]](xmlFile, v[2], v[3])
    end
    xmlFile:save()
    xmlFile:delete()
end

addModEventListener(WirtschaftBridge)
