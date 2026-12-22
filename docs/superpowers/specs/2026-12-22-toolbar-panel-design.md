# Toolbar panel — design

## Why

CC's actions are hidden. Reopening a tab in another container is only on a shortcut, and
that shortcut (Cmd/Ctrl+Shift+O) opens Firefox's Library instead. The toolbar button pauses
with only a tooltip to say so. The config editor is reachable only through `about:addons`.

## Goals

One click on the toolbar button shows, for the current tab:

- the container it is in, and the rule that matches its url
- the containers that rule allows, to reopen the tab in
- pause or resume routing in this container
- a link to the config editor

```
┌──────────────────────────────────┐
│ youtube.com                      │
│ In: tmp12 (throwaway)            │
│ Rule: youtube.com → Temporary    │
│       (or youtube.com)           │
│                                  │
│ Reopen this tab in               │
│   1  New throwaway               │
│   2  youtube.com                 │
│                                  │
│ Pause routing in tmp12           │
│ Edit config…                     │
└──────────────────────────────────┘
```

## Non-goals

- Containers outside the rule's list: the next page load could route the tab away again.
- Editing rules from the panel, right-click menus, a sidebar.
- A history of why the tab landed here. The panel states the rule for the url it is on now.

## Approaches

- **Panel on the toolbar button — chosen.** Everything visible in one click. Pausing takes
  two clicks instead of one.
- **Right-click menus.** Keeps one-click pause, but is still hidden and needs the `menus`
  permission.
- **Sidebar.** Most room, but permanently takes window space for an occasional task.

## Behaviour

| Current tab | Panel shows |
|---|---|
| Rule lists several containers | Those containers; the one the tab is in is marked and not selectable. "New throwaway" always is |
| Rule names one container | The rule, and "This rule allows only X". If the tab is elsewhere, X is offered |
| `inherit` / `redirector` / `ignore` rule | What the rule does; nothing to choose |
| No rule | "No rule: opens in a throwaway, unless a group keeps it here"; nothing to choose |
| Not a website | Only the pause and config rows |

- Reopening opens a new tab beside the current one, as the picker does today.
- A tab moved to a throwaway stays there while it is on the rule's site, also when the rule's
  default is another container. Elsewhere the default still applies.
- In the default container, pause is disabled with the existing reason.
- In a paused container, the panel says routing is off and the row reads "Resume".
- The badge still counts paused containers. The pause toast goes: the panel shows the result.
- Keyboard: the choice screen's grammar (number, initial, arrows, Enter, Esc) for containers;
  Tab reaches the other rows.

## No keyboard shortcut

The `reopen-picker` command is removed and nothing replaces it. Its default,
Cmd/Ctrl+Shift+O, opens Firefox's Library. Every alternative checked on 2026-12-22 clashes
with Firefox, an OS, another container extension, Bitwarden or Google Docs on some platform.

## How it fits

- `panel.html` + `src/extension/panel.ts`: DOM only, a fourth esbuild entry.
- `src/extension/panel-protocol.ts`: message types and the pure "what to show" logic.
- `src/engine/picker.ts` answers the panel. It already holds the live config, `matchRule` and
  the engine's `reopen`, so no fifth sibling holds `config` (`test/fitness/live-config.test.ts`).
- Messages: `cc-panel-status` and `cc-panel-pick { container }`, through the one
  `runtime.onMessage` registration. The pick names no tab or url: the background reads the
  active tab, re-checks http(s), and refuses a container the matching rule does not allow.
- Pausing reuses `cc-pause-toggle`.
- Removed: `onActionClicked` and `onCommand`, which have no callers once the button has a
  popup. The choice screen itself is unchanged.
- No new permission.

## Testing

- L1: every row of the behaviour table, and the wording.
- L3: status and pick, including a refused container, a non-website and no active tab.
- L4: `panel.html` renders and its config link works, loaded as a tab.
- By hand: the toolbar click. WebDriver cannot click a `browser_action`.

## Docs to update

`README.md`, `CONFIG.md` (reopen picker), `AGENTS.md` (two arming paths, picker),
`amo/description.md` (names Ctrl+Shift+O), `amo/reviewer-notes.txt`, `docs/e2e-and-probe.md`.
