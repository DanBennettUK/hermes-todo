const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('path')
const React = require('react')
const { jsx, jsxs } = require('react/jsx-runtime')
const { create, act } = require('react-test-renderer')

// Names exported by Hermes Desktop apps/desktop/src/lib/icons.ts.
// ArrowDown is not one of them. A Proxy would hide that and let CI pass.
const HOST_ICONS = [
  'ArrowBarToDown',
  'ArrowBarToUp',
  'ArrowUp',
  'ArrowUpRight',
  'Check',
  'CheckCircle2',
  'ChevronDown',
  'ChevronRight',
  'ChevronUp',
  'MessageCircle',
  'MoreHorizontal',
  'RefreshCw',
  'Save',
  'X'
]

function setup(board, hostProfile = 'work', pinnedProfile = '') {
  const old = { setTimeout, clearTimeout, window: global.window, document: global.document }
  global.window = {
    addEventListener() {},
    removeEventListener() {}
  }
  const body = {
    style: { userSelect: '' },
    appendChild(node) { node.parentNode = body },
    removeChild(node) { node.parentNode = null }
  }
  global.document = {
    body,
    createElement: () => ({ style: {}, parentNode: null }),
    querySelector: () => null,
    querySelectorAll: () => []
  }
  const widgets = tag => ({ children, ...props }) => React.createElement(tag, {
    onClick: props.onClick,
    onChange: props.onChange,
    disabled: props.disabled,
    value: props.value,
    type: props.type,
    'aria-label': props['aria-label']
  }, children)
  const icons = {}
  for (const name of HOST_ICONS) {
    icons[name] = () => jsx('span', { 'data-icon': name })
  }
  const host = {
    state: {
      profile: { get: () => hostProfile },
      gateway: { get: () => 'open' },
      activeSessionId: { get: () => 'session-1' },
      cwd: { get: () => '' },
      model: { get: () => '' }
    },
    notify() {},
    notifyError() {},
    navigate() {},
    openSession: async () => {},
    request: async () => ({}),
    openWorkspace(id, options) {
      return () => options.onClose?.()
    }
  }
  const stored = new Map()
  const ctx = {
    storage: {
      get(key, fallback) { return stored.has(key) ? stored.get(key) : fallback },
      set(key, value) { stored.set(key, value) }
    },
    rest: async () => board
  }
  const sdk = {
    Button: widgets('button'),
    Input: widgets('input'),
    EmptyState: widgets('div'),
    SegmentedControl: widgets('nav'),
    Tip: ({ children }) => children,
    PALETTE_AREA: 'palette',
    cn: (...values) => values.filter(Boolean).join(' '),
    haptic() {},
    host,
    icons,
    useValue: value => value.get(),
    useQuery: () => ({
      data: board,
      isPending: false,
      isSuccess: true,
      isError: false,
      error: null,
      refetch: async () => board
    }),
    useQueryClient() {
      return { setQueryData() {}, cancelQueries() {}, invalidateQueries() {} }
    }
  }
  const source = fs.readFileSync(path.resolve(__dirname, '../../desktop-plugin/hermes-todo/plugin.js'), 'utf8')
    .replace(/import[\s\S]*?from ['"][^'"]+['"]\s*/g, '')
    .replace('export default {', 'const plugin = {')
    .replace("const PINNED_PROFILE = ''", `const PINNED_PROFILE = ${JSON.stringify(pinnedProfile)}`)
  const scope = { ...sdk, ...React, jsx, jsxs }
  const code = new Function(...Object.keys(scope), `${source}\nreturn { TodoPane, SubtaskEditor, plugin }`)
  const loaded = code(...Object.values(scope))
  const roots = []
  return {
    ...loaded,
    ctx,
    host,
    mount(component, props) {
      let root
      act(() => { root = create(jsx(component, props)) })
      roots.push(root)
      return root
    },
    cleanup() {
      act(() => roots.forEach(root => root.unmount()))
      global.setTimeout = old.setTimeout
      global.clearTimeout = old.clearTimeout
      global.window = old.window
      global.document = old.document
    }
  }
}

const categorizedBoard = {
  version: 7,
  revision: 3,
  tasks: [{
    id: 'task-1',
    title: 'Ship the notes',
    status: 'open',
    plan: 'today',
    category: 'today',
    estimate: 25,
    position: 1024,
    subtasks: [{ id: 'sub-1', title: 'Check the list', done: false }]
  }]
}

function textOf(root) {
  return JSON.stringify(root.toJSON())
}

test('an empty board still paints the Todo pane', () => {
  const env = setup({ version: 7, revision: 0, tasks: [] })
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    const painted = textOf(root)
    assert.match(painted, /Todo/)
    assert.match(painted, /Capture a task to Inbox/)
    assert.match(painted, /Shared with Hermes/)
    assert.doesNotMatch(painted, /Ship the notes/)
  } finally {
    env.cleanup()
  }
})

function containsText(value, label, seen = new Set()) {
  if (typeof value === 'string' || typeof value === 'number') return String(value).includes(label)
  if (!value || typeof value !== 'object' || seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) return value.some(item => containsText(item, label, seen))
  return containsText(value.props && value.props.children, label, seen)
}

function button(root, label) {
  return root.root.findAllByType('button').find(node =>
    node.props['aria-label'] === label || containsText(node.props.children, label))
}

test('a categorized task paints its title and move-later control on the host icon set', () => {
  const env = setup(categorizedBoard)
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    const painted = textOf(root)
    assert.match(painted, /Ship the notes/)
    assert.match(painted, /Move task later/)
    assert.match(painted, /"v0\.2\.1 · Shared with Hermes"/)
    act(() => button(root, 'Plan, status and due date').props.onClick())
    assert.ok(button(root, 'Save'))
    act(() => root.root.findByType('nav').props.onChange('subs'))
    assert.match(textOf(root), /Move subtask Check the list later/)
    const subs = env.mount(env.SubtaskEditor, {
      task: categorizedBoard.tasks[0],
      reorderSubtask() {}
    })
    assert.match(textOf(subs), /Move subtask Check the list later/)
  } finally {
    env.cleanup()
  }
})

test('the pane shows and starts Hermes on the profile named by the board', async () => {
  const board = {
    ...categorizedBoard,
    tasks: categorizedBoard.tasks.map(task => ({ ...task, subtasks: [] })),
    todoProfile: 'work'
  }
  const env = setup(board, 'field')
  const calls = []
  env.host.request = async (method, params) => {
    calls.push({ method, params })
    if (method === 'session.create') return { session_id: 'runtime-1', stored_session_id: 'stored-1' }
    return {}
  }
  env.ctx.rest = async () => ({
    revision: 4,
    task: { ...board.tasks[0], sessionId: 'stored-1', sessionState: 'active' }
  })
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    assert.match(textOf(root), /v0\.2\.1 · Shared with Hermes · work/)
    await act(async () => { button(root, 'Start Now').props.onClick() })
    for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve() })
    const created = calls.find(call => call.method === 'session.create')
    assert.equal(created.params.profile, 'work')
  } finally {
    env.cleanup()
  }
})

test('a board profile that is not a profile id leaves the desktop profile in place', async () => {
  const board = { ...categorizedBoard, todoProfile: '../nope' }
  const env = setup(board, 'field')
  const calls = []
  env.host.request = async (method, params) => {
    calls.push({ method, params })
    if (method === 'session.create') return { session_id: 'runtime-1', stored_session_id: 'stored-1' }
    return {}
  }
  env.ctx.rest = async () => ({ revision: 4, task: { ...board.tasks[0], sessionId: 'stored-1', sessionState: 'active' } })
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    assert.match(textOf(root), /"v0\.2\.1 · Shared with Hermes"/)
    assert.doesNotMatch(textOf(root), /nope/)
    await act(async () => { button(root, 'Start Now').props.onClick() })
    for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve() })
    const created = calls.find(call => call.method === 'session.create')
    assert.equal(created.params.profile, 'field')
  } finally {
    env.cleanup()
  }
})

// -- Start Now and bot mode ---------------------------------------------------

async function flush() {
  for (let i = 0; i < 8; i += 1) await act(async () => { await Promise.resolve() })
}

function startNowEnv({
  stored = {},
  hostProfile = 'field',
  task = {},
  todoProfile,
  pinnedProfile = '',
  profileRoutes,
  requestProfile = false
} = {}) {
  const board = {
    ...categorizedBoard,
    tasks: categorizedBoard.tasks.map(item => ({ ...item, subtasks: [], ...task })),
    ...(todoProfile ? { todoProfile } : {})
  }
  const env = setup(board, hostProfile, pinnedProfile)
  for (const [key, value] of Object.entries(stored)) env.ctx.storage.set(key, value)
  const rpc = []
  const routeCalls = []
  const profileRpc = []
  const retains = []
  const releases = []
  const order = []
  const opened = []
  const notices = []
  const errors = []
  const rest = []
  const navigations = []
  env.rpc = rpc
  env.routeCalls = routeCalls
  env.profileRpc = profileRpc
  env.retains = retains
  env.releases = releases
  env.order = order
  env.opened = opened
  env.notices = notices
  env.errors = errors
  env.rest = rest
  env.navigations = navigations
  env.responses = {
    'session.list': { sessions: [{ id: 'bot-chat-1', title: 'Bot Chat', hidden: true }] },
    'session.resume': { session_id: 'runtime-bot-1' },
    'prompt.submit': { status: 'queued' },
    'session.create': { session_id: 'runtime-1', stored_session_id: 'stored-1' }
  }
  env.host.request = async (method, params) => {
    rpc.push({ method, params })
    order.push(`request:${method}`)
    const answer = env.responses[method]
    if (answer instanceof Error) throw answer
    return answer ?? {}
  }
  if (profileRoutes !== undefined) {
    env.host.profileRoutes = async () => {
      routeCalls.push(true)
      return profileRoutes
    }
  }
  if (requestProfile) {
    // A Desktop with the profile-routing API. requestProfile records the route
    // descriptor it dialed; retainProfile returns an idempotent release.
    env.host.requestProfile = async (route, method, params) => {
      profileRpc.push({ route, method, params })
      order.push(method)
      const answer = env.responses[method]
      if (answer instanceof Error) throw answer
      return answer ?? {}
    }
    env.host.retainProfile = async (route, options) => {
      retains.push({ route, options })
      order.push('retain')
      return () => {
        releases.push(route)
        order.push('release')
      }
    }
  }
  env.host.openSession = async (id, options) => { opened.push({ id, options }) }
  env.host.navigate = path => navigations.push(path)
  env.host.notify = notice => notices.push(notice)
  env.host.notifyError = (error, message) => errors.push({ error, message })
  env.ctx.rest = async (path, options) => {
    rest.push({ path, options })
    return { revision: 9, task: { ...board.tasks[0], plan: 'now', ...(path.includes('/session') ? { sessionId: 'stored-1', sessionState: 'active' } : {}) } }
  }
  return env
}

const methods = env => env.rpc.map(call => call.method)

test('each open task shows exactly one Start Now button and no legacy labels', () => {
  const env = startNowEnv()
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    const painted = textOf(root)
    const starts = root.root.findAllByType('button').filter(node => containsText(node.props.children, 'Start Now'))
    assert.equal(starts.length, 1)
    for (const legacy of ['Work with Hermes', 'Resume with Hermes', 'Open linked session', 'Start now']) {
      assert.doesNotMatch(painted, new RegExp(legacy))
    }
  } finally {
    env.cleanup()
  }
})

test('the palette registers a persisted bot mode toggle', async () => {
  const env = startNowEnv()
  try {
    const rows = []
    env.ctx.register = row => rows.push(row)
    env.ctx.onDispose = () => {}
    env.plugin.register(env.ctx)
    const row = rows.find(item => item.area === 'palette' && item.data.id === 'hermes-todo.bot-mode')
    assert.ok(row, 'bot mode palette row')
    assert.equal(row.data.detail(), 'off')
    row.data.run()
    assert.equal(row.data.detail(), 'on')
    assert.equal(env.ctx.storage.get('bot-mode', false), true)
    // A reloaded plugin (a new context over the same storage) reads the saved choice.
    const reloaded = { ...env.ctx, register: row => rows.push(row) }
    env.plugin.register(reloaded)
    const again = rows.filter(item => item.data.id === 'hermes-todo.bot-mode').at(-1)
    assert.equal(again.data.detail(), 'on')
    again.data.run()
    assert.equal(env.ctx.storage.get('bot-mode', true), false)
    assert.ok(rows.some(item => item.data.id === 'hermes-todo.open'))
  } finally {
    env.cleanup()
  }
})

test('bot mode posts a queued handover to the existing Bot Chat and never creates or links a session', async () => {
  const env = startNowEnv({ stored: { 'bot-mode': true } })
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    assert.match(textOf(root), /Bot mode on · eevee/)
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.deepEqual(methods(env), ['session.list', 'session.resume', 'prompt.submit'])
    assert.deepEqual(env.rpc[0].params, { profile: 'eevee', title: 'Bot Chat', limit: 200, include_hidden: true })
    assert.deepEqual(env.rpc[1].params, { session_id: 'bot-chat-1', profile: 'eevee' })
    assert.equal(env.rpc[2].params.session_id, 'runtime-bot-1')
    assert.equal(env.rpc[2].params.profile, 'eevee')
    assert.equal(env.rpc[2].params.queued, true)
    assert.match(env.rpc[2].params.text, /Hermes Todo task ID: task-1/)
    assert.match(env.rpc[2].params.text, /Task: Ship the notes/)
    assert.equal(env.opened.length, 1)
    assert.equal(env.opened[0].id, 'bot-chat-1')
    assert.deepEqual(env.opened[0].options, {
      profile: 'eevee',
      workspaceOwnerKey: 'bot:eevee',
      intent: 'tab',
      workspaceMode: 'bots',
      tabTitle: 'Bot Chat',
      awaitHydration: true,
      forceResume: true
    })
    assert.deepEqual(env.navigations, [])
    // The task is promoted to Now but the shared chat is never linked onto it.
    const promoted = env.rest.filter(call => call.options.method === 'PATCH')
    assert.equal(promoted.length, 1)
    assert.equal(promoted[0].options.body.plan, 'now')
    assert.equal(env.rest.some(call => call.path.includes('/session')), false)
    assert.deepEqual(env.errors, [])
  } finally {
    env.cleanup()
  }
})

// Dan's remote is a shared-primary, multi-source registry: a bare profile name
// is ambiguous there and host.requestProfile throws unless it gets a route
// descriptor from host.profileRoutes().
const BOT_ROUTE = Object.freeze({ connectionId: 'ssh-ams', mode: 'remote', profile: 'eevee', targetProfile: 'eevee' })

test('bot mode dials the profile route descriptor for the lookup, resume and submit', async () => {
  const env = startNowEnv({ stored: { 'bot-mode': true }, profileRoutes: [BOT_ROUTE], requestProfile: true })
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.equal(env.routeCalls.length, 1, 'the route list is read once for the sequence')
    assert.deepEqual(env.profileRpc.map(call => call.method), ['session.list', 'session.resume', 'prompt.submit'])
    assert.deepEqual(env.profileRpc.map(call => call.route), [BOT_ROUTE, BOT_ROUTE, BOT_ROUTE])
    assert.deepEqual(env.profileRpc[0].params, { title: 'Bot Chat', limit: 200, include_hidden: true, profile: 'eevee' })
    assert.deepEqual(env.profileRpc[1].params, { session_id: 'bot-chat-1', profile: 'eevee' })
    assert.equal(env.profileRpc[2].params.session_id, 'runtime-bot-1')
    assert.equal(env.profileRpc[2].params.profile, 'eevee')
    assert.equal(env.profileRpc[2].params.queued, true)
    // A bare profile string never reaches host.request on this topology, and
    // the whole sequence stays on the one resolved route.
    assert.deepEqual(env.rpc, [])
    assert.equal(env.opened.length, 1)
    assert.deepEqual(env.errors, [])
  } finally {
    env.cleanup()
  }
})

test('a route that targets another backend profile stamps that backend profile in the params', async () => {
  const aliasRoute = { connectionId: 'ssh-ams', mode: 'remote', profile: 'eevee', targetProfile: 'default' }
  const env = startNowEnv({ stored: { 'bot-mode': true }, profileRoutes: [aliasRoute], requestProfile: true })
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.deepEqual(env.profileRpc.map(call => call.route), [aliasRoute, aliasRoute, aliasRoute])
    assert.deepEqual(env.profileRpc.map(call => call.params.profile), ['default', 'default', 'default'])
    assert.equal(env.opened[0].options.profile, 'eevee', 'the Bot workspace keeps the profile the user picked')
  } finally {
    env.cleanup()
  }
})

test('bot mode falls back to host.request with params.profile when the host has no route descriptor', async () => {
  // The SSH shared-primary socket honours params.profile for resume and submit,
  // the same way session.list and bot-mode-off session.create already do.
  const env = startNowEnv({ stored: { 'bot-mode': true } })
  assert.equal(env.host.profileRoutes, undefined)
  assert.equal(env.host.requestProfile, undefined)
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.deepEqual(methods(env), ['session.list', 'session.resume', 'prompt.submit'])
    assert.deepEqual(env.rpc[0].params, { profile: 'eevee', title: 'Bot Chat', limit: 200, include_hidden: true })
    assert.deepEqual(env.rpc[1].params, { session_id: 'bot-chat-1', profile: 'eevee' })
    assert.equal(env.rpc[2].params.profile, 'eevee')
    assert.equal(env.rpc[2].params.queued, true)
    assert.deepEqual(env.retains, [], 'no route, so nothing to retain')
    assert.deepEqual(env.errors, [])
    assert.equal(env.opened.length, 1)
  } finally {
    env.cleanup()
  }
})

test('bot mode falls back to params.profile when no route matches the profile', async () => {
  const otherRoute = { connectionId: 'local', mode: 'local', profile: 'work', targetProfile: 'work' }
  const env = startNowEnv({ stored: { 'bot-mode': true }, profileRoutes: [otherRoute], requestProfile: true })
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.deepEqual(env.profileRpc, [], 'no route is guessed for another profile')
    assert.deepEqual(methods(env), ['session.list', 'session.resume', 'prompt.submit'])
    assert.deepEqual(env.rpc.map(call => call.params.profile), ['eevee', 'eevee', 'eevee'])
    assert.deepEqual(env.retains, [])
    assert.deepEqual(env.errors, [])
  } finally {
    env.cleanup()
  }
})

test('bot mode picks the route on the active connection when two sources serve the profile', async () => {
  const localRoute = { connectionId: 'local', mode: 'local', profile: 'eevee', targetProfile: 'eevee' }
  const remoteRoute = { connectionId: 'ssh-ams', mode: 'remote', profile: 'eevee', targetProfile: 'eevee' }
  const env = startNowEnv({ stored: { 'bot-mode': true }, profileRoutes: [remoteRoute, localRoute], requestProfile: true })
  env.host.state.connectionId = { get: () => 'local' }
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.deepEqual(env.profileRpc.map(call => call.route), [localRoute, localRoute, localRoute])
    assert.deepEqual(env.errors, [])
  } finally {
    env.cleanup()
  }
})

test('bot mode falls back instead of guessing when two sources serve the profile and none is active', async () => {
  const localRoute = { connectionId: 'local', mode: 'local', profile: 'eevee', targetProfile: 'eevee' }
  const remoteRoute = { connectionId: 'ssh-ams', mode: 'remote', profile: 'eevee', targetProfile: 'eevee' }
  const env = startNowEnv({ stored: { 'bot-mode': true }, profileRoutes: [remoteRoute, localRoute], requestProfile: true })
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.deepEqual(env.profileRpc, [], 'an ambiguous owner is not guessed')
    assert.deepEqual(methods(env), ['session.list', 'session.resume', 'prompt.submit'])
    assert.deepEqual(env.errors, [])
  } finally {
    env.cleanup()
  }
})

test('bot mode releases the retained route once the handover has posted', async () => {
  const env = startNowEnv({ stored: { 'bot-mode': true }, profileRoutes: [BOT_ROUTE], requestProfile: true })
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.deepEqual(env.retains, [{ route: BOT_ROUTE, options: { spawnPriority: 'foreground' } }])
    assert.deepEqual(env.releases, [BOT_ROUTE])
    assert.deepEqual(env.order, ['session.list', 'retain', 'session.resume', 'prompt.submit', 'release'])
  } finally {
    env.cleanup()
  }
})

for (const failing of ['session.resume', 'prompt.submit']) {
  test(`bot mode releases the retained route when ${failing} fails`, async () => {
    const env = startNowEnv({ stored: { 'bot-mode': true }, profileRoutes: [BOT_ROUTE], requestProfile: true })
    env.responses[failing] = new Error('4009 session busy')
    try {
      const root = env.mount(env.TodoPane, { ctx: env.ctx })
      await act(async () => { button(root, 'Start Now').props.onClick() })
      await flush()
      assert.deepEqual(env.retains, [{ route: BOT_ROUTE, options: { spawnPriority: 'foreground' } }])
      assert.deepEqual(env.releases, [BOT_ROUTE])
      assert.equal(env.order.at(-1), 'release', 'release runs even though the post failed')
      assert.equal(env.errors.length, 1)
      assert.match(env.errors[0].message, /nothing was sent/)
      assert.equal(env.opened.length, 0)
    } finally {
      env.cleanup()
    }
  })
}

test('a desktop profile pin beats the server profile and the ambient profile', async () => {
  const saved = startNowEnv({
    stored: { 'bot-mode': true, 'bot-mode-profile': 'Ops' },
    todoProfile: 'work',
    hostProfile: 'field',
    pinnedProfile: 'eevee'
  })
  try {
    const root = saved.mount(saved.TodoPane, { ctx: saved.ctx })
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.equal(saved.rpc[0].params.profile, 'ops')
    assert.equal(saved.opened[0].options.profile, 'ops')
  } finally {
    saved.cleanup()
  }
  const pinned = startNowEnv({ stored: { 'bot-mode': true }, todoProfile: 'work', hostProfile: 'field', pinnedProfile: 'eevee' })
  try {
    const root = pinned.mount(pinned.TodoPane, { ctx: pinned.ctx })
    assert.match(textOf(root), /Bot mode on · eevee/)
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.equal(pinned.rpc[0].params.profile, 'eevee')
    assert.notEqual(pinned.rpc[0].params.profile, 'field')
  } finally {
    pinned.cleanup()
  }
  const dedicated = startNowEnv({ todoProfile: 'work', hostProfile: 'field', pinnedProfile: 'eevee' })
  try {
    const root = dedicated.mount(dedicated.TodoPane, { ctx: dedicated.ctx })
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.equal(dedicated.rpc[0].params.profile, 'eevee')
    assert.equal(dedicated.opened[0].options.profile, 'eevee')
  } finally {
    dedicated.cleanup()
  }
})

test('bot mode uses the saved profile, then the board pin, never the ambient profile', async () => {
  const saved = startNowEnv({ stored: { 'bot-mode': true, 'bot-mode-profile': 'Ops' }, todoProfile: 'work', hostProfile: 'field' })
  try {
    const root = saved.mount(saved.TodoPane, { ctx: saved.ctx })
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.equal(saved.rpc[0].params.profile, 'ops')
    assert.equal(saved.opened[0].options.workspaceOwnerKey, 'bot:ops')
  } finally {
    saved.cleanup()
  }
  const pinned = startNowEnv({ stored: { 'bot-mode': true }, todoProfile: 'work', hostProfile: 'field' })
  try {
    const root = pinned.mount(pinned.TodoPane, { ctx: pinned.ctx })
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.equal(pinned.rpc[0].params.profile, 'work')
  } finally {
    pinned.cleanup()
  }
})

test('bot mode opens the compaction tip but resumes and posts through the same chat', async () => {
  const env = startNowEnv({ stored: { 'bot-mode': true } })
  env.responses['session.list'] = { sessions: [{ id: 'bot-chat-1', title: 'Bot Chat', resolved_id: 'bot-chat-tip' }] }
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.equal(env.rpc[1].params.session_id, 'bot-chat-tip')
    assert.equal(env.opened[0].id, 'bot-chat-tip')
  } finally {
    env.cleanup()
  }
})

for (const [name, response] of [
  ['the lookup fails', new Error('gateway restarting')],
  ['the lookup is empty', { sessions: [] }],
  ['no row is titled exactly Bot Chat', { sessions: [{ id: 'other-1', title: 'Bot Chat 2' }, { id: 'other-2', title: 'bot chat' }] }],
  ['two different chats claim the title', { sessions: [{ id: 'a', title: 'Bot Chat' }, { id: 'b', title: 'Bot Chat' }] }]
]) {
  test(`bot mode fails closed when ${name}`, async () => {
    const env = startNowEnv({ stored: { 'bot-mode': true } })
    env.responses['session.list'] = response
    try {
      const root = env.mount(env.TodoPane, { ctx: env.ctx })
      await act(async () => { button(root, 'Start Now').props.onClick() })
      await flush()
      assert.deepEqual(methods(env), ['session.list'])
      assert.equal(env.opened.length, 0)
      assert.equal(env.rest.length, 0, 'the task is not promoted when the chat cannot be found')
      assert.equal(env.errors.length, 1)
      assert.match(env.errors[0].message, /Could not start this task/)
      assert.match(env.errors[0].error.message, /Not (creating a new chat|guessing)/)
    } finally {
      env.cleanup()
    }
  })
}

test('bot mode reports a failed post and does not open or create anything', async () => {
  const env = startNowEnv({ stored: { 'bot-mode': true } })
  env.responses['prompt.submit'] = new Error('4009 session busy')
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.equal(methods(env).includes('session.create'), false)
    assert.equal(env.opened.length, 0)
    assert.equal(env.errors.length, 1)
    assert.match(env.errors[0].message, /nothing was sent/)
  } finally {
    env.cleanup()
  }
})

test('bot mode refuses on a Desktop that cannot open sessions, before any request', async () => {
  const env = startNowEnv({ stored: { 'bot-mode': true } })
  env.host.openSession = undefined
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.deepEqual(env.rpc, [])
    assert.deepEqual(env.navigations, [])
    assert.match(env.notices.at(-1).message, /Update Hermes Desktop/)
  } finally {
    env.cleanup()
  }
})

test('bot mode off starts a hidden dedicated session, links it and opens it as a bot tab', async () => {
  const env = startNowEnv({ todoProfile: 'work' })
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    await act(async () => { button(root, 'Start Now').props.onClick() })
    await flush()
    assert.deepEqual(methods(env), ['session.create', 'prompt.submit'])
    assert.equal(env.rpc[0].params.hidden, true)
    assert.equal(env.rpc[0].params.profile, 'work')
    assert.match(env.rpc[1].params.text, /Start a dedicated work session/)
    assert.equal(env.rpc[1].params.queued, undefined)
    assert.equal(env.rest.some(call => call.path.endsWith('/session?envelope=result')), true)
    assert.deepEqual(env.opened, [{
      id: 'stored-1',
      options: { profile: 'work', workspaceOwnerKey: 'bot:work', intent: 'tab', workspaceMode: 'bots', tabTitle: 'Ship the notes' }
    }])
    assert.deepEqual(env.navigations, [])
  } finally {
    env.cleanup()
  }
})

test('a task with an active linked session reopens it in either mode instead of starting a second', async () => {
  for (const botMode of [false, true]) {
    const env = startNowEnv({
      stored: { 'bot-mode': botMode },
      task: { sessionId: 'linked-1', sessionState: 'active', plan: 'now' }
    })
    try {
      const root = env.mount(env.TodoPane, { ctx: env.ctx })
      assert.doesNotMatch(textOf(root), /Resume with Hermes|Open linked session/)
      await act(async () => { button(root, 'Start Now').props.onClick() })
      await flush()
      assert.deepEqual(env.rpc, [])
      assert.equal(env.opened.length, 1)
      assert.equal(env.opened[0].id, 'linked-1')
      assert.equal(env.opened[0].options.intent, 'tab')
      assert.equal(env.opened[0].options.workspaceMode, 'bots')
      assert.deepEqual(env.navigations, [])
    } finally {
      env.cleanup()
    }
  }
})

test('the footer toggle flips bot mode and shows the target profile', async () => {
  const env = startNowEnv()
  try {
    const root = env.mount(env.TodoPane, { ctx: env.ctx })
    assert.match(textOf(root), /Bot mode off/)
    await act(async () => { button(root, 'Toggle bot mode').props.onClick() })
    assert.match(textOf(root), /Bot mode on · eevee/)
    assert.equal(env.ctx.storage.get('bot-mode', false), true)
  } finally {
    env.cleanup()
  }
})
