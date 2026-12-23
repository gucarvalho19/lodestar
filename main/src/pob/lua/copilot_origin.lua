-- Lodestar copilot: what the numbers of the loaded build leave out (not_calculated) and where one number comes from
-- (explain_stat). Loaded after copilot_bridge.lua (engine/host-handlers.cjs) and reached the same way; both methods only
-- read the build PoB2 has loaded and calculated.
--
-- explain_stat does not rebuild any formula. It asks PoB2 for what its own sidebar shows when the player hovers a
-- number (Build.lua GetStatBreakdownKey / GetSidebarBreakdown, over the Calcs tab sections) and lets PoB2's breakdown
-- control (CalcBreakdownControl) turn each cell into rows, exactly as the PoB2 window does. The control is a screen
-- object: it is put back to its idle state after every cell, also when PoB2 raises an error.

local shared = lodestar_copilot_shared
if type(shared) ~= "table" or type(shared.methods) ~= "table" then
	error("copilot_origin.lua: copilot_bridge.lua has to be loaded first")
end
local M = shared.methods
local trim = shared.trim

local MAX_ROWS = 300
local MAX_ENTRIES = 400

local function finite(v)
	if type(v) ~= "number" or v ~= v or v == math.huge or v == -math.huge then return nil end
	return v
end

local function text(v)
	if type(v) ~= "string" then return nil end
	local s = trim(StripEscapes(v))
	return s ~= "" and s or nil
end

-- A cell of a PoB2 table as it can travel: a finite number, a boolean or clean text.
local function cell_value(v)
	local t = type(v)
	if t == "number" then return finite(v) end
	if t == "boolean" then return v end
	if t == "string" then return text(v) end
	return nil
end

-- ---- not_calculated -----------------------------------------------------------------------------------------------------

local function main_env()
	local tab = build.calcsTab
	return tab and tab.mainEnv or nil
end

-- flask, charm, jewel or item, by PoB2's own item type.
local function slot_kind(item, slot)
	if item.type == "Flask" then return "flask" end
	if item.type == "Charm" then return "charm" end
	if item.type == "Jewel" or slot.nodeId then return "jewel" end
	return "item"
end

-- Whether PoB2 counted the item of this slot in the calculation it just made, and why not: the answer is read from the
-- calculation environment itself (the items, flasks and charms it kept), never guessed from the slot.
local function slot_counted(env, slot, item)
	if not env or not env.player then return nil, nil end
	if item.type == "Flask" then
		if env.flasks and env.flasks[item] then return true end
		return false, "FLASK_NOT_ACTIVE"
	end
	if item.type == "Charm" then
		if env.charms and env.charms[item] then return true end
		return false, "CHARM_NOT_ACTIVE"
	end
	-- A weapon slot belongs to one weapon set and PoB2 files its item under the plain slot name (Modules/CalcSetup.lua):
	-- the calculation of the main skill keeps only the set that skill uses (env.weaponSet).
	local name = slot.slotName
	if slot.weaponSet then
		if env.weaponSet and slot.weaponSet ~= env.weaponSet then return false, "OTHER_WEAPON_SET" end
		name = type(baseWeaponSlotName) == "function" and baseWeaponSlotName(name) or (name:gsub(" Swap", ""))
	end
	local list = env.player.itemList
	if list and list[name] == item then return true end
	if slot.nodeId then
		local spec = build.spec
		if spec and spec.allocNodes and not spec.allocNodes[slot.nodeId] then return false, "SOCKET_NOT_ALLOCATED" end
		return false, "JEWEL_NOT_COUNTED"
	end
	if slot.weaponSet then return false, "OTHER_WEAPON_SET" end
	if slot.parentSlot then return false, "JEWEL_NOT_COUNTED" end
	return false, "ITEM_NOT_COUNTED"
end

local function item_rows()
	local env = main_env()
	local tab = build.itemsTab
	local rows = {}
	for _, slot in ipairs(tab.orderedSlots or {}) do
		local id = tonumber(slot.selItemId) or 0
		local item = id > 0 and tab.items[id] or nil
		if item then
			local counted, off_reason = slot_counted(env, slot, item)
			local unread, total = {}, 0
			if counted ~= false then unread, total = shared.unverified_item_lines(item) end
			rows[#rows + 1] = {
				slot = slot.slotName,
				node = slot.nodeId,
				item_id = id,
				kind = slot_kind(item, slot),
				name = text(item.name),
				base = text(item.baseName),
				rarity = item.rarity,
				counted = counted,
				off_reason = off_reason,
				lines_total = total,
				unread = unread,
			}
		end
	end
	return rows
end

-- Allocated passives with a line PoB2 did not turn into modifiers (PassiveTree.lua keeps list and extra per line).
local function passive_rows()
	local spec = build.spec
	local rows, allocated = {}, 0
	for id, node in pairs(spec and spec.allocNodes or {}) do
		allocated = allocated + 1
		local unread = {}
		for i, mod in ipairs(node.mods or {}) do
			local line = node.sd and node.sd[i]
			if type(mod) == "table" and not mod.combined and line then
				if not mod.list then
					unread[#unread + 1] = { line = text(line) or "", reason = "NOT_RECOGNIZED" }
				elseif mod.extra then
					local has_mods = #mod.list > 0
					unread[#unread + 1] = {
						line = text(line) or "",
						reason = has_mods and "PARTLY_RECOGNIZED" or "NOT_RECOGNIZED",
						unparsed = has_mods and text(mod.extra) or nil,
					}
				end
			end
		end
		if #unread > 0 then
			rows[#rows + 1] = { node = id, name = text(node.dn) or tostring(id), type = node.type, ascendancy = node.ascendancyName, lines = unread }
		end
	end
	table.sort(rows, function(a, b) return tostring(a.name) < tostring(b.name) end)
	return rows, allocated
end

-- Gems PoB2 lists as inactive in the group tooltip (SkillsTab.lua, "Inactive Gems"), by the same tests: a gem it does
-- not know, a gem or a group turned off, a support that applies to no active skill of the group or was superseded.
local function gem_rows()
	local tab = build.skillsTab
	local list = tab and tab.socketGroupList or {}
	local rows = {}
	local unknown = {}
	for _, row in ipairs(shared.unrecognized_gems_in(list)) do
		unknown[row.group .. ":" .. row.gem_index] = row
	end
	for group_index, group in ipairs(list) do
		local first = group.gemList and group.gemList[1]
		local skill = first and shared.live_gem_name(first) or (group.label ~= "" and group.label) or nil
		local group_on = group.enabled ~= false
		for gem_index, gem in ipairs(group.gemList or {}) do
			local code, message
			local known = unknown[group_index .. ":" .. gem_index]
			local effect = gem.gemData and gem.gemData.grantedEffect or gem.grantedEffect
			if known then
				code, message = "UNKNOWN_GEM", known.message
			elseif not effect then
				code = "UNKNOWN_GEM"
			elseif gem.enabled == false then
				code = "GEM_DISABLED"
			elseif not group_on then
				code = "GROUP_DISABLED"
			elseif effect.support then
				local display = gem.displayEffect or gem
				if display.superseded then
					code = "SUPPORT_SUPERSEDED"
				elseif (not display.isSupporting or not next(display.isSupporting)) and group.displaySkillList and #group.displaySkillList > 0 then
					code = "SUPPORT_NOT_APPLIED"
				end
			end
			if code then
				rows[#rows + 1] = {
					group = group_index,
					gem_index = gem_index,
					name = shared.live_gem_name(gem),
					support = shared.is_support_instance(gem),
					skill = skill,
					code = code,
					message = text(message),
				}
			end
		end
	end
	return rows
end

function M.not_calculated()
	local passives, allocated = passive_rows()
	local items = item_rows()
	-- Every item PoB2 kept from the build file: an id the file names and this list lacks is an item it could not load.
	local loaded = {}
	for id in pairs(build.itemsTab.items or {}) do
		if type(id) == "number" then loaded[#loaded + 1] = id end
	end
	table.sort(loaded)
	local gems_total = 0
	for _, group in ipairs(build.skillsTab and build.skillsTab.socketGroupList or {}) do gems_total = gems_total + #(group.gemList or {}) end
	local env = main_env()
	return {
		items = items,
		loaded_item_ids = loaded,
		weapon_set = env and env.weaponSet or nil,
		gems_total = gems_total,
		passives = passives,
		passives_allocated = allocated,
		gems = gem_rows(),
		custom_modifiers = shared.custom_blocks_report(),
	}
end

-- ---- explain_stat -------------------------------------------------------------------------------------------------------

-- PoB2 source type -> the kind the app shows. Anything else travels as "other" with PoB2's own word.
local SOURCE_KIND = {
	Item = "item",
	Rune = "item",
	Tree = "passive",
	Skill = "gem",
	Base = "base",
	Config = "config",
	Custom = "custom",
	Quest = "quest",
}

-- What a modifier row of PoB2's breakdown names as its origin, beyond the two columns PoB2 prints.
local function origin_fields(row, mod)
	local source = type(mod.source) == "string" and mod.source or ""
	local source_type = type(row.source) == "string" and row.source or source:match("[^:]+")
	local out = { source_type = source_type, kind = source_type and (SOURCE_KIND[source_type] or "other") or "unknown" }
	out.name = text(row.sourceName) or text(source:match("^[^:]+:%d+:(.+)$")) or text(source:match("^[^:]+:(.+)$"))
	if source_type == "Item" then
		out.item_id = tonumber(source:match("^Item:(%d+):"))
		if type(mod.sourceSlot) == "string" then out.slot = mod.sourceSlot end
	elseif source_type == "Tree" then
		out.node = tonumber(source:match("^Tree:(%d+)"))
	end
	return out
end

local NUMERIC_TYPES = { BASE = true, INC = true, MORE = true }

-- A table section PoB2's control built from modifiers (each row keeps the modifier and its evaluated value).
local function mods_section(section, cell, actor)
	local rows = {}
	local groups, order = {}, {}
	for _, row in ipairs(section.rowList) do
		local mod = row.mod
		if #rows >= MAX_ROWS then break end
		local out = origin_fields(row, mod)
		out.type = mod.type
		out.stat = mod.name
		out.value = cell_value(row.value)
		out.display = text(row.displayValue)
		out.skill_types = text(row.flags)
		out.notes = text(row.tags)
		rows[#rows + 1] = out
		if NUMERIC_TYPES[mod.type] and type(row.value) == "number" then
			local key = mod.type .. "\0" .. mod.name
			local g = groups[key]
			if not g then
				g = { type = mod.type, stat = mod.name, listed = mod.type == "MORE" and 1 or 0, rows = 0, by_kind = {} }
				groups[key] = g
				order[#order + 1] = g
			end
			g.rows = g.rows + 1
			-- The rows put together, all of them and per kind of source: a sum, and a product for "more" (how PoB2
			-- combines each type). PoB2's own per-source tooltip (ModStore Combine filtered by source type) is not used:
			-- it files some rows under another source than the one it prints, so its parts do not add up to its total.
			if mod.type == "MORE" then
				g.listed = g.listed * (1 + row.value / 100)
				g.by_kind[out.kind] = (g.by_kind[out.kind] or 1) * (1 + row.value / 100)
			else
				g.listed = g.listed + row.value
				g.by_kind[out.kind] = (g.by_kind[out.kind] or 0) + row.value
			end
		end
	end
	local out = {
		kind = "mods",
		label = text(section.label),
		of = cell.enemy and "enemy" or "player",
		mod_type = cell.modType,
		source_filter = cell.modSource,
		rows = rows,
		truncated = #section.rowList > #rows or nil,
	}
	-- The total of each modifier type, by the same aggregate PoB2's calculation uses (ModStore Sum and More) over the
	-- same store and skill configuration its control tabulated. `listed` is the rows above put together.
	if cell.modName and not out.truncated then
		local skill = actor.mainSkill
		local cfg = (cell.cfg and skill and skill[cell.cfg .. "Cfg"] and copyTable(skill[cell.cfg .. "Cfg"], true)) or {}
		cfg.source = cell.modSource
		cfg.ignoreSourceInCheckConditions = true
		cfg.actor = cell.actor
		local store = (cell.enemy and actor.enemy and actor.enemy.modDB) or (cell.cfg and skill and skill.skillModList) or actor.modDB
		local totals = {}
		for _, g in ipairs(order) do
			local ok, total
			if g.type == "MORE" then
				ok, total = pcall(store.More, store, cfg, g.stat)
			else
				ok, total = pcall(store.Sum, store, g.type, cfg, g.stat)
			end
			total = ok and finite(total) or nil
			local row = { type = g.type, stat = g.stat, rows = g.rows, listed = finite(g.listed), total = total, by_kind = g.by_kind }
			if total then
				-- PoB2 rounds a "more" product to two decimals; a sum is exact.
				local tolerance = g.type == "MORE" and 0.0051 or 1e-6
				row.matches = math.abs(total - g.listed) <= tolerance * math.max(1, math.abs(total))
			end
			totals[#totals + 1] = row
		end
		out.totals = totals
	end
	return out
end

-- Any other table of PoB2's breakdown (gear slots, damage types, reservations...), with PoB2's own columns.
local function table_section(section)
	local columns = {}
	for _, col in ipairs(section.colList or {}) do
		if type(col.key) == "string" then columns[#columns + 1] = { key = col.key, label = text(col.label) or col.key } end
	end
	local rows = {}
	for _, row in ipairs(section.rowList or {}) do
		if #rows >= MAX_ROWS then break end
		local out, any = {}, false
		for _, col in ipairs(columns) do
			local v = cell_value(row[col.key])
			if v ~= nil then
				out[col.key] = v
				any = true
			end
		end
		if any then rows[#rows + 1] = out end
	end
	if #rows == 0 then return nil end
	return {
		kind = "table",
		label = text(section.label),
		footer = text(section.footer),
		columns = columns,
		rows = rows,
		truncated = #(section.rowList or {}) > #rows or nil,
	}
end

local function convert_section(section, cell, actor)
	if section.type == "TEXT" then
		local lines = {}
		for _, line in ipairs(section.lines or {}) do
			lines[#lines + 1] = text(tostring(line)) or ""
		end
		if #lines == 0 then return nil end
		return { kind = "formula", lines = lines }
	elseif section.type == "TABLE" then
		local first = section.rowList and section.rowList[1]
		if first and type(first.mod) == "table" then return mods_section(section, cell, actor) end
		return table_section(section)
	end
	return nil
end

-- The sidebar row PoB2 shows for an output value with the main skill it has (flag and condition as AddDisplayStatList).
local function display_row(actor, stat, child)
	local flags = actor.mainSkill and actor.mainSkill.activeEffect and actor.mainSkill.activeEffect.statSet and actor.mainSkill.activeEffect.statSet.skillFlags or {}
	local fallback
	for _, row in ipairs(build.displayStats or {}) do
		if row.stat == stat and row.childStat == child and not row.hideStat then
			local value = actor.output[stat]
			if value ~= nil and child then value = type(value) == "table" and value[child] or nil end
			local shown = (not row.flag or flags[row.flag]) and (not row.notFlag or not flags[row.notFlag])
			if shown and value ~= nil then
				local ok, pass = true, value ~= 0
				if row.condFunc then ok, pass = pcall(row.condFunc, value, actor.output) end
				if ok and pass then return row, true end
			end
			fallback = fallback or row
		end
	end
	return fallback, false
end

-- What identifies a cell of the Calcs tab, so the same table is not listed twice for one number.
local function cell_signature(cell)
	local names = type(cell.modName) == "table" and table.concat(cell.modName, ",") or tostring(cell.modName or "")
	return table.concat({ tostring(cell.breakdown or ""), names, tostring(cell.modType or ""), tostring(cell.cfg or ""), cell.enemy and "enemy" or "", tostring(cell.modSource or "") }, "|")
end

-- One cell through PoB2's breakdown control: the sections it would draw for it.
local function cell_sections(cell, control, actor, out, seen, labels)
	local signature = cell_signature(cell)
	if seen[signature] then return end
	seen[signature] = true
	control:SetBreakdownData()
	control:SetBreakdownData({ cell }, false, "player")
	if not control.shown then return end
	for _, section in ipairs(control.sectionList or {}) do
		if #out >= MAX_ENTRIES then return end
		local converted = convert_section(section, cell, actor)
		if converted then
			if labels then
				converted.row = labels.row
				converted.column = labels.column
				converted.pob_value = labels.value
				converted.column_index = labels.column_index
			end
			out[#out + 1] = converted
		end
	end
end

-- Every cell of one box of PoB2's Calcs tab (the box id of Modules/CalcSections.lua, "HitDamage"), row by row and column
-- by column as PoB2 lays it out, with the rows the main skill shows (CalcsTab:CheckFlag, as the tab itself).
local function box_sections(box_id, row_filter, control, env, out, seen)
	local tab = build.calcsTab
	local actor = env.player
	for _, box in ipairs(tab.sectionList or {}) do
		if box.id == box_id then
			for _, sub in ipairs(box.subSection or {}) do
				local data = sub.data
				if type(data) == "table" and tab:CheckFlag(data, actor, actor) then
					-- A first row made of captions only names the columns ("All Types:", "Physical:"...).
					local header
					local first = data[1]
					if type(first) == "table" and not first.label then
						header = {}
						for ci, col in ipairs(first) do header[ci] = type(col.format) == "string" and text((col.format:gsub(":%s*$", ""))) or nil end
					end
					for _, row in ipairs(data) do
						if type(row) == "table" and row.label and tab:CheckFlag(row, actor, actor) and (not row_filter or row.label:find(row_filter, 1, true)) then
							for ci, col in ipairs(row) do
								local labels = { row = text(row.label), column = header and header[ci] or nil, column_index = ci }
								if type(col.format) == "string" and type(box.FormatStr) == "function" then
									local ok, shown = pcall(box.FormatStr, box, col.format, actor, col)
									if ok then labels.value = text(tostring(shown)) end
								end
								for _, cell in ipairs(col) do
									if type(cell) == "table" and (cell.breakdown or cell.modName) and tab:CheckFlag(cell, actor, actor) then
										cell_sections(cell, control, actor, out, seen, labels)
									end
								end
							end
						end
					end
				end
			end
		end
	end
end

local function explain_one(spec, control, env)
	local actor = env.player
	local stat, child = spec.stat, spec.child
	local value = actor.output[stat]
	if child then value = type(value) == "table" and value[child] or nil end
	local out = { id = spec.id, pob_stat = child and (stat .. "." .. child) or stat, value = finite(value), sections = {} }
	local row, shown = display_row(actor, stat, child)
	if not row then
		out.available = false
		out.reason = "NO_SIDEBAR_ROW"
		return out
	end
	out.pob_label = text(row.label)
	out.shown_in_pob_sidebar = shown
	if row.overCapStat then out.over_cap = finite(actor.output[row.overCapStat]) end
	local seen = {}
	local key = build:GetStatBreakdownKey(row, "player")
	out.breakdown_key = key
	if key or row.modNames then
		local ignored
		if row.ignoredSections then
			ignored = {}
			for _, label in ipairs(row.ignoredSections) do ignored[label] = true end
		end
		for _, cell in ipairs(build:GetSidebarBreakdown(key, row.modNames, ignored, "player") or {}) do
			cell_sections(cell, control, actor, out.sections, seen, nil)
		end
	end
	if type(spec.box) == "string" then
		out.box = spec.box
		box_sections(spec.box, type(spec.box_rows) == "string" and spec.box_rows or nil, control, env, out.sections, seen)
	end
	out.available = #out.sections > 0
	if not out.available then out.reason = "NO_BREAKDOWN" end
	return out
end

-- stats = { { id, stat, child?, box?, box_rows? }, ... }: output values of the player as PoB2 names them (box: also the
-- cells of that box of the Calcs tab; box_rows: only its rows whose label has this text). Returns, for each one, the value
-- and the sections PoB2 shows for it; `available = false` with a reason when PoB2 gives no origin for that number.
function M.explain_stat(params)
	local env = main_env()
	if not env or not env.player or type(env.player.breakdown) ~= "table" then
		error({ code = "CALC_FAILED", message = "PoB2 has no calculated breakdown for this build" })
	end
	local control = build.controls and build.controls.breakdown
	local supported = type(build.GetSidebarBreakdown) == "function" and type(build.GetStatBreakdownKey) == "function"
		and type(control) == "table" and type(control.SetBreakdownData) == "function" and control.envName == "mainEnv"
	local skill = env.player.mainSkill
	local effect = skill and skill.activeEffect and skill.activeEffect.grantedEffect
	local result = {
		supported = supported,
		main_skill = effect and text(effect.name) or nil,
		stats = {},
	}
	if not supported then return result end
	local failure
	for _, spec in ipairs(params.stats or {}) do
		if #result.stats >= MAX_ENTRIES then break end
		if type(spec) == "table" and type(spec.stat) == "string" then
			local ok, res = pcall(explain_one, spec, control, env)
			-- The control goes back to its idle state whatever happened in between.
			pcall(control.SetBreakdownData, control)
			if ok then
				result.stats[#result.stats + 1] = res
			else
				failure = type(res) == "table" and (res.message or res.code) or tostring(res)
				result.stats[#result.stats + 1] = { id = spec.id, pob_stat = spec.stat, available = false, reason = "BREAKDOWN_FAILED", error = text(tostring(failure)), sections = {} }
			end
		end
	end
	return result
end

return true
