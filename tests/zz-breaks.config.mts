// Throwaway: each project runs one test file against one deliberate break of the real code; every project must fail.
import { resolve } from "node:path";
import { defineConfig } from "vitest/config";
const root = process.env.BREAK_ROOT ?? process.cwd();
const onMac = process.platform === "darwin";
type Break = { name: string; file: string; from: string; to: string; test: string; t?: string };
const P = "src/core/placed/", O = "src/core/orchestrator/", C = "src/core/claude/";
const bounded = `${P}overAsk.bounded.test.ts`, notice = `${P}overAskNotice.test.ts`;
export const breaks: Break[] = [
  { name: "memory-exactly-twice-not-counted", file: `${P}overAsk.ts`, from: "if (heldBytes < overMemoryBytes(demand, times)) return undefined;", to: "if (heldBytes <= overMemoryBytes(demand, times)) return undefined;", test: bounded },
  { name: "memory-inside-ask-counted", file: `${P}overAsk.ts`, from: "return demand.memoryBytes * ASK_TIMES * times;", to: "return demand.memoryBytes * ASK_TIMES * times - 1;", test: bounded },
  { name: "minute-shortened-by-a-reading", file: `${P}overAsk.ts`, from: "export const OVER_MEMORY_MS = 60_000;", to: "export const OVER_MEMORY_MS = 50_000;", test: bounded },
  { name: "missing-reading-counts-as-over", file: `${P}overAsk.ts`, from: "const since = last?.read && at - last.at", to: "const since = last && at - last.at", test: bounded },
  { name: "sleep-counts-as-over", file: `${P}overAsk.ts`, from: "last?.read && at - last.at <= RESOURCE_MAX_AGE_MS ? at - last.at : 0", to: "last?.read ? at - last.at : 0", test: bounded },
  { name: "lower-level-told-after-higher", file: `${P}overAskNotice.ts`, from: "(times) => times >= use.times &&", to: "(times) => times === use.times &&", test: bounded },
  { name: "restart-forgets-told", file: `${P}overAskNotice.ts`, from: "if (heard) continue;", to: "", test: bounded },
  { name: "processors-under-a-whole-window", file: `${P}overAsk.ts`, from: "newest && overMs >= OVER_CPU_WINDOW_MS ?", to: "newest && overMs > 0 ?", test: bounded },
  { name: "processors-twice-alone", file: `${P}overAsk.ts`, from: "Math.max(demand.cpu * ASK_TIMES, demand.cpu + OVER_CPU_MORE) * times", to: "demand.cpu * ASK_TIMES * times", test: bounded },
  { name: "lines-resident-memory-only", file: `${P}overAsk.ts`, from: "const heldBytes = memoryHeld(size);", to: "const heldBytes = size.residentBytes;", test: notice },
  { name: "room-from-held-memory", file: `${P}loadLine.ts`, from: "resident += size.residentBytes;", to: "resident += memoryHeld(size);", test: notice, t: "leaves the room" },
  { name: "reserve-from-held-memory", file: `${P}loadLine.ts`, from: "const resident = this.measuredMemory.get(held.id)?.residentBytes ?? 0;", to: "const resident = memoryHeld(this.measuredMemory.get(held.id) ?? { residentBytes: 0 });", test: notice },
  { name: "footprint-ignored-in-sums", file: `${P}heldMemory.ts`, from: "(row.footprintBytes ?? row.residentBytes)", to: "row.residentBytes", test: `${P}heldMemory.test.ts` },
  { name: "older-computer-asked", file: `${P}placedSession.ts`, from: "|| !this.link.takesBackgroundCommands()", to: "", test: `${P}placedSession.backgroundCommands.test.ts` },
  { name: "nothing-moved-before-the-steer", file: `${O}waitingCommands.ts`, from: "if (!task?.session?.backgroundCommands ||", to: "if (task ||", test: `${O}crewSteer.heavyRunOverAsk.test.ts` },
  { name: "wake-words-lose-the-limit", file: `${O}jobWakes.ts`, from: "with a limit of its own", to: "", test: `${O}wakes.words.crewmate.runs.test.ts` },
  { name: "subagents-moved-too", file: `${C}claudeRollingSession.ts`, from: ".filter((call) => SHELL_TOOLS.has(call.toolName))", to: "", test: `${C}claudeSession.test.ts`, t: "waiting shell commands" },
  { name: "real-client-never-asked", file: `${C}claudeRollingSession.ts`, from: "connection.query.backgroundTasks(call.callId)", to: "Promise.resolve(true)", test: `${C}claudeSession.integration.test.ts`, t: "reads a steer while its foreground" },
  { name: "work-computer-answers-no", file: "src/core/helper/sessionHost.ts", from: "(await held.session?.backgroundCommands?.()) ?? false", to: "false", test: "src/core/helper/sessionHost.test.ts", t: "move a waiting command" },
  { name: "client-wait-unbounded", file: `${C}claudeRollingSession.ts`, from: "await Promise.race([connection.query.backgroundTasks(call.callId), late])", to: "await connection.query.backgroundTasks(call.callId)", test: "src/core/helper/sessionHost.test.ts" },
  { name: "average-counts-a-short-burst", file: `${P}overAsk.ts`, from: "export const OVER_CPU_WINDOW_MS = 5 * 60_000;", to: "export const OVER_CPU_WINDOW_MS = 4 * 60_000;", test: notice },
  { name: "warning-ranks-resident", file: `${P}resourcePressure.ts`, from: "most && memoryHeld(most) >= memoryHeld(task)", to: "most && most.residentBytes >= task.residentBytes", test: `${P}resourcePressure.test.ts`, t: "ranks and words" },
  { name: "end-line-always-resident", file: "src/core/axi/loadCommands.ts", from: "const counted = peak.peakFootprint", to: "const counted = false", test: "src/core/axi/channel.test.ts" },
  { name: "unshown-run-measured", file: `${P}loadLine.ts`, from: "(held) => held.state === \"running\" && shownTheTasks(held, this.options.owners),", to: "(held) => held.state === \"running\",", test: notice, t: "not shown to be" },
  { name: "mac-footprint-unread-peak", file: `${P}macFootprints.ts`, from: "if (!read) return;", to: "return;", test: `${P}loadPeak.integration.test.ts` },
  { name: "mac-footprint-unread-use", file: `${P}macFootprints.ts`, from: "if (!read) return;", to: "return;", test: `${P}processResources.integration.test.ts`, t: "attributes a shell job" },
];
const alias = { "@core": resolve(root, "src/core"), "@shared": resolve(root, "src/shared") };
const setup = ["everyLanguage", "comingSoonRuns", "antigravityMultiAccountRuns", "scratchDirCleanup", "waitWindow"].map((f) => resolve(root, `tests/helpers/${f}.ts`));
const { axiProcessRunBundle } = await import(resolve(root, "tests/helpers/axiProcessRunBundle.ts"));
export default defineConfig({
  root,
  test: {
    globalSetup: [resolve(root, "tests/helpers/vitestGlobalSetup.ts")],
    maxWorkers: 2,
    expect: { requireAssertions: true },
    projects: breaks.filter((b) => b.name.startsWith("mac-") === onMac).map((b) => ({
      root,
      resolve: { alias },
      plugins: [
        axiProcessRunBundle(),
        {
          name: "break",
          enforce: "pre" as const,
          transform(code: string, id: string) {
            if (id.split("?")[0] !== resolve(root, b.file)) return;
            if (code.split(b.from).length !== 2) throw new Error(`BREAK DID NOT APPLY: ${b.name}`);
            return code.replace(b.from, () => b.to);
          },
        },
      ],
      test: { name: b.name, environment: "node", include: [b.test], isolate: true, setupFiles: b.test.includes("channel.test") || b.test.includes("integration") ? [...setup, resolve(root, "tests/helpers/axiProcessRunSetup.ts")] : setup },
    })),
  },
});
