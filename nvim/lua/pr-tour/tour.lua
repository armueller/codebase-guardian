-- Tour file reading and validation. Pure: touches the filesystem only to
-- check that stop files exist and count their lines — never windows or buffers.
local M = {}

-- Which sides each view shows, in a fixed order so error messages are stable.
local VIEW_SIDES = {
  split = { "base", "head" },
  head = { "head" },
  base = { "base" },
}
local SEVERITIES = { low = true, med = true, high = true }
local KINDS = { explain = true, finding = true }

local function is_nil(v)
  return v == nil or v == vim.NIL
end

local function shows(view, side)
  for _, s in ipairs(VIEW_SIDES[view]) do
    if s == side then return true end
  end
  return false
end

--- The lines of a regular file, as a list; nil when missing or not a file.
function M.read_lines(path)
  local st = vim.uv.fs_stat(path)
  if not st or st.type ~= "file" then return nil end
  local lines = {}
  for text in io.lines(path) do lines[#lines + 1] = text end
  return lines
end

--- Count the lines of a regular file; nil when missing or not a file.
function M.file_lines(path)
  local lines = M.read_lines(path)
  return lines and #lines or nil
end

-- How many lines above or below its given line an anchor may be moved to find its `match`.
local MATCH_REACH = 10

--- The `match` of a stop or note when it can be used, else nil. `match` is
--- optional; one that is not a non-empty string is ignored and reported.
local function usable_match(match, label, warn)
  if is_nil(match) then return nil end
  if type(match) ~= "string" or match == "" then
    warn(label .. ": match must be a non-empty string; ignored")
    return nil
  end
  return match
end

--- The line an anchor belongs on. `line` itself when there is no `match` or the
--- line contains it (as plain text, not a pattern); else the nearest line within
--- MATCH_REACH that contains it, the earlier one on a tie; else nil.
local function resolve_anchor(lines, line, match)
  if not match or (lines[line] or ""):find(match, 1, true) then return line end
  for distance = 1, MATCH_REACH do
    for _, candidate in ipairs({ line - distance, line + distance }) do
      local text = lines[candidate]
      if text and text:find(match, 1, true) then return candidate end
    end
  end
  return nil
end

local function moved_message(label, line, match, to)
  return ('%s: line %d does not contain "%s"; moved to %d'):format(label, line, match, to)
end

local function unmatched_reason(line, match)
  return ('no line within %d of %d contains "%s"'):format(MATCH_REACH, line, match)
end

--- Absolute path of a stop's file on one side, or nil when that side has no file.
--- JSON null baseFile means "added by the PR"; an absent baseFile defaults to file.
function M.side_path(roots, stop, side)
  local rel
  if side == "head" then
    rel = stop.file
  elseif stop.baseFile == vim.NIL then
    return nil
  else
    rel = stop.baseFile
    if rel == nil then rel = stop.file end
  end
  if is_nil(rel) or type(rel) ~= "string" then return nil end
  return vim.fs.normalize(roots[side] .. "/" .. rel)
end

--- Why a note can't be shown, or nil when it is fine. Does not look at `match`.
local function note_problem(note, view, lines)
  if type(note) ~= "table" then return "not an object" end
  if not shows(view, note.side) then
    return ("side '%s' is not shown by view '%s'"):format(tostring(note.side), view)
  end
  if not KINDS[note.kind] then return "unknown kind: " .. tostring(note.kind) end
  if note.kind == "finding" and not SEVERITIES[note.severity] then
    return "finding needs severity low|med|high"
  end
  if type(note.text) ~= "string" or note.text == "" then return "text is required" end
  local n = #lines[note.side]
  if type(note.line) ~= "number" or note.line < 1 or note.line > n then
    return ("line %s is outside the %s file (%d lines)"):format(tostring(note.line), note.side, n)
  end
  return nil
end

--- Validate one stop. Returns the normalized stop, or nil plus the reason it was dropped.
--- `drop` reports a note that was removed; `warn` reports a value that was
--- corrected while the stop was kept.
local function validate_stop(roots, stop, i, drop, warn)
  if type(stop) ~= "table" then return nil, "not an object" end
  if not VIEW_SIDES[stop.view] then return nil, "unknown view: " .. tostring(stop.view) end
  local paths, lines, counts = {}, {}, {}
  for _, side in ipairs(VIEW_SIDES[stop.view]) do
    if not roots[side] then
      return nil, ("view '%s' shows the %s side, but this tour has no %sRoot"):format(stop.view, side, side)
    end
    local p = M.side_path(roots, stop, side)
    if not p then
      if stop.view == "split" and side == "base" then
        return nil, "view 'split' needs a base file (use view 'head' for added files)"
      end
      return nil, ("view '%s' needs a %s file"):format(stop.view, side)
    end
    local side_lines = M.read_lines(p)
    if not side_lines then return nil, ("%s file not found: %s"):format(side, p) end
    paths[side], lines[side], counts[side] = p, side_lines, #side_lines
  end

  local focus = stop.view == "base" and "base" or "head"
  local line = stop.line
  if type(line) ~= "number" or line < 1 or line > counts[focus] then
    return nil, ("line %s is outside the %s file (%d lines)"):format(tostring(line), focus, counts[focus])
  end
  local end_line = stop.endLine
  local label = "stop " .. i
  local match = usable_match(stop.match, label, warn)
  local anchored = resolve_anchor(lines[focus], line, match)
  if not anchored then return nil, unmatched_reason(line, match) end
  if anchored ~= line then
    warn(moved_message(label, line, match, anchored))
    -- The focus range keeps its length: it moves with its first line.
    if type(end_line) == "number" then end_line = end_line + (anchored - line) end
    line = anchored
  end
  if is_nil(end_line) then
    end_line = line
  elseif type(end_line) ~= "number" or end_line < line then
    warn(("stop %d: endLine %s is invalid; using line %d"):format(i, tostring(end_line), line))
    end_line = line
  elseif end_line > counts[focus] then
    warn(("stop %d: endLine %d is past the end; using %d"):format(i, end_line, counts[focus]))
    end_line = counts[focus]
  end

  local notes = {}
  for j, note in ipairs(type(stop.notes) == "table" and stop.notes or {}) do
    local note_label = ("stop %d note %d"):format(i, j)
    local problem = note_problem(note, stop.view, lines)
    local note_line, note_match
    if not problem then
      note_match = usable_match(note.match, note_label, warn)
      note_line = resolve_anchor(lines[note.side], note.line, note_match)
      if not note_line then problem = unmatched_reason(note.line, note_match) end
    end
    if problem then
      drop(("%s dropped: %s"):format(note_label, problem))
    else
      if note_line ~= note.line then warn(moved_message(note_label, note.line, note_match, note_line)) end
      notes[#notes + 1] = {
        side = note.side,
        line = note_line,
        kind = note.kind,
        severity = note.kind == "finding" and note.severity or nil,
        text = note.text,
      }
    end
  end

  return {
    title = type(stop.title) == "string" and stop.title or ("Stop " .. i),
    view = stop.view,
    paths = paths,
    focus = focus,
    line = line,
    endLine = end_line,
    notes = notes,
    more = type(stop.more) == "string" and stop.more or nil,
  }
end

--- Validate a decoded tour. Returns (tour, nil, dropped, warnings) or
--- (nil, err, dropped, warnings). `dropped` lists every note or stop removed,
--- with the reason: the tour needs fixing. `warnings` lists every value that
--- was corrected and kept: the tour is usable as loaded.
--- `roots.base` is nil for a head-only tour (no baseRoot in the file).
function M.validate(raw)
  local dropped, warnings = {}, {}
  local function drop(msg) dropped[#dropped + 1] = msg end
  local function warn(msg) warnings[#warnings + 1] = msg end
  if type(raw) ~= "table" then return nil, "tour must be a JSON object", dropped, warnings end
  if raw.version ~= 1 then return nil, "unsupported tour version: " .. tostring(raw.version), dropped, warnings end
  if type(raw.headRoot) ~= "string" then return nil, "headRoot is required and must be a string", dropped, warnings end
  -- No baseRoot means a head-only tour: there is no before-side to show.
  local has_base = not is_nil(raw.baseRoot)
  if has_base and type(raw.baseRoot) ~= "string" then
    return nil, "baseRoot must be a string when given", dropped, warnings
  end
  if type(raw.stops) ~= "table" or #raw.stops == 0 then
    return nil, "stops must be a non-empty array", dropped, warnings
  end
  local roots = { head = vim.fs.normalize(raw.headRoot), base = has_base and vim.fs.normalize(raw.baseRoot) or nil }
  local stops = {}
  for i, stop in ipairs(raw.stops) do
    local ok, reason = validate_stop(roots, stop, i, drop, warn)
    if ok then
      stops[#stops + 1] = ok
    else
      drop(("stop %d dropped: %s"):format(i, reason))
    end
  end
  if #stops == 0 then return nil, "every stop was dropped", dropped, warnings end
  return { title = type(raw.title) == "string" and raw.title or "", roots = roots, stops = stops }, nil, dropped, warnings
end

--- Read and JSON-decode a tour file. Returns the raw table, or nil plus an error.
function M.read(path)
  local f = io.open(path, "r")
  if not f then return nil, "cannot read tour file: " .. tostring(path) end
  local text = f:read("*a")
  f:close()
  local ok, decoded = pcall(vim.json.decode, text)
  if not ok then return nil, "tour file is not valid JSON: " .. tostring(decoded) end
  return decoded
end

return M
