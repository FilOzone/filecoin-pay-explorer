import { execFile } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// The explorer's pinned filecoin-pin devDependency; set FILECOIN_PIN_BIN to a local build's dist/cli.js
// to test an unreleased CLI.
const FILECOIN_PIN_BIN = process.env.FILECOIN_PIN_BIN ?? path.join(__dirname, "../node_modules/.bin/filecoin-pin");

type Cli = { run: (...args: string[]) => Promise<string> };

/**
 * A filecoin-pin CLI pointed at `consoleUrl`, with its own data directory so the saved session key stays out of
 * yours, and none of your shell's filecoin-pin settings or telemetry.
 */
export async function filecoinPin(consoleUrl: string): Promise<Cli> {
  const home = await mkdtemp(path.join(tmpdir(), "filecoin-pin-e2e-"));
  // Only PATH comes from the shell: the CLI reads NETWORK, RPC_URL, PRIVATE_KEY and more from the environment,
  // and telemetry reports every run otherwise. env-paths puts its data under XDG_DATA_HOME ahead of HOME on Linux,
  // and under LOCALAPPDATA, else the profile os.homedir() finds through USERPROFILE, on Windows.
  // The cast is for Next's global types, which require NODE_ENV on every ProcessEnv; the CLI never reads it.
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    XDG_DATA_HOME: home,
    USERPROFILE: home,
    LOCALAPPDATA: home,
    APPDATA: home,
    CONSOLE_URL: consoleUrl,
    FILECOIN_PIN_TELEMETRY_DISABLED: "true",
  } as unknown as NodeJS.ProcessEnv;
  return {
    // `login --no-wait` exits 2 by design, so the output is read whatever the exit code.
    run: (...args) =>
      new Promise((resolve) => {
        execFile(FILECOIN_PIN_BIN, args, { env, timeout: 120_000 }, (_error, stdout, stderr) =>
          resolve(`${stdout}${stderr}`),
        );
      }),
  };
}

/** The console path (with query) of the first link in CLI output that points at `consoleUrl`. */
export function consoleLink(output: string, consoleUrl: string): string {
  const url = output.split("\n").find((line) => line.startsWith(consoleUrl));
  if (!url) throw new Error(`no ${consoleUrl} link in filecoin-pin output:\n${output}`);
  const { pathname, search } = new URL(url.trim());
  return `${pathname}${search}`;
}
