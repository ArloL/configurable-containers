// The protocol between the background `picker` and the toolbar panel. Pure, like
// picker-protocol.ts: `panelView` renders the options AND is what the background checks a
// pick against, so the panel cannot offer something the background would refuse.
import { matches, type Matcher } from "../matcher/matcher";
import { isThrowawayName, TEMPORARY, type Action, type Rule } from "../resolver/types";

export interface PanelStatusMessage {
  type: "cc-panel-status";
}

// Names no tab and no url: the background reads the active tab itself.
export interface PanelPickMessage {
  type: "cc-panel-pick";
  container: string;
}

export interface PanelOption {
  container: string;
  label: string;
  current: boolean;
}

export interface PanelView {
  site: string | null; // null when the tab is not on http(s)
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

function matcherLabel(m: Matcher): string {
  switch (m.kind) {
    case "host":
      return m.host;
    case "pattern":
      return m.pattern;
    case "regex":
      return `/${m.source}/`;
  }
}

function actionLabel(action: Action): string {
  switch (action.kind) {
    case "inherit":
      return "stays in the container that opened it";
    case "redirector":
      return "passes through, then closes";
    case "ignore":
      return "ignored";
    case "open": {
      const { containers, default: def } = action;
      if (containers.length === 1) return containers[0];
      if (def === undefined) return `asks: ${containers.join(", ")}`;
      return `${def} (or ${containers.filter((c) => c !== def).join(", ")})`;
    }
  }
}

function choices(action: Action, containerName: string | null): Pick<PanelView, "note" | "options"> {
  if (action.kind !== "open") return { note: "This rule names no container to choose.", options: [] };

  const options = action.containers.map((container) =>
    container === TEMPORARY
      ? { container, label: "New throwaway", current: false } // always a fresh one
      : { container, label: container, current: container === containerName }
  );
  if (options.length > 1) return { note: null, options };

  const only = action.containers[0];
  return {
    note: `This rule allows only ${only === TEMPORARY ? "throwaways" : only}.`,
    options: options.filter((o) => !o.current),
  };
}

function routing(
  url: string,
  containerName: string | null,
  rule: Rule | null
): Pick<PanelView, "site" | "rule" | "note" | "options"> {
  if (!/^https?:/.test(url)) return { site: null, rule: null, note: null, options: [] };
  const site = new URL(url).hostname;
  if (!rule) return { site, rule: null, note: "No rule: opens in a throwaway, unless a group keeps it here.", options: [] };

  const matched = (rule.match as Matcher[]).find((m) => matches(m, url))!; // or it would not be the rule
  return {
    site,
    rule: `${matcherLabel(matched)} → ${actionLabel(rule.action)}`,
    ...choices(rule.action, containerName),
  };
}

function containerLabel(name: string | null): string {
  if (name === null) return "In: no container";
  return isThrowawayName(name) ? `In: ${name} (throwaway)` : `In: ${name}`;
}

export function panelView(tab: PanelTab, rule: Rule | null, paused: boolean): PanelView {
  const { url, cookieStoreId, containerName } = tab;
  const verb = paused ? "Resume" : "Pause";
  return {
    ...routing(url, containerName, rule),
    container: containerLabel(containerName) + (paused ? " — routing is paused" : ""),
    pause: {
      cookieStoreId,
      paused,
      label: containerName === null ? `${verb} routing` : `${verb} routing in ${containerName}`,
      unavailable: containerName === null ? "The default container cannot be paused." : null,
    },
  };
}
