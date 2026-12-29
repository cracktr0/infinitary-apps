import { type ChildProcess, spawn } from "node:child_process";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { processRoots } from "../placed/processRoots";
import { hostPlatform } from "../platform";
import { asTaskProgram } from "../taskPrograms";

/**
 * The Claude client a session's query runs, spawned by the app through the
 * SDK's supported `spawnClaudeCodeProcess` hook, so its session knows when
 * it has exited (docs/claude-client.md, "The client's process"). The SDK's
 * close ends the client's input and sends SIGTERM only 2 s on, but ends its
 * message stream after at most 2 s, whether the client has gone or not; a
 * session that let go of its store there could leave a client still running
 * on it (INF-3500).
 */

/**
 * The system's codes for a start refused for want of room for one more
 * program: a full process table, memory, or open files. They pass, so a
 * turn whose client met one goes again; a missing or refused program
 * (ENOENT, EACCES) does not, and keeps its own handling.
 */
const START_SHORTAGES: ReadonlySet<string> = new Set(["EAGAIN", "ENOMEM", "EMFILE", "ENFILE"]);

/** Where a session learns when the clients its query spawned have exited. */
export class ClaudeClientExit {
  private pending: Promise<void> | undefined;
  private refused: string | undefined;

  /** Watches a client the hook spawned until it exits. */
  watch(child: ChildProcess): void {
    const exited = new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      // A client that never started has nothing to wait for.
      child.once("error", (error: NodeJS.ErrnoException) => {
        if (child.pid !== undefined) return;
        if (error.code !== undefined && START_SHORTAGES.has(error.code)) this.refused = error.code;
        resolve();
      });
    });
    const before = this.pending;
    const all = before ? Promise.all([before, exited]).then(() => undefined) : exited;
    this.pending = all;
    void all.then(() => {
      if (this.pending === all) this.pending = undefined;
    });
  }

  /** The shortage code of a client the system refused to start, if one was. */
  startShortage(): string | undefined {
    return this.refused;
  }

  /** Resolves once every client watched has exited; undefined when none still runs. */
  running(): Promise<void> | undefined {
    return this.pending;
  }
}

/** How a coding client is named when the system holds or stops it (`asTaskProgram`). */
// i18n-exempt: a product name.
const CLAUDE_CLIENT_LABEL = "Claude Code";

/**
 * Windows: `detached: true` passes `DETACHED_PROCESS`, which causes Windows to
 * ignore `CREATE_NO_WINDOW` (`windowsHide: true`), leaving the client with no
 * console so any console program it starts plainly flashes a visible window.
 * Starting this tiny launcher detached keeps it outside Node's own job so it
 * can join the crew and task jobs, and having it spawn the client with
 * `windowsHide: true` (without `detached`) gives the client a hidden console
 * while its own libuv kill-on-close job (with silent breakaway) ends the client
 * when the launcher ends without ending commands the client started.
 */
// i18n-exempt: inline Node launcher script, never shown to a person.
const WINDOWS_HIDDEN_CLIENT_LAUNCHER = [
  "const [mode, file, ...args] = process.argv.slice(1);",
  "const env = { ...process.env };",
  'if (mode === "d") delete env.ELECTRON_RUN_AS_NODE;',
  "else env.ELECTRON_RUN_AS_NODE = mode.slice(2);",
  'const child = require("node:child_process").spawn(file, args, { stdio: "inherit", windowsHide: true, env });',
  'child.once("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));',
  'child.once("error", (err) => { process.stderr.write(String(err) + "\\n"); process.exit(127); });',
].join("");

/**
 * The hook: the executable, arguments, already-filtered environment and late
 * abort signal the SDK names, unchanged, on piped streams without a terminal.
 * The client's stderr goes to the host log. With an owner, the process started
 * is that task's process root until it exits (docs/helper.md, "Running
 * tasks' resource use"): the client, or on Linux the keeper above it
 * (docs/helper/leftover-parent.md). It starts as a task's program, which
 * Linux's out-of-memory killer picks before the app (`asTaskProgram`).
 */
export function claudeClientSpawn(input: {
  stderr?: (data: string) => void;
  owner?: string;
  exit?: ClaudeClientExit;
  /** Called with the client's process number as soon as it is spawned (`TaskShell.lead`). */
  lead?: (pid: number) => (() => void) | void;
}): NonNullable<Options["spawnClaudeCodeProcess"]> {
  return (options) => {
    const command =
      input.owner !== undefined
        ? asTaskProgram(options.command, options.args, undefined, {
            owner: input.owner,
            label: CLAUDE_CLIENT_LABEL,
          })
        : { file: options.command, args: options.args };
    const detached = input.lead !== undefined;
    const hideDetachedConsole = detached && hostPlatform() === "win32";
    const priorRunAsNode = options.env?.ELECTRON_RUN_AS_NODE;
    const spawnFile = hideDetachedConsole ? process.execPath : command.file;
    const spawnArgs = hideDetachedConsole
      ? [
          "-e",
          WINDOWS_HIDDEN_CLIENT_LAUNCHER,
          priorRunAsNode === undefined ? "d" : `v:${priorRunAsNode}`,
          command.file,
          ...command.args,
        ]
      : command.args;
    const spawnEnv = hideDetachedConsole
      ? { ...options.env, ELECTRON_RUN_AS_NODE: "1" }
      : options.env;
    const child = spawn(spawnFile, spawnArgs, {
      cwd: options.cwd,
      // The SDK received the session’s already-filtered hostEnv; do not re-add ambient switches or credentials.
      env: spawnEnv,
      signal: options.signal,
      windowsHide: true,
      // Node keeps a child it did not detach in a Windows job of its own, and
      // such a program cannot join the crew job once that holds a detached task
      // shell, so a client that leads one starts outside it. `lead` then nests
      // an app-owned kill-on-close job (`endWithApp`) so the client still ends
      // when the app closes or crashes while its commands stay in the task job.
      detached,
      stdio: ["pipe", "pipe", "pipe"],
    });
    input.exit?.watch(child);
    // In the same turn as the spawn, before the client has run far enough to
    // start a program of its own.
    const releaseLead = child.pid ? input.lead?.(child.pid) : undefined;
    if (releaseLead) child.once("exit", releaseLead);
    if (input.owner !== undefined && child.pid) {
      const release = processRoots.add(child.pid, input.owner, "session");
      child.once("exit", release);
    }
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (data: string) => input.stderr?.(data));
    return child;
  };
}
