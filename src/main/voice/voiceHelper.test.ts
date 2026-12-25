import { EventEmitter } from "node:events";
import {
  RECOGNIZER_IDLE_MS,
  RECOGNIZER_LIMITS_MS,
  recognizerPlaceFor,
} from "@shared/voiceRecognizer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class FakeChild extends EventEmitter {
  sent: Array<{ id: number; type: string; audio?: Float32Array }> = [];
  postMessage = vi.fn((message: { id: number; type: string }) => this.sent.push(message));
  // Kept apart from kill(), which the app replaces with its own stop (src/main/host/stopWithoutWaiting.ts).
  ended = vi.fn(() => {
    this.emit("exit", 0);
    return true;
  });
  kill = () => this.ended();
  reply(index: number, data: Record<string, unknown>) {
    this.emit("message", { id: this.sent[index]?.id, ...data });
  }
}

const fixture = vi.hoisted(() => ({
  children: [] as FakeChild[],
  fork: vi.fn(),
}));
vi.mock("electron", () => ({ utilityProcess: { fork: fixture.fork } }));

import { createVoiceHelper } from "./voiceHelper";

function forked(index: number): FakeChild {
  const child = fixture.children[index];
  if (!child) throw new Error(`No helper process ${index} was started.`);
  return child;
}

beforeEach(() => {
  vi.useFakeTimers();
  fixture.children = [];
  fixture.fork.mockReset().mockImplementation(() => {
    const child = new FakeChild();
    fixture.children.push(child);
    return child;
  });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("where this computer transcribes", () => {
  it("runs the voice helper where its library lists a graphics provider and keeps the window's recognizer elsewhere", () => {
    // What ONNX Runtime 1.24's builds list: Apple silicon's, an Intel Mac's
    // (no build) and Linux arm64's (no graphics provider).
    const graphicsCard = true;
    expect(recognizerPlaceFor({ providers: ["cpu", "webgpu", "coreml"], graphicsCard })).toBe(
      "helper",
    );
    expect(recognizerPlaceFor({ providers: null, graphicsCard })).toBe("window");
    expect(recognizerPlaceFor({ providers: ["cpu"], graphicsCard })).toBe("window");
  });
});

describe("the voice helper process", () => {
  const options = { entryPath: "/app/out/main/voiceHelper.js", modelsDir: "/data/models" };

  it("starts on the first recording with the models directory, and hands it the recording", async () => {
    const helper = createVoiceHelper(options);
    expect(fixture.fork).not.toHaveBeenCalled();
    const audio = new Float32Array([0.25, -0.25]);
    const words = helper.transcribe(audio);
    expect(fixture.fork).toHaveBeenCalledWith(options.entryPath, [options.modelsDir], {
      serviceName: "Infinitary Voice",
      stdio: "inherit",
    });
    const child = forked(0);
    expect(child.sent[0]).toMatchObject({ type: "transcribe", audio });
    child.reply(0, { type: "result", text: "Please fix the login page." });
    await expect(words).resolves.toBe("Please fix the login page.");
  });

  it("ends the process after three idle minutes and starts a fresh one for the next recording", async () => {
    const helper = createVoiceHelper(options);
    const warm = helper.warmUp();
    const child = forked(0);
    child.reply(0, { type: "ready" });
    await warm;
    vi.advanceTimersByTime(RECOGNIZER_IDLE_MS - 1);
    expect(child.ended).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(child.ended).toHaveBeenCalledOnce();
    const again = helper.warmUp();
    expect(fixture.fork).toHaveBeenCalledTimes(2);
    forked(1).reply(0, { type: "ready" });
    await again;
  });

  it("fails a recording whose helper exits, and starts another for the next", async () => {
    const helper = createVoiceHelper(options);
    const words = helper.transcribe(new Float32Array(8));
    forked(0).emit("exit", 9);
    await expect(words).rejects.toThrow("The voice helper stopped working.");
    const next = helper.transcribe(new Float32Array(8));
    const child = forked(1);
    child.reply(0, { type: "result", text: "again" });
    await expect(next).resolves.toBe("again");
  });

  it("ends the process when the app releases it", () => {
    const helper = createVoiceHelper(options);
    void helper.warmUp().catch(() => {});
    helper.release();
    expect(forked(0).ended).toHaveBeenCalledOnce();
  });

  // #1686: one voice pass that never ended - on Microsoft's software adapter it ran over 20
  // minutes - held every later request behind it, so each hold showed "transcribing what you
  // said" until the app quit. #1517 met the same wait. Past its limit the helper is ended, what
  // waited fails (the window then says it could not transcribe), and the next press answers.
  it("#1686: ends a helper whose warm-up never ends, fails what waited behind it, and answers the next press in a fresh helper", async () => {
    const log = vi.fn();
    const helper = createVoiceHelper({ ...options, log });
    const warm = helper.warmUp();
    const words = helper.transcribe(new Float32Array(8));
    const stuck = forked(0);
    expect(stuck.sent.map((request) => request.type)).toEqual(["init", "transcribe"]);
    vi.advanceTimersByTime(RECOGNIZER_LIMITS_MS.load - 1);
    expect(stuck.ended).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(stuck.ended).toHaveBeenCalledOnce();
    await expect(warm).rejects.toThrow("The voice recognizer took longer than 240 s");
    await expect(words).rejects.toThrow("The voice recognizer took longer than 240 s");
    // The app ended it on purpose: no line says it exited by itself.
    expect(log).not.toHaveBeenCalled();

    const next = helper.transcribe(new Float32Array(8));
    const fresh = forked(1);
    fresh.reply(0, { type: "result", text: "Please fix the login page." });
    await expect(next).resolves.toBe("Please fix the login page.");
  });

  it("#1686: gives a transcription on a loaded model its own limit, started once the warm-up answered", async () => {
    const helper = createVoiceHelper(options);
    const warm = helper.warmUp();
    const words = helper.transcribe(new Float32Array(8));
    const child = forked(0);
    vi.advanceTimersByTime(RECOGNIZER_LIMITS_MS.load - 1);
    child.reply(0, { type: "ready" });
    await warm;
    vi.advanceTimersByTime(RECOGNIZER_LIMITS_MS.transcribe - 1);
    expect(child.ended).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(child.ended).toHaveBeenCalledOnce();
    await expect(words).rejects.toThrow("The voice recognizer took longer than 120 s");
  });

  it("keeps the speech library's load failure and an unexpected exit in the voice log", () => {
    const log = vi.fn();
    const helper = createVoiceHelper({ ...options, log });
    void helper.warmUp().catch(() => {});
    const child = forked(0);
    child.emit("message", { type: "log", line: "The speech library did not load: boom" });
    child.emit("exit", 3);
    expect(log.mock.calls).toEqual([
      ["The speech library did not load: boom"],
      ["The voice helper exited with code 3."],
    ]);
  });
});
