--- Fixture-only lifecycle driver. Inputs: read-only config, private root, action.
--- Uses the production lifecycle owner; emits full synthetic process evidence and
--- never selects live configuration or reconstructs PID signaling authority.
local config, root, action = assert(arg[1]), assert(arg[2]), assert(arg[3])
vim.g.mkchad_opencode_test_api = true
vim.g.mkchad_opencode_test_server_config = root
  .. "/c/mkchad/opencode-server.json"
dofile(config)
local api = vim.g.mkchad_opencode_test_api
local done, ok, err
local callback = function(success, detail)
  ok, err, done = success, detail, true
end
if action == "start" then
  api.ensure_server(callback)
elseif action == "stop" then
  api.stop_server(callback)
else
  error("unknown fixture action")
end
assert(
  vim.wait(40000, function()
    return done
  end, 10),
  "managed lifecycle deadline"
)
local state = api.read_state()
vim.fn.writefile({
  vim.json.encode({
    ok = ok,
    detail = err,
    state = state,
    paths = api.paths(),
  }),
}, root .. "/" .. action .. ".json")
assert(ok, vim.inspect(err))
vim.cmd("qa!")
