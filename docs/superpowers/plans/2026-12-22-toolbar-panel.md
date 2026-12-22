# Toolbar Panel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clicking the toolbar button opens a panel that shows the current tab's container and rule, reopens the tab in an allowed container, pauses routing and opens the config.

**Architecture:** A pure `panelView` decides everything the panel shows and allows. `picker` answers two messages with it, so the background applies the same rule when a pick arrives. `panel.ts` only renders. The toolbar click handler and the `reopen-picker` command go away.

**Tech Stack:** TypeScript, Firefox MV2 WebExtension, esbuild, vitest, selenium/geckodriver.

**Spec:** `docs/superpowers/specs/2026-12-22-toolbar-panel-design.md`

## Global Constraints

- Work on branch `feat/toolbar-panel`. `configurable-containers.config.yaml` holds the user's own uncommitted edit: stage files by name, never `git add -A` or `git commit -a`.
- No new manifest permission and no keyboard shortcut.
- `src/engine/` may import only a protocol module from `src/extension/`; a protocol module imports nothing from `src/engine/`.
- No fifth holder of `config: Config` (`test/fitness/live-config.test.ts`).
- `runtime.onMessage` stays one registration. A handler returns `undefined` synchronously for a message that is not its own.
- No tab id or url crosses from the panel to the background.
- Names from the config reach the page through `textContent`, never `innerHTML`.
- Fitness inventories are exact lists: edit the row, never loosen the check.
- Coverage thresholds stay 100. Comments only where they carry a non-obvious why.
- Run `npx vitest run <file>` for one file; `npm run typecheck` and `npm run lint` before every commit.

## Review Focus

- The tab navigates while the panel is open: the pick is judged against the page it is on now (Task 2).
- The reopen fails, e.g. in a private window: the panel says so and stays usable (Tasks 2 and 3).
- The panel is opened during startup: it waits for the config instead of claiming "No rule" (Task 2).
- A rule with a long `match` list: the panel names the entry that matched, not the first (Task 1).
- Enter or Space on the pause or config button: it presses that button and picks no container (Task 3).

## Files

| File | Responsibility |
|---|---|
| `src/extension/panel-protocol.ts` (new) | Message types, `PanelView`, pure `panelView` |
| `src/extension/panel.ts`, `extensions/cc/panel.html` (new) | DOM only |
| `src/engine/picker.ts` | Answers `cc-panel-status` and `cc-panel-pick` |
| `src/extension/wiring.ts` | Dispatches both, after `ready` |
| `src/engine/pause.ts`, `port.ts`, `browser-port.ts` | Lose the toolbar click and the command |

---

### Task 1: What the panel shows

**Files:**
- Create: `src/extension/panel-protocol.ts`
- Test: `test/extension/panel-protocol.test.ts`

**Interfaces:**
- Consumes: `matches`, `type Matcher` from `src/matcher/matcher`; `Rule`, `TEMPORARY`, `isThrowawayName` from `src/resolver/types`.
- Produces:

```ts
export interface PanelStatusMessage { type: "cc-panel-status" }
export interface PanelPickMessage { type: "cc-panel-pick"; container: string }
export interface PanelOption { container: string; label: string; current: boolean }
export interface PanelView {
  site: string | null;      // hostname; null when the tab is not on http(s)
  container: string;
  rule: string | null;
  note: string | null;
  options: PanelOption[];
  pause: { cookieStoreId: string; paused: boolean; label: string; unavailable: string | null };
}
export interface PanelTab {
  url: string;
  cookieStoreId: string;
  containerName: string | null; // null = the default container
}
export function panelView(tab: PanelTab, rule: Rule | null, paused: boolean): PanelView;
```

- [ ] **Step 1: Create the branch**

Run: `git switch -c feat/toolbar-panel`

- [ ] **Step 2: Write the failing tests**

```ts
import { describe, it, expect } from "vitest";
import { panelView } from "../../src/extension/panel-protocol";
import { parseConfig } from "../../src/config/parse";
import { matchRule } from "../../src/matcher/matcher";

const { rules } = parseConfig(`
rules:
  - match: [login.example, "https://hub.example/login*", { regex: "^https://sso[0-9]\\\\.example/" }]
    inherit: true
  - match: shim.example
    redirector: true
  - match: addons.example
    ignore: true
  - match: video.example
    open: [Temporary, Video]
    default: Temporary
  - match: chat.example
    open: [Personal, Work]
  - match: work.example
    open: Work
  - match: shop.example
    open: Temporary
`);

function viewOf(url: string, containerName: string | null, paused = false) {
  const tab = { url, cookieStoreId: containerName === null ? "firefox-default" : "c1", containerName };
  return panelView(tab, matchRule(url, rules), paused);
}
const throwaway = { container: "Temporary", label: "New throwaway", current: false };

describe("panelView — the rule and what it allows", () => {
  it("offers every container of a multi-container rule, a new throwaway even from a throwaway", () => {
    expect(viewOf("https://video.example/w", "tmp12")).toEqual({
      site: "video.example",
      container: "In: tmp12 (throwaway)",
      rule: "video.example → Temporary (or Video)",
      note: null,
      options: [throwaway, { container: "Video", label: "Video", current: false }],
      pause: { cookieStoreId: "c1", paused: false, label: "Pause routing in tmp12", unavailable: null },
    });
  });

  it("marks the container the tab is already in", () => {
    expect(viewOf("https://video.example/", "Video").options)
      .toEqual([throwaway, { container: "Video", label: "Video", current: true }]);
  });

  it("says a rule without a default asks", () => {
    expect(viewOf("https://chat.example/", null).rule).toBe("chat.example → asks: Personal, Work");
  });

  it("offers a single-container rule's container only from outside it", () => {
    const outside = viewOf("https://work.example/", "tmp1");
    expect(outside.rule).toBe("work.example → Work");
    expect(outside.note).toBe("This rule allows only Work.");
    expect(outside.options).toEqual([{ container: "Work", label: "Work", current: false }]);
    expect(viewOf("https://work.example/", "Work").options).toEqual([]);
  });

  it("offers a new throwaway for an open: Temporary rule", () => {
    const view = viewOf("https://shop.example/", "tmp1");
    expect(view.rule).toBe("shop.example → Temporary");
    expect(view.note).toBe("This rule allows only throwaways.");
    expect(view.options).toEqual([throwaway]);
  });

  it.each([
    ["https://login.example/", "login.example → stays in the container that opened it"],
    ["https://shim.example/", "shim.example → passes through, then closes"],
    ["https://addons.example/", "addons.example → ignored"],
  ])("explains %s and offers nothing", (url, rule) => {
    const view = viewOf(url, "tmp1");
    expect(view.rule).toBe(rule);
    expect(view.note).toBe("This rule names no container to choose.");
    expect(view.options).toEqual([]);
  });

  it("names the entry that matched, in the grammar it was written in", () => {
    expect(viewOf("https://hub.example/login?x", "tmp1").rule).toMatch(/^https:\/\/hub\.example\/login\* → /);
    expect(viewOf("https://sso1.example/", "tmp1").rule).toMatch(/^\/\^https:.*\/ → /);
  });

  it("says when no rule matches", () => {
    const view = viewOf("https://other.example/", "tmp1");
    expect(view).toMatchObject({ rule: null, note: "No rule: opens in a throwaway.", options: [] });
  });

  it("shows only the container and pause for a page that is not a website", () => {
    expect(viewOf("about:newtab", "tmp1")).toMatchObject({ site: null, rule: null, note: null, options: [] });
  });
});

describe("panelView — the container and its pause", () => {
  it("names a permanent container without calling it a throwaway", () => {
    expect(viewOf("https://work.example/", "Work").container).toBe("In: Work");
  });

  it("says routing is off in a paused container and offers to resume", () => {
    const view = viewOf("https://work.example/", "Work", true);
    expect(view.container).toBe("In: Work — routing is paused");
    expect(view.pause).toMatchObject({ paused: true, label: "Resume routing in Work" });
  });

  it("cannot pause the default container", () => {
    const view = viewOf("https://work.example/", null);
    expect(view.container).toBe("In: no container");
    expect(view.pause).toEqual({
      cookieStoreId: "firefox-default", paused: false,
      label: "Pause routing", unavailable: "The default container cannot be paused.",
    });
  });
});
```

- [ ] **Step 3: Run them and watch them fail**

Run: `npx vitest run test/extension/panel-protocol.test.ts`
Expected: FAIL, cannot resolve `panel-protocol`.

- [ ] **Step 4: Implement `panelView`**

A regex matcher is labelled `/source/`, a pattern by its `pattern`, a host by its `host`. A non-http(s) url ignores `rule`.

- [ ] **Step 5: Run them and watch them pass**

Run: `npx vitest run test/extension/panel-protocol.test.ts && npm run typecheck && npm run lint`
Expected: PASS, no findings.

- [ ] **Step 6: Commit**

```bash
git add src/extension/panel-protocol.ts test/extension/panel-protocol.test.ts
git commit -m "feat(panel): decide what the toolbar panel shows"
```

---

### Task 2: The background answers the panel

**Files:**
- Modify: `src/engine/picker.ts`, `src/extension/wiring.ts`
- Test: `test/engine/picker.test.ts`, `test/engine/wiring.test.ts`, `test/fitness/seams.test.ts`

**Interfaces:**
- Consumes: Task 1; `PickResponse` from `picker-protocol`.
- Produces: `PickerOptions` gains `isPaused: (cookieStoreId: string) => boolean`. `Picker.handleMessage` also answers `cc-panel-status` with `PanelView | null` (null = no active tab) and `cc-panel-pick` with `PickResponse`.

- [ ] **Step 1: Write the failing picker tests**

Pass `isPaused: () => false` in every existing `createPicker` call. Add, using the file's `config`, `fakeReopen` and `mountedPicker`:

```ts
describe("picker — the toolbar panel", () => {
  function aPanelOver(url: string, name = "tmp1") {
    const browser = aFakeBrowser();
    const box = browser.addContainerNamed({ name });
    const tab = browser.existingTab({ url, cookieStoreId: box.cookieStoreId, active: true });
    browser.activeTabIs(tab);
    const fr = fakeReopen();
    mountedPicker(browser, fr.reopen);
    const pick = (container: string) => browser.receivesMessage({ type: "cc-panel-pick", container });
    return { browser, tab, fr, pick };
  }

  it("describes the active tab", async () => {
    const { browser } = aPanelOver("https://youtube.example/");
    expect(await browser.receivesMessage({ type: "cc-panel-status" })).toMatchObject({
      site: "youtube.example",
      container: "In: tmp1 (throwaway)",
      rule: "youtube.example → Temporary (or Personal)",
    });
  });

  it("answers null when there is no active tab", async () => {
    const browser = aFakeBrowser();
    mountedPicker(browser, fakeReopen().reopen);
    expect(await browser.receivesMessage({ type: "cc-panel-status" })).toBeNull();
    expect(await browser.receivesMessage({ type: "cc-panel-pick", container: "Work" })).toEqual({ ok: false });
  });

  it("reopens the active tab in an allowed container", async () => {
    const { tab, fr, pick } = aPanelOver("https://youtube.example/w");
    expect(await pick("Personal")).toEqual({ ok: true });
    expect(await pick("Temporary")).toEqual({ ok: true });
    expect(fr.calls).toEqual([
      { tabId: tab.id, url: "https://youtube.example/w", target: { kind: "permanent", name: "Personal" } },
      { tabId: tab.id, url: "https://youtube.example/w", target: { kind: "temporary" } },
    ]);
  });

  it.each([
    ["a container the rule does not list", "https://youtube.example/", "tmp1", "Work"],
    ["the container the tab is already in", "https://youtube.example/", "Personal", "Personal"],
    ["any container where no rule matches", "https://nomatch.example/", "tmp1", "Work"],
    ["any container on a page that is not a website", "about:newtab", "tmp1", "Work"],
  ])("refuses %s", async (_why, url, inContainer, picked) => {
    const { fr, pick } = aPanelOver(url, inContainer);
    expect(await pick(picked)).toEqual({ ok: false });
    expect(fr.calls).toEqual([]);
  });

  it("judges the pick by the page the tab is on now, not when the panel opened", async () => {
    const { browser, tab, fr, pick } = aPanelOver("https://youtube.example/");
    await browser.receivesMessage({ type: "cc-panel-status" });
    browser.activeTabIs({ ...tab, url: "https://work.example/" });
    expect(await pick("Personal")).toEqual({ ok: false });
    expect(fr.calls).toEqual([]);
  });

  it("reports a reopen that fails", async () => {
    const browser = aFakeBrowser();
    browser.activeTabIs(browser.existingTab({ url: "https://work.example/", cookieStoreId: "firefox-default" }));
    mountedPicker(browser, async () => { throw new Error("boom"); });
    expect(await browser.receivesMessage({ type: "cc-panel-pick", container: "Work" })).toEqual({ ok: false });
  });
});
```

- [ ] **Step 2: Write the failing wiring tests**

In `wiring.test.ts`, "message dispatch":
- `it("shows a paused container as paused in the panel")`: start the background, send `{ type: "cc-pause-toggle", cookieStoreId }` for the active tab's container, then expect `cc-panel-status` to match `{ pause: { paused: true } }`.
- `it("holds the panel's answer until the config has loaded")`: call `wireBackground` directly (options as in `test/engine/restart.ts`), send `cc-panel-status` for a tab on `https://figma.example/` **without awaiting**, then call `useConfig(config)`, and expect the awaited reply's `rule` to be `"figma.example → asks: Personal, Work"`.

- [ ] **Step 3: Run them and watch them fail**

Run: `npx vitest run test/engine/picker.test.ts test/engine/wiring.test.ts`
Expected: the new cases FAIL with `undefined` replies.

- [ ] **Step 4: Implement**

- `picker.ts`: one helper builds the `PanelView` from `getActiveTab`, `getIdentity`, `matchRule` and `isPaused`. The pick calls it afresh and accepts only an option with `current: false`. Reuse `containerToTarget` and `reopen`.
- `wiring.ts`: pass `isPaused: pause.isPaused`; for exactly these two types return `ready.then(() => picker.handleMessage(msg, sender))`.
- `seams.test.ts`: add `"src/engine/picker.ts -> panel-protocol"` in sorted position.

- [ ] **Step 5: Run and watch them pass**

Run: `npx vitest run test/engine test/fitness && npm run typecheck && npm run lint`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/engine/picker.ts src/extension/wiring.ts test/engine/picker.test.ts test/engine/wiring.test.ts test/fitness/seams.test.ts
git commit -m "feat(panel): answer the toolbar panel from the picker"
```

---

### Task 3: The panel, on the toolbar button

One task because Firefox stops firing `browserAction.onClicked` once a popup is set.

**Files:**
- Create: `extensions/cc/panel.html`, `src/extension/panel.ts`, `test/e2e/panel.test.ts`
- Modify: `extensions/cc/manifest.json`, `harness/build-extension.ts`, `.gitignore`, `sonar-project.properties`, `vitest.coverage.config.ts`, `src/engine/{pause,port,browser-port}.ts`
- Test: `test/engine/{pause,browser-port}.test.ts`, `test/engine/{mock-port,restart}.ts`, `test/fitness/{listeners,seams}.test.ts`, `test/extension/package.test.ts`

**Interfaces:**
- Consumes: `cc-panel-status`, `cc-panel-pick`, existing `cc-pause-toggle` (`PauseToggleResponse`), `choiceHints`/`choiceBindings`/`choiceIntent`.
- Produces: element ids `cc-site`, `cc-container`, `cc-rule`, `cc-note`, `cc-options`, `cc-pause`, `cc-config`, `cc-status`; options carry `data-cc-option` and `data-container`.

- [ ] **Step 1: Write the failing tests**

`package.test.ts`, beside the `options.html` checks:

```ts
expect(existsSync(path.join(stageDir, "panel.js"))).toBe(true);
expect(existsSync(path.join(stageDir, manifest.browser_action.default_popup))).toBe(true);
```

`test/e2e/panel.test.ts`, with the session set-up of `pause.test.ts`. The panel's own tab is the active one here, so it reports a page that is not a website:

```ts
const PANEL_URL = ccExtensionUrl("panel.html");
const OPTIONS_URL = ccExtensionUrl("options.html");

it("renders for a page that is not a website, and opens the config", async () => {
  const { page } = await navigateToContainerTab(firefox.browser, `http://work.example:${serverPort}/`);
  await openExtensionPage(page, PANEL_URL);
  const panel = await firefox.browser.pageAt(PANEL_URL);
  await expect(panel.locator("#cc-container")).toHaveText("In: no container");
  await expect(panel.locator("[data-cc-option]")).toHaveCount(0);
  await expect(panel.locator("#cc-pause")).not.toBeEnabled();
  await panel.locator("#cc-config").click();
  await firefox.browser.pageAt(OPTIONS_URL);
});
```

- [ ] **Step 2: Run them and watch them fail**

Run: `npx vitest run test/extension/package.test.ts test/e2e/panel.test.ts`
Expected: FAIL, no `panel.js` and no `panel.html`.

- [ ] **Step 3: Build the page**

- Manifest `browser_action`: `{ "default_title": "Configurable Containers", "default_popup": "panel.html" }`.
- `build-extension.ts`: fourth entry point. Add `extensions/cc/panel.js` to `.gitignore` and `sonar.exclusions`, and `src/extension/panel.ts` to `sonar.coverage.exclusions` and the coverage `exclude` (update both "three files" comments).
- `panel.html`: the spec's sketch, top to bottom; width 22em; option and key styles from `choice.html`; `color-scheme: light dark` with system colours. Heading over the options: "Reopen this tab in". Config button: "Edit config…". Empty rows are hidden.
- `panel.ts`:
  - Send `cc-panel-status` and render it. A `null` or failed reply shows "Could not read this tab." in `#cc-status`.
  - Hints and bindings cover only options with `current: false`. The current one is listed with "(current)", without a key, not focusable.
  - Pass `choiceIntent` a `focused` of -1 unless an option has focus, so Enter and Space on a button stay the button's.
  - Pick: one at a time. `{ok: true}` closes the window; otherwise show "Could not open <label>." and accept picks again.
  - Pause: a disabled button shows `unavailable` as visible text. Otherwise send `cc-pause-toggle`, re-request the status, and show the reply's `message`.
  - Config: `browser.runtime.openOptionsPage()`, then `window.close()`.
  - Esc: `window.close()`. Focus the first selectable option on render.

- [ ] **Step 4: Remove the toolbar click**

- Delete `onActionClicked` from `port.ts`, `browser-port.ts`, `mock-port.ts` (with `clicksAction`) and `restart.ts`, plus its handler and `NOTIFY_TITLE` in `pause.ts`.
- Delete the `pause.test.ts` cases under "the toolbar button" and "survives a storage write that fails under the toolbar button", and the `browser-port.test.ts` case. Before deleting, confirm that the default-container refusal and disarm-by-toggle are asserted through `cc-pause-toggle`; add the missing one if not.
- `listeners.test.ts`: drop the event and its row. `seams.test.ts`: add `src/extension/panel.ts` to the `browser.` inventory and say "six files".

- [ ] **Step 5: Run and watch them pass**

Run in parallel: `npm run test:coverage`, `npx vitest run test/fitness test/extension`, `npm run typecheck`, `npm run lint`. Then `npx vitest run test/e2e/panel.test.ts test/e2e/pause.test.ts test/e2e/options.test.ts`, then `npm run lint:ext`.
Expected: PASS, coverage 100%.

- [ ] **Step 6: Commit**

```bash
git add extensions/cc/panel.html extensions/cc/manifest.json src/extension/panel.ts \
  src/engine/pause.ts src/engine/port.ts src/engine/browser-port.ts harness/build-extension.ts \
  .gitignore sonar-project.properties vitest.coverage.config.ts test/e2e/panel.test.ts \
  test/engine test/fitness test/extension/package.test.ts
git commit -m "feat(panel): open a panel from the toolbar button"
```

---

### Task 4: Remove the keyboard command

**Files:**
- Modify: `extensions/cc/manifest.json`, `src/engine/{picker,port,browser-port}.ts`
- Test: `test/engine/{picker,browser-port}.test.ts`, `test/engine/{mock-port,restart}.ts`, `test/e2e/choice.test.ts`, `test/fitness/{listeners,firefox-floor,suite,e2e-discipline}.test.ts`

- [ ] **Step 1: Make the inventories demand the removal**

- `listeners.test.ts`: drop `onCommand` and its row.
- `firefox-floor.test.ts`: drop `commands.reopen-picker` and `commands.onCommand.addListener`.
- `suite.test.ts`: expected skips become `["test/e2e/site-association.test.ts"]`; `e2e-discipline.test.ts`: expected `driver` users become `[]`. Trim the comments that explain the removed exceptions.

Run: `npx vitest run test/fitness`
Expected: FAIL in `firefox-floor`, `suite` and `e2e-discipline`.

- [ ] **Step 2: Remove it**

Delete the manifest `commands` block, `REOPEN_PICKER_COMMAND` and the `onCommand` listener in `picker.ts`, `onCommand` from the port, its implementation, mock (with `receivesCommand`) and `restart.ts`, the "reopen picker (command flow)" and `onCommand` tests, and the skipped e2e case with imports it leaves unused.

- [ ] **Step 3: Run and watch it pass**

Run in parallel: `npm run test:coverage`, `npx vitest run test/fitness`, `npm run typecheck`, `npm run lint`. Then `npx vitest run test/e2e/choice.test.ts`.
Expected: PASS, coverage 100%.

- [ ] **Step 4: Commit**

```bash
git add extensions/cc/manifest.json src/engine/picker.ts src/engine/port.ts \
  src/engine/browser-port.ts test/engine test/fitness test/e2e/choice.test.ts
git commit -m "feat(panel)!: drop the reopen shortcut that opened Firefox's Library"
```

---

### Task 5: Docs and the final check

**Files:** `README.md`, `CONFIG.md`, `AGENTS.md`, `TESTING.md`, `amo/description.md`, `amo/reviewer-notes.txt`, `docs/e2e-and-probe.md`

- [ ] **Step 1: Update each statement that is no longer true**

- `README.md`: pausing goes through the panel; four entry points, `panel.js` among the generated files.
- `CONFIG.md`: "reopen picker" becomes the toolbar panel, offering the matching rule's `open` list. The `youtube.com` example lists a new throwaway too. Close the open question "Reopen picker for unmatched sites": nothing is offered, because the next page load could route the tab away.
- `AGENTS.md`: "Two arming paths" becomes one message, `cc-pause-toggle`, from two pages. Add that `panelView` both renders the options and authorises the pick, and that a popup sender has no tab, so the background reads the active one.
- `TESTING.md` and `docs/e2e-and-probe.md`: `panel.ts` joins the DOM-only files; the toolbar click has no L4 coverage, and `panel.html` in a tab sees itself as the active tab.
- `amo/description.md`: replace the Ctrl+Shift+O line with "A rule can offer several containers and let you pick; the toolbar button reopens the tab in another of them." Say the toolbar button's panel pauses routing and opens the editor.
- `amo/reviewer-notes.txt`: four entry points, adding `panel.js`.

- [ ] **Step 2: Look for leftovers**

Run: `grep -rnE 'Ctrl\+Shift\+O|reopen-picker|onActionClicked|onCommand' --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist --exclude-dir=reports --exclude-dir=superpowers .`
Expected: no output.

- [ ] **Step 3: Run everything**

Run: `npm test`
Expected: PASS, apart from `mac-interop.test.ts` if `mac/` is not checked out; clone it as `AGENTS.md` describes instead of accepting that failure.

- [ ] **Step 4: Commit**

```bash
git add README.md CONFIG.md AGENTS.md TESTING.md amo/description.md amo/reviewer-notes.txt docs/e2e-and-probe.md
git commit -m "docs: describe the toolbar panel"
```

- [ ] **Step 5: Hand the manual check to the user**

They run `npm run manual`; never launch it for them. Ask them to check: the button opens the panel on YouTube; picking `youtube.com` opens it beside the current tab; number keys and arrows work; pause and resume update the badge; the panel is readable in dark mode; a private window gives a message instead of silence.
