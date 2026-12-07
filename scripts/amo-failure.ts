// Names the cause of a failed AMO upload, because the red job looks the same whether AMO
// throttled it (heals itself) or blocked the account until a person accepts new terms
// (never heals). The second sat unnoticed for a week, read as the first.
import { spawn } from "node:child_process";

export interface Diagnosis {
  title: string;
  message: string;
  retryAfterSeconds?: number;
}

// Seen throttles cluster at 9-15 min or run to hours; waiting longer only delays the red.
export const MAX_THROTTLE_WAIT_SECONDS = 15 * 60;
const MAX_RETRIES = 3;

const AGREEMENT = /accept our Firefox Add-on Distribution Agreement[^"]*?(https:\/\/\S+?)"/;
const THROTTLED = /Request was throttled\. Expected available in (\d+) seconds/;
// web-ext uploads, creates the version, then attaches the source. Only the first two
// fail before the version exists; after that a retry re-submits a spent version number.
const BEFORE_VERSION = /WebExtError: (Upload failed|Submission failed)/;

export function diagnoseAmoFailure(output: string, now: Date, canRetry = true): Diagnosis | null {
  const agreement = AGREEMENT.exec(output);
  if (agreement) {
    return {
      title: "AMO blocked the upload: action required",
      message:
        `The AMO account must accept the updated Distribution Agreement and Review Policies at ${agreement[1]} ` +
        "— every upload fails until it does. Then re-run this job.",
    };
  }
  const throttled = THROTTLED.exec(output);
  if (throttled) {
    const seconds = Number(throttled[1]);
    const at = new Date(now.getTime() + seconds * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    const minutes = Math.ceil(seconds / 60);
    const h = Math.floor(minutes / 60);
    const wait = h > 0 ? `${h}h ${minutes % 60}m` : `${minutes}m`;
    if (canRetry && seconds <= MAX_THROTTLE_WAIT_SECONDS && BEFORE_VERSION.test(output)) {
      return {
        title: "AMO rate limit: waiting",
        message: `AMO accepts uploads again at ${at} (in ${wait}). Retrying then.`,
        retryAfterSeconds: seconds,
      };
    }
    return {
      title: "AMO rate limit: heals itself",
      message: `AMO accepts uploads again at ${at} (in ${wait}). Re-run this job after that.`,
    };
  }
  return null;
}

export function annotate(d: Diagnosis, onActions: boolean): string {
  const level = d.retryAfterSeconds === undefined ? "error" : "warning";
  return onActions ? `::${level} title=${d.title}::${d.message}` : `${d.title}: ${d.message}`;
}

// Streams web-ext's output live (signing polls for minutes) while keeping a copy to diagnose.
function runOnce(bin: string, args: readonly string[]): Promise<{ status: number; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["inherit", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      process.stdout.write(chunk);
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      process.stderr.write(chunk);
      output += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ status: code ?? 1, output }));
  });
}

export async function runWebExt(bin: string, args: readonly string[]): Promise<number> {
  for (let retry = 0; ; retry++) {
    const { status, output } = await runOnce(bin, args);
    if (status === 0) return 0;
    const d = diagnoseAmoFailure(output, new Date(), retry < MAX_RETRIES);
    if (!d) return status;
    console.error(annotate(d, process.env["GITHUB_ACTIONS"] === "true"));
    const wait = d.retryAfterSeconds;
    if (wait === undefined) return status;
    // A margin past AMO's estimate, which is to the second.
    await new Promise((r) => setTimeout(r, (wait + 5) * 1000));
  }
}
