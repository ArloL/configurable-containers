import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { packageExtension, zipTimestamp } from "../../scripts/package";
import { UPDATE_URL } from "../../scripts/sign-dev";
import {
  DEV_ID,
  DEV_NAME,
  DEV_UPDATE_URL,
  packageOptionsFromArgv,
} from "../../scripts/package";

// Decode the DOS timestamp out of the archive's first local file header (which always
// starts at offset 0): 2 bytes of time at offset 10, 2 of date at 12.
//
// Deliberately not `unzip -l`, whose date rendering is platform-specific — macOS prints
// 07-28-2026, Linux prints 2026-07-28. A test pinned to one of those passes locally and
// fails in CI, which is exactly what happened.
function firstEntryDosTimestamp(xpiPath: string): string {
  const buf = readFileSync(xpiPath);
  expect(buf.readUInt32LE(0)).toBe(0x04034b50); // PK\x03\x04, a local file header
  const time = buf.readUInt16LE(10);
  const date = buf.readUInt16LE(12);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${1980 + ((date >> 9) & 0x7f)}-${pad((date >> 5) & 0x0f)}-${pad(date & 0x1f)} ` +
    `${pad((time >> 11) & 0x1f)}:${pad((time >> 5) & 0x3f)}:${pad((time & 0x1f) * 2)}`
  );
}

describe("packageExtension", () => {
  it("stages the extension with the given version and produces an xpi", async () => {
    const outDir = mkdtempSync(path.join(tmpdir(), "cc-pkg-"));
    try {
      const { xpiPath, stageDir } = await packageExtension({ version: "2607.0.101", outDir });
      expect(existsSync(xpiPath)).toBe(true);
      const manifest = JSON.parse(readFileSync(path.join(stageDir, "manifest.json"), "utf8"));
      expect(manifest.version).toBe("2607.0.101");
      expect(manifest.browser_specific_settings.gecko.id).toBe("configurable-containers@k5d.de");
      // AMO REJECTS a listed submission carrying an update_url — self-distribution is
      // the unlisted channel's business. Only the dev build sets one.
      expect(manifest.browser_specific_settings.gecko.update_url).toBeUndefined();
      // addons-linter warns without this, and it will become a hard requirement.
      // "none" is the honest answer: CC transmits nothing and stores only the config.
      expect(manifest.browser_specific_settings.gecko.data_collection_permissions)
        .toEqual({ required: ["none"] });
      expect(existsSync(path.join(stageDir, "background.js"))).toBe(true);
      expect(existsSync(path.join(stageDir, "options.js"))).toBe(true);
      expect(existsSync(path.join(stageDir, "options.html"))).toBe(true);
      expect(existsSync(path.join(stageDir, "panel.js"))).toBe(true);
      expect(existsSync(path.join(stageDir, manifest.browser_action.default_popup ?? "no popup"))).toBe(true);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });

  it("ships no echo target, so the packaged build cannot talk to the test probe", async () => {
    const outDir = mkdtempSync(path.join(tmpdir(), "cc-pkg-"));
    try {
      const { stageDir } = await packageExtension({ version: "2607.0.103", outDir });
      const bundle = readFileSync(path.join(stageDir, "background.js"), "utf8");
      // The echoes can only reach the probe by naming it, so its absence is the whole
      // property. The `cc-notification` and `cc-decision` literals themselves remain, each
      // inside a branch esbuild folded to `if (false)`: the build does not minify, so dead
      // statements survive, and an AMO reviewer can read that they are dead.
      expect(bundle).not.toContain("probe@configurable-containers.test");
      // BOTH of them, counted rather than merely present: there are two echoes now, and
      // `toContain` would go on passing with either one live. The decision echo is the newer
      // and the more dangerous to get wrong — it describes every navigation the user makes.
      expect(bundle.match(/if \(false\)/g) ?? []).toHaveLength(2);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });

  it("stamps a dev id and name when asked, so a dev build is a separate add-on", async () => {
    const outDir = mkdtempSync(path.join(tmpdir(), "cc-pkg-"));
    try {
      const { stageDir } = await packageExtension({
        version: "2607.29.1432",
        id: "configurable-containers-dev@k5d.de",
        name: "Configurable Containers Dev",
        updateUrl: UPDATE_URL,
        outDir,
      });
      const manifest = JSON.parse(readFileSync(path.join(stageDir, "manifest.json"), "utf8"));
      // The id is what keeps an unlisted dev upload off the AMO record under review,
      // and what gives the installed dev build its own storage.local — so a dev build
      // installed beside the real one cannot overwrite the user's config.
      expect(manifest.browser_specific_settings.gecko.id)
        .toBe("configurable-containers-dev@k5d.de");
      expect(manifest.name).toBe("Configurable Containers Dev");
      expect(manifest.browser_specific_settings.gecko.update_url).toBe(UPDATE_URL);
      // Overriding must not drop the rest of the gecko block.
      expect(manifest.browser_specific_settings.gecko.data_collection_permissions)
        .toEqual({ required: ["none"] });
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });

  it("leaves the tracked manifest untouched", async () => {
    const tracked = fileURLToPath(new URL("../../extensions/cc/manifest.json", import.meta.url));
    const before = readFileSync(tracked, "utf8");
    const outDir = mkdtempSync(path.join(tmpdir(), "cc-pkg-"));
    try {
      await packageExtension({ version: "2607.0.102", outDir });
      expect(readFileSync(tracked, "utf8")).toBe(before);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });

  // Asserts the timestamp actually RECORDED in the archive, not that two builds match.
  // Comparing two builds is a false green: they run inside zip's two-second timestamp
  // granularity, so they agree whether or not the mtimes were normalised. Verified by
  // backing the normalisation out — the two-build version stayed green, this one fails.
  it("stamps every entry with the fixed timestamp, not the build time", async () => {
    const outDir = mkdtempSync(path.join(tmpdir(), "cc-pkg-"));
    const originalTs = process.env.BUILD_TIMESTAMP;
    try {
      process.env.BUILD_TIMESTAMP = "1785200000"; // 2026-07-28T00:53:20Z
      const { xpiPath } = await packageExtension({ version: "2607.0.104", outDir });
      expect(firstEntryDosTimestamp(xpiPath)).toBe("2026-07-28 00:53:20");
    } finally {
      if (originalTs === undefined) delete process.env.BUILD_TIMESTAMP;
      else process.env.BUILD_TIMESTAMP = originalTs;
      rmSync(outDir, { recursive: true, force: true });
    }
  });

  // zip stores entry mtimes in LOCAL time, so the builder's timezone leaks into the
  // archive. Measured before this was pinned: a CEST and a UTC build differed by 12
  // bytes, while a US build matched UTC only because zip clamps at the 1980 floor.
  it("produces the same xpi regardless of the builder's timezone", async () => {
    const outDir = mkdtempSync(path.join(tmpdir(), "cc-pkg-"));
    const originalTz = process.env.TZ;
    try {
      process.env.TZ = "Europe/Berlin";
      const berlin = await packageExtension({ version: "2607.0.105", outDir });
      const a = readFileSync(berlin.xpiPath);

      process.env.TZ = "Asia/Tokyo";
      const tokyo = await packageExtension({ version: "2607.0.105", outDir });
      expect(readFileSync(tokyo.xpiPath).equals(a)).toBe(true);
    } finally {
      if (originalTz === undefined) delete process.env.TZ;
      else process.env.TZ = originalTz;
      rmSync(outDir, { recursive: true, force: true });
    }
  });

  it("orders archive entries deterministically, not by directory order", async () => {
    const outDir = mkdtempSync(path.join(tmpdir(), "cc-pkg-"));
    try {
      const { xpiPath } = await packageExtension({ version: "2607.0.106", outDir });
      const names = execFileSync("unzip", ["-Z1", xpiPath], { encoding: "utf8" })
        .trim()
        .split("\n");
      expect(names).toEqual([...names].sort());
      expect(names).toContain("background.js");
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });

  it("refuses to package a seed that does not parse", async () => {
    const outDir = mkdtempSync(path.join(tmpdir(), "cc-pkg-"));
    const badSeed = path.join(outDir, "bad.yaml");
    writeFileSync(badSeed, "rules:\n  - match: 123\n    open: Nope\n");
    try {
      await expect(
        packageExtension({ version: "2607.0.103", seedPath: badSeed, outDir }),
      ).rejects.toThrow(/rules\[0\]\.match\[0\]: a match entry is/); // names the entry, not just "invalid"
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });

});

describe("zipTimestamp", () => {
  it("defaults to the 1980 floor so a bare build needs no environment", () => {
    expect(zipTimestamp({}).toISOString()).toBe("1980-01-01T00:00:00.000Z");
    expect(zipTimestamp({ BUILD_TIMESTAMP: "  " }).toISOString()).toBe("1980-01-01T00:00:00.000Z");
  });

  it("reads BUILD_TIMESTAMP as a unix epoch in seconds", () => {
    expect(zipTimestamp({ BUILD_TIMESTAMP: "1751000000" }).getTime()).toBe(1751000000 * 1000);
  });

  it("also accepts a parsable date string", () => {
    expect(zipTimestamp({ BUILD_TIMESTAMP: "2026-07-28T12:34:56Z" }).toISOString())
      .toBe("2026-07-28T12:34:56.000Z");
  });

  it("rejects a value it cannot parse rather than silently falling back", () => {
    expect(() => zipTimestamp({ BUILD_TIMESTAMP: "yesterday" })).toThrow(/not a unix epoch/);
  });

  // zip clamps anything earlier to the DOS floor, so accepting it would mean the build
  // silently ignored the timestamp it was told to use.
  it("rejects a timestamp before 1980, which zip cannot store", () => {
    expect(() => zipTimestamp({ BUILD_TIMESTAMP: "1979-06-01T00:00:00Z" })).toThrow(/before 1980/);
    expect(() => zipTimestamp({ BUILD_TIMESTAMP: "0" })).toThrow(/before 1980/);
  });
});

// The CLI's argument parsing, which is what decides whether a dev release's published
// "Reproduce this build" command tells the truth. Pure, so it is testable without
// building anything — the packaging itself is covered above.
describe("packageOptionsFromArgv", () => {
  it("builds the listed add-on by default: no id, no name, no update_url override", () => {
    expect(packageOptionsFromArgv(["2608.0.112"])).toEqual({ version: "2608.0.112" });
  });

  // AMO REJECTS a listed submission carrying an update_url, so this must not leak in.
  it("names none of the dev overrides without --dev", () => {
    const opts = packageOptionsFromArgv(["2608.0.112"]);
    expect(opts.id).toBeUndefined();
    expect(opts.name).toBeUndefined();
    expect(opts.updateUrl).toBeUndefined();
  });

  it("builds the dev add-on with --dev, whichever side of the version it sits", () => {
    const expected = {
      version: "2608.0.144",
      id: DEV_ID,
      name: DEV_NAME,
      updateUrl: DEV_UPDATE_URL,
    };
    expect(packageOptionsFromArgv(["2608.0.144", "--dev"])).toEqual(expected);
    expect(packageOptionsFromArgv(["--dev", "2608.0.144"])).toEqual(expected);
  });

  it("falls back to CC_VERSION and then 0.0.0, so a local build is never submittable", () => {
    expect(packageOptionsFromArgv([], { CC_VERSION: "1.2.3" })).toEqual({ version: "1.2.3" });
    expect(packageOptionsFromArgv([], {})).toEqual({ version: "0.0.0" });
  });

  // sign:dev signs what this builds, so the two must name the same add-on or the
  // reproducible artefact on a dev release describes a different extension from the
  // signed one beside it.
  it("agrees with the update_url sign:dev stamps before signing", () => {
    expect(packageOptionsFromArgv(["1.0.0", "--dev"]).updateUrl).toBe(UPDATE_URL);
  });
});
