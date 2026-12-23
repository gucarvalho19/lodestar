-- Lodestar copilot: extra operations on the loaded PoB2 build. Loaded once per Lua state after bridge.lua, and only
-- reached through main/src/copilot/engine/host-handlers.cjs. bridge.lua stays untouched (upstream keeps it).
-- Operations that mutate the build (passives_eval, gem_swap_eval) never restore it themselves: the host unloads the
-- build afterwards, so the next request re-parses the XML file and no half-restored state can leak.

local json = require("dkjson")
local M = {}

local SETTLE_MAX_FRAMES = 4

local function recalc()
	for _ = 1, SETTLE_MAX_FRAMES do
		local level = build.characterLevel
		build.buildFlag = true
		runCallback("OnFrame")
		if build.characterLevel == level and not build.buildFlag then
			return
		end
	end
end

-- Calls the inherited bridge (same JSON protocol the host uses), so metrics come from its collect_metrics.
local function bridge_call(method, params)
	local reply = json.decode(poe2value_dispatch(json.encode({ id = 0, method = method, params = params or {} })))
	if not reply or not reply.ok then
		error((reply and reply.error) or { code = "CALC_FAILED", message = "bridge call failed: " .. tostring(method) })
	end
	return reply.result
end

local function plain(v)
	local t = type(v)
	return t == "number" or t == "boolean" or t == "string"
end

-- PoB's config option list (same table ConfigTab uses, cached by require).
local VAR_BY_NAME
local function config_var(k)
	if not VAR_BY_NAME then
		VAR_BY_NAME = {}
		local ok, varList = pcall(require, "Modules.ConfigOptions")
		for _, vd in ipairs(ok and varList or {}) do
			if vd.var then
				VAR_BY_NAME[vd.var] = vd
			end
		end
	end
	return VAR_BY_NAME[k]
end

-- The value a fresh PoB config set holds for k (ConfigTab:NewConfigSet): list default entry, else defaultState (may be nil).
local function config_default(vd)
	if vd.defaultIndex and vd.list and vd.list[vd.defaultIndex] then
		return vd.list[vd.defaultIndex].val
	end
	return vd.defaultState
end

local function sync_list_control(k, v)
	local control = build.configTab.varControls and build.configTab.varControls[k]
	if control and control.list then
		for i, item in ipairs(control.list) do
			if item.val == v then
				control.selIndex = i
				return
			end
		end
	end
end

local function trim(v)
	return (tostring(v or ""):gsub("^%s+", ""):gsub("%s+$", ""))
end

-- ---- Hypothetical modifiers: PoB2's own "Custom Modifiers" box (ConfigTab customModsList) -----------------------------
-- Two blocks belong to Lodestar: HYPO_TITLE is part of a change set (it is saved with the build when the change is saved
-- on a branch) and SCENARIO_TITLE is the scenario a measurement runs under (never saved). The player's own blocks are
-- left as they are. A line only goes into a block when modLib.parseMod reads all of it, which is exactly the test
-- ConfigTab:BuildModList applies before counting a line; every other line is reported and never counted.
local HYPO_TITLE = "Lodestar hypothetical"
local SCENARIO_TITLE = "Lodestar scenario"
-- The quest reward group engine/quest-rewards.cjs writes (BLOCK_TITLE there).
local QUEST_BLOCK_TITLE = "Quest rewards (Lodestar)"
local MAX_MOD_LINES = 40

local function custom_blocks()
	local tab = build.configTab
	local set = tab.configSets and tab.configSets[tab.activeConfigSetId]
	if not set then return nil end
	set.customModsList = set.customModsList or {}
	return set.customModsList
end

local function mod_brief(mod)
	local value = mod.value
	if type(value) ~= "number" and type(value) ~= "boolean" and type(value) ~= "string" then
		local ok, text = pcall(modLib.formatValue, value)
		value = ok and text or nil
	end
	local row = { name = mod.name, type = mod.type, value = value }
	local ok, tags = pcall(modLib.formatTags, mod)
	if ok and type(tags) == "string" and tags ~= "" and tags ~= "-" then row.conditions = tags end
	return row
end

-- status recognized: PoB2 turned the whole line into modifiers. unsupported + reason: NOT_RECOGNIZED (PoB2 does not know
-- the line), PARTLY_RECOGNIZED (it read a part and left `unparsed`; PoB2 itself ignores such a line), NOT_MODELLED (PoB2
-- knows the line and lists it as not supported by its calculations), NO_EFFECT (known line with nothing to calculate),
-- PARSER_ERROR, EMPTY.
local function classify_mod_line(raw)
	local line = trim(StripEscapes(tostring(raw or "")))
	local row = { line = line, status = "unsupported" }
	if line == "" then
		row.reason = "EMPTY"
		return row
	end
	local ok, mods, extra = pcall(modLib.parseMod, line)
	if not ok then
		row.reason = "PARSER_ERROR"
	elseif not mods then
		row.reason = "NOT_RECOGNIZED"
	elseif extra then
		if #mods == 0 then
			row.reason = "NOT_MODELLED"
		else
			row.reason = "PARTLY_RECOGNIZED"
			row.unparsed = trim(extra)
		end
	elseif #mods == 0 then
		row.reason = "NO_EFFECT"
	else
		row.status = "recognized"
		row.parsed = {}
		for i = 1, math.min(#mods, 6) do
			if type(mods[i]) == "table" then row.parsed[#row.parsed + 1] = mod_brief(mods[i]) end
		end
	end
	return row
end

local function find_block(title)
	local list = custom_blocks()
	for i, block in ipairs(list or {}) do
		if block.title == title then return block, i, list end
	end
	return nil, nil, list
end

local function block_lines(title)
	local block = find_block(title)
	local out = {}
	if block and block.enabled ~= false then
		for line in tostring(block.text or ""):gmatch("[^\n]+") do
			local t = trim(line)
			if t ~= "" then out[#out + 1] = t end
		end
	end
	return out
end

local function set_block(title, lines)
	local block, index, list = find_block(title)
	if not list then return end
	if #lines == 0 then
		if block then table.remove(list, index) end
		-- PoB2 always keeps one block (ConfigTab does the same when the last one is removed).
		if #list == 0 then list[1] = { title = "Default", enabled = true, text = "" } end
		return
	end
	if not block then
		block = { title = title }
		list[#list + 1] = block
	end
	block.enabled = true
	block.text = table.concat(lines, "\n")
end

-- Classifies `lines` and writes the recognized ones into the block (mode add keeps what the block already has).
local function write_custom_lines(title, lines, mode)
	local rows, keep, recognized = {}, {}, 0
	if mode == "add" then keep = block_lines(title) end
	for _, raw in ipairs(lines or {}) do
		if #rows >= MAX_MOD_LINES then break end
		local row = classify_mod_line(raw)
		rows[#rows + 1] = row
		if row.status == "recognized" then
			recognized = recognized + 1
			if #keep < MAX_MOD_LINES then keep[#keep + 1] = row.line end
		end
	end
	set_block(title, keep)
	return rows, recognized, keep
end

-- Every custom modifier block of the build, line by line, with what PoB2 makes of each line.
local function custom_blocks_report()
	local out = {}
	for _, block in ipairs(custom_blocks() or {}) do
		local lines = {}
		for line in tostring(block.text or ""):gmatch("[^\n]+") do
			if trim(line) ~= "" and #lines < MAX_MOD_LINES then lines[#lines + 1] = classify_mod_line(line) end
		end
		if #lines > 0 then
			out[#out + 1] = {
				title = block.title or "Default",
				enabled = block.enabled ~= false,
				origin = block.title == HYPO_TITLE and "hypothetical" or block.title == SCENARIO_TITLE and "scenario" or "build",
				lines = lines,
			}
		end
	end
	return out
end

-- Where a character of `level` stands in the campaign, by the rule PoB2 itself uses to estimate progress
-- (buildMode:EstimatePlayerProgress over build.acts, which comes from Data/QuestRewards.lua): the act, the quest passive
-- points already earned and the elemental resistance penalty PoB2 lists for that act.
local function progress_at(level)
	local acts = build.acts or { { level = 1, questPoints = 0 } }
	local max_acts = build.maxActs or #acts
	local act = 1
	while act < max_acts and level > acts[act + 1].level do
		act = act + 1
	end
	local vd = config_var("resistancePenalty")
	local penalty = nil
	if vd and vd.list and #vd.list > 0 then
		local entry = vd.list[math.min(act, #vd.list)]
		if act >= max_acts then entry = vd.list[#vd.list] end
		penalty = entry and entry.val
	end
	return {
		act = act < max_acts and act or nil,
		endgame = act >= max_acts,
		quest_points = acts[act].questPoints or 0,
		resistance_penalty = penalty,
	}
end

-- Simulation config: raw PoB Configuration inputs. set = { key = value }, unset = { key, ... } (back to PoB's default,
-- as when the build's XML does not mention the option). Unknown keys are reported, not applied.
-- custom_mods = { line, ... }: hypothetical modifier lines of the scenario (never saved). campaign_level: the enemy and
-- the resistance penalty of a character of that level in the campaign (progress_at).
function M.apply_config(params)
	local input = build.configTab.input
	local changed, unknown = 0, {}
	local campaign = nil
	local campaign_level = tonumber(params.campaign_level)
	if campaign_level then
		campaign_level = math.max(1, math.min(100, math.floor(campaign_level)))
		local at = progress_at(campaign_level)
		local enemy_level = math.min(campaign_level, data.misc.MaxEnemyLevel or campaign_level)
		input.enemyIsBoss = "None"
		sync_list_control("enemyIsBoss", "None")
		input.enemyLevel = enemy_level
		for _, k in ipairs({ "enemyFireResist", "enemyColdResist", "enemyLightningResist", "enemyChaosResist" }) do
			input[k] = nil
		end
		if at.resistance_penalty ~= nil then
			input.resistancePenalty = at.resistance_penalty
			sync_list_control("resistancePenalty", at.resistance_penalty)
		end
		campaign = { level = campaign_level, act = at.act, endgame = at.endgame, enemy_level = enemy_level, resistance_penalty = at.resistance_penalty }
		changed = changed + 1
	end
	for k, v in pairs(params.set or {}) do
		local vd = config_var(k)
		if not vd then
			unknown[#unknown + 1] = k
		elseif plain(v) then
			input[k] = v
			sync_list_control(k, v)
			changed = changed + 1
		end
	end
	for _, k in ipairs(params.unset or {}) do
		local vd = config_var(k)
		if not vd then
			unknown[#unknown + 1] = k
		else
			input[k] = config_default(vd)
			sync_list_control(k, input[k])
			changed = changed + 1
		end
	end
	local custom = nil
	if type(params.custom_mods) == "table" and #params.custom_mods > 0 then
		custom = write_custom_lines(SCENARIO_TITLE, params.custom_mods, "replace")
		changed = changed + 1
	end
	-- Twice: the boss option sets enemy placeholders that UpdateLevel reads at the start of the next pass (the GUI
	-- converges the same way over frames).
	build.configTab:BuildModList()
	build.configTab:BuildModList()
	build.buildFlag = true
	runCallback("OnFrame")
	recalc()
	table.sort(unknown)
	return { changed = changed, unknown = unknown, custom = custom, campaign = campaign }
end

function M.get_config()
	local out = {}
	for k, v in pairs(build.configTab.input or {}) do
		if plain(v) then
			out[k] = v
		end
	end
	return { input = out, custom_modifiers = custom_blocks_report() }
end

-- Every option of PoB2's Configuration tab (Modules/ConfigOptions.lua) with its current value in the loaded build.
-- `relevant` is PoB2's own test for showing the option to this build (the control's shown()). params: all (also the
-- options PoB2 hides for this build), search (text in the label or key), section, keys (exact keys), limit.
function M.config_options(params)
	local ok, var_list = pcall(require, "Modules.ConfigOptions")
	if not ok or type(var_list) ~= "table" then
		error({ code = "CONFIG_OPTIONS_UNAVAILABLE", message = "this PoB2 has no Modules/ConfigOptions.lua list" })
	end
	local tab = build.configTab
	local input = tab.input or {}
	local placeholder = tab.placeholder or {}
	local search = trim(params.search):lower()
	local section_filter = trim(params.section):lower()
	local keys = nil
	if type(params.keys) == "table" and #params.keys > 0 then
		keys = {}
		for _, k in ipairs(params.keys) do keys[tostring(k)] = true end
	end
	local limit = math.max(1, math.min(400, math.floor(tonumber(params.limit) or 120)))
	local rows, sections, section_index = {}, {}, {}
	local total, relevant_total, matched = 0, 0, 0
	local section = ""
	for _, vd in ipairs(var_list) do
		if vd.section then
			section = StripEscapes(tostring(vd.section))
		elseif vd.var and vd.type ~= "text" and section ~= "Custom Modifiers" then
			total = total + 1
			local control = tab.varControls and tab.varControls[vd.var]
			local relevant = true
			if control and type(control.shown) == "function" then
				local shown_ok, shown = pcall(control.shown)
				relevant = shown_ok and shown and true or false
			elseif control and control.shown == false then
				relevant = false
			elseif not control then
				relevant = false
			end
			local value = input[vd.var]
			local default = config_default(vd)
			local is_set = plain(value) and value ~= default and not (default == nil and (value == false or value == 0 or value == ""))
			if relevant then relevant_total = relevant_total + 1 end
			local label = type(vd.label) == "string" and trim(StripEscapes(vd.label):gsub(":%s*$", "")) or vd.var
			local wanted
			if keys then
				wanted = keys[vd.var] == true
			else
				wanted = params.all or relevant or is_set
				if wanted and search ~= "" then
					wanted = label:lower():find(search, 1, true) ~= nil or vd.var:lower():find(search, 1, true) ~= nil
				end
				if wanted and section_filter ~= "" then wanted = section:lower():find(section_filter, 1, true) ~= nil end
			end
			if wanted then
				matched = matched + 1
				if not section_index[section] then
					section_index[section] = #sections + 1
					sections[#sections + 1] = { name = section, count = 0 }
				end
				sections[section_index[section]].count = sections[section_index[section]].count + 1
				if #rows < limit then
					local row = { key = vd.var, label = label, type = vd.type, section = section, relevant = relevant }
					if plain(value) then row.value = value end
					if plain(default) then row.default = default end
					if plain(placeholder[vd.var]) then row.placeholder = placeholder[vd.var] end
					if is_set then row.set = true end
					if vd.list then
						row.options = {}
						for i, item in ipairs(vd.list) do
							if i > 40 then break end
							row.options[#row.options + 1] = { value = item.val, label = trim(StripEscapes(tostring(item.label or ""))) }
						end
					end
					if type(vd.tooltip) == "string" then
						local tip = trim(StripEscapes(vd.tooltip):gsub("%s+", " "))
						if tip ~= "" then row.tooltip = #tip > 240 and (tip:sub(1, 240) .. "...") or tip end
					end
					if vd.ifOption then row.depends_on = type(vd.ifOption) == "table" and vd.ifOption or { vd.ifOption } end
					if vd.legacy then row.legacy = true end
					rows[#rows + 1] = row
				end
			end
		end
	end
	return {
		options = rows,
		total = total,
		relevant = relevant_total,
		matched = matched,
		truncated = matched > #rows,
		sections = sections,
		custom_modifiers = custom_blocks_report(),
		character_level = build.characterLevel,
	}
end

local function node_row(id, node)
	return {
		id = id,
		name = node.dn or node.name or "",
		type = node.type or "Normal",
		ascendancy = node.ascendancyName or nil,
		attribute = node.isAttribute and true or nil,
	}
end

-- Allocated passives without the full-tree payload of bridge get_tree_snapshot.
function M.tree_summary()
	local spec = build.spec
	local keystones, notables, ascendancy, sockets = {}, {}, {}, {}
	local normal, attribute = 0, 0
	for id, node in pairs(spec.allocNodes or {}) do
		local t = node.type or "Normal"
		if node.ascendancyName then
			if t ~= "AscendClassStart" then
				ascendancy[#ascendancy + 1] = node_row(id, node)
			end
		elseif t == "Keystone" then
			keystones[#keystones + 1] = node_row(id, node)
		elseif t == "Notable" then
			notables[#notables + 1] = node_row(id, node)
		elseif t == "Socket" or node.isJewelSocket then
			sockets[#sockets + 1] = node_row(id, node)
		elseif t ~= "ClassStart" then
			if node.isAttribute then attribute = attribute + 1 else normal = normal + 1 end
		end
	end
	local by_name = function(a, b) return a.name < b.name end
	table.sort(keystones, by_name)
	table.sort(notables, by_name)
	table.sort(ascendancy, by_name)
	local used, ascend_used = spec:CountAllocNodes()
	return {
		tree_version = spec.treeVersion,
		points_used = used,
		ascendancy_points_used = ascend_used,
		keystones = keystones,
		notables = notables,
		ascendancy_nodes = ascendancy,
		jewel_sockets = sockets,
		small_nodes = normal,
		attribute_nodes = attribute,
	}
end

-- Looks nodes up by id or exact name (case-insensitive), for the tool layer.
function M.find_nodes(params)
	local spec = build.spec
	local out = {}
	local wanted = {}
	for _, q in ipairs(params.queries or {}) do
		wanted[#wanted + 1] = { raw = q, id = tonumber(q), lower = type(q) == "string" and q:lower() or nil }
	end
	for _, w in ipairs(wanted) do
		local found = nil
		if w.id and spec.nodes[w.id] then
			found = { w.id }
		elseif w.lower then
			found = {}
			for id, node in pairs(spec.nodes) do
				local name = (node.dn or node.name or ""):lower()
				if name == w.lower then
					found[#found + 1] = id
				end
			end
		end
		local rows = {}
		for _, id in ipairs(found or {}) do
			local node = spec.nodes[id]
			local row = node_row(id, node)
			row.allocated = node.alloc and true or false
			local path = (not node.alloc) and (node.path or {}) or {}
			row.path_cost = (not node.alloc) and #path or 0
			rows[#rows + 1] = row
		end
		table.sort(rows, function(a, b) return (a.path_cost or 0) < (b.path_cost or 0) end)
		out[#out + 1] = { query = w.raw, matches = rows }
	end
	return { results = out }
end

-- Allocates (with the shortest path) and deallocates passives, then measures. The host unloads the build afterwards.
function M.passives_eval(params)
	local spec = build.spec
	local before = bridge_call("get_metrics", {}).raw
	local allocated, deallocated, skipped = {}, {}, {}
	for _, raw_id in ipairs(params.deallocate or {}) do
		local id = tonumber(raw_id)
		local node = id and spec.nodes[id]
		if not node then
			skipped[#skipped + 1] = { id = raw_id, reason = "UNKNOWN_NODE" }
		elseif not node.alloc then
			skipped[#skipped + 1] = { id = id, reason = "NOT_ALLOCATED" }
		else
			-- PoB also drops the nodes that only connected through this one (depends).
			local lost = {}
			for _, dep in ipairs(node.depends or {}) do
				if dep.alloc and dep.id ~= id then lost[#lost + 1] = dep.id end
			end
			spec:DeallocNode(node)
			deallocated[#deallocated + 1] = { id = id, name = node.dn or node.name or "", also_removed = lost }
		end
	end
	for _, raw_id in ipairs(params.allocate or {}) do
		local id = tonumber(raw_id)
		local node = id and spec.nodes[id]
		if not node then
			skipped[#skipped + 1] = { id = raw_id, reason = "UNKNOWN_NODE" }
		elseif node.alloc then
			skipped[#skipped + 1] = { id = id, reason = "ALREADY_ALLOCATED" }
		else
			local path = node.path
			if not path or #path == 0 then
				skipped[#skipped + 1] = { id = id, reason = "UNREACHABLE" }
			else
				-- The nodes the allocation really adds: node.path overstates it when an intuitive leap effect (From
				-- Nothing and the like) lets the node be allocated unconnected.
				local had = {}
				for nid in pairs(spec.allocNodes) do had[nid] = true end
				spec:AllocNode(node)
				local path_ids = {}
				for nid, n in pairs(spec.allocNodes) do
					if not had[nid] and not n.ascendancyName then path_ids[#path_ids + 1] = nid end
				end
				table.sort(path_ids)
				allocated[#allocated + 1] = { id = id, name = node.dn or node.name or "", path = path_ids, cost = #path_ids }
			end
		end
	end
	spec:BuildAllDependsAndPaths()
	recalc()
	local after = bridge_call("get_metrics", {}).raw
	local used = spec:CountAllocNodes()
	return {
		before = before,
		after = after,
		allocated = allocated,
		deallocated = deallocated,
		skipped = skipped,
		points_used = used,
	}
end

-- Normalizes an item text through PoB's parser (BuildRaw), for writing it into the build XML.
function M.normalize_item(params)
	local item = new("Item")
	local ok, err = pcall(function() item:ParseRaw(params.item_raw or "") end)
	if not ok then
		error({ code = "ITEM_PARSE_FAILED", message = tostring(err) })
	end
	if not item.base then
		error({ code = "ITEM_UNSUPPORTED", message = "item base type could not be resolved", details = { base_name = item.baseName } })
	end
	return {
		raw = item:BuildRaw(),
		name = item.name,
		base_name = item.baseName,
		rarity = item.rarity,
		type = item.type,
		primary_slot = item:GetPrimarySlot(),
	}
end

local function find_gem(name)
	local wanted = tostring(name or "")
	if wanted == "" then return nil end
	local err, gem = build.skillsTab:FindSkillGem(wanted)
	if err or not gem then return nil, err end
	return gem.id, gem
end

-- Replaces (or adds) one gem in a socket group, then measures. The host unloads the build afterwards.
function M.gem_swap_eval(params)
	local group = build.skillsTab.socketGroupList[tonumber(params.group) or -1]
	if not group then
		error({ code = "INVALID_GROUP", message = "socket group not found", details = { group = params.group } })
	end
	local before = bridge_call("get_metrics", {}).raw
	local gem_id, gem_data = find_gem(params.new_gem)
	if not gem_id then
		error({ code = "GEM_NOT_FOUND", message = tostring(gem_data or ("gem not found in PoB data: " .. tostring(params.new_gem))) })
	end
	local index = tonumber(params.gem_index)
	local old = index and group.gemList[index] or nil
	if index and not old then
		error({ code = "INVALID_GEM_INDEX", message = "gem index not found in group", details = { gem_index = index } })
	end
	local gem = {
		nameSpec = gem_data.name,
		gemId = gem_id,
		skillId = gem_data.grantedEffectId,
		level = tonumber(params.level) or (old and old.level) or 20,
		quality = tonumber(params.quality) or (old and old.quality) or 0,
		enabled = true,
		enableGlobal1 = true,
		enableGlobal2 = true,
		count = 1,
		statSet = { index = 1 },
		statSetCalcs = { index = 1 },
	}
	if old then
		group.gemList[index] = gem
	else
		group.gemList[#group.gemList + 1] = gem
	end
	build.skillsTab:ProcessSocketGroup(group)
	build.skillsTab:SetDisplayGroup(group)
	recalc()
	local after = bridge_call("get_metrics", {}).raw
	return {
		before = before,
		after = after,
		replaced = old and { name = old.nameSpec, level = old.level, quality = old.quality } or nil,
		added = { name = gem_data.name, level = gem.level, quality = gem.quality },
	}
end

-- Parity check: load the XML straight through PoB (no bridge context, no copilot overrides), the way the PoB2 GUI opens
-- the file, and return the stats PoB itself writes on save (PlayerStat/MinionStat from buildMode:Save). Mutating: the
-- host unloads the build afterwards.
function M.pristine_stats(params)
	local f, err = io.open(tostring(params.xml_path or ""), "r")
	if not f then
		error({ code = "BUILD_NOT_FOUND", message = "cannot open " .. tostring(params.xml_path), details = { err = err } })
	end
	local xml = f:read("*a")
	f:close()
	loadBuildFromXML(xml, params.xml_path)
	runCallback("OnFrame")
	recalc()
	local node = { elem = "Build", attrib = {} }
	build:Save(node)
	local player, minion = {}, {}
	for _, child in ipairs(node) do
		if type(child) == "table" and child.attrib and child.attrib.stat then
			local v = tonumber(child.attrib.value)
			if child.elem == "PlayerStat" then
				player[child.attrib.stat] = v
			elseif child.elem == "MinionStat" then
				minion[child.attrib.stat] = v
			end
		end
	end
	return { player = player, minion = minion }
end

-- Diagnostics: Lua heap in KB, optionally after a full collection.
function M.lua_memory(params)
	local before = collectgarbage("count")
	local t0 = os.clock()
	if params.collect then
		collectgarbage("collect")
	end
	return { before_kb = before, after_kb = collectgarbage("count"), gc_ms = (os.clock() - t0) * 1000 }
end

-- ---- limited searches, plan data and BuildPlanner export ---------------------------------------------------------------
-- The searches measure candidates with PoB's own "misc calculator" (calcsTab:GetMiscCalculator), the same calculator
-- PoB uses to sort gems by DPS and to compute node power: one full calculation per candidate, without rebuilding the
-- build. support_search and passive_search change the build while they run (gems put in and taken out, passives
-- allocated for real by the greedy steps), so the host unloads the build afterwards.

-- CPU seconds are wall time here: the Lua state runs one call at a time on one thread.
local function elapsed_ms(t0)
	return (os.clock() - t0) * 1000
end

-- Raw metrics (bridge collect_metrics field names) of a calculator output: the bridge reads mainOutput, so the output is
-- swapped in for the duration of the call.
local function metrics_of(output)
	local tab = build.calcsTab
	local saved = tab.mainOutput
	tab.mainOutput = output
	local ok, res = pcall(bridge_call, "get_metrics", {})
	tab.mainOutput = saved
	if not ok then
		error(res, 0)
	end
	return res.raw or {}
end

local function pick(raw, fields)
	if not fields then return raw end
	local out = {}
	for _, k in ipairs(fields) do
		if raw[k] ~= nil then out[k] = raw[k] end
	end
	return out
end

local function metric_value(raw, field)
	local v = raw and raw[field]
	return type(v) == "number" and v or nil
end

local function rel_change(after, before)
	if not after or not before or before == 0 then return nil end
	return (after - before) / math.abs(before)
end

-- Defense yardstick: PoB's TotalEHP when it was computed, else life + energy shield.
local function defense_value(raw)
	local ehp = metric_value(raw, "TotalEHP")
	if ehp and ehp > 0 then return ehp end
	local pool = (metric_value(raw, "Life") or 0) + (metric_value(raw, "EnergyShield") or 0)
	return pool > 0 and pool or nil
end

-- Objective score of a candidate against the base: damage = relative change of the damage metric, defense = relative
-- change of the defense yardstick, balanced = their mean. Returns score, damage change, defense change.
local function objective_score(objective, field, base, raw)
	local d = rel_change(metric_value(raw, field), metric_value(base, field))
	local e = rel_change(defense_value(raw), defense_value(base))
	if objective == "defense" then return e or 0, d, e end
	if objective == "balanced" then return ((d or 0) + (e or 0)) / 2, d, e end
	return d or 0, d, e
end

local function group_active_skill(group)
	local list = group and group.displaySkillList
	if not list or #list == 0 then return nil end
	return list[tonumber(group.mainActiveSkill) or 1] or list[1]
end

local function gem_name(gem)
	return (gem.gemData and gem.gemData.name) or gem.nameSpec or "?"
end

local function is_support_instance(gem)
	return gem.gemData and gem.gemData.grantedEffect and gem.gemData.grantedEffect.support and true or false
end

-- Gems the loaded PoB2 could not resolve: no gem data and no granted effect. This happens when a PoB2 update renames,
-- merges or removes a gem the build was saved with (PoB2 0.26.0 dropped "Lightning Penetration" for "Elemental
-- Penetration", with another variant id). PoB2 keeps the slot with an error message and counts nothing for it.
local function is_unrecognized_gem(gem)
	return not gem.gemData and not gem.grantedEffect and type(gem.nameSpec) == "string" and gem.nameSpec:match("%S") ~= nil
end

local function unrecognized_gems_in(groups)
	local out = {}
	for group_index, group in ipairs(groups or {}) do
		for gem_index, gem in ipairs(group.gemList or {}) do
			if is_unrecognized_gem(gem) then
				out[#out + 1] = { group = group_index, gem_index = gem_index, name = gem.nameSpec, enabled = gem.enabled ~= false, message = gem.errMsg }
			end
		end
	end
	return out
end

function M.unrecognized_gems()
	return { gems = unrecognized_gems_in(build.skillsTab and build.skillsTab.socketGroupList) }
end

-- ---- Skill groups: one numbering (D35 item e, 2026-12-21) ------------------------------------------------------------
-- The number of a skill group everywhere (tools, changes, Full DPS) is its position in the list PoB2 calculates:
-- build.skillsTab.socketGroupList after the build is loaded. That list is not the file's list: when PoB2 calculates it
-- folds a group an item or a passive grants into the player's group with the same skill (the player's group takes the
-- source; with two such groups the fold can take two calculations, CalcSetup.lua), creates the groups of weapon
-- default attacks and drops granted groups whose source is gone. So that a group
-- of the file PoB2 does not calculate stays visible, the groups SkillsTab:LoadSkill reads are numbered as they come out
-- of the file (per skill set) before any calculation: a group of the list either came from a file position or was made
-- by PoB2 or by a lab change. Nothing of this is written to the build: the marks live in weak tables of this process.
local GROUP_FILE = setmetatable({}, { __mode = "k" }) -- group table -> its file entry
local FILE_GROUPS = setmetatable({}, { __mode = "k" }) -- skillsTab -> { [skill set id] = { file entries in order } }

local function live_gem_name(gem)
	if gem.gemData and gem.gemData.name then return gem.gemData.name end
	if type(gem.nameSpec) == "string" and gem.nameSpec:match("%S") then return gem.nameSpec end
	local effect = gem.grantedEffect or (gem.skillId and type(data) == "table" and data.skills and data.skills[gem.skillId])
	return (effect and effect.name) or gem.skillId or "?"
end

local function gem_rows(group)
	local rows = {}
	for gem_index, gem in ipairs(group.gemList or {}) do
		rows[#rows + 1] = {
			gem_index = gem_index,
			name = live_gem_name(gem),
			support = is_support_instance(gem),
			level = tonumber(gem.level),
			quality = tonumber(gem.quality),
			enabled = gem.enabled ~= false,
			unrecognized = is_unrecognized_gem(gem) or nil,
		}
	end
	return rows
end

local function first_skill_id(group)
	local gem = group and group.gemList and group.gemList[1]
	return gem and (gem.skillId or (gem.gemData and gem.gemData.grantedEffectId)) or nil
end

-- A string attribute of the file, or nil when it is missing or empty.
local function said(v) return type(v) == "string" and v ~= "" and v or nil end

local function install_file_positions()
	local classes = common and common.classes
	if not classes then return false end
	if not classes.SkillsTab and type(LoadModule) == "function" then pcall(LoadModule, "Classes/SkillsTab") end
	local class = classes.SkillsTab
	if not class or type(class.LoadSkill) ~= "function" or type(class.Load) ~= "function" then return false end
	if rawget(class, "lodestarFilePositions") then return true end
	local load, load_skill = class.Load, class.LoadSkill
	class.Load = function(self, ...)
		FILE_GROUPS[self] = {}
		return load(self, ...)
	end
	class.LoadSkill = function(self, node, skillSetId, ...)
		local result = load_skill(self, node, skillSetId, ...)
		local sets = FILE_GROUPS[self]
		local set = sets and self.skillSets and self.skillSets[skillSetId]
		if not set or type(node) ~= "table" or node.elem ~= "Skill" then return result end
		local entries = sets[skillSetId] or {}
		sets[skillSetId] = entries
		local attrib = node.attrib or {}
		local removed = attrib.removed == "true"
		local group
		if removed then
			local key = (attrib.removedSource or "") .. "\0" .. (attrib.removedSlot or "") .. "\0" .. (attrib.removedSkillId or "")
			group = set.removedSocketGroupList and set.removedSocketGroupList[key]
		else
			group = set.socketGroupList[#set.socketGroupList]
		end
		-- What the file says, copied now: PoB2 changes the group itself when it calculates (sources, merged supports).
		-- A removed group is the player's setup (supports, label) of a skill an item or a passive granted, kept after the
		-- source left: PoB2 holds it without source and without the skill gem, and puts it back with the skill gem first
		-- when the source returns (CalcSetup.lua). The file names the source, the slot and the skill: the entry shows the
		-- group as PoB2 would then, the granted skill first.
		local entry = {
			position = #entries + 1,
			set = skillSetId,
			removed = removed or nil,
			source = removed and said(attrib.removedSource) or (group and group.source) or nil,
			slot = removed and said(attrib.removedSlot) or (group and group.slot) or nil,
			label = group and group.label or "",
			enabled = group and group.enabled and true or false,
			skill_id = removed and said(attrib.removedSkillId) or first_skill_id(group),
			gems = group and gem_rows(group) or {},
		}
		if removed and entry.skill_id then
			local effect = type(data) == "table" and data.skills and data.skills[entry.skill_id]
			table.insert(entry.gems, 1, { name = (effect and effect.name) or entry.skill_id, support = false, enabled = true })
			for gem_index, row in ipairs(entry.gems) do row.gem_index = gem_index end
		end
		entries[#entries + 1] = entry
		if group then GROUP_FILE[group] = entry end
		return result
	end
	rawset(class, "lodestarFilePositions", true)
	return true
end
local FILE_POSITIONS = install_file_positions()

-- Why PoB2 does not calculate a group of the file, and the group of the list that now carries its skill.
--   MERGED: folded into another group with the same source or the same granted skill (merged_into).
--   SOURCE_GONE: granted by an item or a passive the build no longer has.
--   DROPPED: PoB2 did not keep it, and no group of the list carries its skill.
local function why_not_loaded(entry, list)
	local by_source, by_skill
	for index, group in ipairs(list) do
		if entry.source and group.source == entry.source and (not entry.slot or group.slot == entry.slot) then
			by_source = by_source or index
		end
		if entry.skill_id and group.source and first_skill_id(group) == entry.skill_id then by_skill = by_skill or index end
	end
	local target = by_source or by_skill
	if target and not entry.removed then return "MERGED", target end
	if entry.removed or entry.source then return "SOURCE_GONE", nil end
	return "DROPPED", nil
end

-- The skill groups of the active skill set as PoB2 calculates them (`group` is the number every tool takes), and the
-- groups of the build file PoB2 does not calculate (`unloaded`, by their position in the file).
function M.skill_groups()
	local tab = build.skillsTab
	local list = tab.socketGroupList
	local set_id = tab.activeSkillSetId
	local main = build.mainSocketGroup
	local seen = {}
	local groups = {}
	for index, group in ipairs(list) do
		local entry = GROUP_FILE[group]
		if entry and entry.set == set_id then seen[entry.position] = true else entry = nil end
		groups[#groups + 1] = {
			group = index,
			label = group.label or "",
			enabled = group.enabled ~= false,
			main = index == main,
			source = group.source and tostring(group.source) or nil,
			slot = group.slot and tostring(group.slot) or nil,
			file_position = entry and entry.position or nil,
			gems = gem_rows(group),
		}
	end
	local entries = FILE_GROUPS[tab] and FILE_GROUPS[tab][set_id]
	local unloaded = {}
	for _, entry in ipairs(entries or {}) do
		if not seen[entry.position] then
			local reason, merged_into = why_not_loaded(entry, list)
			unloaded[#unloaded + 1] = {
				file_position = entry.position,
				reason = reason,
				merged_into = merged_into,
				label = entry.label,
				enabled = entry.enabled,
				source = entry.source and tostring(entry.source) or nil,
				slot = entry.slot and tostring(entry.slot) or nil,
				gems = entry.gems,
			}
		end
	end
	return { main = main, groups = groups, unloaded = unloaded, file_checked = entries ~= nil, hooked = FILE_POSITIONS }
end

-- What a lab change found in the group it was sent to: the first gem and every gem, after the change.
local function group_brief(group)
	local gems = {}
	for _, gem in ipairs(group.gemList or {}) do gems[#gems + 1] = live_gem_name(gem) end
	return gems[1] or (group.label ~= "" and group.label) or "", gems
end

local function new_gem_instance(gem_data)
	local skillsTab = build.skillsTab
	local gem = {
		level = gem_data.naturalMaxLevel,
		quality = skillsTab.defaultGemQuality or 0,
		count = 1,
		enabled = true,
		enableGlobal1 = true,
		enableGlobal2 = true,
		gemId = gem_data.id,
		nameSpec = gem_data.name,
		skillId = gem_data.grantedEffectId,
		gemData = gem_data,
	}
	gem.level = skillsTab:ProcessGemLevel(gem_data)
	return gem
end

-- Support gems of one socket group, tried one at a time (and in small pairs) against the group's active skill.
-- params: group, metric, objective, candidates (ordered names, optional), max_candidates, max_supports, combo,
-- time_limit_ms, fields.
function M.support_search(params)
	local t0 = os.clock()
	local limit_ms = tonumber(params.time_limit_ms) or 20000
	local skillsTab = build.skillsTab
	local gi = tonumber(params.group) or build.mainSocketGroup
	local group = skillsTab.socketGroupList[gi]
	if not group then
		error({ code = "INVALID_GROUP", message = "socket group not found", details = { group = params.group } })
	end
	local main_before = build.mainSocketGroup
	if build.mainSocketGroup ~= gi then
		build.mainSocketGroup = gi
		recalc()
	end
	local active = group_active_skill(group)
	if not active then
		error({ code = "NO_ACTIVE_SKILL", message = "the socket group has no active skill PoB can calculate", details = { group = gi } })
	end
	local active_gem = active.activeEffect and active.activeEffect.srcInstance
	local metric = tostring(params.metric or "CombinedDPS")
	local objective = tostring(params.objective or "damage")
	local fields = params.fields
	local use_full = metric == "FullDPS"
	local calcFunc = build.calcsTab:GetMiscCalculator()
	-- Same acceleration PoB's gem sorter uses, except gem requirements, which change with the support.
	local fast = { nodeAlloc = true, requirementsItems = true, requirementsGems = false, skipEHP = objective == "damage" }
	local function measure()
		return metrics_of(calcFunc(nil, use_full, fast))
	end
	local base = measure()

	-- Current supports and what each one adds (measured by disabling it).
	local current, families, current_names = {}, {}, {}
	local support_count = 0
	for idx, gem in ipairs(group.gemList) do
		if gem ~= active_gem and is_support_instance(gem) and gem.enabled ~= false then
			support_count = support_count + 1
			gem.enabled = false
			local without = measure()
			gem.enabled = true
			local score = objective_score(objective, metric, without, base)
			current[#current + 1] = {
				index = idx,
				name = gem_name(gem),
				level = gem.level,
				quality = gem.quality,
				family = gem.gemData.gemFamily,
				contribution = score,
				without = pick(without, fields),
			}
			families[gem.gemData.gemFamily or gem_name(gem)] = idx
			current_names[gem_name(gem):lower()] = true
		end
	end
	table.sort(current, function(a, b) return (a.contribution or 0) < (b.contribution or 0) end)

	-- Supports used by other groups (PoE2 may limit a support gem to one skill; reported, not filtered).
	local used_elsewhere = {}
	for other_index, other in ipairs(skillsTab.socketGroupList) do
		if other_index ~= gi then
			for _, gem in ipairs(other.gemList or {}) do
				if is_support_instance(gem) and gem.enabled ~= false then
					local key = gem_name(gem):lower()
					used_elsewhere[key] = used_elsewhere[key] or {}
					table.insert(used_elsewhere[key], other.label ~= "" and other.label or ("group " .. other_index))
				end
			end
		end
	end

	-- Candidate list: PoB's own compatibility check, caller's order first (knowledge ranking), then by name.
	local compatible, by_name = {}, {}
	for _, gd in pairs(data.gems) do
		local ge = gd.grantedEffect
		if ge and ge.support and not ge.fromItem and not ge.fromTree and gd.name and not current_names[gd.name:lower()] then
			local ok, can = pcall(calcLib.canGrantedEffectSupportActiveSkill, ge, active)
			if ok and can and not by_name[gd.name:lower()] then
				by_name[gd.name:lower()] = gd
				compatible[#compatible + 1] = gd
			end
		end
	end
	local ordered, seen = {}, {}
	for _, name in ipairs(params.candidates or {}) do
		local gd = by_name[tostring(name):lower()]
		if gd and not seen[gd] then
			seen[gd] = true
			ordered[#ordered + 1] = gd
		end
	end
	table.sort(compatible, function(a, b) return a.name < b.name end)
	for _, gd in ipairs(compatible) do
		if not seen[gd] then
			seen[gd] = true
			ordered[#ordered + 1] = gd
		end
	end
	local max_candidates = tonumber(params.max_candidates) or 40
	local max_supports = tonumber(params.max_supports) or 5
	local free = math.max(0, max_supports - support_count)
	local weakest = current[1]
	local mode = free > 0 and "add" or (weakest and "replace" or "add")

	local function with_gems(adds, replaces, fn)
		local saved = {}
		for i, gd in ipairs(replaces) do
			saved[i] = group.gemList[gd.index]
			group.gemList[gd.index] = new_gem_instance(gd.gem_data)
		end
		local n = #group.gemList
		for _, gd in ipairs(adds) do
			group.gemList[#group.gemList + 1] = new_gem_instance(gd)
		end
		local ok, res = pcall(fn)
		for i = #group.gemList, n + 1, -1 do
			group.gemList[i] = nil
		end
		for i, gd in ipairs(replaces) do
			group.gemList[gd.index] = saved[i]
		end
		if not ok then error(res, 0) end
		return res
	end

	local results, skipped = {}, {}
	local evaluated, truncated = 0, false
	for _, gd in ipairs(ordered) do
		if evaluated >= max_candidates then
			truncated = true
			break
		end
		if elapsed_ms(t0) > limit_ms then
			truncated = true
			break
		end
		local fam = gd.gemFamily
		local clash = fam and families[fam]
		if clash and not (mode == "replace" and weakest and clash == weakest.index) then
			skipped[#skipped + 1] = { name = gd.name, reason = "SAME_FAMILY", family = fam }
		else
			local adds, reps = {}, {}
			if mode == "add" then adds = { gd } else reps = { { index = weakest.index, gem_data = gd } } end
			local ok, raw = pcall(with_gems, adds, reps, measure)
			evaluated = evaluated + 1
			if ok then
				local score, d, e = objective_score(objective, metric, base, raw)
				results[#results + 1] = {
					name = gd.name,
					family = fam,
					level = new_gem_instance(gd).level,
					mode = mode,
					replaces = mode == "replace" and weakest.name or nil,
					score = score,
					damage_change = d,
					defense_change = e,
					used_elsewhere = used_elsewhere[gd.name:lower()],
					lineage = gd.tags and gd.tags.lineage and true or nil,
					after = pick(raw, fields),
				}
			else
				skipped[#skipped + 1] = { name = gd.name, reason = "CALC_FAILED", message = type(raw) == "table" and raw.message or tostring(raw) }
			end
		end
	end
	table.sort(results, function(a, b) return a.score > b.score end)

	-- Small combinations: pairs among the best singles (two free slots: add both; one: add the better, replace the
	-- weakest with the other; none: replace the two weakest).
	local combos = {}
	local pairs_evaluated = 0
	if params.combo and #results >= 2 then
		local top = {}
		for i = 1, math.min(5, #results) do top[i] = by_name[results[i].name:lower()] end
		local combo_mode = free >= 2 and "add" or (free == 1 and "mixed" or "replace")
		if combo_mode ~= "replace" or #current >= 2 then
			for i = 1, #top - 1 do
				for j = i + 1, #top do
					if elapsed_ms(t0) > limit_ms then
						truncated = true
						break
					end
					local a, b = top[i], top[j]
					if not (a.gemFamily and a.gemFamily == b.gemFamily) then
						local adds, reps, replaced = {}, {}, {}
						if combo_mode == "add" then
							adds = { a, b }
						elseif combo_mode == "mixed" then
							adds = { a }
							reps = { { index = weakest.index, gem_data = b } }
							replaced = { weakest.name }
						else
							reps = { { index = current[1].index, gem_data = a }, { index = current[2].index, gem_data = b } }
							replaced = { current[1].name, current[2].name }
						end
						local ok, raw = pcall(with_gems, adds, reps, measure)
						pairs_evaluated = pairs_evaluated + 1
						if ok then
							local score, d, e = objective_score(objective, metric, base, raw)
							combos[#combos + 1] = { names = { a.name, b.name }, mode = combo_mode, replaces = replaced, score = score, damage_change = d, defense_change = e, after = pick(raw, fields) }
						end
					end
				end
			end
			table.sort(combos, function(x, y) return x.score > y.score end)
		end
	end

	build.mainSocketGroup = main_before
	return {
		group = {
			index = gi,
			label = group.label or "",
			active_skill = active_gem and gem_name(active_gem) or (active.activeEffect and active.activeEffect.grantedEffect and active.activeEffect.grantedEffect.name) or "?",
			is_main = main_before == gi,
			support_count = support_count,
		},
		metric = metric,
		objective = objective,
		mode = mode,
		max_supports = max_supports,
		base = pick(base, fields),
		current = current,
		results = results,
		combos = combos,
		skipped = skipped,
		compatible_total = #ordered,
		evaluated = evaluated,
		pairs_evaluated = pairs_evaluated,
		truncated = truncated,
		time_ms = elapsed_ms(t0),
		time_limit_ms = limit_ms,
	}
end

-- ---- scale table: how much of each stat a build needs for a gain (D42) ------------------------------------------------
-- Each stat is one modifier line with {n} for the amount. A line is written into a block of PoB2's own Custom Modifiers
-- box (the same reading as the hypothetical modifiers above: only a line modLib.parseMod reads whole is counted) and
-- measured with the misc calculator. The block is taken out and the config mod list rebuilt before the call returns,
-- error or not, so the loaded build is left exactly as it was and the host does not unload it.
local PROBE_TITLE = "Lodestar scale probe"
local SCALE_EPS = 1e-6
local SCALE_DAMAGE_TYPES = { "Physical", "Fire", "Cold", "Lightning", "Chaos" }
local SCALE_PROFILE_NUMBERS = {
	"CritChance", "AccuracyHitChance", "Life", "EnergyShield", "Mana", "Evasion", "Armour", "BlockChance", "DeflectChance",
	"TotalDot", "IgniteDPS", "BleedDPS", "PoisonDPS", "Str", "Dex", "Int",
}

local function scale_line(template, n)
	local text = n == math.floor(n) and string.format("%d", n) or tostring(n)
	return (tostring(template):gsub("{n}", text))
end

-- What the scale table reads to pick its candidate stats: the flags PoB2 gives the main skill and the skills in Full
-- DPS (attack, spell, projectile, melee, area...), the damage types the main skill hits with and a few of its numbers.
function M.scale_profile()
	local tab = build.calcsTab
	local out = tab.mainOutput or {}
	local player = tab.mainEnv and tab.mainEnv.player
	local skills, flags = {}, {}
	local function add_skill(skill, is_main)
		if not skill then return end
		local effect = skill.activeEffect and skill.activeEffect.grantedEffect
		local row = { name = effect and effect.name or "?", main = is_main or nil, flags = {} }
		-- PoB2 keeps the flags on the skill's stat set (older runtimes: on the skill itself).
		local stat_set = skill.activeEffect and skill.activeEffect.statSet
		for k, v in pairs((stat_set and stat_set.skillFlags) or skill.skillFlags or {}) do
			if v and type(k) == "string" then
				row.flags[#row.flags + 1] = k
				flags[k] = true
			end
		end
		table.sort(row.flags)
		skills[#skills + 1] = row
	end
	add_skill(player and player.mainSkill, true)
	for _, skill in ipairs(player and player.activeSkillList or {}) do
		if skill ~= player.mainSkill and skill.socketGroup and skill.socketGroup.includeInFullDPS and #skills < 12 then
			add_skill(skill)
		end
	end
	local flag_list = {}
	for k in pairs(flags) do flag_list[#flag_list + 1] = k end
	table.sort(flag_list)
	-- The hit of each damage type: on the output for spells, under MainHand / OffHand for attacks.
	local types = {}
	local minion_out = type(out.Minion) == "table" and out.Minion or nil
	local function hits_with(o, t)
		if type(o) ~= "table" then return false end
		for _, part in ipairs({ o, o.MainHand, o.OffHand }) do
			local hit = type(part) == "table" and part[t .. "HitAverage"]
			if type(hit) == "number" and hit > 0 then return true end
		end
		return false
	end
	for _, t in ipairs(SCALE_DAMAGE_TYPES) do
		if hits_with(out, t) or hits_with(minion_out, t) then
			types[#types + 1] = t:lower()
		end
	end
	local numbers = {}
	for _, k in ipairs(SCALE_PROFILE_NUMBERS) do
		if type(out[k]) == "number" then numbers[k] = out[k] end
	end
	return { skills = skills, flags = flag_list, damage_types = types, minion = minion_out ~= nil, numbers = numbers }
end

-- params: metric (damage field), target (gain wanted, a fraction: 0.1 = +10%), tolerance (how far above the smallest
-- amount the answer may be, a fraction of the amount; 0, the default, is one step), max_probes (measurements per search),
-- candidates = { { id, line = "{n}% increased Attack Speed", unit, max, step } }, fixed = { { id, lines = { ... } } }
-- (measured once each, as given), objectives = { damage = bool, defense = bool } (which searches to run; both by
-- default), fields, time_limit_ms.
-- For each candidate: the gain of `unit` of it (damage and defense, one full calculation), then, for each of the two
-- that moved, the smallest amount up to `max` that reaches the target. The amount is found by measuring (secant steps
-- to bracket the target, then interpolation inside the bracket), never by proportion: gains are not linear. The last
-- measurement of a search is the amount it reports, with the full calculation.
function M.scale_search(params)
	local t0 = os.clock()
	local limit_ms = tonumber(params.time_limit_ms) or 20000
	local metric = tostring(params.metric or "CombinedDPS")
	local use_full = metric == "FullDPS"
	local target = tonumber(params.target) or 0.1
	local tolerance = tonumber(params.tolerance) or 0
	local max_probes = tonumber(params.max_probes) or 16
	local fields = params.fields
	local objectives = type(params.objectives) == "table" and params.objectives or {}
	local list = custom_blocks()
	if not list then
		error({ code = "CALC_FAILED", message = "the build has no active configuration set" })
	end
	local probe = { title = PROBE_TITLE, enabled = true, text = "" }
	local calculations = 0
	local truncated = false
	local calcFunc

	-- The plain calculator call reads the config mod list again every time, and that is where the probe lines are (the
	-- accelerated call keeps the mod database of its first pass and would not see them).
	-- mode "full": damage and EHP; "damage": EHP skipped; "defense": the Full DPS roll-up skipped.
	local function measure(lines, mode)
		probe.text = table.concat(lines, "\n")
		build.configTab:BuildModList()
		calculations = calculations + 1
		return metrics_of(calcFunc(nil, mode ~= "defense" and use_full, nil, mode == "damage"))
	end
	local function out_of_time()
		return elapsed_ms(t0) > limit_ms
	end

	local function run()
		list[#list + 1] = probe
		calcFunc = build.calcsTab:GetMiscCalculator()
		local base = measure({}, "full")
		local base_damage = metric_value(base, metric)
		local base_defense = defense_value(base)
		local function gains(raw)
			return rel_change(metric_value(raw, metric), base_damage), rel_change(defense_value(raw), base_defense)
		end

		local fixed = {}
		for _, fx in ipairs(params.fixed or {}) do
			local row = { id = fx.id, lines = {} }
			fixed[#fixed + 1] = row
			local lines, all_read = {}, true
			for _, raw_line in ipairs(fx.lines or {}) do
				local cls = classify_mod_line(raw_line)
				row.lines[#row.lines + 1] = cls
				if cls.status == "recognized" then lines[#lines + 1] = cls.line else all_read = false end
			end
			if out_of_time() then
				row.status = "skipped"
				row.reason = "TIME_LIMIT"
				truncated = true
			elseif not all_read or #lines == 0 then
				row.status = "unsupported"
			else
				local ok, raw = pcall(measure, lines, "full")
				if ok then
					row.status = "measured"
					row.damage, row.defense = gains(raw)
					row.after = pick(raw, fields)
				else
					row.status = "failed"
					row.message = type(raw) == "table" and raw.message or tostring(raw)
				end
			end
		end

		-- The smallest amount of `cand` that reaches the target for one objective, starting from the measured unit gain.
		local function seek(cand, objective, unit_gain)
			if unit_gain == nil then return { status = "not_measured" } end
			if unit_gain <= SCALE_EPS then return { status = "no_effect" } end
			local step, max = cand.step, cand.max
			local function to_step(n)
				return math.ceil(n / step - 1e-9) * step
			end
			local probes = 0
			local lo, prev, hi = { n = 0, g = 0 }, nil, nil
			local best = { n = cand.unit, g = unit_gain }
			if unit_gain >= target then
				hi = { n = cand.unit, g = unit_gain }
			else
				prev, lo = lo, { n = cand.unit, g = unit_gain }
			end
			local stop, last_side, same_side = nil, nil, 0
			while true do
				local guess
				if not hi then
					if lo.n >= max then
						stop = "MAX_AMOUNT"
						break
					end
					local slope = (lo.g - prev.g) / (lo.n - prev.n)
					guess = slope > SCALE_EPS * 1e-3 and (lo.n + (target - lo.g) / slope) or max
					guess = math.max(lo.n + step, math.min(to_step(guess), max))
				else
					local tol = math.max(step, math.floor(hi.n * tolerance / step) * step)
					if hi.n - lo.n <= tol then break end
					if same_side >= 2 then
						guess = (lo.n + hi.n) / 2
					else
						guess = lo.n + (target - lo.g) * (hi.n - lo.n) / (hi.g - lo.g)
					end
					guess = math.max(lo.n + step, math.min(to_step(guess), hi.n - tol))
					if guess <= lo.n or guess >= hi.n then break end
				end
				if probes >= max_probes then
					stop = "MAX_PROBES"
					break
				end
				if out_of_time() then
					stop = "TIME_LIMIT"
					truncated = true
					break
				end
				local d, e = gains(measure({ scale_line(cand.line, guess) }, objective))
				probes = probes + 1
				local g = (objective == "damage" and d or e) or 0
				if g > best.g then best = { n = guess, g = g } end
				local side = g >= target and "hi" or "lo"
				same_side = side == last_side and same_side + 1 or 1
				last_side = side
				if side == "hi" then
					hi = { n = guess, g = g }
				else
					prev, lo = lo, { n = guess, g = g }
				end
			end
			if not hi then
				-- best: the smallest measured amount with the best gain; last: the largest amount measured (the max, when
				-- the search got there). The same gain in both means more of the stat stopped helping (a cap).
				return {
					status = stop == "MAX_AMOUNT" and "scales_little" or "not_reached",
					stop = stop,
					max = max,
					best = { amount = best.n, gain = best.g },
					last = { amount = lo.n, gain = lo.g },
					probes = probes,
				}
			end
			-- The last measurement is the amount reported, with the full calculation: it confirms the gain and shows what
			-- the same amount does to the other objective.
			local line = scale_line(cand.line, hi.n)
			local d, e = gains(measure({ line }, "full"))
			local g = objective == "damage" and d or e
			return {
				status = (g ~= nil and g >= target) and "reached" or "unconfirmed",
				amount = hi.n,
				line = line,
				gain = g,
				damage = d,
				defense = e,
				below = { amount = lo.n, gain = lo.g },
				exact = hi.n - lo.n <= step,
				stop = stop,
				probes = probes + 1,
			}
		end

		local rows = {}
		for _, c in ipairs(params.candidates or {}) do
			local unit = tonumber(c.unit) or 1
			local step = math.max(1, math.floor(tonumber(c.step) or 1))
			local cand = { id = c.id, line = tostring(c.line or ""), unit = unit, step = step, max = math.max(unit, tonumber(c.max) or unit * 20) }
			local row = { id = cand.id, template = cand.line, max = cand.max, step = step }
			rows[#rows + 1] = row
			local cls = classify_mod_line(scale_line(cand.line, unit))
			row.line = cls.line
			if cls.status ~= "recognized" then
				row.status = "unsupported"
				row.reason = cls.reason
				row.unparsed = cls.unparsed
			elseif out_of_time() then
				row.status = "skipped"
				row.reason = "TIME_LIMIT"
				truncated = true
			else
				row.parsed = cls.parsed
				local ok, err = pcall(function()
					local raw = measure({ cls.line }, "full")
					local d, e = gains(raw)
					row.unit = { amount = unit, damage = d, defense = e, after = pick(raw, fields) }
					row.status = "measured"
					if objectives.damage ~= false then row.damage = seek(cand, "damage", d) end
					if objectives.defense ~= false then row.defense = seek(cand, "defense", e) end
				end)
				if not ok then
					row.status = "failed"
					row.message = type(err) == "table" and err.message or tostring(err)
				end
			end
		end

		-- Without the probe again: the same numbers as the first measurement, or the caller is told.
		local again = measure({}, "full")
		local restored = metric_value(again, metric) == base_damage and defense_value(again) == base_defense
		return { base = pick(base, fields), fixed = fixed, rows = rows, restored = restored }
	end

	local ok, res = pcall(run)
	for i = #list, 1, -1 do
		if list[i] == probe then table.remove(list, i) end
	end
	build.configTab:BuildModList()
	if not ok then error(res, 0) end
	res.metric = metric
	res.target = target
	res.tolerance = tolerance
	res.calculations = calculations
	res.truncated = truncated
	res.time_ms = elapsed_ms(t0)
	res.time_limit_ms = limit_ms
	return res
end

local NON_TARGET_TYPES = { ClassStart = true, AscendClassStart = true, Mastery = true, Socket = true }

local function attribute_index(spec, wanted)
	if not wanted then return nil end
	local word = ({ str = "strength", dex = "dexterity", int = "intelligence" })[tostring(wanted):lower()]
	if not word then return nil end
	for _, node in pairs(spec.nodes) do
		if node.isAttribute and node.options then
			for i, opt in ipairs(node.options) do
				if tostring(opt.dn or opt.name or ""):lower():find(word, 1, true) then return i end
			end
			return nil
		end
	end
	return nil
end

-- Nodes a real allocation of `node` adds, picked as PoB's PassiveSpec:AllocNode picks them: only the node itself when
-- an "intuitive leap" effect (From Nothing and the like) lets it be allocated without a connection, else the effective
-- path (GetEffectiveAllocationPath, which handles weapon-set branches). node.path alone overstates both cases.
local function allocation_nodes(spec, node)
	if not node.path or #node.path == 0 then return nil end
	if #(node.intuitiveLeapLikesAffecting or {}) > 0 then
		return { node }
	end
	local path = node.path
	if spec.GetEffectiveAllocationPath then
		local ok, effective = pcall(spec.GetEffectiveAllocationPath, spec, node)
		if not ok or not effective then return nil end
		path = effective
	end
	local out = {}
	for _, n in ipairs(path) do
		if not n.alloc then out[#out + 1] = n end
	end
	return out
end

-- Reachable passive targets within max_cost points: notables (and keystones, with include_keystones) up to max_cost,
-- small nodes up to small_reach.
local function passive_candidates(spec, max_cost, small_reach, exclude, include_keystones)
	local granted = build.calcsTab.mainEnv and build.calcsTab.mainEnv.grantedPassives or {}
	local out = {}
	for id, node in pairs(spec.nodes) do
		local t = node.type or "Normal"
		if not node.alloc and not node.ascendancyName and not NON_TARGET_TYPES[t] and not node.isJewelSocket
			and not node.containJewelSocket and not node.isAttribute and not node.isMultipleChoiceOption
			and not node.unlockConstraint and (node.modKey or "") ~= "" and not granted[id] and not exclude[id]
			and (include_keystones or t ~= "Keystone") then
			local path = allocation_nodes(spec, node)
			local cost = path and #path or 0
			if cost > 0 and cost <= max_cost and (t ~= "Normal" or cost <= small_reach) then
				out[#out + 1] = { node = node, path = path, cost = cost, rank = (t == "Keystone" or t == "Notable") and 0 or 1 }
			end
		end
	end
	table.sort(out, function(a, b)
		if a.cost ~= b.cost then return a.cost < b.cost end
		if a.rank ~= b.rank then return a.rank < b.rank end
		return a.node.id < b.node.id
	end)
	return out
end

-- Allocates `node` for real, runs PoB's full calculation and puts the tree back with PoB's own undo state (the tree
-- tab's undo). Returns the full metrics and the nodes the allocation actually added (main tree, in id order).
local function measure_allocation(spec, node)
	local state = spec:CreateUndoState()
	local had = {}
	for id in pairs(spec.allocNodes) do had[id] = true end
	spec:AllocNode(node)
	spec:BuildAllDependsAndPaths()
	recalc()
	local raw = bridge_call("get_metrics", {}).raw
	local added = {}
	for id, n in pairs(spec.allocNodes) do
		if not had[id] and not n.ascendancyName and n.type ~= "ClassStart" and n.type ~= "AscendClassStart" then added[#added + 1] = n end
	end
	table.sort(added, function(a, b) return a.id < b.id end)
	spec:RestoreUndoState(state)
	return raw, added
end

local function node_brief(node)
	return { id = node.id, sid = node.stringId, name = node.dn or node.name or "", type = node.type or "Normal", attribute = node.isAttribute and true or nil }
end

local MAX_HIT_TYPES = { "Physical", "Fire", "Cold", "Lightning", "Chaos" }

local function finite(v)
	return type(v) == "number" and v == v and v ~= math.huge and v ~= -math.huge
end

-- Worst relative change of the maximum hit taken among the damage types (types with finite, positive values only).
-- Returns the change and the type.
local function max_hit_change(base, raw)
	local worst, worst_type = nil, nil
	for _, t in ipairs(MAX_HIT_TYPES) do
		local b, a = metric_value(base, t .. "MaximumHitTaken"), metric_value(raw, t .. "MaximumHitTaken")
		if finite(b) and finite(a) and b > 0 then
			local c = (a - b) / b
			if not worst or c < worst then worst, worst_type = c, t end
		end
	end
	return worst, worst_type
end

-- Drops beyond `limit` (a fraction) in damage, defense (EHP) or the worst maximum hit: a candidate's strong trade-offs.
local function strong_drops(d, e, h, h_type, limit)
	local out = {}
	if finite(d) and d < -limit then out[#out + 1] = { metric = "damage", change = d } end
	if finite(e) and e < -limit then out[#out + 1] = { metric = "defense", change = e } end
	if finite(h) and h < -limit then out[#out + 1] = { metric = "max_hit", change = h, type = h_type } end
	return out
end

-- Greedy passive search. Each step predicts the gain of the nodes a real allocation would add for every candidate
-- target (calculator with addNodes, as PoB's node power), then allocates the best predicted ones for real and measures
-- them with PoB's full calculation (measure_allocation); the step takes the best measured gain per point actually
-- spent. The prediction only prunes: every number returned is a full measurement. The next step starts from the new
-- tree. A measured candidate that drops damage, defense (EHP) or the worst maximum hit by more than max_tradeoff (a
-- fraction) is set aside (strong_tradeoffs): it is never picked and does not take a measurement slot, so up to
-- verify_top extra candidates are measured in its place. Keystones are targets only with include_keystones.
-- params: points, objective, metric, max_candidates, small_reach, attribute, exclude, time_limit_ms, fields,
-- alternatives, verify_top, include_keystones, max_tradeoff.
function M.passive_search(params)
	local t0 = os.clock()
	local limit_ms = tonumber(params.time_limit_ms) or 20000
	local spec = build.spec
	local points = math.max(0, math.floor(tonumber(params.points) or 0))
	local objective = tostring(params.objective or "damage")
	local metric = tostring(params.metric or "CombinedDPS")
	local fields = params.fields
	local max_candidates = tonumber(params.max_candidates) or 60
	local small_reach = tonumber(params.small_reach) or 2
	local use_full = metric == "FullDPS"
	local skip_ehp = objective == "damage"
	local exclude = {}
	for _, id in ipairs(params.exclude or {}) do exclude[tonumber(id) or -1] = true end
	local attr = attribute_index(spec, params.attribute)
	if attr then spec.attributeIndex = attr end
	spec.allocMode = 0

	local verify_top = math.max(1, tonumber(params.verify_top) or 6)
	local alternatives = math.max(0, tonumber(params.alternatives) or 8)
	local include_keystones = params.include_keystones == true
	local max_tradeoff = math.max(0, tonumber(params.max_tradeoff) or 0.05)
	local before = bridge_call("get_metrics", {}).raw
	local remaining = points
	local steps, first_scan = {}, nil
	local strong, strong_seen = {}, {}
	local evaluated, considered, verified, unconfirmed, stop_reason = 0, 0, 0, 0, nil
	local capped, timed_out = false, false
	while remaining > 0 do
		if elapsed_ms(t0) > limit_ms then
			timed_out = true
			break
		end
		local cands = passive_candidates(spec, remaining, small_reach, exclude, include_keystones)
		if #cands == 0 then
			stop_reason = "NO_REACHABLE_TARGET"
			break
		end
		considered = considered + #cands
		local calcFunc, calcBase = build.calcsTab:GetMiscCalculator()
		local base = metrics_of(calcBase)
		local scored = {}
		for i, c in ipairs(cands) do
			if i > max_candidates then
				capped = true
				break
			end
			if elapsed_ms(t0) > limit_ms then
				timed_out = true
				break
			end
			local set = {}
			for _, n in ipairs(c.path) do set[n] = true end
			local ok, out = pcall(calcFunc, { addNodes = set }, use_full, nil, skip_ehp)
			evaluated = evaluated + 1
			if ok and out then
				local score = objective_score(objective, metric, base, metrics_of(out))
				scored[#scored + 1] = { c = c, predicted = score, predicted_per_point = score / c.cost }
			end
		end
		table.sort(scored, function(a, b)
			if a.predicted_per_point ~= b.predicted_per_point then return a.predicted_per_point > b.predicted_per_point end
			return a.c.cost < b.c.cost
		end)

		-- Full measurement of the best predicted candidates (more on the first step, for the alternatives list).
		local current = bridge_call("get_metrics", {}).raw
		local to_verify = first_scan and verify_top or math.max(verify_top, alternatives)
		local measured, set_aside = {}, {}
		local i, cap = 0, math.min(#scored, to_verify + verify_top)
		while i < cap and #measured < to_verify do
			i = i + 1
			local s = scored[i]
			if i > 1 and elapsed_ms(t0) > limit_ms then
				timed_out = true
				break
			end
			local raw, added = measure_allocation(spec, s.c.node)
			verified = verified + 1
			local cost = #added
			if cost > 0 and cost <= remaining then
				local score, d, e = objective_score(objective, metric, current, raw)
				local h, h_type = max_hit_change(current, raw)
				local m = { c = s.c, added = added, cost = cost, score = score, per_point = score / cost, damage_change = d, defense_change = e, max_hit_change = h, max_hit_type = h_type, drops = strong_drops(d, e, h, h_type, max_tradeoff), raw = raw, predicted = s.predicted }
				if m.predicted > 0 and m.score <= 0 then unconfirmed = unconfirmed + 1 end
				if #m.drops > 0 then
					set_aside[#set_aside + 1] = m
				else
					measured[#measured + 1] = m
				end
			end
		end
		local by_gain = function(a, b)
			if a.per_point ~= b.per_point then return a.per_point > b.per_point end
			return a.cost < b.cost
		end
		table.sort(measured, by_gain)
		table.sort(set_aside, by_gain)
		local function row(m)
			local path = {}
			for _, n in ipairs(m.added) do path[#path + 1] = node_brief(n) end
			return { target = node_brief(m.c.node), path = path, cost = m.cost, score = m.score, per_point = m.per_point, predicted_score = m.predicted, damage_change = m.damage_change, defense_change = m.defense_change, max_hit_change = m.max_hit_change, max_hit_type = m.max_hit_type, drops = m.drops, after = pick(m.raw, fields) }
		end
		-- Set-aside candidates with a positive gain would have competed for this step: list them once, with the step.
		for _, m in ipairs(set_aside) do
			if m.score > 0 and not strong_seen[m.c.node.id] then
				strong_seen[m.c.node.id] = true
				local r = row(m)
				r.step = #steps + 1
				strong[#strong + 1] = r
			end
		end
		if not first_scan then
			first_scan = {}
			for k = 1, math.min(alternatives, #measured) do first_scan[k] = row(measured[k]) end
		end
		local best = measured[1]
		if not best or best.score <= 0 then
			recalc()
			stop_reason = "NO_POSITIVE_GAIN"
			break
		end
		local had = {}
		for id in pairs(spec.allocNodes) do had[id] = true end
		spec:AllocNode(best.c.node)
		spec:BuildAllDependsAndPaths()
		recalc()
		local after = bridge_call("get_metrics", {}).raw
		local added = {}
		for id, n in pairs(spec.allocNodes) do
			if not had[id] and not n.ascendancyName and n.type ~= "ClassStart" and n.type ~= "AscendClassStart" then added[#added + 1] = n end
		end
		table.sort(added, function(a, b) return a.id < b.id end)
		local path = {}
		for _, n in ipairs(added) do path[#path + 1] = node_brief(n) end
		remaining = remaining - #added
		steps[#steps + 1] = {
			target = node_brief(best.c.node),
			path = path,
			cost = #added,
			predicted_score = best.predicted,
			measured_score = best.score,
			max_hit_change = best.max_hit_change,
			max_hit_type = best.max_hit_type,
			after = pick(after, fields),
			points_left = remaining,
		}
		if timed_out then break end
	end
	if timed_out then stop_reason = "TIME_LIMIT" end
	local after = bridge_call("get_metrics", {}).raw
	return {
		points = points,
		points_spent = points - remaining,
		objective = objective,
		metric = metric,
		attribute_index = spec.attributeIndex or 1,
		attribute_requested = params.attribute,
		before = pick(before, fields),
		after = pick(after, fields),
		steps = steps,
		first_scan = first_scan or {},
		strong_tradeoffs = strong,
		include_keystones = include_keystones,
		max_tradeoff = max_tradeoff,
		evaluated = evaluated,
		verified = verified,
		unconfirmed = unconfirmed,
		verify_top = verify_top,
		considered = considered,
		candidates_capped = capped,
		truncated = capped or timed_out,
		stop_reason = stop_reason or (remaining <= 0 and "POINTS_SPENT" or nil),
		time_ms = elapsed_ms(t0),
		time_limit_ms = limit_ms,
	}
end

-- ---- audits: what each equipped piece and each refundable passive is worth (D44) -------------------------------------

-- Item slots for audit_gear, read only: what sits in each slot, the weapon set it belongs to, what goes away with the
-- item (skills it grants, jewels socketed in it, the charm slots of a belt) and whether PoB2 counts the slot at all.
-- The removal itself is measured by M.gear_audit below.
local OPEN_GEAR_SLOTS = { ["Helmet"] = true, ["Body Armour"] = true, ["Gloves"] = true, ["Boots"] = true, ["Amulet"] = true, ["Ring 1"] = true, ["Ring 2"] = true, ["Belt"] = true }

function M.gear_slots()
	local it = build.itemsTab
	-- slot.inactive of the tree sockets is only kept up to date by UpdateSockets.
	pcall(function() it:UpdateSockets() end)
	local env = build.calcsTab and build.calcsTab.mainEnv
	local set = it.activeItemSet or {}
	local active_set = tonumber(set.weaponSet) or (set.useSecondWeaponSet and 2 or 1)
	local calc_set = env and tonumber(env.weaponSet) or active_set
	local groups = build.skillsTab and build.skillsTab.socketGroupList or {}
	local function group_set(group)
		local ok, n = pcall(function() return build.skillsTab:GetSocketGroupWeaponSet(group) end)
		return ok and tonumber(n) or nil
	end
	-- Weapon sets a skill counted in Full DPS is calculated with (PoB2 builds one more environment for each).
	local full_dps_sets = {}
	for _, group in ipairs(groups) do
		if group.enabled ~= false and group.includeInFullDPS then
			local n = group_set(group)
			if n then full_dps_sets[n] = true end
		end
	end
	-- Skill groups an item grants, by the slot the item sits in.
	local granted = {}
	for index, group in ipairs(groups) do
		if group.source and group.slot then
			local name = group_brief(group)
			local list = granted[group.slot] or {}
			list[#list + 1] = { group = index, skill = name, main = index == build.mainSocketGroup or nil, enabled = group.enabled ~= false }
			granted[group.slot] = list
		end
	end
	local charms_worn = 0
	for _, slot in ipairs(it.orderedSlots or {}) do
		local item = slot.selItemId and it.items[slot.selItemId]
		if item and item.type == "Charm" then charms_worn = charms_worn + 1 end
	end
	local charm_limit = 0
	pcall(function() charm_limit = tonumber(env.modDB:Sum("BASE", nil, "CharmLimit")) or 0 end)

	local rows = {}
	for _, slot in ipairs(it.orderedSlots or {}) do
		local name = slot.slotName
		local item = slot.selItemId and slot.selItemId > 0 and it.items[slot.selItemId] or nil
		local shown = true
		if type(slot.shown) == "function" then
			local ok, v = pcall(slot.shown)
			shown = ok and v and true or false
		end
		local kind = "gear"
		if slot.nodeId then
			kind = "jewel"
		elseif slot.parentSlot then
			kind = "item_socket"
		elseif name:match("^Weapon 1") then
			kind = "weapon"
		elseif name:match("^Weapon 2") then
			kind = "offhand"
		elseif name:match("^Flask") then
			kind = "flask"
		elseif name:match("^Charm") then
			kind = "charm"
		end
		-- A slot is listed when it holds an item, or when it is an open slot of the build (empty is information): the
		-- regular gear slots, the weapons of the active set, the flasks, the charm slots the belt gives and the allocated
		-- jewel sockets of the tree. Slots only some items open (a third ring, limbs, coins) are listed when used.
		local open = false
		if slot.nodeId then
			open = build.spec.allocNodes[slot.nodeId] ~= nil
		elseif kind == "weapon" or kind == "offhand" then
			open = slot.weaponSet == active_set
		elseif kind == "charm" then
			open = (tonumber(name:match("%d+")) or 99) <= charm_limit
		elseif kind == "flask" then
			open = true
		elseif kind == "gear" then
			open = OPEN_GEAR_SLOTS[name] == true
		end
		if item or open then
			local row = {
				slot = name,
				kind = kind,
				weapon_set = slot.weaponSet or nil,
				shown = shown,
				inactive = slot.inactive and true or nil,
				parent_slot = slot.parentSlot and slot.parentSlot.slotName or nil,
				equipped = item and true or false,
			}
			if slot.nodeId then
				local node = build.spec.nodes[slot.nodeId]
				row.node = { id = slot.nodeId, name = node and (node.dn or node.name) or "", allocated = build.spec.allocNodes[slot.nodeId] and true or false }
			end
			if item then
				row.item = {
					name = item.name,
					base = item.baseName,
					rarity = item.rarity,
					type = item.type,
					sub_type = item.base and item.base.subType or nil,
				}
				-- Flasks and charms count in PoB2 only while their slot is ticked as in use.
				if kind == "flask" or kind == "charm" then row.in_use = slot.active and true or false end
				if granted[name] then row.grants_skills = granted[name] end
				if type(item.runes) == "table" and #item.runes > 0 then
					local runes = {}
					for _, r in ipairs(item.runes) do
						if r and r ~= "None" then runes[#runes + 1] = tostring(r) end
					end
					if #runes > 0 then row.runes = runes end
				end
				if tonumber(item.charmLimit) and item.charmLimit > 0 then
					row.charm_slots = { limit = item.charmLimit, charms_worn = charms_worn }
				end
				local socketed = {}
				for _, child in ipairs(slot.jewelSocketList or {}) do
					local jewel = child.selItemId and child.selItemId > 0 and it.items[child.selItemId]
					if jewel then socketed[#socketed + 1] = { slot = child.slotName, name = jewel.name } end
				end
				if #socketed > 0 then row.socketed_jewels = socketed end
				local jd = item.jewelData
				-- A jewel that lets passives be allocated without a connection, or moves the class start: taking it out
				-- changes the tree and PoB2 does not put it back exactly (same rule as the inherited bridge).
				if jd and (jd.intuitiveLeapLike == true or jd.alternateClassStart ~= nil) then row.changes_tree = true end
			end
			rows[#rows + 1] = row
		end
	end
	return {
		slots = rows,
		weapon_set = {
			active = active_set,
			calculated = calc_set,
			full_dps_sets = { full_dps_sets[1] or false, full_dps_sets[2] or false, full_dps_sets[3] or false },
		},
		character_level = build.characterLevel,
	}
end

local AUDIT_GROUP_FIELDS = { "enabled", "includeInFullDPS", "label", "mainActiveSkill", "mainActiveSkillCalcs", "groupCount" }

-- audit_gear: every slot in params.slots is emptied alone, measured with PoB2's full calculation and filled again
-- before the next one (also when the measurement fails): the items of every slot, the skill groups with the main skill
-- on its group, and the passive tree (a jewel can hold passives that leave with it). One calculation per slot, so the
-- whole equipment fits the time limit; the inherited evaluate_slot_cleared runs three and a verification for each slot.
-- The last step recalculates and compares the build with what it was (restored); the host unloads the build afterwards.
-- params: slots (slot names, in the order to measure), fields, metric, time_limit_ms.
function M.gear_audit(params)
	local t0 = os.clock()
	local limit_ms = tonumber(params.time_limit_ms) or 20000
	local fields = params.fields
	local metric = tostring(params.metric or "CombinedDPS")
	local it, spec = build.itemsTab, build.spec
	recalc()
	local before = bridge_call("get_metrics", {}).raw
	local list = build.skillsTab.socketGroupList
	local main_index = build.mainSocketGroup
	local main_group = list[main_index]

	local selection = {}
	for name, slot in pairs(it.slots) do selection[name] = slot.selItemId or 0 end
	local groups, states = {}, {}
	for i, group in ipairs(list) do
		groups[i] = group
		local state = {}
		for _, field in ipairs(AUDIT_GROUP_FIELDS) do state[field] = group[field] end
		states[i] = state
	end
	local alloc, overrides, masteries = {}, {}, {}
	for id, node in pairs(spec.allocNodes or {}) do alloc[id] = node end
	for id, node in pairs(spec.hashOverrides or {}) do overrides[id] = node end
	for id, effect in pairs(spec.masterySelections or {}) do masteries[id] = effect end

	-- Same repair as the inherited bridge (tx_revert): putting a jewel back does not reallocate the passives that left
	-- with it, and PoB2 appends a re-created item skill group at the end of the list.
	local function restore()
		for name, id in pairs(selection) do
			local slot = it.slots[name]
			if slot and (slot.selItemId or 0) ~= id then slot:SetSelItemId(id) end
		end
		it:PopulateSlots()
		for i = #list, 1, -1 do list[i] = nil end
		for i, group in ipairs(groups) do
			list[i] = group
			for _, field in ipairs(AUDIT_GROUP_FIELDS) do group[field] = states[i][field] end
		end
		build.mainSocketGroup = main_index
		for id in pairs(alloc) do
			if spec.allocNodes[id] == nil and spec.nodes[id] then
				spec.nodes[id].alloc = true
				spec.allocNodes[id] = spec.nodes[id]
			end
		end
		local extra = {}
		for id in pairs(spec.allocNodes) do
			if alloc[id] == nil then extra[#extra + 1] = id end
		end
		for _, id in ipairs(extra) do
			if spec.nodes[id] then spec.nodes[id].alloc = false end
			spec.allocNodes[id] = nil
		end
		if spec.hashOverrides then
			for id, node in pairs(overrides) do
				if spec.hashOverrides[id] == nil then
					spec.hashOverrides[id] = node
					if spec.nodes[id] and spec.ReplaceNode then spec:ReplaceNode(spec.nodes[id], node) end
				end
			end
			local gone = {}
			for id in pairs(spec.hashOverrides) do
				if overrides[id] == nil then gone[#gone + 1] = id end
			end
			for _, id in ipairs(gone) do spec.hashOverrides[id] = nil end
		end
		if spec.masterySelections then
			for id, effect in pairs(masteries) do
				if spec.masterySelections[id] == nil then spec.masterySelections[id] = effect end
			end
			local gone = {}
			for id in pairs(spec.masterySelections) do
				if masteries[id] == nil then gone[#gone + 1] = id end
			end
			for _, id in ipairs(gone) do spec.masterySelections[id] = nil end
		end
		build.buildFlag = true
		for name, id in pairs(selection) do
			if (it.slots[name].selItemId or 0) ~= id then return false end
		end
		return true
	end

	local rows, measured, timed_out, state_lost = {}, 0, false, false
	for _, raw_name in ipairs(params.slots or {}) do
		local name = tostring(raw_name)
		local slot = it.slots[name]
		local item = slot and slot.selItemId and slot.selItemId > 0 and it.items[slot.selItemId] or nil
		local jd = item and item.jewelData
		local row = { slot = name }
		if state_lost then
			row.not_measured = "STATE_CHANGED"
		elseif not slot then
			row.not_measured = "UNKNOWN_SLOT"
		elseif not item then
			row.not_measured = "EMPTY"
		elseif jd and jd.alternateClassStart ~= nil then
			-- Moves the class start: PoB2 does not come back to the same tree (the inherited bridge leaves it out too).
			row.not_measured = "CHANGES_TREE"
		elseif measured > 0 and elapsed_ms(t0) > limit_ms then
			timed_out = true
			row.not_measured = "TIME_LIMIT"
		else
			local ok, err = pcall(function()
				slot:SetSelItemId(0)
				it:PopulateSlots()
				build.buildFlag = true
				recalc()
				local kept = list[build.mainSocketGroup] == main_group
				if not kept then
					for index, group in ipairs(list) do
						if group == main_group then
							build.mainSocketGroup = index
							recalc()
							kept = true
							break
						end
					end
				end
				-- The item granted the skill group the build is measured by: the damage read now is of another skill.
				row.main_skill_lost = (not kept) or nil
				row.after = pick(bridge_call("get_metrics", {}).raw, fields)
				local also = {}
				for other, id in pairs(selection) do
					if other ~= name and id > 0 and (it.slots[other].selItemId or 0) ~= id then also[#also + 1] = other end
				end
				table.sort(also)
				if #also > 0 then row.also_unequipped = also end
				local present = {}
				for _, group in ipairs(list) do present[group] = true end
				local gone = {}
				for index, group in ipairs(groups) do
					if not present[group] then gone[#gone + 1] = { group = index, skill = (group_brief(group)), main = group == main_group or nil } end
				end
				if #gone > 0 then row.skills_lost = gone end
				local lost = 0
				for id in pairs(alloc) do
					if spec.allocNodes[id] == nil then lost = lost + 1 end
				end
				if lost > 0 then row.passives_lost = lost end
			end)
			local back_ok, back = pcall(restore)
			if ok then
				measured = measured + 1
			else
				row.after = nil
				row.not_measured = "MEASURE_FAILED"
				row.error = type(err) == "table" and (err.message or err.code) or tostring(err)
			end
			if not back_ok or not back then state_lost = true end
		end
		rows[#rows + 1] = row
	end

	recalc()
	local final = bridge_call("get_metrics", {}).raw
	local restored = not state_lost and list[build.mainSocketGroup] == main_group
	if restored then
		for _, k in ipairs({ metric, "Life", "TotalEHP", "Mana", "Spirit" }) do
			local a, b = metric_value(before, k), metric_value(final, k)
			if a and b and math.abs(a - b) > math.max(0.5, math.abs(a) * 1e-6) then restored = false end
		end
	end
	return {
		metric = metric,
		before = pick(before, fields),
		slots = rows,
		slots_measured = measured,
		truncated = timed_out or state_lost,
		stop_reason = (state_lost and "STATE_CHANGED") or (timed_out and "TIME_LIMIT") or nil,
		restored = restored,
		time_ms = elapsed_ms(t0),
		time_limit_ms = limit_ms,
	}
end

local AUDIT_STAT_LINES = 6

local function audit_node_row(node)
	local row = node_brief(node)
	local sd = {}
	for i, line in ipairs(node.sd or {}) do
		if i > AUDIT_STAT_LINES then break end
		sd[#sd + 1] = tostring(line)
	end
	if #sd > 0 then row.stats = sd end
	return row
end

-- Allocated nodes PoB2 takes out together with `node` (PassiveSpec:DeallocNode walks node.depends), as a list and a set.
local function alloc_depends(node)
	local list, set = {}, {}
	for _, dep in ipairs(node.depends or {}) do
		if dep.alloc and not set[dep] then
			set[dep] = true
			list[#list + 1] = dep
		end
	end
	return list, set
end

-- A node paid with a passive point of the main tree: not the class start, not ascendancy (other points), not a
-- campaign quest reward (free; PoB2 0.27.0 and newer).
local function audit_node_class(node)
	local t = node.type or "Normal"
	if t == "ClassStart" or t == "AscendClassStart" then return "start" end
	if node.ascendancyName then return "ascendancy" end
	if node.isQuestReward or node.isFreeAllocate ~= nil then return "quest" end
	return "regular"
end

-- What can be given back now without disconnecting anything else: every allocated node nothing depends on (a tip).
-- When the tip is a notable, a keystone or a jewel socket, the unit also takes the small passives that lead only to it
-- (each one is climbed while PoB2 says nothing else hangs on it). Ascendancy and quest reward nodes are never units.
local function refund_units(spec)
	local it = build.itemsTab
	local units = {}
	local counts = { regular = 0, ascendancy = 0, quest = 0, keystones = 0, sockets = 0, weapon_set = 0, in_units = 0 }
	local regular = {}
	for _, node in pairs(spec.allocNodes) do
		local class = audit_node_class(node)
		if class == "regular" then
			regular[#regular + 1] = node
			counts.regular = counts.regular + 1
			if node.type == "Keystone" then counts.keystones = counts.keystones + 1 end
			if node.type == "Socket" or node.isJewelSocket then counts.sockets = counts.sockets + 1 end
			if (node.allocMode or 0) > 0 then counts.weapon_set = counts.weapon_set + 1 end
		elseif class ~= "start" then
			counts[class] = counts[class] + 1
		end
	end
	table.sort(regular, function(a, b) return a.id < b.id end)
	for _, leaf in ipairs(regular) do
		local deps = alloc_depends(leaf)
		if #deps == 1 then
			local t = leaf.type or "Normal"
			local socket = t == "Socket" or leaf.isJewelSocket or leaf.containJewelSocket
			local nodes, set, root = { leaf }, { [leaf] = true }, leaf
			if t == "Notable" or t == "Keystone" or socket then
				while true do
					-- The one allocated neighbour outside the unit; two of them means the tip sits on a loop.
					local up, many = nil, false
					for _, nb in ipairs(root.linked or {}) do
						if nb.alloc and not set[nb] then
							if up then many = true end
							up = nb
						end
					end
					if not up or many then break end
					if (up.type or "Normal") ~= "Normal" or audit_node_class(up) ~= "regular" or (up.allocMode or 0) ~= (leaf.allocMode or 0) then break end
					local up_deps, up_set = alloc_depends(up)
					if #up_deps ~= #nodes + 1 then break end
					local covers = true
					for n in pairs(set) do
						if not up_set[n] then covers = false break end
					end
					if not covers then break end
					root = up
					nodes[#nodes + 1] = up
					set[up] = true
				end
			end
			local kind = "tip"
			if socket then
				kind = "jewel_socket"
			elseif t == "Keystone" then
				kind = "keystone"
			elseif t == "Notable" and #nodes > 1 then
				kind = "branch"
			end
			local unit = { root = root, leaf = leaf, nodes = nodes, set = set, kind = kind, weapon_set = (leaf.allocMode or 0) > 0 and leaf.allocMode or nil }
			if socket then
				local slot = it.sockets and it.sockets[leaf.id]
				local jewel = slot and slot.selItemId and slot.selItemId > 0 and it.items[slot.selItemId]
				unit.jewel = jewel and { name = jewel.name, slot = slot.slotName } or false
			end
			units[#units + 1] = unit
			counts.in_units = counts.in_units + #nodes
		end
	end
	return units, counts
end

-- Deallocates the unit for real, runs PoB2's full calculation and puts the tree back with PoB2's own undo state, also
-- when the measurement fails. Returns the metrics, the ids PoB2 actually took out and whether the main skill is still
-- the same group (a passive can grant the skill group the build is measured by).
local function measure_refund(spec, unit, main_group)
	local state = spec:CreateUndoState()
	local had = {}
	for id in pairs(spec.allocNodes) do had[id] = true end
	local ok, raw, removed, main_kept = pcall(function()
		-- By id: the unit was found before any other unit was measured and restored.
		spec:DeallocNode(spec.nodes[unit.root.id])
		recalc()
		local list = build.skillsTab.socketGroupList
		local kept = list[build.mainSocketGroup] == main_group
		if not kept then
			for index, group in ipairs(list) do
				if group == main_group then
					build.mainSocketGroup = index
					recalc()
					kept = true
					break
				end
			end
		end
		local metrics = bridge_call("get_metrics", {}).raw
		local gone = {}
		for id in pairs(had) do
			if not spec.allocNodes[id] then gone[#gone + 1] = id end
		end
		table.sort(gone)
		return metrics, gone, kept
	end)
	spec:RestoreUndoState(state)
	if not ok then error(raw, 0) end
	return raw, removed, main_kept
end

-- Puts the main skill back on its group after a restore (PoB2 re-appends a granted group at the end of the list).
local function repin_main_group(main_group)
	local list = build.skillsTab.socketGroupList
	if list[build.mainSocketGroup] == main_group then return true end
	for index, group in ipairs(list) do
		if group == main_group then
			build.mainSocketGroup = index
			return true
		end
	end
	return false
end

-- audit_passives: every refundable unit (refund_units) is taken out alone, measured with the full calculation and put
-- back. A fast estimate (PoB's misc calculator with removeNodes) only orders the work, weakest first, so a time limit
-- cuts the strong units and not the weak ones; no estimate is returned as a number. The host unloads the build
-- afterwards. params: metric, objective, fields, time_limit_ms, max_units.
function M.passive_audit(params)
	local t0 = os.clock()
	local limit_ms = tonumber(params.time_limit_ms) or 20000
	local spec = build.spec
	local objective = tostring(params.objective or "balanced")
	local metric = tostring(params.metric or "CombinedDPS")
	local fields = params.fields
	local max_units = math.max(1, math.floor(tonumber(params.max_units) or 80))
	local use_full = metric == "FullDPS"
	local env = build.calcsTab and build.calcsTab.mainEnv
	local calc_set = env and tonumber(env.weaponSet) or 1

	spec:BuildAllDependsAndPaths()
	recalc()
	local before = bridge_call("get_metrics", {}).raw
	local main_group = build.skillsTab.socketGroupList[build.mainSocketGroup]
	local units, counts = refund_units(spec)
	local used, asc_used = spec:CountAllocNodes()

	-- Order of work: the fast estimate of what each unit is worth for the objective, smallest first.
	local estimated = 0
	if params.prioritize ~= false and #units > 1 then
		local ok_calc, calcFunc, calcBase = pcall(function() return build.calcsTab:GetMiscCalculator() end)
		if ok_calc and calcFunc then
			local base = metrics_of(calcBase)
			for _, unit in ipairs(units) do
				if elapsed_ms(t0) > limit_ms * 0.25 then break end
				local ok, out = pcall(calcFunc, { removeNodes = unit.set }, use_full, nil, false)
				if ok and out then
					local score = objective_score(objective, metric, base, metrics_of(out))
					unit.estimate = -score / #unit.nodes
					estimated = estimated + 1
				end
			end
		end
	end
	table.sort(units, function(a, b)
		local ea, eb = a.estimate or math.huge, b.estimate or math.huge
		if ea ~= eb then return ea < eb end
		return a.root.id < b.root.id
	end)

	local rows, measured, timed_out, capped, state_lost = {}, 0, false, false, false
	for index, unit in ipairs(units) do
		local nodes = {}
		for i = #unit.nodes, 1, -1 do nodes[#nodes + 1] = audit_node_row(unit.nodes[i]) end
		local row = {
			kind = unit.kind,
			root = node_brief(unit.root),
			target = node_brief(unit.leaf),
			nodes = nodes,
			points = #unit.nodes,
			weapon_set = unit.weapon_set,
			jewel = unit.jewel,
		}
		if state_lost then
			row.not_measured = "STATE_CHANGED"
		elseif unit.weapon_set and unit.weapon_set ~= calc_set then
			-- PoB2 leaves the passives of the other weapon set out of the main skill's calculation.
			row.not_measured = "OTHER_WEAPON_SET"
		elseif index > max_units then
			capped = true
			row.not_measured = "UNIT_LIMIT"
		elseif measured > 0 and elapsed_ms(t0) > limit_ms then
			timed_out = true
			row.not_measured = "TIME_LIMIT"
		else
			local ok, raw, removed, main_kept = pcall(measure_refund, spec, unit, main_group)
			if ok then
				measured = measured + 1
				row.after = pick(raw, fields)
				row.removed = #removed
				row.main_skill_changed = (not main_kept) or nil
			else
				row.not_measured = "MEASURE_FAILED"
				row.error = type(raw) == "table" and (raw.message or raw.code) or tostring(raw)
			end
			-- The tree is back (measure_refund restores it either way); the skill the build is measured by must be too.
			if not repin_main_group(main_group) then
				recalc()
				if not repin_main_group(main_group) then state_lost = true end
			end
		end
		rows[#rows + 1] = row
	end

	recalc()
	local final = bridge_call("get_metrics", {}).raw
	local restored = not state_lost
	if restored then
		for _, k in ipairs({ metric, "Life", "TotalEHP", "Mana", "Spirit" }) do
			local a, b = metric_value(before, k), metric_value(final, k)
			if a and b and math.abs(a - b) > math.max(0.5, math.abs(a) * 1e-6) then restored = false end
		end
	end
	return {
		objective = objective,
		metric = metric,
		weapon_set = calc_set,
		before = pick(before, fields),
		units = rows,
		counts = {
			points_used = used,
			ascendancy_points_used = asc_used,
			regular_nodes = counts.regular,
			ascendancy_nodes = counts.ascendancy,
			quest_nodes = counts.quest,
			keystones = counts.keystones,
			jewel_sockets = counts.sockets,
			weapon_set_nodes = counts.weapon_set,
			nodes_in_units = counts.in_units,
		},
		units_found = #units,
		units_measured = measured,
		estimated = estimated,
		truncated = timed_out or capped or state_lost,
		stop_reason = (state_lost and "STATE_CHANGED") or (timed_out and "TIME_LIMIT") or (capped and "UNIT_LIMIT") or nil,
		restored = restored,
		time_ms = elapsed_ms(t0),
		time_limit_ms = limit_ms,
	}
end

-- The complete trade behind audit_passives' reinvestment: the chosen units are deallocated for real, then the greedy
-- search (M.passive_search) spends the points they give back from that smaller tree. `original` is the build before
-- anything was taken out, so the caller compares original against the search's final state, never two partial steps.
-- The host unloads the build afterwards. params: remove (root node ids), search (passive_search params; points is
-- capped to what was given back).
function M.passive_swap(params)
	local spec = build.spec
	spec:BuildAllDependsAndPaths()
	recalc()
	local original = bridge_call("get_metrics", {}).raw
	local had, mode = {}, {}
	for id, node in pairs(spec.allocNodes) do
		had[id] = node
		mode[id] = node.allocMode or 0
	end
	local skipped = {}
	for _, raw_id in ipairs(params.remove or {}) do
		local node = spec.nodes[tonumber(raw_id) or -1]
		if node and node.alloc and audit_node_class(node) == "regular" then
			spec:DeallocNode(node)
		else
			skipped[#skipped + 1] = raw_id
		end
	end
	spec:BuildAllDependsAndPaths()
	recalc()
	local removed, points = {}, 0
	for id, node in pairs(had) do
		if not spec.allocNodes[id] then
			removed[#removed + 1] = node_brief(node)
			if audit_node_class(node) == "regular" and mode[id] == 0 then points = points + 1 end
		end
	end
	table.sort(removed, function(a, b) return a.id < b.id end)
	local search_params = {}
	for k, v in pairs(params.search or {}) do search_params[k] = v end
	search_params.points = math.min(points, math.floor(tonumber(search_params.points) or points))
	local search = M.passive_search(search_params)
	return {
		original = pick(original, search_params.fields),
		removed = removed,
		points_freed = points,
		skipped = skipped,
		search = search,
	}
end

-- Usable level of a gem at a character level: the highest gem level whose requirement is met, capped at the level the
-- build uses. Attribute needs follow PoB's calcLib.getGemStatRequirement (as CalcSetup does).
local function gem_at_level(gem, char_level)
	local gd = gem.gemData
	local levels = gd and gd.grantedEffect and gd.grantedEffect.levels or {}
	local cap = math.min(tonumber(gem.level) or 1, #levels > 0 and #levels or 1)
	local best = nil
	for n = 1, cap do
		local l = levels[n]
		if l and (l.levelRequirement or 0) <= char_level then best = n end
	end
	if not best then return nil end
	local req = levels[best].levelRequirement or 0
	return {
		gem_level = best,
		str = calcLib.getGemStatRequirement(req, gd.reqStr or 0, false),
		dex = calcLib.getGemStatRequirement(req, gd.reqDex or 0, false),
		int = calcLib.getGemStatRequirement(req, gd.reqInt or 0, false),
	}
end

-- Data for a progression plan of the loaded (target) build: passive order, key-node importance, gems by level.
-- params: levels (checkpoint character levels), objective, metric, time_limit_ms, fields, priority (node ids to take
-- first, in that order).
function M.plan_data(params)
	local t0 = os.clock()
	local limit_ms = tonumber(params.time_limit_ms) or 20000
	local spec = build.spec
	local objective = tostring(params.objective or "balanced")
	local metric = tostring(params.metric or "CombinedDPS")
	local use_full = metric == "FullDPS"

	local start, nodes, asc_nodes, asc_start = nil, {}, {}, nil
	for id, node in pairs(spec.allocNodes) do
		local t = node.type or "Normal"
		if t == "ClassStart" then
			start = node
		elseif node.ascendancyName then
			if t == "AscendClassStart" then asc_start = node else asc_nodes[id] = node end
		elseif type(id) == "number" and id < 65536 then
			nodes[id] = node
		end
	end
	if not start then
		error({ code = "NO_CLASS_START", message = "the passive tree has no allocated class start" })
	end

	-- Importance of each notable/keystone in the finished build: what is lost when only that node is removed.
	local calcFunc, calcBase = build.calcsTab:GetMiscCalculator()
	local base = metrics_of(calcBase)
	local importance, keys, truncated = {}, {}, false
	for id, node in pairs(nodes) do
		local t = node.type or "Normal"
		if t == "Notable" or t == "Keystone" then
			keys[#keys + 1] = node
		end
	end
	table.sort(keys, function(a, b) return a.id < b.id end)
	for _, node in ipairs(keys) do
		if elapsed_ms(t0) > limit_ms then
			truncated = true
			break
		end
		local ok, out = pcall(calcFunc, { removeNodes = { [node] = true } }, use_full, nil, false)
		if ok and out then
			local raw = metrics_of(out)
			local d = rel_change(metric_value(raw, metric), metric_value(base, metric))
			local e = rel_change(defense_value(raw), defense_value(base))
			importance[node.id] = { damage = d and -d or nil, defense = e and -e or nil }
		end
	end
	local function weight(node)
		local imp = importance[node.id]
		if not imp then return 0 end
		local d, e = math.max(imp.damage or 0, 0), math.max(imp.defense or 0, 0)
		if objective == "damage" then return d end
		if objective == "defense" then return e end
		return (d + e) / 2
	end

	-- Order: from the class start, repeatedly take the key node with the best importance per point of path (within the
	-- finished tree), with its path; then whatever is left, nearest first.
	local taken, sequence = { [start.id] = true }, {}
	local function bfs()
		local dist, parent, queue, head = {}, {}, {}, 1
		for id in pairs(taken) do
			dist[id] = 0
			queue[#queue + 1] = id
		end
		while head <= #queue do
			local id = queue[head]
			head = head + 1
			local node = spec.nodes[id]
			for _, nb in ipairs(node and node.linked or {}) do
				if nodes[nb.id] and dist[nb.id] == nil then
					dist[nb.id] = dist[id] + 1
					parent[nb.id] = id
					queue[#queue + 1] = nb.id
				end
			end
		end
		return dist, parent
	end
	local function take_path(id, parent, key)
		local chain = {}
		local cur = id
		while cur and not taken[cur] do
			table.insert(chain, 1, cur)
			cur = parent[cur]
		end
		for _, nid in ipairs(chain) do
			taken[nid] = true
			local node = spec.nodes[nid]
			local row = node_brief(node)
			row.weapon_set = (node.allocMode or 0) > 0 and node.allocMode or nil
			if node.isAttribute then
				local ov = spec.hashOverrides and spec.hashOverrides[nid]
				row.attribute_choice = ov and (ov.dn or ov.name) or nil
			end
			row.for_key = key
			sequence[#sequence + 1] = row
		end
	end
	local pending = {}
	for _, node in ipairs(keys) do pending[node.id] = node end
	-- params.priority: nodes to take first, in the order given (each with its path), before the worth-based order.
	local priority_missing = {}
	for _, raw_id in ipairs(params.priority or {}) do
		local id = tonumber(raw_id)
		if id and nodes[id] then
			if not taken[id] then
				local dist, parent = bfs()
				if dist[id] then
					take_path(id, parent, id)
				else
					priority_missing[#priority_missing + 1] = id
				end
			end
			pending[id] = nil
		else
			priority_missing[#priority_missing + 1] = raw_id
		end
	end
	while next(pending) do
		local dist, parent = bfs()
		local best, best_value, best_cost = nil, -1, math.huge
		for id, node in pairs(pending) do
			local cost = dist[id]
			if cost and cost > 0 then
				local value = (weight(node) + 1e-6) / cost
				if value > best_value or (value == best_value and cost < best_cost) then
					best, best_value, best_cost = node, value, cost
				end
			end
		end
		if not best then break end
		pending[best.id] = nil
		take_path(best.id, parent, best.id)
	end
	while true do
		local dist, parent = bfs()
		local best, best_cost = nil, math.huge
		for id in pairs(nodes) do
			if not taken[id] and dist[id] and dist[id] < best_cost then
				best, best_cost = id, dist[id]
			end
		end
		if not best then break end
		take_path(best, parent, nil)
	end
	local unreachable = {}
	for id, node in pairs(nodes) do
		-- Campaign quest reward nodes (PoB2 0.27.0 and newer) are free and stand apart from the class paths: never
		-- connected, and not a defect of the tree. The milestones handle them by quest (M.milestone).
		if not taken[id] and not node.isQuestReward then unreachable[#unreachable + 1] = node_brief(node) end
	end

	-- Ascendancy nodes: path order from the ascendancy start.
	local asc_order = {}
	if asc_start then
		local seen, queue, head = { [asc_start.id] = true }, { asc_start }, 1
		while head <= #queue do
			local node = queue[head]
			head = head + 1
			for _, nb in ipairs(node.linked or {}) do
				if asc_nodes[nb.id] and not seen[nb.id] then
					seen[nb.id] = true
					queue[#queue + 1] = nb
					asc_order[#asc_order + 1] = node_brief(nb)
				end
			end
		end
	end

	local key_rows = {}
	for _, node in ipairs(keys) do
		local row = node_brief(node)
		local imp = importance[node.id]
		row.damage_loss = imp and imp.damage or nil
		row.defense_loss = imp and imp.defense or nil
		key_rows[#key_rows + 1] = row
	end

	-- Gems per socket group, with the usable gem level and attribute needs at each checkpoint level.
	local levels = params.levels or {}
	local groups = {}
	for gi, group in ipairs(build.skillsTab.socketGroupList) do
		local gems = {}
		for _, gem in ipairs(group.gemList or {}) do
			if gem.gemData then
				local ge = gem.gemData.grantedEffect
				local lv1 = ge and ge.levels and ge.levels[1]
				local at = {}
				for i, lvl in ipairs(levels) do
					at[i] = gem_at_level(gem, tonumber(lvl) or 1) or false
				end
				gems[#gems + 1] = {
					name = gem_name(gem),
					game_id = gem.gemData.gameId,
					support = is_support_instance(gem),
					enabled = gem.enabled ~= false,
					level = gem.level,
					quality = gem.quality,
					required_level = lv1 and lv1.levelRequirement or 0,
					at_levels = at,
				}
			end
		end
		groups[#groups + 1] = {
			index = gi,
			label = group.label or "",
			enabled = group.enabled ~= false,
			is_main = build.mainSocketGroup == gi,
			slot = group.slot,
			source = group.source,
			gems = gems,
		}
	end

	local used, asc_used = spec:CountAllocNodes()
	return {
		character_level = build.characterLevel,
		points_used = used,
		ascendancy_points_used = asc_used,
		tree_version = spec.treeVersion,
		sequence = sequence,
		priority_missing = priority_missing,
		unreachable = unreachable,
		keys = key_rows,
		ascendancy_order = asc_order,
		groups = groups,
		levels = levels,
		base = pick(base, params.fields),
		importance_truncated = truncated,
		time_ms = elapsed_ms(t0),
	}
end

-- In-game BuildPlanner file (.build JSON, format "Build" version 1, experimental) through PoB2's own exporter
-- (Modules/BuildExportPoE2.lua, PoB2 >= 0.24). Read-only: nothing is written here; the copilot writes the file only
-- through its confirmed save tool.
function M.export_build_planner(params)
	local ok, exporter = pcall(require, "Modules.BuildExportPoE2")
	if not ok or type(exporter) ~= "table" or not exporter.Export then
		error({ code = "EXPORTER_UNAVAILABLE", message = "this PoB2 version has no BuildPlanner exporter (Modules/BuildExportPoE2.lua, PoB2 0.24.0 or newer)", details = { err = tostring(exporter) } })
	end
	local treeTab, skillsTab, itemsTab = build.treeTab, build.skillsTab, build.itemsTab
	local function main_nodes(spec)
		local n = 0
		for id, node in pairs(spec and spec.allocNodes or {}) do
			if not node.ascendancyName and node.type ~= "ClassStart" and node.type ~= "AscendClassStart" and type(id) == "number" and id < 65536 then n = n + 1 end
		end
		return n
	end
	-- The build's own sets, listed before a conversion adds its temporary tree set.
	local sets = { trees = {}, skill_sets = {}, item_sets = {} }
	for index, s in ipairs(treeTab.specList) do
		sets.trees[#sets.trees + 1] = { id = index, title = s.title or "Default", tree_version = s.treeVersion, active = index == treeTab.activeSpec }
	end
	for _, id in ipairs(skillsTab.skillSetOrderList or {}) do
		local s = skillsTab.skillSets[id]
		if s then sets.skill_sets[#sets.skill_sets + 1] = { id = id, title = s.title or "Default", active = id == skillsTab.activeSkillSetId } end
	end
	for _, id in ipairs(itemsTab.itemSetOrderList or {}) do
		local s = itemsTab.itemSets[id]
		if s then sets.item_sets[#sets.item_sets + 1] = { id = id, title = s.title or "Default", active = id == itemsTab.activeItemSetId } end
	end
	local source_tree_set = tonumber(params.tree_set) or treeTab.activeSpec
	-- Only the current tree has the passive string ids the game reads. PoB2's own conversion (as its "Convert" button)
	-- makes a converted copy of the tree set; passives that no longer exist are dropped. Mutating: the host unloads the
	-- build afterwards (export_build_planner_convert).
	local converted = nil
	if params.convert_tree then
		local target = params.convert_tree == "latest" and latestTreeVersion or tostring(params.convert_tree)
		local known = false
		for _, v in ipairs(treeVersionList) do
			if v == target then known = true end
		end
		if not known then
			error({ code = "INVALID_TREE_VERSION", message = "unknown passive tree version: " .. target, details = { versions = treeVersionList } })
		end
		if tonumber(params.tree_set) and tonumber(params.tree_set) ~= treeTab.activeSpec then
			treeTab:SetActiveSpec(tonumber(params.tree_set))
		end
		local from = build.spec
		if from.treeVersion ~= target then
			local before = main_nodes(from)
			treeTab:ConvertToVersion(target, false, false, true)
			recalc()
			converted = { from = from.treeVersion, to = build.spec.treeVersion, passives_before = before, passives_after = main_nodes(build.spec) }
		end
		params.tree_set = treeTab.activeSpec
	end
	local selection = {
		specIndex = tonumber(params.tree_set) or treeTab.activeSpec,
		skillSetId = tonumber(params.skill_set) or skillsTab.activeSkillSetId,
		itemSetId = tonumber(params.item_set) or itemsTab.activeItemSetId,
	}
	local spec, skillSet, itemSet = exporter.ResolveSelection(build, selection)
	if not spec or not skillSet or not itemSet then
		error({ code = "INVALID_SET", message = "tree, skill or item set not found", details = { tree_set = selection.specIndex, skill_set = selection.skillSetId, item_set = selection.itemSetId } })
	end
	local metadata = {
		name = params.name,
		author = params.author,
		description = params.description,
		useGeneratedItemText = params.use_generated_item_text ~= false,
	}
	-- PoB2's exporter (0.25.0 and 0.26.0) indexes the gem data of every non-active gem in a group, so one unrecognized
	-- gem stops the whole export with a Lua error. Such a gem has no game id and could not go into the file anyway:
	-- leave it out of the lists for the call, put it back right after, and report it.
	local unrecognized = unrecognized_gems_in(skillSet.socketGroupList)
	local kept_lists = {}
	if #unrecognized > 0 then
		for _, group in ipairs(skillSet.socketGroupList) do
			local filtered, removed = {}, false
			for _, gem in ipairs(group.gemList or {}) do
				if is_unrecognized_gem(gem) then removed = true else filtered[#filtered + 1] = gem end
			end
			if removed then
				kept_lists[group] = group.gemList
				group.gemList = filtered
			end
		end
	end
	local export_ok, text, err = pcall(exporter.Export, build, metadata, selection)
	for group, list in pairs(kept_lists) do
		group.gemList = list
	end
	if not export_ok then
		error({ code = "EXPORT_FAILED", message = tostring(text) })
	end
	if not text then
		error({ code = "EXPORT_FAILED", message = tostring(err) })
	end
	local name = (metadata.name and metadata.name ~= "") and metadata.name or ((build.buildName and build.buildName ~= "") and build.buildName or "Unnamed")
	local suggested = exporter.BuildPath(name, spec.treeVersion, "dir/")
	-- Ids as the file will carry them. PoB2 0.25.0's 1_0 tree data had the display name as stringId (PoB2 issue
	-- #2728; 0.26.0 ships real ids), counted here so the tool can warn when a PoB2 version does that.
	local passive_ids, without_sid, name_ids = {}, 0, 0
	for id, node in pairs(spec.allocNodes or {}) do
		if type(id) == "number" and id < 65536 and node.type ~= "ClassStart" and node.type ~= "AscendClassStart" then
			if node.stringId then
				passive_ids[node.stringId] = id
				if node.stringId == (node.dn or node.name) then name_ids = name_ids + 1 end
			else
				without_sid = without_sid + 1
			end
		end
	end
	return {
		json = text,
		file_name = suggested:match("([^/\\]+)$"),
		tree_version = spec.treeVersion,
		latest_tree_version = latestTreeVersion,
		main_passives_in_tree = main_nodes(spec),
		passives_without_game_id = without_sid,
		passive_ids_equal_names = name_ids,
		unrecognized_gems = unrecognized,
		tree_versions = treeVersionList,
		passive_ids = passive_ids,
		converted = converted,
		selection = { tree_set = source_tree_set, skill_set = selection.skillSetId, item_set = selection.itemSetId },
		sets = sets,
		pob_default_dir = exporter.DefaultDir(),
	}
end

function M.export_build_planner_convert(params)
	params.convert_tree = params.convert_tree or "latest"
	return M.export_build_planner(params)
end

-- ---- Build Lab: apply a list of changes to the loaded build ------------------------------------------------------------
-- ops (in order): allocate/deallocate { node }, set_gem { group, gem_index?, gem, level?, quality? },
-- remove_gem { group, gem_index }, equip { slot, item_raw }, unequip { slot }, set_config { key, value|nil },
-- set_level { level }, set_main_skill { group }, custom_mods { lines, mode = add | replace | clear } (hypothetical
-- modifiers: PoB2's Custom Modifiers box), set_ascendancy { name }, add_group { label?, gems = { { gem, level?,
-- quality? } }, main? }, remove_group { group }. allocate takes attribute = str | dex | int for the attribute nodes on
-- its path. One op failing never stops the others: each gets a row with
-- status applied | skipped | failed and a reason. Measures before and after with the session's simulation config.
-- with_xml: the build as PoB2 itself saves it, after putting back the session's config overrides (restore = { set,
-- unset }, the build's own values) so the lab's enemy preset is not baked into the saved build. Keys an op set on
-- purpose are kept. Mutating: the host unloads the build afterwards.
-- Gem level to use when the change does not name one: the highest level the character can use (PoB2 gem data), 1 when
-- even the first level asks for more.
local function default_gem_level(gem_data, char_level)
	local at = gem_at_level({ gemData = gem_data, level = 20 }, char_level)
	return at and at.gem_level or 1, at ~= nil
end

local function lab_gem(gem_id, gem_data, level, quality)
	return {
		nameSpec = gem_data.name,
		gemId = gem_id,
		skillId = gem_data.grantedEffectId,
		level = level,
		quality = quality or 0,
		enabled = true,
		enableGlobal1 = true,
		enableGlobal2 = true,
		count = 1,
		statSet = { index = 1 },
		statSetCalcs = { index = 1 },
	}
end

local function ascendancy_names(class)
	local out = {}
	for id, asc in pairs(class and class.classes or {}) do
		if id ~= 0 and asc.name then out[#out + 1] = asc.name end
	end
	table.sort(out)
	return out
end

-- ---- Full DPS of the groups Lodestar creates (D35, decided by the owner on 2026-12-20) -------------------------------
-- A group made by add_group counts in PoB2's Full DPS only while it is the main skill group; another one counts only
-- when the agent or the player asked for it (`explicit`). Groups of an imported build stay as the player marked them.
-- What Lodestar created or set is not part of PoB2's file: the engine keeps it with the revision ("marks") and passes
-- it in. A mark names a group by its position among the groups that no item or passive grants (`ordinal`): PoB2 adds
-- and drops granted groups by itself, never the player's, so that position survives a save and a reload. `skill` (the
-- first gem) is a check: a mark that no longer matches its group is dropped and the group is left as the file has it.

-- Groups no item or passive grants, in list order: { index, group }.
local function user_groups()
	local out = {}
	for index, group in ipairs(build.skillsTab.socketGroupList) do
		if not group.source then out[#out + 1] = { index = index, group = group } end
	end
	return out
end

local function group_key(group)
	local gem = group and group.gemList and group.gemList[1]
	return gem and tostring(gem.skillId or gem.gemId or gem.nameSpec or "") or ""
end

-- marks (from the engine) -> state: group table -> { lodestar = bool, explicit = true | false | nil }.
local function load_full_dps_marks(marks)
	local state = {}
	local users = user_groups()
	for _, m in ipairs(type(marks) == "table" and marks or {}) do
		local entry = users[tonumber(m.ordinal) or 0]
		if entry and (m.skill == nil or tostring(m.skill) == group_key(entry.group)) then
			local explicit = nil
			if m.explicit == true then explicit = true elseif m.explicit == false then explicit = false end
			if m.lodestar == true or explicit ~= nil then
				state[entry.group] = { lodestar = m.lodestar == true, explicit = explicit }
			end
		end
	end
	return state
end

local function dump_full_dps_marks(state)
	local out = {}
	for ordinal, entry in ipairs(user_groups()) do
		local s = state[entry.group]
		if s then out[#out + 1] = { ordinal = ordinal, lodestar = s.lodestar or nil, explicit = s.explicit, skill = group_key(entry.group) } end
	end
	return out
end

-- The flag of every group the state covers: the explicit choice, else (a Lodestar group) whether it is the main one.
local function apply_full_dps_rule(state)
	local main = build.skillsTab.socketGroupList[build.mainSocketGroup or 1]
	for group, s in pairs(state) do
		if s.explicit ~= nil then
			group.includeInFullDPS = s.explicit
		elseif s.lodestar then
			group.includeInFullDPS = group == main
		end
	end
end

local function full_dps_reason(group, s, is_main)
	if s and s.explicit ~= nil then return "explicit" end
	if group.source then return "item" end
	if s and s.lodestar then return is_main and "main" or "not_main" end
	return "imported"
end

-- PoB2's own Full DPS rule (Calcs.lua mergeFullDPSPass): a skill adds to Full DPS what its calculation gives as hit DPS,
-- damage over time or ailment DPS, its minions' included.
local DAMAGE_FIELDS = { "TotalDPS", "CombinedDPS", "TotalDot", "TotalDotDPS", "IgniteDPS", "PoisonDPS", "BleedDPS", "DecayDPS" }
local function deals_damage(output)
	if type(output) ~= "table" then return nil end
	for _, actor in ipairs({ output, output.Minion }) do
		if type(actor) == "table" then
			for _, k in ipairs(DAMAGE_FIELDS) do
				if type(actor[k]) == "number" and actor[k] > 0 then return true end
			end
		end
	end
	return false
end

-- One row per skill group: whether it is in Full DPS and why. Groups in Full DPS because they were asked for (and the
-- ones `requested` in this change set) are measured as PoB2 measures each skill of the sum, with that group as the main
-- skill (bridge get_skill_report, which puts the main skill back): `deals_damage` false means it adds nothing.
local function full_dps_rows(state, requested)
	local list = build.skillsTab.socketGroupList
	local main_index = build.mainSocketGroup or 1
	local rows, measure, row_of = {}, {}, {}
	for index, group in ipairs(list) do
		local s = (not group.source) and state[group] or nil
		local active = group_active_skill(group)
		local granted = active and active.activeEffect and active.activeEffect.grantedEffect
		local first = group.gemList and group.gemList[1]
		local row = {
			group = index,
			skill = (granted and granted.name) or (first and gem_name(first)) or "",
			label = group.label or "",
			enabled = group.enabled and true or false,
			main = index == main_index,
			included = group.includeInFullDPS and true or false,
			origin = group.source and "item" or ((s and s.lodestar) and "lodestar" or "imported"),
			source = group.source and tostring(group.source) or nil,
			reason = full_dps_reason(group, s, index == main_index),
			explicit = s and s.explicit,
			requested = (requested and requested[group]) and true or nil,
		}
		rows[#rows + 1] = row
		row_of[index] = row
		if row.included and not row.main and row.enabled and ((s and s.explicit == true) or row.requested) then measure[#measure + 1] = index end
	end
	if #measure > 0 then
		local ok, report = pcall(bridge_call, "get_skill_report", { indices = measure })
		local wanted = {}
		for _, i in ipairs(measure) do wanted[i] = true end
		for _, g in ipairs(ok and report.groups or {}) do
			local row = wanted[tonumber(g.index)] and row_of[tonumber(g.index)]
			if row then
				local d = deals_damage(g.output)
				row.deals_damage = d
				if d == false then
					-- A skill without a hit, damage over time or minion in PoB2's data (aura, buff, mark, curse, movement...)
					-- or one that declares no damage, against a damage skill PoB2 gives 0 for now (an attack without a weapon).
					row.damage_reason = (g.native_damage_candidate and g.damage_target ~= false) and "NO_DAMAGE_MEASURED" or "NO_DAMAGE_SKILL"
				end
			end
		end
	end
	return rows
end

-- PoB2's breakdown of the Full DPS number (the sidebar's "Skill DPS" list): what each entry added.
local function full_dps_entries()
	local ok, audit = pcall(bridge_call, "get_composition_audit", {})
	local out = {}
	for _, e in ipairs(ok and audit.entries or {}) do
		out[#out + 1] = { name = e.name, dps = e.dps, count = e.count }
	end
	return out
end

-- The Full DPS picture of the loaded build, for the engine's snapshot. params: marks.
function M.full_dps_groups(params)
	local state = load_full_dps_marks(params.marks)
	return { groups = full_dps_rows(state, nil), entries = full_dps_entries(), marks = dump_full_dps_marks(state) }
end

local function lab_op(op, touched_config, fd)
	local kind = tostring(op.op or "")
	local spec = build.spec
	if kind == "allocate" or kind == "deallocate" then
		local id = tonumber(op.node)
		local node = id and spec.nodes[id]
		if not node then return "skipped", "UNKNOWN_NODE" end
		local name = node.dn or node.name or ""
		if kind == "deallocate" then
			if not node.alloc then return "skipped", "NOT_ALLOCATED", { id = id, name = name } end
			local lost = {}
			for _, dep in ipairs(node.depends or {}) do
				if dep.alloc and dep.id ~= id then lost[#lost + 1] = dep.id end
			end
			spec:DeallocNode(node)
			spec:BuildAllDependsAndPaths()
			return "applied", nil, { id = id, name = name, also_removed = lost }
		end
		if node.alloc then return "skipped", "ALREADY_ALLOCATED", { id = id, name = name } end
		local path = node.path
		if not path or #path == 0 then return "skipped", "UNREACHABLE", { id = id, name = name } end
		local had = {}
		for nid in pairs(spec.allocNodes) do had[nid] = true end
		-- PoB2 gives the attribute nodes on the path the attribute in spec.attributeIndex (PassiveSpec:AllocNode).
		local attr = attribute_index(spec, op.attribute)
		local attr_before = spec.attributeIndex
		if attr then spec.attributeIndex = attr end
		spec:AllocNode(node)
		spec.attributeIndex = attr_before
		spec:BuildAllDependsAndPaths()
		local path_ids, attribute_nodes = {}, 0
		for nid, n in pairs(spec.allocNodes) do
			if not had[nid] and not n.ascendancyName then
				path_ids[#path_ids + 1] = nid
				if n.isAttribute then attribute_nodes = attribute_nodes + 1 end
			end
		end
		table.sort(path_ids)
		return "applied", nil, {
			id = id,
			name = name,
			path = path_ids,
			cost = #path_ids,
			ascendancy = node.ascendancyName or nil,
			attribute_nodes = attribute_nodes > 0 and attribute_nodes or nil,
			attribute = attribute_nodes > 0 and (attr and tostring(op.attribute):lower() or "default") or nil,
		}
	elseif kind == "set_gem" or kind == "remove_gem" then
		local group = build.skillsTab.socketGroupList[tonumber(op.group) or -1]
		if not group then return "failed", "INVALID_GROUP" end
		local index = tonumber(op.gem_index)
		local old = index and group.gemList[index] or nil
		if index and not old then return "failed", "INVALID_GEM_INDEX" end
		if kind == "remove_gem" then
			if not old then return "failed", "INVALID_GEM_INDEX" end
			table.remove(group.gemList, index)
			build.skillsTab:ProcessSocketGroup(group)
			local skill, gems = group_brief(group)
			return "applied", nil, { group = tonumber(op.group), skill = skill, gems = gems, removed = { name = old.nameSpec, level = old.level, quality = old.quality } }
		end
		local gem_id, gem_data = find_gem(op.gem)
		if not gem_id then return "failed", "GEM_NOT_FOUND", { gem = op.gem } end
		local gem = lab_gem(gem_id, gem_data, tonumber(op.level) or (old and old.level) or default_gem_level(gem_data, build.characterLevel), tonumber(op.quality) or (old and old.quality) or 0)
		if old then group.gemList[index] = gem else group.gemList[#group.gemList + 1] = gem end
		build.skillsTab:ProcessSocketGroup(group)
		local skill, gems = group_brief(group)
		return "applied", nil, {
			group = tonumber(op.group),
			skill = skill,
			gems = gems,
			replaced = old and { name = old.nameSpec, level = old.level, quality = old.quality } or nil,
			added = { name = gem_data.name, level = gem.level, quality = gem.quality },
		}
	elseif kind == "equip" or kind == "unequip" then
		local it = build.itemsTab
		local slot = it.slots[tostring(op.slot or "")]
		if not slot then return "failed", "SLOT_INVALID", { slot = op.slot } end
		local prev = slot.selItemId and it.items[slot.selItemId]
		local prev_name = prev and prev.name or nil
		if kind == "unequip" then
			if not prev then return "skipped", "SLOT_EMPTY", { slot = op.slot } end
			slot:SetSelItemId(0)
			it:PopulateSlots()
			return "applied", nil, { slot = op.slot, removed = prev_name }
		end
		local item = new("Item")
		local ok, err = pcall(function() item:ParseRaw(tostring(op.item_raw or "")) end)
		if not ok or not item.base then return "failed", "ITEM_PARSE_FAILED", { slot = op.slot, error = ok and "unknown base type" or tostring(err) } end
		if not it:IsItemValidForSlot(item, op.slot) then return "failed", "SLOT_INCOMPATIBLE", { slot = op.slot, item = item.name } end
		it:AddItem(item, true)
		ok, err = pcall(function()
			slot:SetSelItemId(item.id)
			it:PopulateSlots()
		end)
		if not ok then return "failed", "ITEM_INCOMPATIBLE", { slot = op.slot, error = tostring(err) } end
		return "applied", nil, { slot = op.slot, item = item.name, base = item.baseName, rarity = item.rarity, replaced = prev_name }
	elseif kind == "set_config" then
		local key = tostring(op.key or "")
		local vd = config_var(key)
		if not vd then return "failed", "UNKNOWN_CONFIG", { key = key } end
		local input = build.configTab.input
		local before = input[key]
		if op.value == nil then
			input[key] = config_default(vd)
		elseif plain(op.value) then
			input[key] = op.value
		else
			return "failed", "INVALID_VALUE", { key = key }
		end
		sync_list_control(key, input[key])
		touched_config[key] = true
		build.configTab:BuildModList()
		build.configTab:BuildModList()
		return "applied", nil, { key = key, before = before, after = input[key] }
	elseif kind == "set_level" then
		local level = math.floor(tonumber(op.level) or 0)
		if level < 1 or level > 100 then return "failed", "INVALID_LEVEL" end
		local before = build.characterLevel
		build.characterLevelAutoMode = false
		build.characterLevel = level
		if build.configTab then build.configTab:UpdateLevel() end
		return "applied", nil, { before = before, after = level }
	elseif kind == "set_main_skill" then
		local index = tonumber(op.group)
		if not index or not build.skillsTab.socketGroupList[index] then return "failed", "INVALID_GROUP" end
		local before = build.mainSocketGroup
		build.mainSocketGroup = index
		local skill, gems = group_brief(build.skillsTab.socketGroupList[index])
		return "applied", nil, { before = before, after = index, skill = skill, gems = gems }
	elseif kind == "custom_mods" then
		local mode = tostring(op.mode or "add")
		if mode == "clear" then
			local had = block_lines(HYPO_TITLE)
			if #had == 0 then return "skipped", "NO_HYPOTHETICAL_MODIFIERS", { mode = mode } end
			set_block(HYPO_TITLE, {})
			build.configTab:BuildModList()
			return "applied", nil, { mode = mode, removed = had, active = {} }
		end
		if mode ~= "add" and mode ~= "replace" then return "failed", "INVALID_MODE", { mode = mode } end
		local before = block_lines(HYPO_TITLE)
		local rows, recognized, active = write_custom_lines(HYPO_TITLE, op.lines, mode)
		if recognized == 0 then
			-- Nothing PoB2 can count: the block stays as it was.
			set_block(HYPO_TITLE, before)
			return "failed", "NO_MODIFIER_RECOGNIZED", { mode = mode, lines = rows, recognized = 0, unsupported = #rows }
		end
		build.configTab:BuildModList()
		return "applied", nil, { mode = mode, lines = rows, recognized = recognized, unsupported = #rows - recognized, active = active }
	elseif kind == "set_ascendancy" then
		local want = trim(op.name):lower()
		local class = spec.curClass
		local target = nil
		if want == "" or want == "none" then
			target = 0
		else
			for id, asc in pairs(class and class.classes or {}) do
				if id ~= 0 and (tostring(asc.name or ""):lower() == want or tostring(asc.id or ""):lower() == want) then target = id end
			end
		end
		if target == nil then
			return "failed", "UNKNOWN_ASCENDANCY", { name = op.name, class = spec.curClassName, available = ascendancy_names(class) }
		end
		local before = spec.curAscendClassName
		if (spec.curAscendClassId or 0) == target then return "skipped", "ALREADY_SELECTED", { ascendancy = before } end
		local _, asc_before = spec:CountAllocNodes()
		spec:SelectAscendClass(target)
		spec:BuildAllDependsAndPaths()
		local _, asc_after = spec:CountAllocNodes()
		return "applied", nil, { class = spec.curClassName, before = before, after = spec.curAscendClassName, removed_ascendancy_nodes = math.max(0, (asc_before or 0) - (asc_after or 0)) }
	elseif kind == "add_group" then
		local list = build.skillsTab.socketGroupList
		if #list >= 40 then return "failed", "TOO_MANY_GROUPS" end
		local gems, missing, rows = {}, {}, {}
		for _, g in ipairs(op.gems or {}) do
			local gem_id, gem_data = find_gem(g.gem)
			if not gem_id then
				missing[#missing + 1] = tostring(g.gem)
			else
				local level, usable = tonumber(g.level), true
				if not level then level, usable = default_gem_level(gem_data, build.characterLevel) end
				gems[#gems + 1] = lab_gem(gem_id, gem_data, level, tonumber(g.quality) or 0)
				rows[#rows + 1] = { name = gem_data.name, level = level, quality = tonumber(g.quality) or 0, above_character_level = (not usable) or nil }
			end
		end
		if #missing > 0 then return "failed", "GEM_NOT_FOUND", { missing = missing } end
		if #gems == 0 then return "failed", "NO_GEMS" end
		-- A new group is in Full DPS only as the main skill, or when the change says so (include_in_full_dps).
		local explicit = nil
		if op.include == true then explicit = true elseif op.include == false then explicit = false end
		local group = { label = tostring(op.label or ""), enabled = true, gemList = gems, mainActiveSkill = 1, mainActiveSkillCalcs = 1, includeInFullDPS = false }
		list[#list + 1] = group
		build.skillsTab:ProcessSocketGroup(group)
		local before_main = build.mainSocketGroup
		if op.main or #list == 1 then build.mainSocketGroup = #list end
		fd.state[group] = { lodestar = true, explicit = explicit }
		if explicit ~= nil then fd.requested[group] = true end
		apply_full_dps_rule(fd.state)
		return "applied", nil, {
			group = #list, label = group.label, gems = rows, main = build.mainSocketGroup == #list or nil, main_before = before_main,
			full_dps = { included = group.includeInFullDPS and true or false, reason = full_dps_reason(group, fd.state[group], build.mainSocketGroup == #list) },
		}
	elseif kind == "set_full_dps" then
		-- mode: on / off (the agent or the player asked), auto (back to the rule: a Lodestar group counts while main).
		local list = build.skillsTab.socketGroupList
		local index = tonumber(op.group)
		local group = index and list[index]
		if not group then return "failed", "INVALID_GROUP" end
		local mode = tostring(op.mode or "")
		local before = group.includeInFullDPS and true or false
		local s = (not group.source) and fd.state[group] or nil
		if mode == "auto" then
			if not s or s.explicit == nil then
				if s and s.lodestar then return "skipped", "ALREADY_AUTOMATIC", { group = index, included = before } end
				return "skipped", "NOT_CREATED_BY_LODESTAR", { group = index, included = before }
			end
			s.explicit = nil
			if not s.lodestar then fd.state[group] = nil end
		elseif mode == "on" or mode == "off" then
			if group.source then
				-- PoB2 keeps the flag of a granted group itself; Lodestar keeps no mark for it.
				group.includeInFullDPS = mode == "on"
			else
				s = s or { lodestar = false }
				s.explicit = mode == "on"
				fd.state[group] = s
			end
			if mode == "on" then fd.requested[group] = true end
		else
			return "failed", "INVALID_MODE", { mode = mode }
		end
		apply_full_dps_rule(fd.state)
		local after = group.includeInFullDPS and true or false
		local skill, gems = group_brief(group)
		return "applied", nil, { group = index, skill = skill, gems = gems, mode = mode, before = before, after = after, reason = full_dps_reason(group, fd.state[group], index == build.mainSocketGroup) }
	elseif kind == "remove_group" then
		local list = build.skillsTab.socketGroupList
		local index = tonumber(op.group)
		local group = index and list[index]
		if not group then return "failed", "INVALID_GROUP" end
		if group.source then return "failed", "GROUP_FROM_ITEM", { group = index, source = tostring(group.source) } end
		local names = {}
		for _, gem in ipairs(group.gemList or {}) do names[#names + 1] = gem_name(gem) end
		table.remove(list, index)
		local main = build.mainSocketGroup or 1
		if main > index then main = main - 1 elseif main == index then main = 1 end
		build.mainSocketGroup = math.max(1, math.min(main, math.max(1, #list)))
		return "applied", nil, { group = index, label = group.label or "", gems = names, main_skill_group = build.mainSocketGroup }
	end
	return "failed", "UNKNOWN_OP"
end

function M.apply_changes(params)
	local before = bridge_call("get_metrics", {}).raw
	local rows, applied = {}, 0
	local touched_config = {}
	-- Full DPS marks of the revision (what Lodestar created or set); `requested` = groups this change set asked to count.
	local fd = { state = load_full_dps_marks(params.full_dps_marks), requested = {} }
	for i, op in ipairs(params.ops or {}) do
		local ok, status, reason, detail = pcall(lab_op, op, touched_config, fd)
		if not ok then
			local e = status
			status, reason, detail = "failed", (type(e) == "table" and e.code) or "ENGINE_ERROR", { error = type(e) == "table" and e.message or tostring(e) }
		end
		if status == "applied" then applied = applied + 1 end
		-- The main skill may have changed (set_main_skill, a new main group, the main group removed): the automatic mark
		-- follows it. Explicit marks and the groups of an imported build are not touched.
		apply_full_dps_rule(fd.state)
		rows[#rows + 1] = { index = i, op = op.op, status = status, reason = reason, detail = detail }
	end
	build.spec:BuildAllDependsAndPaths()
	build.buildFlag = true
	recalc()
	local after = bridge_call("get_metrics", {}).raw
	local info = bridge_call("get_build_info", {}).build
	local out = {
		before = before,
		after = after,
		ops = rows,
		applied = applied,
		points_used = build.spec:CountAllocNodes(),
		build = info,
		unrecognized_gems = unrecognized_gems_in(build.skillsTab.socketGroupList),
		-- Hypothetical modifier lines the changed build carries (they are saved with it) and the scenario's own lines.
		hypothetical = block_lines(HYPO_TITLE),
		scenario_mods = block_lines(SCENARIO_TITLE),
	}
	-- Which groups the changed build counts in Full DPS and why, measured under the same simulation config as `after`
	-- (get_skill_report puts the main skill back and recalculates), and the marks the engine keeps with the revision.
	out.full_dps = { groups = full_dps_rows(fd.state, fd.requested), entries = full_dps_entries(), marks = dump_full_dps_marks(fd.state) }
	if params.with_xml and (applied > 0 or params.force_xml) then
		local restore = params.restore or {}
		local input = build.configTab.input
		-- The scenario's modifiers are how the build was measured, never part of it.
		set_block(SCENARIO_TITLE, {})
		for k, v in pairs(restore.set or {}) do
			if not touched_config[k] and config_var(k) and plain(v) then
				input[k] = v
				sync_list_control(k, v)
			end
		end
		for _, k in ipairs(restore.unset or {}) do
			local vd = config_var(k)
			if vd and not touched_config[k] then
				input[k] = config_default(vd)
				sync_list_control(k, input[k])
			end
		end
		build.configTab:BuildModList()
		build.configTab:BuildModList()
		build.buildFlag = true
		runCallback("OnFrame")
		recalc()
		out.xml = build:SaveDB("lodestar-lab")
	end
	return out
end

-- ---- Reference changes ranked in one session (D43) --------------------------------------------------------------------
-- rank_changes measures many candidate change sets, each one ALONE on the loaded build, without loading the build again
-- between them: every candidate is applied with lab_op (the same ops as apply_changes), measured with PoB2's full
-- calculation and taken back, and the numbers PoB2 gives after taking it back must equal the ones before it. A
-- candidate after which they do not stops the run (stopped = "RESTORE_MISMATCH"): the caller measures the rest on a
-- freshly loaded build. Mutating all the same: the host unloads the build afterwards.

-- What a candidate can change, to put back: tree (PoB2's own undo state), items by slot, skill groups and their gems.
local function rank_take_state()
	local it, st, spec = build.itemsTab, build.skillsTab, build.spec
	local s = {
		undo = spec:CreateUndoState(),
		attribute_index = spec.attributeIndex,
		slots = {}, items = {}, groups = {}, removed = {},
		main = build.mainSocketGroup,
		calcs_skill = build.calcsTab.input.skill_number,
		display = st.displayGroup,
	}
	for name, slot in pairs(it.slots) do s.slots[name] = slot.selItemId or 0 end
	for id in pairs(it.items) do s.items[id] = true end
	for i, group in ipairs(st.socketGroupList) do
		local gems = {}
		for j, gem in ipairs(group.gemList or {}) do gems[j] = gem end
		s.groups[i] = { group = group, gems = gems, enabled = group.enabled, include = group.includeInFullDPS, main_active = group.mainActiveSkill, source = group.source, slot = group.slot }
	end
	local set = st.skillSets and st.skillSets[st.activeSkillSetId]
	s.removed_list = set and set.removedSocketGroupList or nil
	for key, group in pairs(s.removed_list or {}) do s.removed[key] = group end
	return s
end

local function rank_restore_state(s)
	local it, st, spec = build.itemsTab, build.skillsTab, build.spec
	spec:RestoreUndoState(s.undo)
	spec.attributeIndex = s.attribute_index
	spec:BuildAllDependsAndPaths()
	for name, slot in pairs(it.slots) do
		local want = s.slots[name] or 0
		if (slot.selItemId or 0) ~= want then slot:SetSelItemId(want) end
	end
	local added = {}
	for id, item in pairs(it.items) do
		if not s.items[id] then added[#added + 1] = item end
	end
	for _, item in ipairs(added) do it:DeleteItem(item, true) end
	it:PopulateSlots()
	-- The same group tables, in the same order, with the same gems: PoB2 takes a granted group out of the list (and sets
	-- it aside) when its item leaves, and a change can add, remove or refill groups.
	local list = st.socketGroupList
	for i = #list, 1, -1 do list[i] = nil end
	for i, g in ipairs(s.groups) do
		local group = g.group
		group.gemList = group.gemList or {}
		for j = #group.gemList, 1, -1 do group.gemList[j] = nil end
		for j, gem in ipairs(g.gems) do group.gemList[j] = gem end
		group.enabled, group.includeInFullDPS, group.mainActiveSkill = g.enabled, g.include, g.main_active
		group.source, group.slot = g.source, g.slot
		list[i] = group
	end
	if s.removed_list then
		for key in pairs(s.removed_list) do s.removed_list[key] = nil end
		for key, group in pairs(s.removed) do s.removed_list[key] = group end
	end
	for _, g in ipairs(s.groups) do st:ProcessSocketGroup(g.group) end
	build.mainSocketGroup = s.main
	build.calcsTab.input.skill_number = s.calcs_skill
	st.displayGroup = s.display
	build.buildFlag = true
	recalc()
end

-- First field whose number is not the one before the candidate (nil when every number came back).
local function rank_mismatch(before, after)
	for field, b in pairs(before) do
		local a = after[field]
		if type(b) == "number" then
			if type(a) ~= "number" then return field, b, a end
			if b ~= a and math.abs(a - b) > 1e-7 * math.max(1, math.abs(b)) then return field, b, a end
		elseif type(a) == "number" then
			return field, b, a
		end
	end
	return nil
end

-- Passive points of the character: what PoB2's own progress estimate gives a character of this level
-- (buildMode:EstimatePlayerProgress: level - 1, the quest points of the acts done by that level and the extra points
-- of the build) against the points the tree spends. An estimate: PoB2 does not know which quests were done.
local function rank_points()
	local spec = build.spec
	local used, asc_used, _, _, w1, w2, w3 = spec:CountAllocNodes()
	w1, w2, w3 = w1 or 0, w2 or 0, w3 or 0
	-- A weapon set point is spent once for a node in every set: only the most used set costs points.
	local shared = (w1 + w2 + w3) - math.max(w1, w2, w3)
	local extra = build.calcsTab.mainOutput and tonumber(build.calcsTab.mainOutput.ExtraPoints) or 0
	local level = build.characterLevel or 1
	local quest = progress_at(level).quest_points or 0
	local total = (level - 1) + quest + extra
	local spent = used - shared
	return {
		level = level, spent = spent, total_at_level = total, available = math.max(0, total - spent),
		over = spent > total and (spent - total) or nil, quest_points = quest, extra_points = extra,
		ascendancy_spent = asc_used or 0, basis = "pob2 progress estimate",
	}
end

local function rank_node(node)
	return { id = node.id, name = node.dn or node.name or "", type = node.type or "Normal", attribute = node.isAttribute and true or nil, ascendancy = node.ascendancyName or nil }
end

-- The nodes that lead from the allocated tree to `sources` through `allowed` (a set of nodes the reference has and the
-- character does not), nearest first: breadth-first from the sources until an allocated node. Returns the nodes to
-- allocate from the tree outwards (the sources last) and the allocated node the path leaves from, or nil.
local function rank_route(sources, allowed)
	local prev, queue, head = {}, {}, 1
	for _, n in ipairs(sources) do
		prev[n] = false
		queue[#queue + 1] = n
	end
	while queue[head] do
		local n = queue[head]
		head = head + 1
		for _, other in ipairs(n.linked or {}) do
			if other.alloc then
				local path, cur = {}, n
				while cur do
					path[#path + 1] = cur
					cur = prev[cur] or nil
				end
				return path, other
			end
			if prev[other] == nil and allowed[other] then
				prev[other] = n
				queue[#queue + 1] = other
			end
		end
	end
	return nil
end

-- `nodes` (a set) ordered so that each one touches the allocated tree or a node before it; the ones that never do are
-- left out (second return).
local function rank_order(nodes)
	local placed, out, left = {}, {}, 0
	for _ in pairs(nodes) do left = left + 1 end
	local progress = true
	while left > 0 and progress do
		progress = false
		local ready = {}
		for n in pairs(nodes) do
			if not placed[n] then
				for _, other in ipairs(n.linked or {}) do
					if other.alloc or placed[other] then
						ready[#ready + 1] = n
						break
					end
				end
			end
		end
		table.sort(ready, function(a, b) return a.id < b.id end)
		for _, n in ipairs(ready) do
			placed[n] = true
			out[#out + 1] = n
			left = left - 1
			progress = true
		end
	end
	local orphans = {}
	for n in pairs(nodes) do
		if not placed[n] then orphans[#orphans + 1] = n end
	end
	return out, orphans
end

-- Blocks of passives the reference has and the character does not: one per notable or keystone with the path to it
-- through the reference's own nodes (PoB2's shortest path when the reference's nodes do not connect it), then the
-- remaining small passives by connected group. `ascendancy` builds the blocks of the ascendancy tree instead.
local function rank_blocks(want, skip, ascendancy)
	local spec = build.spec
	local missing, count = {}, 0
	for id, node in pairs(want) do
		local mine = ascendancy and node.ascendancyName == spec.curAscendClassName or (not ascendancy and not node.ascendancyName)
		if mine and not node.alloc and not skip[id] and node.type ~= "ClassStart" and node.type ~= "AscendClassStart" and node.type ~= "Mastery" then
			missing[node] = true
			count = count + 1
		end
	end
	local blocks, covered = {}, {}
	local targets = {}
	for node in pairs(missing) do
		if node.type == "Notable" or node.type == "Keystone" then targets[#targets + 1] = node end
	end
	table.sort(targets, function(a, b) return a.id < b.id end)
	for _, target in ipairs(targets) do
		local path, attach = rank_route({ target }, missing)
		local block = { key = "passive:" .. target.id, kind = ascendancy and "ascendancy" or (target.type == "Keystone" and "keystone" or "notable"), target = target }
		if path then
			block.route, block.path, block.attach = "reference", path, attach
		else
			-- The reference reaches it another way (nodes this tree does not have, or a start the character lacks).
			local nodes = allocation_nodes(spec, target)
			if nodes and #nodes > 0 then
				-- PoB2 lists a path from the node back to the tree: shown from the tree outwards, like the other route.
				local outward = {}
				for i = #nodes, 1, -1 do outward[#outward + 1] = nodes[i] end
				nodes = outward
				block.route, block.path, block.single = "shortest", nodes, true
				block.off_reference = {}
				for _, n in ipairs(nodes) do
					if not missing[n] then block.off_reference[#block.off_reference + 1] = rank_node(n) end
				end
			else
				block.unreachable = true
			end
		end
		for _, n in ipairs(block.path or {}) do covered[n] = true end
		blocks[#blocks + 1] = block
	end
	-- Small passives no notable's path covers, by connected group.
	local seen = {}
	local rest = {}
	for node in pairs(missing) do
		if not covered[node] then rest[#rest + 1] = node end
	end
	table.sort(rest, function(a, b) return a.id < b.id end)
	for _, start in ipairs(rest) do
		if not seen[start] then
			local group, queue, head = {}, { start }, 1
			seen[start] = true
			while queue[head] do
				local n = queue[head]
				head = head + 1
				group[#group + 1] = n
				for _, other in ipairs(n.linked or {}) do
					if missing[other] and not covered[other] and not seen[other] then
						seen[other] = true
						queue[#queue + 1] = other
					end
				end
			end
			table.sort(group, function(a, b) return a.id < b.id end)
			local path, attach = rank_route(group, missing)
			local block = { key = "passive:small:" .. group[1].id, kind = ascendancy and "ascendancy" or "small", target = group[1], members = group }
			if path then
				local set = {}
				for _, n in ipairs(group) do set[n] = true end
				for _, n in ipairs(path) do set[n] = true end
				local ordered, orphans = rank_order(set)
				block.route, block.path, block.attach = "reference", ordered, attach
				if #orphans > 0 then block.unreachable = true end
			else
				block.unreachable = true
			end
			blocks[#blocks + 1] = block
		end
	end
	return blocks, count
end

-- The order in which passives the character has and the reference does not would be given back: always a node nothing
-- else hangs from, the one whose loss costs the objective the least by PoB2's calculator (the estimate only orders
-- them; a block that needs refunds is measured with them, by the full calculation). The tree is put back before
-- returning. `deps[node]` = the nodes that leave with it in the tree as it is.
local function rank_refund_order(extras, max_n, objective, metric, deadline)
	local spec = build.spec
	local order, deps = {}, {}
	if max_n <= 0 or not next(extras) then return order, deps end
	for node in pairs(extras) do
		local set = {}
		for _, dep in ipairs(node.depends or {}) do set[dep] = true end
		deps[node] = set
	end
	local calcFunc, calcBase = build.calcsTab:GetMiscCalculator()
	local base = metrics_of(calcBase)
	local use_full, skip_ehp = metric == "FullDPS", objective == "damage"
	local state = spec:CreateUndoState()
	local gone = {}
	local ok, err = pcall(function()
		for _ = 1, max_n do
			if deadline() then break end
			local best, best_score = nil, nil
			for node in pairs(extras) do
				if node.alloc and not gone[node] then
					local hangs = false
					for _, dep in ipairs(node.depends or {}) do
						if dep ~= node and dep.alloc then
							hangs = true
							break
						end
					end
					if not hangs then
						local set = { [node] = true }
						for n in pairs(gone) do set[n] = true end
						local okc, out = pcall(calcFunc, { removeNodes = set }, use_full, nil, skip_ehp)
						local score = okc and out and objective_score(objective, metric, base, metrics_of(out)) or -math.huge
						if not best or score > best_score or (score == best_score and node.id < best.id) then best, best_score = node, score end
					end
				end
			end
			if not best then break end
			spec:DeallocNode(best)
			gone[best] = true
			order[#order + 1] = best
		end
	end)
	spec:RestoreUndoState(state)
	spec:BuildAllDependsAndPaths()
	if not ok then error(err, 0) end
	return order, deps
end

-- Level the character needs for what the applied ops brought in: the item equipped and the gems put in a group.
local function rank_level_requirement(rows)
	local need = nil
	local function take(v)
		v = tonumber(v)
		if v and (not need or v > need) then need = v end
	end
	for _, r in ipairs(rows) do
		local d = r.detail
		if r.status == "applied" and type(d) == "table" then
			if r.op == "equip" then
				local slot = build.itemsTab.slots[tostring(d.slot or "")]
				local item = slot and slot.selItemId and build.itemsTab.items[slot.selItemId]
				take(item and item.requirements and item.requirements.level)
			elseif r.op == "set_gem" or r.op == "add_group" then
				local names = {}
				if d.added and d.added.name then names[d.added.name] = true end
				if r.op == "add_group" then
					for _, g in ipairs(d.gems or {}) do names[g.name] = true end
				end
				local group = build.skillsTab.socketGroupList[tonumber(d.group) or -1]
				for _, gem in ipairs(group and group.gemList or {}) do
					if names[gem_name(gem)] then take(gem.reqLevel) end
				end
			end
		end
	end
	return need
end

-- params: candidates = { { key, ops } } (ops as apply_changes takes them), fields (metric fields to return),
-- time_limit_ms, full_dps_marks, and passives = { nodes (the reference's allocated node ids), skip (ids left out),
-- attributes ({ [id] = "str" | "dex" | "int" }, the reference's choice for an attribute node), objective, metric,
-- max_blocks, max_refunds, max_ops }.
function M.rank_changes(params)
	local t0 = os.clock()
	local limit_ms = tonumber(params.time_limit_ms) or 30000
	local deadline = function() return elapsed_ms(t0) > limit_ms end
	local fields = params.fields
	local spec = build.spec
	build.buildFlag = true
	recalc()
	local before = bridge_call("get_metrics", {}).raw
	local out = { before = before, rows = {}, points = rank_points(), main_group = build.mainSocketGroup }

	local candidates, blocks_at = {}, nil
	for _, c in ipairs(params.candidates or {}) do candidates[#candidates + 1] = { key = tostring(c.key), ops = c.ops or {} } end

	-- Passive blocks of the reference, planned on the character's tree.
	local p = params.passives
	if type(p) == "table" and type(p.nodes) == "table" then
		local want, unknown, skip = {}, {}, {}
		for _, id in ipairs(p.skip or {}) do skip[tonumber(id) or -1] = true end
		for _, raw in ipairs(p.nodes) do
			local id = tonumber(raw)
			local node = id and spec.nodes[id]
			if node then want[id] = node elseif id then unknown[#unknown + 1] = id end
		end
		local attributes = {}
		for id, attr in pairs(p.attributes or {}) do attributes[tonumber(id) or -1] = tostring(attr) end
		local max_ops = tonumber(p.max_ops) or 40
		local max_blocks = tonumber(p.max_blocks) or 40
		local max_refunds = tonumber(p.max_refunds) or 12
		local objective, metric = tostring(p.objective or "balanced"), tostring(p.metric or "CombinedDPS")

		local blocks, missing = rank_blocks(want, skip, false)
		local asc_blocks, asc_missing, asc_other = {}, 0, 0
		for _, node in pairs(want) do
			if node.ascendancyName and node.type ~= "AscendClassStart" and not node.alloc and node.ascendancyName ~= spec.curAscendClassName then asc_other = asc_other + 1 end
		end
		if spec.curAscendClassName and spec.curAscendClassName ~= "None" then
			asc_blocks, asc_missing = rank_blocks(want, skip, true)
			for _, b in ipairs(asc_blocks) do blocks[#blocks + 1] = b end
		end

		-- Passives the character has and the reference does not: what a block may give back when points are short.
		local extras, extra_count = {}, 0
		local granted = build.calcsTab.mainEnv and build.calcsTab.mainEnv.grantedPassives or {}
		for id, node in pairs(spec.allocNodes) do
			if not want[id] and not node.ascendancyName and node.type ~= "ClassStart" and node.type ~= "AscendClassStart" and node.isFreeAllocate == nil and not granted[id] then
				extras[node] = true
				extra_count = extra_count + 1
			end
		end
		local available = out.points.available
		local need = 0
		for _, b in ipairs(blocks) do
			if b.path and b.kind ~= "ascendancy" then need = math.max(need, #b.path - available) end
		end
		local order, deps = rank_refund_order(extras, math.min(need, max_refunds, extra_count), objective, metric, deadline)

		table.sort(blocks, function(a, b)
			local ca, cb = a.path and #a.path or math.huge, b.path and #b.path or math.huge
			if ca ~= cb then return ca < cb end
			return a.key < b.key
		end)
		local plan = { blocks = {}, missing = missing, ascendancy_missing = asc_missing, other_ascendancy = asc_other, extras = extra_count, unknown = unknown, tree_version = spec.treeVersion, refundable = #order, default_attribute_nodes = 0 }
		local planned = 0
		for _, b in ipairs(blocks) do
			local row = { key = b.key, kind = b.kind, target = rank_node(b.target), route = b.route, off_reference = b.off_reference }
			if b.members then
				row.members = {}
				for _, n in ipairs(b.members) do row.members[#row.members + 1] = rank_node(n) end
			end
			if b.unreachable or not b.path then
				row.skipped = "NOT_CONNECTED"
			else
				row.cost = #b.path
				row.path, row.includes = {}, {}
				local in_path = {}
				for _, n in ipairs(b.path) do
					in_path[n] = true
					row.path[#row.path + 1] = rank_node(n)
					if n ~= b.target and (n.type == "Notable" or n.type == "Keystone") and not b.members then row.includes[#row.includes + 1] = rank_node(n) end
				end
				local ops, refunds = {}, {}
				if b.kind ~= "ascendancy" and row.cost > available then
					local short = row.cost - available
					for _, node in ipairs(order) do
						if #refunds >= short then break end
						-- Never the node the path leaves from, nor one it hangs from.
						if not (b.attach and deps[node] and deps[node][b.attach]) and not in_path[node] then
							refunds[#refunds + 1] = node
							ops[#ops + 1] = { op = "deallocate", node = node.id }
						end
					end
					row.refunds = {}
					for _, n in ipairs(refunds) do row.refunds[#row.refunds + 1] = rank_node(n) end
					if #refunds < short then row.points_missing = short - #refunds end
				end
				if b.single then
					ops[#ops + 1] = { op = "allocate", node = b.target.id, attribute = attributes[b.target.id] }
				else
					for _, n in ipairs(b.path) do
						if n.isAttribute and not attributes[n.id] then plan.default_attribute_nodes = plan.default_attribute_nodes + 1 end
						ops[#ops + 1] = { op = "allocate", node = n.id, attribute = attributes[n.id] }
					end
				end
				row.ops = ops
				if #ops > max_ops then
					row.skipped = "BLOCK_TOO_LARGE"
				elseif planned >= max_blocks then
					row.skipped = "BLOCK_LIMIT"
				else
					planned = planned + 1
					candidates[#candidates + 1] = { key = b.key, ops = ops }
				end
			end
			plan.blocks[#plan.blocks + 1] = row
		end
		out.passive_plan = plan
		blocks_at = #candidates - planned
	end
	-- The caller's candidates and the passive blocks take turns (each list keeps its own order): a run the time limit
	-- cuts short has measured some of every kind, not all of one.
	if blocks_at and blocks_at > 0 and #candidates > blocks_at then
		local keyed = {}
		local n_blocks = #candidates - blocks_at
		for i, c in ipairs(candidates) do
			local pos = i <= blocks_at and (i - 0.5) / blocks_at or (i - blocks_at - 0.25) / n_blocks
			keyed[i] = { c = c, pos = pos, i = i }
		end
		table.sort(keyed, function(a, b)
			if a.pos ~= b.pos then return a.pos < b.pos end
			return a.i < b.i
		end)
		for i, k in ipairs(keyed) do candidates[i] = k.c end
	end

	-- Every candidate alone, on the same build.
	local checks = 0
	for index, c in ipairs(candidates) do
		local row = { key = c.key }
		if out.stopped then
			row.status, row.reason = "not_measured", out.stopped
		elseif deadline() then
			out.stopped = "TIME_LIMIT"
			row.status, row.reason = "not_measured", "TIME_LIMIT"
		else
			local c0 = os.clock()
			local state = rank_take_state()
			local ok, err = pcall(function()
				local fd = { state = load_full_dps_marks(params.full_dps_marks), requested = {} }
				local touched, rows, applied = {}, {}, 0
				for i, op in ipairs(c.ops) do
					local okop, status, reason, detail = pcall(lab_op, op, touched, fd)
					if not okop then
						local e = status
						status, reason, detail = "failed", (type(e) == "table" and e.code) or "ENGINE_ERROR", { error = type(e) == "table" and e.message or tostring(e) }
					end
					if status == "applied" then applied = applied + 1 end
					apply_full_dps_rule(fd.state)
					rows[#rows + 1] = { index = i, op = op.op, status = status, reason = reason, detail = detail }
				end
				spec:BuildAllDependsAndPaths()
				build.buildFlag = true
				recalc()
				row.ops, row.applied = rows, applied
				row.after = pick(bridge_call("get_metrics", {}).raw, fields)
				row.points_used = spec:CountAllocNodes()
				row.points = rank_points()
				row.main_group = build.mainSocketGroup
				row.main_skill = group_brief(build.skillsTab.socketGroupList[build.mainSocketGroup] or {})
				row.requires_level = rank_level_requirement(rows)
				local unknown_gems = unrecognized_gems_in(build.skillsTab.socketGroupList)
				if #unknown_gems > 0 then row.unrecognized_gems = unknown_gems end
			end)
			-- The build as it was, always: after a candidate that failed too. A failure here ends the call (the host
			-- unloads the build either way).
			rank_restore_state(state)
			local field, b, a = rank_mismatch(before, bridge_call("get_metrics", {}).raw)
			checks = checks + 1
			if ok then
				row.status = "measured"
			else
				row.status, row.reason = "failed", (type(err) == "table" and err.code) or "ENGINE_ERROR"
				row.error = type(err) == "table" and err.message or tostring(err)
			end
			row.ms = math.floor(elapsed_ms(c0))
			if field then
				out.stopped = "RESTORE_MISMATCH"
				out.mismatch = { after = c.key, index = index, field = field, before = b, now = a }
			end
		end
		out.rows[#out.rows + 1] = row
	end
	out.restore_checks = checks
	out.time_ms = math.floor(elapsed_ms(t0))
	out.time_limit_ms = limit_ms
	return out
end

-- ---- Build from scratch ---------------------------------------------------------------------------------------------
local function class_list()
	local out = {}
	for id, class in pairs(build.spec.tree.classes or {}) do
		if class.name then out[#out + 1] = { id = id, name = class.name, ascendancies = ascendancy_names(class) } end
	end
	table.sort(out, function(a, b) return a.name < b.name end)
	return out
end

-- Classes and ascendancies of the newest passive tree of this PoB2. Opens an empty build to read them: the host
-- unloads whatever was loaded before and after.
function M.list_classes()
	newBuild()
	return { classes = class_list(), tree_version = build.spec.treeVersion }
end

-- An empty build as PoB2 itself creates it (File > New), with the class, ascendancy and level asked for; returns the
-- XML PoB2 saves for it. params: class, ascendancy?, level?.
function M.new_build(params)
	newBuild()
	local spec = build.spec
	local want = trim(params.class):lower()
	local class_id = nil
	for id, class in pairs(spec.tree.classes or {}) do
		if tostring(class.name or ""):lower() == want then class_id = id end
	end
	if class_id == nil then
		error({ code = "UNKNOWN_CLASS", message = "PoB2 has no class named '" .. tostring(params.class) .. "'", details = { classes = class_list() } })
	end
	spec:SelectClass(class_id)
	local asc = trim(params.ascendancy):lower()
	if asc ~= "" and asc ~= "none" then
		local asc_id = nil
		for id, a in pairs(spec.curClass.classes or {}) do
			if id ~= 0 and (tostring(a.name or ""):lower() == asc or tostring(a.id or ""):lower() == asc) then asc_id = id end
		end
		if asc_id == nil then
			error({ code = "UNKNOWN_ASCENDANCY", message = "'" .. tostring(params.ascendancy) .. "' is not an ascendancy of " .. tostring(spec.curClassName), details = { class = spec.curClassName, available = ascendancy_names(spec.curClass) } })
		end
		spec:SelectAscendClass(asc_id)
	end
	local level = math.max(1, math.min(100, math.floor(tonumber(params.level) or 1)))
	build.characterLevelAutoMode = false
	build.characterLevel = level
	if build.configTab then build.configTab:UpdateLevel() end
	spec:BuildAllDependsAndPaths()
	build.buildFlag = true
	recalc()
	return {
		xml = build:SaveDB("lodestar-new"),
		class = spec.curClassName,
		ascendancy = (spec.curAscendClassId or 0) ~= 0 and spec.curAscendClassName or nil,
		level = level,
		tree_version = spec.treeVersion,
	}
end

-- ---- Build Planner file (.build) -> a PoB2 build (D39) ----------------------------------------------------------------
-- The game's Build Planner file names everything by game id: the ascendancy by its table id (internalId in PoB2's
-- tree), a passive by its string id (stringId), a gem by its metadata id (gameId in PoB2's gem data). Items are hints:
-- free text per inventory slot, or the name of a unique. Nothing is mapped by hand here: what PoB2's own data does not
-- have is reported and left out, never guessed. Format: https://www.pathofexile.com/developer/docs/game
--
-- params.file (already read and cut to size by engine/planner-file.cjs): ascendancy, passives = { { id, weapon_set?,
-- level_interval? } }, skills = { { id, level?, quality?, level_interval?, supports = { same fields } } }, items =
-- { { inventory_id, slot_x, level_interval?, unique_name?, lines = { text lines } } }.
-- params.level: given by the caller; params.name_level: read from the build's name; params.class: when the file names
-- no ascendancy; params.spare_attribute = str | dex | int: where the attribute nodes left after the requirements go.

-- inventory_id -> PoB2 slot names, by slot_x. Both vocabularies in use: the game's own files (every flask is Flask1,
-- every charm Charm1) and PoB2's exporter (Data/InventorySlots.lua: charms are Flask1 from slot_x 2 on, off-hands).
local PLANNER_SLOTS = {
	Weapon1 = { "Weapon 1" }, Offhand1 = { "Weapon 2" },
	Weapon2 = { "Weapon 1 Swap" }, Offhand2 = { "Weapon 2 Swap" },
	Helm1 = { "Helmet" }, BodyArmour1 = { "Body Armour" }, Gloves1 = { "Gloves" }, Boots1 = { "Boots" },
	Amulet1 = { "Amulet" }, Belt1 = { "Belt" }, Ring1 = { "Ring 1" }, Ring2 = { "Ring 2" }, Ring3 = { "Ring 3" },
	Flask1 = { "Flask 1", "Flask 2", "Charm 1", "Charm 2", "Charm 3" },
	Charm1 = { "Charm 1", "Charm 2", "Charm 3" },
}
local PLANNER_ITEM_NAME = "Build Planner"
local PLANNER_ATTRS = { { key = "str", out = "Str", word = "strength" }, { key = "dex", out = "Dex", word = "dexterity" }, { key = "int", out = "Int", word = "intelligence" } }

local function planner_in_range(interval, level)
	if type(interval) ~= "table" then return true end
	local lo, hi = tonumber(interval[1]), tonumber(interval[2])
	if not lo or not hi then return true end
	return level >= lo and level <= hi
end

-- The character level PoB2 itself estimates from the allocated points (buildMode:EstimatePlayerProgress over
-- build.acts), without its level control: a weapon set point is spent once for a node in every set.
local function planner_level_from_points(spec)
	local used, _, _, _, ws1, ws2, ws3 = spec:CountAllocNodes()
	ws1, ws2, ws3 = ws1 or 0, ws2 or 0, ws3 or 0
	local shared = ws1 + ws2 + ws3 - math.max(ws1, ws2, ws3)
	local extra = build.calcsTab.mainOutput and build.calcsTab.mainOutput.ExtraPoints or 0
	local acts = build.acts or { { level = 1, questPoints = 0 } }
	local max_acts = build.maxActs or #acts
	local act, level = 0, 1
	repeat
		act = act + 1
		level = math.min(math.max(used + 1 - (acts[act].questPoints or 0) - extra - shared, acts[act].level or 1), 100)
	until act >= max_acts or level <= acts[act + 1].level
	return level, { used = used, weapon_set_1 = ws1, weapon_set_2 = ws2, counted = used - shared, quest_points = acts[act].questPoints or 0 }
end

local function planner_class(spec, file, wanted_class)
	local tree = spec.tree
	local asc = trim(file.ascendancy)
	if asc ~= "" then
		local hit = tree.internalAscendNameMap and tree.internalAscendNameMap[asc]
		if not hit then
			for key, v in pairs(tree.internalAscendNameMap or {}) do
				if tostring(key):lower() == asc:lower() then hit = v end
			end
		end
		if hit then return hit.classId, hit.ascendClassId, "ascendancy" end
	end
	local want = trim(wanted_class):lower()
	if want ~= "" then
		for id, class in pairs(tree.classes or {}) do
			if tostring(class.name or ""):lower() == want then return id, 0, "given" end
		end
		error({ code = "UNKNOWN_CLASS", message = "PoB2 has no class named '" .. tostring(wanted_class) .. "'", details = { classes = class_list() } })
	end
	return nil, 0, nil
end

-- Classes whose start node touches one of the listed passives (two classes share each start of the tree).
local function planner_classes_by_start(spec, wanted)
	local out = {}
	for id, class in pairs(spec.tree.classes or {}) do
		local start = class.startNodeId and spec.nodes[class.startNodeId]
		for _, other in ipairs(start and start.linked or {}) do
			if wanted[other.id] ~= nil then
				out[#out + 1] = { id = id, name = class.name }
				break
			end
		end
	end
	table.sort(out, function(a, b) return a.id < b.id end)
	return out
end

local function planner_gem_index()
	local by_game, by_key = {}, {}
	for key, gem in pairs(data.gems) do
		by_key[tostring(key):lower()] = key
		if gem.gameId then by_game[tostring(gem.gameId):lower()] = key end
	end
	return function(id)
		local want = tostring(id or ""):lower()
		local key = by_game[want] or by_key[want]
		if not key then
			-- The game writes the folder as Gem or Gems; PoB2 keeps one of them per gem.
			local other = want:find("/gems/", 1, true) and want:gsub("/gems/", "/gem/", 1) or want:gsub("/gem/", "/gems/", 1)
			key = by_game[other] or by_key[other]
		end
		if key then return key, data.gems[key] end
		return nil
	end
end

local function planner_gem(find, entry, char_level)
	local gem_id, gem_data = find(entry.id)
	if not gem_id then return nil end
	local level, usable, source = tonumber(entry.level), true, "file"
	if not level then
		level, usable = default_gem_level(gem_data, char_level)
		source = "default"
	end
	local quality = tonumber(entry.quality) or 0
	local gem = lab_gem(gem_id, gem_data, level, quality)
	return gem, {
		id = entry.id,
		name = gem_data.name,
		support = gem_data.grantedEffect and gem_data.grantedEffect.support and true or false,
		level = level,
		quality = quality,
		level_source = source,
		above_character_level = (not usable) or nil,
	}
end

-- A unique of PoB2's data by its name, as PoB2 builds it for its own unique list (current variant, its default rolls).
local function planner_unique(name)
	local want = trim(name):lower()
	if want == "" then return nil end
	for _, list in pairs(data.uniques or {}) do
		if type(list) == "table" then
			for _, raw in pairs(list) do
				if type(raw) == "string" then
					local first = trim((raw:match("^%s*([^\r\n]+)") or ""))
					if first:lower() == want then
						local item = new("Item")
						local ok = pcall(function() item:ParseRaw(sanitiseText and sanitiseText(raw) or raw, "UNIQUE", true) end)
						if ok and item.base then return item end
					end
				end
			end
		end
	end
	return nil
end

-- An item from the hint text of a slot. The text has no fixed form: the first line (or the second, under a name) is
-- taken as the base type when PoB2 knows it, every other line as a modifier. Rarity is not in the file: it follows the
-- number of modifier lines. Returns the item, or nil and the line that was tried as the base.
local function planner_text_item(lines)
	local first, second = lines[1], lines[2]
	if not first then return nil, nil end
	local function parse(raw)
		local item = new("Item")
		local ok = pcall(function() item:ParseRaw(raw) end)
		if ok and item.base then return item end
		return nil
	end
	local function mods_from(i)
		local out = {}
		for n = i, #lines do out[#out + 1] = lines[n] end
		return out
	end
	local function raw_for(base, mods, name)
		local rarity = name and "RARE" or (#mods > 2 and "RARE" or (#mods > 0 and "MAGIC" or "NORMAL"))
		local head = { "Rarity: " .. rarity }
		if rarity == "RARE" then head[#head + 1] = name or PLANNER_ITEM_NAME end
		head[#head + 1] = base
		for _, m in ipairs(mods) do head[#head + 1] = m end
		return table.concat(head, "\n")
	end
	if data.itemBases[first] then
		local item = parse(raw_for(first, mods_from(2), nil))
		if item then return item, first, mods_from(2) end
	end
	if second and data.itemBases[second] then
		local item = parse(raw_for(second, mods_from(3), first))
		if item then return item, second, mods_from(3) end
	end
	-- A magic item's name carries its base type; PoB2 finds it inside the name.
	local mods = mods_from(2)
	local head = { "Rarity: MAGIC", first }
	for _, m in ipairs(mods) do head[#head + 1] = m end
	local item = parse(table.concat(head, "\n"))
	if item then return item, item.baseName, mods end
	return nil, first
end

-- Every modifier line of an item PoB2 did not turn into modifiers (it does not count such a line).
local function planner_unverified_lines(item)
	local out, total = {}, 0
	for _, list in ipairs({ item.enchantModLines, item.runeModLines, item.implicitModLines, item.explicitModLines }) do
		for _, modLine in ipairs(list or {}) do
			total = total + 1
			if modLine.extra then
				local has_mods = type(modLine.modList) == "table" and #modLine.modList > 0
				out[#out + 1] = {
					line = StripEscapes(tostring(modLine.line or "")),
					reason = has_mods and "PARTLY_RECOGNIZED" or "NOT_RECOGNIZED",
					unparsed = has_mods and trim(modLine.extra) or nil,
				}
			end
		end
	end
	return out, total
end

-- What the other Lodestar Lua files reuse (copilot_origin.lua, loaded after this one): one implementation of each rule.
lodestar_copilot_shared = {
	methods = M,
	trim = trim,
	custom_blocks_report = custom_blocks_report,
	unverified_item_lines = planner_unverified_lines,
	unrecognized_gems_in = unrecognized_gems_in,
	live_gem_name = live_gem_name,
	is_support_instance = is_support_instance,
}

function M.import_build_planner(params)
	local file = type(params.file) == "table" and params.file or {}
	newBuild()
	local spec = build.spec
	local tree = spec.tree

	-- ---- passives: ids ------------------------------------------------------------------------------------------------
	local by_string_id, has_string_ids = {}, 0
	for id, node in pairs(tree.nodes) do
		if type(id) == "number" and type(node.stringId) == "string" and node.stringId ~= "" then
			by_string_id[node.stringId] = id
			if node.stringId ~= (node.dn or node.name) then has_string_ids = has_string_ids + 1 end
		end
	end
	local listed = type(file.passives) == "table" and file.passives or {}
	-- wanted[node id] = { main = bool, sets = { [n] = true } }: one node can be listed for the whole tree and for a set.
	local wanted, order, unknown_passives = {}, {}, {}
	local given_level = tonumber(params.level) or tonumber(params.name_level)
	local passives_out_of_range = 0
	for _, p in ipairs(listed) do
		local id = by_string_id[tostring(p.id or "")]
		if not id then
			unknown_passives[#unknown_passives + 1] = { id = tostring(p.id or ""), weapon_set = tonumber(p.weapon_set) or nil, reason = "UNKNOWN_PASSIVE" }
		elseif given_level and not planner_in_range(p.level_interval, given_level) then
			passives_out_of_range = passives_out_of_range + 1
		else
			local w = wanted[id]
			if not w then
				w = { main = false, sets = {} }
				wanted[id] = w
				order[#order + 1] = id
			end
			local set = tonumber(p.weapon_set) or 0
			if set >= 1 and set <= 3 then w.sets[set] = true else w.main = true end
		end
	end
	if #listed > 0 and has_string_ids == 0 then
		error({ code = "PLANNER_NO_PASSIVE_IDS", message = "this PoB2 version's passive tree has no game ids for its nodes, so the passives of a Build Planner file cannot be read", details = { tree_version = spec.treeVersion } })
	end

	-- ---- class and ascendancy ------------------------------------------------------------------------------------------
	local class_id, ascend_id, class_source = planner_class(spec, file, params.class)
	local class_candidates = nil
	if not class_id then
		local found = planner_classes_by_start(spec, wanted)
		if #found == 0 then
			error({ code = "PLANNER_NO_CLASS", message = "the file names no ascendancy PoB2 knows and its passives start at no class", details = { ascendancy = file.ascendancy, classes = class_list() } })
		end
		class_id, ascend_id, class_source = found[1].id, 0, "passives"
		if #found > 1 then
			class_candidates = {}
			for _, c in ipairs(found) do class_candidates[#class_candidates + 1] = c.name end
		end
	end

	-- ---- passives: allocation ------------------------------------------------------------------------------------------
	-- PoB2's own import of a node list (the one its character import uses). A node listed for the whole tree and for a
	-- weapon set is allocated for the whole tree: it is active in every set either way.
	local hash_list, weapon_sets = {}, {}
	local mode_of = {}
	for _, id in ipairs(order) do
		local w = wanted[id]
		local sets = 0
		local only = nil
		for n in pairs(w.sets) do
			sets = sets + 1
			only = n
		end
		local mode = 0
		if not w.main and sets == 1 then mode = only end
		mode_of[id] = mode
		hash_list[#hash_list + 1] = id
		if mode ~= 0 then weapon_sets[id] = mode end
	end
	spec:ImportFromNodeList(nil, class_id, ascend_id, 0, hash_list, weapon_sets, {}, {}, nil)
	-- A node listed both ways that the whole tree cannot reach belongs to the weapon set's branch.
	local moved_to_set = 0
	for _, id in ipairs(order) do
		local node = spec.allocNodes[id]
		local w = wanted[id]
		if node and node.connectedToStart == false and mode_of[id] == 0 then
			local only, sets = nil, 0
			for n in pairs(w.sets) do
				sets = sets + 1
				only = n
			end
			if sets == 1 then
				node.allocMode = only
				mode_of[id] = only
				moved_to_set = moved_to_set + 1
			end
		end
	end
	if moved_to_set > 0 then spec:BuildAllDependsAndPaths() end
	-- What the tree did not take: nodes of another ascendancy, nodes with no allocated path to the class start.
	local left_passives = {}
	for _, row in ipairs(unknown_passives) do left_passives[#left_passives + 1] = row end
	local changed = false
	for _, id in ipairs(order) do
		local node = spec.allocNodes[id]
		local tree_node = tree.nodes[id]
		local reason = nil
		if not node then
			reason = "NOT_ALLOCATED"
		elseif node.ascendancyName and node.ascendancyName ~= spec.curAscendClassName and node.ascendancyName ~= spec.curAscendClassBaseName then
			reason = "OTHER_ASCENDANCY"
		elseif node.connectedToStart == false and not node.isFreeAllocate then
			reason = "NOT_CONNECTED"
		end
		if reason then
			left_passives[#left_passives + 1] = { id = tree_node and tree_node.stringId or tostring(id), name = tree_node and (tree_node.dn or tree_node.name) or nil, weapon_set = mode_of[id] ~= 0 and mode_of[id] or nil, reason = reason }
			if node then
				node.alloc = false
				node.allocMode = 0
				spec.allocNodes[id] = nil
				changed = true
			end
		end
	end
	if changed then spec:BuildAllDependsAndPaths() end

	-- ---- level ---------------------------------------------------------------------------------------------------------
	build.characterLevelAutoMode = false
	recalc()
	local by_points, points = planner_level_from_points(spec)
	local level, level_source = tonumber(params.level), "given"
	if not level then level, level_source = tonumber(params.name_level), "name" end
	if not level then level, level_source = by_points, "passives" end
	level = math.max(1, math.min(100, math.floor(level)))
	build.characterLevel = level
	if build.configTab then build.configTab:UpdateLevel() end

	-- ---- skills --------------------------------------------------------------------------------------------------------
	local find = planner_gem_index()
	local groups_out, left_gems, groups_added, gems_added, gems_listed, default_levels = {}, {}, 0, 0, 0, 0
	local fd_state = {}
	local list = build.skillsTab.socketGroupList
	for index, s in ipairs(type(file.skills) == "table" and file.skills or {}) do
		gems_listed = gems_listed + 1 + #(type(s.supports) == "table" and s.supports or {})
		local gem, row = nil, nil
		if not planner_in_range(s.level_interval, level) then
			left_gems[#left_gems + 1] = { index = index, id = tostring(s.id or ""), role = "skill", reason = "OUT_OF_LEVEL_RANGE", level_interval = s.level_interval, with_supports = #(s.supports or {}) }
		else
			gem, row = planner_gem(find, s, level)
			if not gem then
				left_gems[#left_gems + 1] = { index = index, id = tostring(s.id or ""), role = "skill", reason = "UNKNOWN_GEM", with_supports = #(s.supports or {}) }
			end
		end
		if gem and #list < 40 then
			local gems, rows = { gem }, { row }
			for _, sup in ipairs(type(s.supports) == "table" and s.supports or {}) do
				if not planner_in_range(sup.level_interval, level) then
					left_gems[#left_gems + 1] = { index = index, id = tostring(sup.id or ""), role = "support", of = row.name, reason = "OUT_OF_LEVEL_RANGE", level_interval = sup.level_interval }
				else
					local sgem, srow = planner_gem(find, sup, level)
					if sgem then
						gems[#gems + 1] = sgem
						rows[#rows + 1] = srow
					else
						left_gems[#left_gems + 1] = { index = index, id = tostring(sup.id or ""), role = "support", of = row.name, reason = "UNKNOWN_GEM" }
					end
				end
			end
			local group = { label = "", enabled = true, gemList = gems, mainActiveSkill = 1, mainActiveSkillCalcs = 1, includeInFullDPS = false }
			list[#list + 1] = group
			build.skillsTab:ProcessSocketGroup(group)
			fd_state[group] = { lodestar = true }
			groups_added = groups_added + 1
			gems_added = gems_added + #gems
			for _, r in ipairs(rows) do
				if r.level_source == "default" then default_levels = default_levels + 1 end
			end
			groups_out[#groups_out + 1] = { index = index, skill = row.name, gems = rows, ref = group }
		elseif gem then
			left_gems[#left_gems + 1] = { index = index, id = tostring(s.id or ""), role = "skill", reason = "TOO_MANY_GROUPS" }
		end
	end

	-- ---- items ---------------------------------------------------------------------------------------------------------
	local it = build.itemsTab
	local item_rows, left_items, taken, equipped = {}, {}, {}, 0
	local entries = {}
	for index, e in ipairs(type(file.items) == "table" and file.items or {}) do
		local candidates = PLANNER_SLOTS[tostring(e.inventory_id or "")]
		local x = (tonumber(e.slot_x) or 0) + 1
		local row = { index = index, inventory_id = tostring(e.inventory_id or ""), slot_x = tonumber(e.slot_x) or 0, unique_name = e.unique_name, text = type(e.lines) == "table" and e.lines[1] or nil }
		if not candidates or not candidates[x] or not it.slots[candidates[x]] then
			row.reason = "UNKNOWN_SLOT"
			left_items[#left_items + 1] = row
		elseif not planner_in_range(e.level_interval, level) then
			row.reason = "OUT_OF_LEVEL_RANGE"
			row.level_interval = e.level_interval
			left_items[#left_items + 1] = row
		else
			entries[#entries + 1] = { e = e, row = row, candidates = candidates, x = x, lo = type(e.level_interval) == "table" and tonumber(e.level_interval[1]) or 0 }
		end
	end
	-- Two hints for one slot at this level: the one that starts later is the one meant for it.
	table.sort(entries, function(a, b)
		if a.lo ~= b.lo then return a.lo > b.lo end
		return a.row.index < b.row.index
	end)
	for _, entry in ipairs(entries) do
		local e, row = entry.e, entry.row
		local item, base, mods, unique = nil, nil, nil, false
		local unique_name = trim(e.unique_name)
		local lines = type(e.lines) == "table" and e.lines or {}
		if unique_name ~= "" then
			item = planner_unique(unique_name)
			unique = item ~= nil
		end
		if not item and #lines > 0 then
			item, base, mods = planner_text_item(lines)
		end
		if not item then
			row.reason = unique_name ~= "" and #lines == 0 and "UNKNOWN_UNIQUE" or (#lines > 0 and "UNKNOWN_BASE" or "NO_TEXT")
			if unique_name ~= "" and #lines > 0 then row.unique_reason = "UNKNOWN_UNIQUE" end
			left_items[#left_items + 1] = row
		else
			-- The slot the file names, else another free slot of the same kind (a life flask only fits the first flask slot).
			local slot_name = nil
			local tries = { entry.candidates[entry.x] }
			for _, name in ipairs(entry.candidates) do
				if name ~= tries[1] then tries[#tries + 1] = name end
			end
			local incompatible = true
			for _, name in ipairs(tries) do
				if it.slots[name] and it:IsItemValidForSlot(item, name) then
					incompatible = false
					if not taken[name] then
						slot_name = name
						break
					end
				end
			end
			if not slot_name then
				row.reason = incompatible and "SLOT_INCOMPATIBLE" or "SLOT_TAKEN"
				row.item = item.name
				left_items[#left_items + 1] = row
			else
				local ok, err = pcall(function()
					it:AddItem(item, true)
					it.slots[slot_name]:SetSelItemId(item.id)
					it:PopulateSlots()
				end)
				if not ok then
					row.reason = "ITEM_INCOMPATIBLE"
					row.error = tostring(err)
					left_items[#left_items + 1] = row
				else
					taken[slot_name] = true
					equipped = equipped + 1
					local unverified, total = planner_unverified_lines(item)
					item_rows[#item_rows + 1] = {
						index = row.index, inventory_id = row.inventory_id, slot_x = row.slot_x, slot = slot_name,
						name = item.name, base = item.baseName, rarity = item.rarity, unique = unique or nil,
						unique_not_found = (not unique and unique_name ~= "") and unique_name or nil,
						lines = total, unverified = unverified,
					}
				end
			end
		end
	end
	table.sort(item_rows, function(a, b) return a.index < b.index end)
	table.sort(left_items, function(a, b) return a.index < b.index end)
	build.buildFlag = true
	recalc()

	-- ---- attribute nodes -----------------------------------------------------------------------------------------------
	-- The file does not say which attribute an attribute node gives. They are given out to meet the requirements PoB2
	-- calculates for the gems and items (whole-tree nodes first); the rest stays without an attribute unless the caller
	-- names one.
	local attr_nodes = {}
	for id, node in pairs(spec.allocNodes) do
		if node.isAttribute and type(id) == "number" then attr_nodes[#attr_nodes + 1] = id end
	end
	table.sort(attr_nodes, function(a, b)
		local ma, mb = spec.allocNodes[a].allocMode or 0, spec.allocNodes[b].allocMode or 0
		if (ma == 0) ~= (mb == 0) then return ma == 0 end
		return a < b
	end)
	local option_of = {}
	local sample = attr_nodes[1] and tree.nodes[attr_nodes[1]]
	for _, a in ipairs(PLANNER_ATTRS) do
		for i, opt in ipairs(sample and sample.options or {}) do
			if tostring(opt.dn or opt.name or ""):lower():find(a.word, 1, true) then option_of[a.key] = i end
		end
	end
	local next_free, assigned = 1, { str = 0, dex = 0, int = 0 }
	local function give(key, count)
		local index = option_of[key]
		local done = 0
		while index and done < count and next_free <= #attr_nodes do
			spec:SwitchAttributeNode(attr_nodes[next_free], index)
			next_free = next_free + 1
			done = done + 1
		end
		assigned[key] = assigned[key] + done
		return done
	end
	local requirements = {}
	if #attr_nodes > 0 then
		for _ = 1, 4 do
			local out = build.calcsTab.mainOutput or {}
			local gave = 0
			for _, a in ipairs(PLANNER_ATTRS) do
				local need = (tonumber(out["Req" .. a.out]) or 0) - (tonumber(out[a.out]) or 0)
				if need > 0 then gave = gave + give(a.key, math.ceil(need / 5)) end
			end
			if gave == 0 then break end
			spec:BuildAllDependsAndPaths()
			build.buildFlag = true
			recalc()
		end
		local spare = trim(params.spare_attribute):lower()
		if option_of[spare] and next_free <= #attr_nodes then
			give(spare, #attr_nodes)
			spec:BuildAllDependsAndPaths()
			build.buildFlag = true
			recalc()
		end
	end
	do
		local out = build.calcsTab.mainOutput or {}
		for _, a in ipairs(PLANNER_ATTRS) do
			requirements[a.key] = { required = tonumber(out["Req" .. a.out]) or 0, has = tonumber(out[a.out]) or 0 }
		end
	end

	-- ---- main skill ----------------------------------------------------------------------------------------------------
	-- The file does not name the main skill: it is the group PoB2 measures the most damage for, each one calculated as the
	-- main skill in turn (the first one on a tie or when nothing deals damage).
	local main_skill = nil
	if #list > 0 then
		local best, best_dps = nil, 0
		for i, group in ipairs(list) do
			if not group.source then
				build.mainSocketGroup = i
				build.buildFlag = true
				recalc()
				local out = build.calcsTab.mainOutput or {}
				local dps = 0
				for _, actor in ipairs({ out, out.Minion }) do
					if type(actor) == "table" then
						dps = math.max(dps, tonumber(actor.CombinedDPS) or 0, tonumber(actor.TotalDPS) or 0, tonumber(actor.TotalDotDPS) or 0)
					end
				end
				if dps > best_dps then best, best_dps = i, dps end
			end
		end
		local source = best and "highest_dps" or "first"
		if not best then
			for i, group in ipairs(list) do
				if not group.source then
					best = i
					break
				end
			end
		end
		if best then
			build.mainSocketGroup = best
			apply_full_dps_rule(fd_state)
			local skill = group_brief(list[best])
			main_skill = { group = best, skill = skill, source = source }
		end
	end
	build.buildFlag = true
	recalc()

	-- ---- result --------------------------------------------------------------------------------------------------------
	local used, asc_used, _, sockets, ws1, ws2 = spec:CountAllocNodes()
	local allocated = 0
	for _, id in ipairs(order) do
		if spec.allocNodes[id] then allocated = allocated + 1 end
	end
	for _, g in ipairs(groups_out) do
		for i, group in ipairs(list) do
			if group == g.ref then g.group = i end
		end
		g.ref = nil
	end
	local unassigned = #attr_nodes - (next_free - 1)
	return {
		xml = build:SaveDB("lodestar-planner"),
		class = spec.curClassName,
		class_source = class_source,
		class_candidates = class_candidates,
		ascendancy = (spec.curAscendClassId or 0) ~= 0 and spec.curAscendClassName or nil,
		ascendancy_unknown = (trim(file.ascendancy) ~= "" and class_source ~= "ascendancy") and trim(file.ascendancy) or nil,
		tree_version = spec.treeVersion,
		level = { value = level, source = level_source, by_passives = by_points, by_name = tonumber(params.name_level), points = points },
		passives = {
			allocated = allocated,
			main = used - (ws1 or 0) - (ws2 or 0),
			ascendancy = asc_used,
			weapon_set_1 = ws1 or 0,
			weapon_set_2 = ws2 or 0,
			jewel_sockets = sockets,
			out_of_level_range = passives_out_of_range,
			moved_to_weapon_set = moved_to_set,
			left_out = left_passives,
		},
		attributes = {
			nodes = #attr_nodes,
			assigned = assigned,
			unassigned = unassigned,
			spare = (unassigned == 0 and option_of[trim(params.spare_attribute):lower()]) and trim(params.spare_attribute):lower() or nil,
			requirements = requirements,
		},
		skills = { listed = gems_listed, groups = groups_added, gems = gems_added, default_levels = default_levels, rows = groups_out, left_out = left_gems },
		items = { equipped = equipped, rows = item_rows, left_out = left_items },
		main_skill = main_skill,
		full_dps_marks = dump_full_dps_marks(fd_state),
	}
end

-- ---- Progression: the loaded (target) build as it would be at an earlier level ---------------------------------------
-- params: level; order = node ids of the main tree in the order they are taken (the rest of the tree is dropped once
-- the points of that level run out); passive_points (explicit budget; default is PoB2's own rule, level - 1 plus the
-- quest points of the acts already done); ascendancy_points (ascendancy nodes kept, in path order from its start);
-- gear = none | target | target_usable (target items whose level requirement is met); items = { { slot, item_raw } }
-- equipped on top; quests (default true: campaign quest rewards of areas above the level are turned off).
-- Mutating: the host unloads the build afterwards.
function M.milestone(params)
	local spec = build.spec
	local level = math.max(1, math.min(100, math.floor(tonumber(params.level) or 1)))
	local target_level = build.characterLevel
	local at = progress_at(level)
	local warnings = {}

	-- Passive points.
	local used_before, asc_before = spec:CountAllocNodes()
	local budget = tonumber(params.passive_points)
	local budget_basis = "given"
	if not budget then
		budget = (level - 1) + (at.quest_points or 0)
		budget_basis = "pob_rule"
	end
	budget = math.max(0, math.floor(budget))
	local keep = {}
	local main, ws = 0, { 0, 0, 0 }
	local full = false
	for _, raw_id in ipairs(params.order or {}) do
		local id = tonumber(raw_id)
		local node = id and spec.allocNodes[id]
		if node and not node.ascendancyName and node.type ~= "ClassStart" and not full then
			local mode = tonumber(node.allocMode) or 0
			local next_main, next_ws = main, { ws[1], ws[2], ws[3] }
			if node.isFreeAllocate == nil then
				if mode >= 1 and mode <= 3 then next_ws[mode] = next_ws[mode] + 1 else next_main = next_main + 1 end
			end
			if next_main + math.max(next_ws[1], next_ws[2], next_ws[3]) > budget then
				full = true
			else
				main, ws = next_main, next_ws
				keep[id] = true
			end
		end
	end
	-- Ascendancy nodes: path order from the ascendancy start, as many points as asked.
	local asc_budget = math.max(0, math.floor(tonumber(params.ascendancy_points) or 0))
	local asc_kept = 0
	local asc_start = nil
	for _, node in pairs(spec.allocNodes) do
		if node.type == "AscendClassStart" then asc_start = node end
	end
	if asc_start and asc_budget > 0 then
		local seen, queue, head = { [asc_start.id] = true }, { asc_start }, 1
		while head <= #queue do
			local node = queue[head]
			head = head + 1
			for _, nb in ipairs(node.linked or {}) do
				if nb.alloc and nb.ascendancyName and not seen[nb.id] then
					seen[nb.id] = true
					local cost = nb.isMultipleChoiceOption and 0 or 1
					if asc_kept + cost <= asc_budget then
						asc_kept = asc_kept + cost
						keep[nb.id] = true
						queue[#queue + 1] = nb
					end
				end
			end
		end
	end
	-- Campaign quest rewards that are tree nodes (PoB2 0.27.0 and newer): free, so the points above never count them.
	-- With quest_nodes_off (the caller knows the area level of each) a reward node is kept unless its quest comes
	-- after this level; without it they follow the order like any node (older PoB2 has no such node).
	local quest_nodes_off = 0
	if type(params.quest_nodes_off) == "table" then
		local off = {}
		for _, raw_id in ipairs(params.quest_nodes_off) do
			local id = tonumber(raw_id)
			if id then off[id] = true end
		end
		for id, node in pairs(spec.allocNodes) do
			if node.isQuestReward then
				if off[id] then
					keep[id] = nil
					quest_nodes_off = quest_nodes_off + 1
				else
					keep[id] = true
				end
			end
		end
	end
	local drop = {}
	for id, node in pairs(spec.allocNodes) do
		if node.type ~= "ClassStart" and node.type ~= "AscendClassStart" and not keep[id] then drop[#drop + 1] = node end
	end
	for _, node in ipairs(drop) do
		if node.isAttribute or node.isMultipleChoiceVariant then spec.hashOverrides[node.id] = nil end
		spec:DeallocSingleNode(node)
	end
	spec:BuildAllDependsAndPaths()
	local used_after, asc_after = spec:CountAllocNodes()

	-- Level.
	build.characterLevelAutoMode = false
	build.characterLevel = level
	if build.configTab then build.configTab:UpdateLevel() end

	-- Gems: the level the character can use, capped at the level in the target build; gems it cannot use yet are off.
	local gem_rows, main_usable = {}, nil
	for gi, group in ipairs(build.skillsTab.socketGroupList) do
		local touched = false
		for _, gem in ipairs(group.gemList or {}) do
			if gem.gemData and gem.enabled ~= false and group.enabled ~= false then
				local usable = gem_at_level(gem, level)
				local support = is_support_instance(gem)
				local row = { group = gi, name = gem_name(gem), support = support or nil, target_level = gem.level }
				if usable then
					row.level = usable.gem_level
					if usable.gem_level ~= gem.level then
						gem.level = usable.gem_level
						touched = true
					end
				else
					row.usable = false
					gem.enabled = false
					touched = true
				end
				if build.mainSocketGroup == gi and not support and main_usable == nil then main_usable = usable ~= nil end
				if not group.source then gem_rows[#gem_rows + 1] = row end
			end
		end
		if touched then build.skillsTab:ProcessSocketGroup(group) end
	end

	-- Gear.
	local it = build.itemsTab
	local gear = tostring(params.gear or "none")
	local kept_items, removed_items = {}, {}
	local slot_names = {}
	for name in pairs(it.slots) do slot_names[#slot_names + 1] = name end
	table.sort(slot_names)
	for _, name in ipairs(slot_names) do
		local slot = it.slots[name]
		local item = slot.selItemId and slot.selItemId ~= 0 and it.items[slot.selItemId] or nil
		if item then
			local req = item.requirements and tonumber(item.requirements.level) or 0
			local keep_it = gear == "target" or (gear == "target_usable" and req <= level)
			if keep_it then
				kept_items[#kept_items + 1] = { slot = name, name = item.name, required_level = req, above_level = req > level or nil }
			else
				removed_items[#removed_items + 1] = { slot = name, name = item.name, required_level = req }
				slot:SetSelItemId(0)
			end
		end
	end
	it:PopulateSlots()
	local item_rows = {}
	for i, entry in ipairs(params.items or {}) do
		local ok, status, reason, detail = pcall(lab_op, { op = "equip", slot = entry.slot, item_raw = entry.item_raw }, {})
		if not ok then status, reason, detail = "failed", "ENGINE_ERROR", { error = tostring(status) } end
		item_rows[#item_rows + 1] = { index = i, slot = entry.slot, status = status, reason = reason, detail = detail }
	end

	-- Campaign quest rewards of areas the character has not reached yet.
	local quests_off = quest_nodes_off
	-- The same rewards written by this app as a custom modifier group (a build from before the tree had quest nodes,
	-- corrected for PoB2 0.27.0 or newer): the lines of later quests leave the group for this milestone.
	if type(params.quest_lines_off) == "table" and #params.quest_lines_off > 0 then
		local block = find_block(QUEST_BLOCK_TITLE)
		if block then
			local pending = {}
			for _, line in ipairs(params.quest_lines_off) do
				local t = trim(tostring(line))
				pending[t] = (pending[t] or 0) + 1
			end
			local kept = {}
			for line in tostring(block.text or ""):gmatch("[^\n]+") do
				local t = trim(line)
				if t ~= "" and (pending[t] or 0) > 0 then
					pending[t] = pending[t] - 1
				elseif t ~= "" then
					kept[#kept + 1] = t
				end
			end
			block.text = table.concat(kept, "\n")
			quests_off = quests_off + math.max(0, math.floor(tonumber(params.quest_lines_rewards) or 0))
		end
	end
	if params.quests ~= false then
		local input = build.configTab.input
		for _, quest in ipairs(data.questRewards or {}) do
			if quest.useConfig ~= false and (tonumber(quest.AreaLevel) or 0) > level then
				local key = "quest" .. tostring(quest.Description) .. tostring(quest.Area) .. tostring(quest.Info)
				local vd = config_var(key)
				if vd then
					-- Not `vd.type == "check" and false or "None"`: with false in the middle that is always "None", a
					-- truthy string that leaves a check option on.
					local off = "None"
					if vd.type == "check" then off = false end
					if input[key] ~= off then
						input[key] = off
						sync_list_control(key, off)
						quests_off = quests_off + 1
					end
				end
			end
		end
	end

	build.configTab:BuildModList()
	build.configTab:BuildModList()
	build.buildFlag = true
	runCallback("OnFrame")
	recalc()
	local raw = bridge_call("get_metrics", {}).raw
	local info = bridge_call("get_build_info", {}).build
	return {
		level = level,
		target_level = target_level,
		metrics = raw,
		build = info,
		progress = at,
		passives = {
			budget = budget,
			budget_basis = budget_basis,
			level_points = level - 1,
			quest_points = at.quest_points or 0,
			kept = used_after,
			target = used_before,
			truncated = full,
			weapon_set = { ws[1], ws[2], ws[3] },
		},
		ascendancy = { points = asc_budget, kept = asc_after, target = asc_before },
		gems = gem_rows,
		main_skill_usable = main_usable,
		gear = { mode = gear, kept = kept_items, removed = removed_items, added = item_rows },
		quests_off = quests_off,
		enemy_level = build.configTab.enemyLevel,
		hypothetical = block_lines(HYPO_TITLE),
		warnings = warnings,
	}
end

-- Campaign milestones PoB2 knows (build.acts: the level of the last passive-point quest of each act and the quest
-- points earned by then) for the loaded build.
function M.progress_table()
	local out = {}
	for i, act in ipairs(build.acts or {}) do
		out[#out + 1] = { index = i, level = act.level, quest_points = act.questPoints }
	end
	return { acts = out, max_enemy_level = data.misc.MaxEnemyLevel, character_level = build.characterLevel }
end

function lodestar_copilot_dispatch(json_text)
	local req = json.decode(json_text)
	local ok, result = xpcall(function()
		local fn = M[req.method]
		if type(fn) ~= "function" then
			error({ code = "UNKNOWN_METHOD", message = "unknown copilot method: " .. tostring(req.method) })
		end
		return fn(req.params or {})
	end, function(err)
		if type(err) == "table" and err.code then return err end
		return { code = "CALC_FAILED", message = tostring(err) }
	end)
	if ok then
		return json.encode({ ok = true, result = result })
	end
	return json.encode({ ok = false, error = result })
end

return true
