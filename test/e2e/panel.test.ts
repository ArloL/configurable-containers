import { describe, it, beforeAll, afterAll, expect } from "vitest";
import {
  launch, navigateToContainerTab, openExtensionPage, ccExtensionUrl, type Session,
} from "../../harness/firefox";
import "../../harness/browser/matchers";

const PANEL_URL = ccExtensionUrl("panel.html");
const OPTIONS_URL = ccExtensionUrl("options.html");

// WebDriver cannot click the toolbar button, so the panel is loaded as a tab — which makes it
// the active tab, and so the one it describes. What it shows for a website is L1's
// (panel-protocol.test.ts) and L3's (picker.test.ts).
describe("toolbar panel (real Firefox, CC + probe)", () => {
  let firefox: Session;
  let serverPort: string;

  beforeAll(async () => {
    firefox = await launch({ extensions: ["cc"] });
    serverPort = new URL(firefox.serverUrl).port;
  }, 120_000);

  afterAll(async () => {
    await firefox?.close();
  });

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
});
