import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
/** The RUA command hands out a new token once the old one has a minute left. */
const RENEW_MILLISECONDS = 50_000;

/**
 * Reads tokens from the account saved by `rua auth login`. They run out, so
 * this asks the RUA command for a new one shortly before that.
 */
export function savedSignIn(
  apiUrl: string,
  command = "rua",
): () => Promise<string> {
  let held = { token: "", expiresAt: 0 };
  let pending: Promise<string> | undefined;

  async function refresh(): Promise<string> {
    let answer: { access_token?: unknown; expires_at?: unknown };
    try {
      const { stdout } = await run(
        command,
        ["auth", "token", "--api-url", apiUrl],
        { timeout: 20_000 },
      );
      answer = JSON.parse(stdout);
    } catch {
      // WHY: The cause may quote the command's output, which can hold a token.
      throw new Error(
        "Could not use your RUA sign-in. Install the RUA CLI and run: rua auth login",
      );
    }
    const { access_token: token, expires_at: expiresAt } = answer;
    if (typeof token !== "string" || typeof expiresAt !== "number")
      throw new Error("The RUA CLI did not return a token. Run: rua update");
    held = { token, expiresAt: expiresAt * 1000 };
    return token;
  }

  return () => {
    const left = held.expiresAt - Date.now();
    if (left > RENEW_MILLISECONDS) return Promise.resolve(held.token);
    pending ??= refresh().finally(() => {
      pending = undefined;
    });
    if (left <= 0) return pending;
    // ROBOT-SAFETY: Stop must not wait for a new token while the old one works.
    pending.catch(() => undefined);
    return Promise.resolve(held.token);
  };
}
