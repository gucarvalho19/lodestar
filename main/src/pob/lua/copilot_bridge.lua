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

-- Simulation config: raw PoB Configuration inputs. set = { key = value }, unset = { key, ... } (back to PoB's default,
-- as when the build's XML does not mention the option). Unknown keys are reported, not applied.
function M.apply_config(params)
	local input = build.configTab.input
	local changed, unknown = 0, {}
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
	-- Twice: the boss option sets enemy placeholders that UpdateLevel reads at the start of the next pass (the GUI
	-- converges the same way over frames).
	build.configTab:BuildModList()
	build.configTab:BuildModList()
	build.buildFlag = true
	runCallback("OnFrame")
	recalc()
	return { changed = changed, unknown = unknown }
end

function M.get_config()
	local out = {}
	for k, v in pairs(build.configTab.input or {}) do
		if plain(v) then
			out[k] = v
		end
	end
	return { input = out }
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
				local path_ids = {}
				for _, n in ipairs(path) do
					if not n.alloc then path_ids[#path_ids + 1] = n.id end
				end
				spec:AllocNode(node)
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
