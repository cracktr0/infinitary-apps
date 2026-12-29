/**
 * Which recorded shell folder a reattached crewmate's shell goes back to
 * (docs/claude-client.md, "A waiting client lets go"): only one inside its
 * working copy, a folder whose name starts with two dots included.
 */
import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { emptyShellInput, folderToRestore } from "./claudeShellFolder";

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
