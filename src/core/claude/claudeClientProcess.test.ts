import { EventEmitter } from "node:events";
import { PassThrough, type Readable, type Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import {
  buildWindowsCommandLine,
  buildWindowsEnvBlock,
  quoteWindowsArg,
  type WindowsHiddenProcess,
  type WindowsHiddenSpawnOptions,
  winSpawnError,
  winSpawnErrorCode,
} from "../placed/windowsHiddenSpawn";
import { ClaudeClientExit, claudeClientSpawn } from "./claudeClientProcess";

function fakeProcess(pid?: number): WindowsHiddenProcess {
  const emitter = new EventEmitter();
  return Object.assign(emitter, {
    pid,
    stdin: new PassThrough() as Writable,
    stdout: new PassThrough() as Readable,
    stderr: new PassThrough() as Readable,
    killed: false,
    exitCode: null as number | null,
    signalCode: null as NodeJS.Signals | null,
    kill: () => true,
  });
}

describe("claudeClientSpawn on Windows with lead", () => {
  it("starts the client directly through windowsSpawn and never spawns process.execPath", () => {
    const calls: WindowsHiddenSpawnOptions[] = [];
    const led: number[] = [];
    let released = false;
    const child = fakeProcess(4242);
    const spawnClient = claudeClientSpawn({
      platform: "win32",
      lead: (pid) => {
        led.push(pid);
        return () => {
          released = true;
        };
      },
      windowsSpawn: (options) => {
        calls.push(options);
        options.onSpawn?.(4242);
        return child;
      },
    });

    const spawned = spawnClient({
      command: "C:\\Users\\example\\.local\\bin\\claude.exe",
      args: ["--output-format", "stream-json"],
      cwd: "C:\\work",
      env: { PATH: "C:\\Windows\\System32" },
      signal: new AbortController().signal,
    });

    expect(spawned).toBe(child);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toBe("C:\\Users\\example\\.local\\bin\\claude.exe");
    expect(calls[0]?.command).not.toBe(process.execPath);
    expect(calls[0]?.args).toEqual(["--output-format", "stream-json"]);
    expect(led).toEqual([4242]);
    expect(released).toBe(false);
    child.emit("exit", 0, null);
    expect(released).toBe(true);
  });

  it("reports a Windows shortage error code to ClaudeClientExit and keeps ENOENT out of shortages", async () => {
    const shortageExit = new ClaudeClientExit();
    const spawnShortage = claudeClientSpawn({
      platform: "win32",
      exit: shortageExit,
      lead: () => undefined,
      windowsSpawn: (options) => {
        const proc = fakeProcess(undefined);
        process.nextTick(() => proc.emit("error", winSpawnError(8, options.command)));
        return proc;
      },
    });
    const shortageChild = spawnShortage({
      command: "claude.exe",
      args: [],
      cwd: "C:\\work",
      env: {},
      signal: new AbortController().signal,
    });
    const shortageErr = await new Promise<NodeJS.ErrnoException>((resolve) =>
      shortageChild.once("error", (err) => resolve(err as NodeJS.ErrnoException)),
    );
    await shortageExit.running();
    expect(shortageErr.code).toBe("ENOMEM");
    expect(shortageExit.startShortage()).toBe("ENOMEM");

    const missingExit = new ClaudeClientExit();
    const spawnMissing = claudeClientSpawn({
      platform: "win32",
      exit: missingExit,
      lead: () => undefined,
      windowsSpawn: (options) => {
        const proc = fakeProcess(undefined);
        process.nextTick(() => proc.emit("error", winSpawnError(2, options.command)));
        return proc;
      },
    });
    const missingChild = spawnMissing({
      command: "C:\\no-such-dir\\claude.exe",
      args: [],
      cwd: "C:\\work",
      env: {},
      signal: new AbortController().signal,
    });
    const missingErr = await new Promise<NodeJS.ErrnoException>((resolve) =>
      missingChild.once("error", (err) => resolve(err as NodeJS.ErrnoException)),
    );
    await missingExit.running();
    expect(missingErr.code).toBe("ENOENT");
    expect(missingExit.startShortage()).toBeUndefined();
  });
});

describe("windowsHiddenSpawn helpers", () => {
  it("maps Win32 spawn errors to POSIX codes", () => {
    expect(winSpawnErrorCode(2)).toBe("ENOENT");
    expect(winSpawnErrorCode(3)).toBe("ENOENT");
    expect(winSpawnErrorCode(4)).toBe("EMFILE");
    expect(winSpawnErrorCode(5)).toBe("EACCES");
    expect(winSpawnErrorCode(8)).toBe("ENOMEM");
    expect(winSpawnErrorCode(1450)).toBe("EAGAIN");
  });

  it("quotes Windows command-line arguments and builds a sorted UTF-16LE environment block", () => {
    expect(quoteWindowsArg("plain")).toBe("plain");
    expect(quoteWindowsArg("")).toBe('""');
    expect(quoteWindowsArg('a "b" c\\')).toBe('"a \\"b\\" c\\\\"');
    const cmd = buildWindowsCommandLine("C:\\Program Files\\claude.exe", ["--flag", "a b"]);
    expect(cmd.toString("utf16le")).toBe('"C:\\Program Files\\claude.exe" --flag "a b"\0');
    const env = buildWindowsEnvBlock({ Z_VAR: "2", a_var: "1", SKIP: undefined });
    expect(env?.toString("utf16le")).toBe("a_var=1\0Z_VAR=2\0\0");
  });
});
