// The toolbar button's panel: DOM only. What it shows and offers is `panelView`'s, and the
// keyboard is `choiceIntent`'s, both tested without a document.
//
// Names come from the user's config and this is a privileged page, so they are only ever
// set as text.

import { choiceBindings, choiceHints, choiceIntent, type PickResponse } from "./picker-protocol";
import type { PanelOption, PanelPickMessage, PanelStatusMessage, PanelView } from "./panel-protocol";
import type { PauseToggleMessage, PauseToggleResponse } from "./pause-protocol";

const byId = (id: string): HTMLElement => document.getElementById(id)!;
const list = byId("cc-options");
const pauseButton = byId("cc-pause") as HTMLButtonElement;

function show(id: string, text: string | null): void {
  const el = byId(id);
  el.hidden = text === null;
  el.textContent = text;
}

let selectable: PanelOption[] = [];
let items: HTMLElement[] = [];
let bindings = new Map<string, number>();
let pause: PanelView["pause"] | null = null;

function optionRow(option: PanelOption, key: string | undefined): HTMLElement {
  const li = document.createElement("li");
  li.setAttribute("role", "option");
  li.setAttribute("aria-selected", "false");
  const name = document.createElement("span");
  name.textContent = option.label;
  if (key === undefined) {
    li.setAttribute("aria-disabled", "true");
    name.textContent += " (current)";
    li.append(name);
    return li;
  }
  li.dataset.ccOption = "";
  li.dataset.container = option.container;
  li.tabIndex = -1;
  const kbd = document.createElement("kbd");
  kbd.className = "cc-key";
  kbd.textContent = key;
  li.append(kbd, name);
  return li;
}

function setFocus(index: number): void {
  items.forEach((li, i) => {
    li.tabIndex = i === index ? 0 : -1;
    li.setAttribute("aria-selected", String(i === index));
  });
  items[index]?.focus();
}

function render(view: PanelView): void {
  show("cc-site", view.site);
  show("cc-container", view.container);
  show("cc-rule", view.rule === null ? null : `Rule: ${view.rule}`);
  show("cc-note", view.note);

  selectable = view.options.filter((o) => !o.current);
  const hints = choiceHints(selectable.map((o) => o.label));
  bindings = choiceBindings(hints);
  const rows = view.options.map((o) => optionRow(o, hints[selectable.indexOf(o)]?.key));
  items = rows.filter((li) => li.dataset.ccOption !== undefined);
  list.replaceChildren(...rows);
  byId("cc-choices").hidden = rows.length === 0;

  pause = view.pause;
  show("cc-pause", pause.label);
  pauseButton.disabled = pause.unavailable !== null;
  show("cc-unavailable", pause.unavailable);
}

async function refresh(): Promise<boolean> {
  const msg: PanelStatusMessage = { type: "cc-panel-status" };
  try {
    const view = (await browser.runtime.sendMessage(msg)) as PanelView | null | undefined;
    if (view) {
      render(view);
      return true;
    }
  } catch (e) {
    console.warn("[panel] status failed", e);
  }
  show("cc-status", "Could not read this tab.");
  return false;
}

// One at a time: two keystrokes inside one reopen would open the site twice.
let picking = false;

async function pick(index: number): Promise<void> {
  const option = selectable[index];
  if (picking || !option) return;
  picking = true;
  setFocus(index);
  show("cc-status", `Opening ${option.label}…`);
  const msg: PanelPickMessage = { type: "cc-panel-pick", container: option.container };
  try {
    const reply = (await browser.runtime.sendMessage(msg)) as PickResponse | undefined;
    if (reply?.ok) {
      window.close();
      return;
    }
  } catch (e) {
    console.warn("[panel] pick failed", e);
  }
  picking = false;
  show("cc-status", `Could not open ${option.label}.`);
}

async function togglePause(): Promise<void> {
  if (!pause) return;
  const msg: PauseToggleMessage = { type: "cc-pause-toggle", cookieStoreId: pause.cookieStoreId };
  pauseButton.disabled = true;
  let message = "Could not change the pause.";
  try {
    const reply = (await browser.runtime.sendMessage(msg)) as PauseToggleResponse | undefined;
    if (reply) message = reply.message;
  } catch (e) {
    console.warn("[panel] pause failed", e);
  }
  if (await refresh()) {
    show("cc-status", message);
    pauseButton.focus(); // disabling it dropped the focus
  }
}

document.addEventListener("keydown", (e) => {
  // -1 unless an option has focus, so Enter and Space on a button stay the button's.
  const focused = items.indexOf(document.activeElement as HTMLElement);
  const intent = choiceIntent(e, bindings, items.length, focused);
  if (!intent) return;
  e.preventDefault();
  if (intent.kind === "cancel") window.close();
  else if (intent.kind === "focus") setFocus(intent.index);
  else void pick(intent.index);
});

list.addEventListener("click", (e) => {
  const li = (e.target as HTMLElement).closest<HTMLElement>("[data-cc-option]");
  if (li) void pick(items.indexOf(li));
});

pauseButton.addEventListener("click", () => void togglePause());

byId("cc-config").addEventListener("click", () => {
  void browser.runtime.openOptionsPage().then(() => window.close());
});

void refresh().then((ok) => {
  if (ok) setFocus(0);
});
