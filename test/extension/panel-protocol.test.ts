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
    expect(view).toMatchObject({ rule: null, note: "No rule: opens in a throwaway, unless a group keeps it here.", options: [] });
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
