-- Draws one tour stop: the tour tab, its windows (diff split or single pane),
-- the focus range, and pinned notes. Also keeps base-worktree buffers read-only.
local state = require("pr-tour.state")

local M = {}
M.ns = vim.api.nvim_create_namespace("pr-tour")
local augroup = nil

--- Make a base-worktree buffer read-only so old code can't be edited by accident.
function M.lock_if_base(buf)
  if not vim.api.nvim_buf_is_valid(buf) then return end
  if state.side_of(vim.api.nvim_buf_get_name(buf)) == "base" then
    vim.bo[buf].modifiable = false
    vim.bo[buf].readonly = true
  end
end

--- Begin a tour: lock base buffers as they open, including ones reached via gd.
function M.start()
  augroup = vim.api.nvim_create_augroup("pr-tour-render", { clear = true })
  vim.api.nvim_create_autocmd({ "BufReadPost", "BufWinEnter" }, {
    group = augroup,
    callback = function(ev) M.lock_if_base(ev.buf) end,
  })
  -- A window's own winbar value does not survive showing another buffer in it
  -- (gd, :edit), so the side labels are put back each time one is shown.
  vim.api.nvim_create_autocmd("BufWinEnter", {
    group = augroup,
    callback = function() M.label_windows() end,
  })
  -- Split-stop notes are trimmed to the space left on their line, so re-fit them
  -- when the panes change width.
  vim.api.nvim_create_autocmd({ "VimResized", "WinResized" }, {
    group = augroup,
    callback = function() M.redecorate() end,
  })
end

--- End a tour's rendering: remove every pin and the lock autocmd.
function M.stop()
  M.clear_marks()
  if augroup then
    pcall(vim.api.nvim_del_augroup_by_id, augroup)
    augroup = nil
  end
end

function M.clear_marks()
  for buf in pairs(state.decorated) do
    if vim.api.nvim_buf_is_valid(buf) then vim.api.nvim_buf_clear_namespace(buf, M.ns, 0, -1) end
  end
  state.decorated = {}
  state.notes = {}
end

--- Switch to the tour tab, creating it when missing.
function M.ensure_tab()
  if state.tab and vim.api.nvim_tabpage_is_valid(state.tab) then
    vim.api.nvim_set_current_tabpage(state.tab)
    return
  end
  vim.cmd("tabnew")
  state.tab = vim.api.nvim_get_current_tabpage()
  state.wins = {}
end

--- Show `path` in `win`. An already-loaded buffer is shown as it is, so the
--- reviewer's unsaved changes survive; refresh_buffers is what re-reads files
--- that changed on disk. An unloaded one is read with :edit, because plain
--- bufload skips SwapExists.
local function open_in(win, path)
  local buf = vim.fn.bufadd(path)
  local swap_group = vim.api.nvim_create_augroup("pr-tour-swap", { clear = true })
  vim.api.nvim_create_autocmd("SwapExists", {
    group = swap_group,
    callback = function() vim.v.swapchoice = "o" end,
  })
  local ok, err = true, nil
  if not vim.api.nvim_buf_is_loaded(buf) then
    ok, err = pcall(vim.api.nvim_buf_call, buf, function() vim.cmd("silent edit") end)
  end
  pcall(vim.api.nvim_del_augroup_by_id, swap_group)
  if not ok then error(err, 0) end
  vim.bo[buf].buflisted = true
  vim.api.nvim_win_set_buf(win, buf)
  if vim.bo[buf].filetype == "" then
    vim.api.nvim_buf_call(buf, function() vim.cmd("filetype detect") end)
  end
  M.lock_if_base(buf)
  return buf
end

--- Re-read every open tour file that changed on disk, so notes are pinned to
--- the text that is there now. A buffer with unsaved edits is left alone.
--- Returns the worktree-relative paths of the buffers left alone; a buffer stays
--- on that list across loads until it is saved or re-read.
--- The FileChangedShell handler answers for Neovim's "file changed" prompt, which
--- would otherwise block every later RPC call from the CLI.
function M.refresh_buffers()
  local group = vim.api.nvim_create_augroup("pr-tour-refresh", { clear = true })
  vim.api.nvim_create_autocmd("FileChangedShell", {
    group = group,
    callback = function(ev)
      local keep = vim.bo[ev.buf].modified
      if keep then state.stale[ev.buf] = true end
      -- A deleted file cannot be reloaded; its buffer is kept either way.
      vim.v.fcs_choice = (keep or vim.v.fcs_reason == "deleted") and "" or "reload"
    end,
  })
  for _, buf in ipairs(vim.api.nvim_list_bufs()) do
    if vim.api.nvim_buf_is_loaded(buf) and state.side_of(vim.api.nvim_buf_get_name(buf)) then
      pcall(vim.cmd, "silent! checktime " .. buf)
    end
  end
  pcall(vim.api.nvim_del_augroup_by_id, group)
  local not_reloaded = {}
  for buf in pairs(state.stale) do
    if vim.api.nvim_buf_is_valid(buf) and vim.bo[buf].modified then
      local _, rel = state.side_of(vim.api.nvim_buf_get_name(buf))
      not_reloaded[#not_reloaded + 1] = rel
    else
      state.stale[buf] = nil
    end
  end
  table.sort(not_reloaded)
  return not_reloaded
end

--- True when the tour tab shows exactly this stop's files and nothing else.
local function layout_intact(stop)
  if not (state.tab and vim.api.nvim_tabpage_is_valid(state.tab)) then return false end
  local expected = 0
  for side, path in pairs(stop.paths) do
    local win = state.wins[side]
    if not (win and vim.api.nvim_win_is_valid(win) and vim.api.nvim_win_get_tabpage(win) == state.tab) then
      return false
    end
    if vim.api.nvim_buf_get_name(vim.api.nvim_win_get_buf(win)) ~= path then return false end
    expected = expected + 1
  end
  local visible = 0
  for _, w in ipairs(vim.api.nvim_tabpage_list_wins(state.tab)) do
    if vim.api.nvim_win_get_config(w).relative == "" then visible = visible + 1 end
  end
  return visible == expected
end

-- `only` relies on 'hidden' (Neovim's default) to keep modified buffers alive.
local function reset_windows()
  vim.cmd("diffoff!")
  vim.cmd("silent! only")
  return vim.api.nvim_get_current_win()
end

local function build_layout(stop)
  local first = reset_windows()
  if stop.view == "split" then
    -- Head is read first: the first file read starts a language server rooted in
    -- its worktree and later files join it, so the shared server is rooted in
    -- head, which outlives the tour. Base still ends up as the left pane.
    open_in(first, stop.paths.head)
    vim.cmd("leftabove vsplit")
    local second = vim.api.nvim_get_current_win()
    open_in(second, stop.paths.base)
    state.wins = { base = second, head = first }
    for _, w in ipairs({ first, second }) do
      vim.api.nvim_win_call(w, function() vim.cmd("diffthis") end)
    end
  else
    open_in(first, stop.paths[stop.focus])
    state.wins = { [stop.focus] = first }
  end
end

--- The text of the bar above a tour pane: which side its file is on. Neovim calls
--- this (through the winbar option) with the pane's window current, so the label
--- follows the buffer when the reviewer moves to another file in the same pane.
function M.winbar()
  if not state.real_roots.base then return "" end
  local side, rel = state.side_of(vim.api.nvim_buf_get_name(0))
  if not side then return "" end
  local name = rel:gsub("%%", "%%%%")
  if side == "head" then return "%#PrTourAfter#AFTER%* · " .. name end
  local at = state.base_sha and (" @ " .. state.base_sha) or ""
  return "%#PrTourBefore#BEFORE%* · " .. name .. at
end

local WINBAR = "%{%v:lua.require'pr-tour.render'.winbar()%}"

--- Put the side label on every tour pane, or take it off when the tour has no
--- before-side (`on` false also takes it off, for clear). Taking it off removes
--- only the window's own value, so the reviewer's global winbar shows again.
function M.label_windows(on)
  if not (state.tab and vim.api.nvim_tabpage_is_valid(state.tab)) then return end
  local wanted = on ~= false and state.real_roots.base ~= nil
  for _, win in ipairs(vim.api.nvim_tabpage_list_wins(state.tab)) do
    if vim.api.nvim_win_get_config(win).relative == "" then
      if wanted then
        vim.api.nvim_set_option_value("winbar", WINBAR, { scope = "local", win = win })
      else
        vim.api.nvim_win_call(win, function() vim.cmd("set winbar<") end)
      end
    end
  end
end

--- Open one file full-width in the tour tab (used by jump). Returns its window.
function M.show_single(path, side)
  M.ensure_tab()
  local win = reset_windows()
  open_in(win, path)
  state.wins = { [side] = win }
  M.label_windows()
  return win
end

local function wrap(text, width)
  local out, cur = {}, ""
  for word in text:gmatch("%S+") do
    if cur == "" then
      cur = word
    elseif vim.fn.strdisplaywidth(cur .. " " .. word) <= width then
      cur = cur .. " " .. word
    else
      out[#out + 1] = cur
      cur = word
    end
  end
  if cur ~= "" then out[#out + 1] = cur end
  return out
end

--- `text` cut to at most `width` display cells, ending in "…" when cut.
--- Counts characters, not bytes, so multibyte text is never split mid-character.
function M.fit(text, width)
  if vim.fn.strdisplaywidth(text) <= width then return text end
  local out, used = "", 0
  for i = 0, vim.fn.strcharlen(text) - 1 do
    local ch = vim.fn.strcharpart(text, i, 1)
    local w = vim.fn.strdisplaywidth(ch)
    if used + w > width - 1 then break end
    out, used = out .. ch, used + w
  end
  return out .. "…"
end

--- A note as shown on screen ("◀ text" or "◆ [sev] text") and its highlight group.
function M.note_label(note)
  if note.kind == "finding" then
    return ("◆ [%s] %s"):format(note.severity, note.text), "PrTourFinding"
  end
  return "◀ " .. note.text, "PrTourNote"
end

-- Narrowest a trimmed note gets, even when the line leaves less room.
local MIN_TRIMMED = 12

--- Pin a note at end of line. When it is wider than the space left: on a split
--- stop it is trimmed with "…" (virtual lines would shift one diff pane against
--- the other); elsewhere it wraps onto virtual lines below. Every note is
--- recorded in state.notes so gL and the cursor echo can show it in full.
--- `opts` is the mark's existing extmark (its id, and its sign if it has one),
--- which this call completes with the note's text.
local function place_note(buf, win, note, trim, opts)
  local label, hl = M.note_label(note)
  local row = note.line - 1
  local info = vim.fn.getwininfo(win)[1]
  local text_width = info.width - info.textoff
  local line_text = vim.api.nvim_buf_get_lines(buf, row, row + 1, false)[1] or ""
  local room = text_width - vim.fn.strdisplaywidth(line_text) - 2
  local fits = vim.fn.strdisplaywidth(label) <= room
  state.notes[buf] = state.notes[buf] or {}
  state.notes[buf][note.line] = state.notes[buf][note.line] or {}
  table.insert(state.notes[buf][note.line], { label = label, hl = hl, trimmed = trim and not fits })
  if fits or trim then
    opts.virt_text = { { fits and label or M.fit(label, math.max(room, MIN_TRIMMED)), hl } }
    opts.virt_text_pos = "eol"
  else
    opts.virt_lines = {}
    for _, l in ipairs(wrap(label, math.max(text_width - 4, 20))) do
      opts.virt_lines[#opts.virt_lines + 1] = { { "    " .. l, hl } }
    end
  end
  vim.api.nvim_buf_set_extmark(buf, M.ns, row, 0, opts)
end

--- The sign-column mark for a noted line: a diamond for a finding, a bar for an
--- explanation.
local function sign_opts(note)
  if note.kind == "finding" then return { sign_text = "◆", sign_hl_group = "PrTourFinding" } end
  return { sign_text = "▎", sign_hl_group = "PrTourNoteSign" }
end

--- Open any closed fold holding `row` in `win`. Diff mode folds unchanged
--- regions away from hunks, and setting the cursor does not open them.
local function reveal(win, row)
  local count = vim.api.nvim_buf_line_count(vim.api.nvim_win_get_buf(win))
  row = math.max(1, math.min(row, count))
  vim.api.nvim_win_call(win, function()
    if vim.fn.foldclosed(row) ~= -1 then vim.cmd(row .. "foldopen!") end
  end)
end

--- Draw the focus range and notes for `stop` into the current layout.
local function decorate(stop)
  M.clear_marks()
  local pending = {} -- notes whose sign is placed and whose text is not yet
  for side, win in pairs(state.wins) do
    local buf = vim.api.nvim_win_get_buf(win)
    state.decorated[buf] = true
    if side == stop.focus then
      for row = stop.line - 1, stop.endLine - 1 do
        vim.api.nvim_buf_set_extmark(buf, M.ns, row, 0, { line_hl_group = "PrTourFocus" })
      end
    end
    reveal(win, stop.line)
    -- One mark per line in the sign column: a finding's wins over an explanation's.
    local marked = {}
    for _, note in ipairs(stop.notes) do
      if note.side == side and note.kind == "finding" then marked[note.line] = true end
    end
    for _, note in ipairs(stop.notes) do
      if note.side == side then
        local opts = (note.kind == "finding" or not marked[note.line]) and sign_opts(note) or {}
        marked[note.line] = true
        opts.id = vim.api.nvim_buf_set_extmark(buf, M.ns, note.line - 1, 0, opts)
        pending[#pending + 1] = { buf = buf, win = win, note = note, opts = opts }
        reveal(win, note.line)
      end
    end
  end
  -- A note is fitted to the space left on its line. The first sign in a window
  -- opens the sign column and narrows that space, but only once the screen is
  -- redrawn, so the signs go in first and the text is fitted after.
  if #pending > 0 then vim.cmd("redraw") end
  for _, p in ipairs(pending) do
    place_note(p.buf, p.win, p.note, stop.view == "split", p.opts)
  end
end

--- Re-draw the current stop's pins without moving the cursor (after a resize).
function M.redecorate()
  if not (state.tour and state.index > 0) or state.away then return end
  local stop = state.tour.stops[state.index]
  if layout_intact(stop) then decorate(stop) end
end

--- Render stop `index` of the loaded tour and put the cursor on its focus line.
function M.show(index)
  local stop = state.tour.stops[index]
  state.index = index
  state.away = false
  state.note_index = 0
  M.ensure_tab()
  if not layout_intact(stop) then build_layout(stop) end
  M.label_windows()
  decorate(stop)
  local win = state.wins[stop.focus]
  vim.api.nvim_set_current_win(win)
  vim.api.nvim_win_set_cursor(win, { stop.line, 0 })
  vim.cmd("normal! zvzz")
  state.shown_at = win .. ":" .. stop.line
  -- Truncated to the echo area: an overlong message raises a hit-enter prompt,
  -- which would block every later RPC call from the CLI.
  -- The note count comes before the title so truncation never hides it.
  local count = #stop.notes .. " notes"
  if #stop.notes == 0 then
    count = "no notes"
  elseif #stop.notes == 1 then
    count = "1 note"
  end
  local msg = ("pr-tour %d/%d · %s: %s"):format(index, #state.tour.stops, count, stop.title)
  vim.api.nvim_echo({ { M.fit(msg, math.max(vim.v.echospace - 1, 10)) } }, false, {})
end

return M
