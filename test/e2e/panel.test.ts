import { describe, it, beforeAll, afterAll, expect } from "vitest";
import {
  launch, navigateToContainerTab, openExtensionPage, ccExtensionUrl, type Session,
} from "../../harness/firefox";
import "../../harness/browser/matchers";

const PANEL_URL = ccExtensionUrl("panel.html");
const OPTIONS_URL = ccExtensionUrl("options.html");

// WebDriver cannot click the toolbar button, so the panel is loaded as a tab. WHICH tab it
// describes is not asserted: `pageAt` selects every open tab in turn to find the panel, so any
// of them can be active when it asks. What it shows is L1's (panel-protocol.test.ts) and L3's
// (picker.test.ts).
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

  it("renders the background's answer, and opens the config", async () => {
    const { page } = await navigateToContainerTab(firefox.browser, `http://work.example:${serverPort}/`);
    await openExtensionPage(page, PANEL_URL);
    const panel = await firefox.browser.pageAt(PANEL_URL);

    await expect(panel.locator("#cc-container")).toHaveText(/^In: /);

    await panel.locator("#cc-config").click();
    await firefox.browser.pageAt(OPTIONS_URL);
  });
});
