import { describe, it, expect } from "vitest";
import { MAX_THROTTLE_WAIT_SECONDS, annotate, diagnoseAmoFailure } from "../../scripts/amo-failure";

// Both texts are copied verbatim from failed ci.yaml runs. The two causes look alike
// in a red job, and only one of them heals itself.
const AGREEMENT = `WebExtError: Upload failed: 403
{
  "detail": "Please read and accept our Firefox Add-on Distribution Agreement as well as our Review Policies and Rules by visiting https://addons.mozilla.org/en-US/developers/addon/api/key/"
}`;

const THROTTLED = `WebExtError: Submission failed (2): Unknown Error
{
  "detail": "Request was throttled. Expected available in 55620 seconds."
}`;

const NOW = new Date("2026-12-07T08:00:00Z");

describe("diagnoseAmoFailure", () => {
  it("says the agreement block needs a person and will not heal", () => {
    expect(diagnoseAmoFailure(AGREEMENT, NOW)).toEqual({
      title: "AMO blocked the upload: action required",
      message:
        "The AMO account must accept the updated Distribution Agreement and Review Policies at " +
        "https://addons.mozilla.org/en-US/developers/addon/api/key/ — every upload fails until it does. " +
        "Then re-run this job.",
    });
  });

  it("says a throttle heals itself and when", () => {
    expect(diagnoseAmoFailure(THROTTLED, NOW)).toEqual({
      title: "AMO rate limit: heals itself",
      message: "AMO accepts uploads again at 2026-12-07T23:27:00Z (in 15h 27m). Re-run this job after that.",
    });
  });

  it("waits out a short throttle that hit before AMO created the version", () => {
    const short = THROTTLED.replace("55620", "875");
    expect(diagnoseAmoFailure(short, NOW)).toEqual({
      title: "AMO rate limit: waiting",
      message: "AMO accepts uploads again at 2026-12-07T08:14:35Z (in 15m). Retrying then.",
      retryAfterSeconds: 875,
    });
  });

  it("does not wait past the cap", () => {
    const long = THROTTLED.replace("55620", String(MAX_THROTTLE_WAIT_SECONDS + 1));
    expect(diagnoseAmoFailure(long, NOW)?.retryAfterSeconds).toBeUndefined();
  });

  it("says re-run once the retries are spent", () => {
    const short = THROTTLED.replace("55620", "875");
    expect(diagnoseAmoFailure(short, NOW, false)?.title).toBe("AMO rate limit: heals itself");
  });

  it("never retries once the version exists, because AMO refuses a version number twice", () => {
    const sourceThrottled = `Patch request failed: Too Many Requests:
{
  "detail": "Request was throttled. Expected available in 57 seconds."
}.

WebExtError: Uploading source failed`;
    expect(diagnoseAmoFailure(sourceThrottled, NOW)?.retryAfterSeconds).toBeUndefined();
  });

  it("finds a throttle reported as a failed source upload", () => {
    const sourceThrottled = `Patch request failed: Too Many Requests:
{
  "detail": "Request was throttled. Expected available in 57 seconds."
}.

WebExtError: Uploading source failed`;
    expect(diagnoseAmoFailure(sourceThrottled, NOW)?.message).toBe(
      "AMO accepts uploads again at 2026-12-07T08:00:57Z (in 1m). Re-run this job after that.",
    );
  });

  it("leaves anything else to web-ext's own output", () => {
    expect(diagnoseAmoFailure("WebExtError: Validation failed", NOW)).toBeNull();
  });
});

describe("annotate", () => {
  it("is a workflow error annotation on Actions, so the run summary names the cause", () => {
    expect(annotate({ title: "T", message: "M" }, true)).toBe("::error title=T::M");
  });

  it("is a warning while the script waits, since nothing is wrong yet", () => {
    expect(annotate({ title: "T", message: "M", retryAfterSeconds: 1 }, true)).toBe("::warning title=T::M");
  });

  it("is plain text locally", () => {
    expect(annotate({ title: "T", message: "M" }, false)).toBe("T: M");
  });
});
