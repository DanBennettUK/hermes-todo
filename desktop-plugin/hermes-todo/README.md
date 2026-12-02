# Todo Desktop plugin

## macOS Desktop installation

Do not infer the Desktop plugin path from a Linux gateway or Hermes profile.
In Hermes Desktop, open **Settings -> Plugins -> Open plugins folder** and use
the local folder that Desktop opens. Install this entire directory so the final
shape is:

```text
<Desktop-local-plugins-root>/hermes-todo/plugin.js
```

Keep exactly one `hermes-todo` directory level. Do not create
`hermes-todo/hermes-todo/plugin.js`, and do not put the Desktop UI plugin in
`<gateway-profile>/plugins`. That directory is the server plugin.

## Linux or profile-local Desktop installation

When Desktop and the Hermes profile are on the same machine, choose the profile
explicitly and derive its home rather than relying on the sticky active profile:

```bash
PROFILE=default
PROFILE_HOME="$(dirname "$(hermes --profile "$PROFILE" config path)")"
```

Install this entire directory as
`$PROFILE_HOME/desktop-plugins/hermes-todo`.

The disk loader executes `plugin.js` as one uncompiled ESM module from a blob
URL. Keep the runtime implementation in `plugin.js`; do not add relative
imports such as `./work-prompt.mjs`, because that base URL is not hierarchical.

## Pinned profile override

Desktop bot mode does not scope the ambient `host.state.profile` to the profile
this pane serves. `plugin.js` carries an explicit pin:

```js
const PINNED_PROFILE = ''
```

Leave it empty to keep the previous cache-key behaviour. Board and history
queries follow the ambient profile. Set it to a profile id such as `'eevee'`
to pin those query keys to that id. After you edit the pin, choose **Reload
desktop plugins** so the renderer evaluates `plugin.js` again.

Start Now uses that pin when it names a profile. Otherwise a dedicated session
uses the server profile on the board (`HERMES_TODO_PROFILE`, returned as
`todoProfile`), then the ambient profile. Bot mode never uses the ambient
profile. It uses the `bot-mode-profile` storage key, then this pin, then
`todoProfile`, then `eevee`.

The server pin still chooses the database. Set `HERMES_TODO_PROFILE` to the
same id when you set `PINNED_PROFILE`. The repository README has the id rules.
Leave the variable unset to keep the active profile home.

Install and enable the matching server plugin in the same profile first. Then:

1. select that profile in Hermes Desktop;
2. run **Reload desktop plugins**;
3. if the server plugin was installed after Desktop connected, open connection
   settings and choose **Save and Reconnect** so Desktop stops the cached backend
   and starts a fresh process that mounts the Python API routes;
4. require **Shared with Hermes** and a matching profile-explicit CLI count.

To keep the board database on one profile while Desktop is connected to another, set `HERMES_TODO_PROFILE` for the Hermes process that serves the pane, then choose **Save and Reconnect**. The footer shows that profile id after **Shared with Hermes**. Leave the variable unset to keep the active profile. The repository README has the id rules. When `PINNED_PROFILE` names a profile, session routing follows that id. See [Pinned profile override](#pinned-profile-override).

Reloading Desktop plugins only reloads this JavaScript file. Restarting the
messaging gateway is unrelated and does not activate Todo's Desktop API.

The directory and plugin ID must remain `hermes-todo`; the visible label is
**Todo**. See the repository root README for upgrade, verification,
troubleshooting, and rollback instructions.

In v0.2 the capture field always creates an Inbox task. It never fills an empty
Now slot automatically. Use **Start Now** on an open
task to make that explicit. With **bot mode** on (palette: **Toggle Todo bot mode**), Start Now posts the handover into the profile's existing **Bot Chat** instead of creating a session. The pane has one Board view. Category buckets are
**Today**, **Tomorrow**, **This Week**, **This Month**, and **Soon**, and you
can drag a card between them. Plan is still **Now**, **Today**, or **Later**,
with at most one open Now task. The task editor is tabbed and saves as you
edit. Completion asks for a second click. **Show Todo** in the command palette
opens the pane. Start Now reopens a
linked active Hermes session, and task detail exposes the durable brief,
closure evidence, recurrence identity, and append-only local history. If a
link request times out after the server committed it, task detail also offers
**Close linked session** for the currently active link; close it explicitly
before starting a replacement.
