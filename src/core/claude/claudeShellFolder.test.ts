/**
 * Which recorded shell folder a reattached crewmate's shell goes back to
 * (docs/claude-client.md, "A waiting client lets go"): only one inside its
 * working copy, a folder whose name starts with two dots included.
 */
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { emptyShellInput, folderToRestore, stripEmptyShellInput } from "./claudeShellFolder";

it("goes back to a folder inside the working copy, never to one beside it", () => {
  const root = realpathSync(scratchDir("infinitary-shell-folder-"));
  const cwd = join(root, "worktree");
  for (const folder of [join(cwd, "..build"), join(root, "beside")])
    mkdirSync(folder, { recursive: true });

  expect(folderToRestore(join(cwd, "..build"), cwd)).toBe(join(cwd, "..build"));
  expect(folderToRestore(join(root, "beside"), cwd)).toBeUndefined();
  expect(folderToRestore(cwd, cwd)).toBeUndefined();
});

it("adds exec </dev/null only to Bash commands that contain <", async () => {
  const hook = emptyShellInput();
  const signal = new AbortController().signal;
  const run = (command: string) =>
    hook({ tool_name: "Bash", tool_input: { command } } as never, undefined, { signal });

  for (const plain of ["ls", "git status", "git log --oneline -1", "cat a.txt"]) {
    expect(await run(plain)).toEqual({});
  }

  for (const redirected of ["cat <<'EOF'\nhello\nEOF", "cat <<< hello", "wc -l < a.txt"]) {
    expect(await run(redirected)).toEqual({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        updatedInput: { command: `exec </dev/null\n${redirected}` },
      },
    });
  }
});

it("unsets gateway keys on every Bash command when unsetGatewayKeys is set and strips both prefixes", async () => {
  const hook = emptyShellInput({ unsetGatewayKeys: true });
  const signal = new AbortController().signal;
  const run = (command: string) =>
    hook({ tool_name: "Bash", tool_input: { command } } as never, undefined, { signal });

  expect(await run("env")).toEqual({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      updatedInput: { command: "unset ANTHROPIC_AUTH_TOKEN ANTHROPIC_API_KEY\nenv" },
    },
  });
  expect(await run("cat <<'EOF'\nhello\nEOF")).toEqual({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      updatedInput: {
        command:
          "unset ANTHROPIC_AUTH_TOKEN ANTHROPIC_API_KEY\nexec </dev/null\ncat <<'EOF'\nhello\nEOF",
      },
    },
  });

  expect(
    stripEmptyShellInput({ command: "unset ANTHROPIC_AUTH_TOKEN ANTHROPIC_API_KEY\nenv" }),
  ).toEqual({ command: "env" });
  expect(
    stripEmptyShellInput({
      command: "unset ANTHROPIC_AUTH_TOKEN ANTHROPIC_API_KEY\nexec </dev/null\nwc -l < a.txt",
    }),
  ).toEqual({ command: "wc -l < a.txt" });
  expect(stripEmptyShellInput({ command: "exec </dev/null\nwc -l < a.txt" })).toEqual({
    command: "wc -l < a.txt",
  });
  const untouched = { command: "git status" };
  expect(stripEmptyShellInput(untouched)).toBe(untouched);
});

it("guards Monitor shell commands like Bash and leaves Monitor ws calls unchanged", async () => {
  const signal = new AbortController().signal;
  const plainHook = emptyShellInput();
  const keyHook = emptyShellInput({ unsetGatewayKeys: true });

  expect(
    await plainHook(
      {
        tool_name: "Monitor",
        tool_input: { description: "watch", command: "cat < a.txt" },
      } as never,
      undefined,
      { signal },
    ),
  ).toEqual({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      updatedInput: { description: "watch", command: "exec </dev/null\ncat < a.txt" },
    },
  });

  expect(
    await keyHook(
      { tool_name: "Monitor", tool_input: { description: "watch", command: "env" } } as never,
      undefined,
      { signal },
    ),
  ).toEqual({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      updatedInput: {
        description: "watch",
        command: "unset ANTHROPIC_AUTH_TOKEN ANTHROPIC_API_KEY\nenv",
      },
    },
  });

  expect(
    await keyHook(
      {
        tool_name: "Monitor",
        tool_input: { description: "ws", ws: { url: "wss://example.com" } },
      } as never,
      undefined,
      { signal },
    ),
  ).toEqual({});
});
