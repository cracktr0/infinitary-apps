import { readdirSync, readlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { settingFrom } from "@shared/envSettings";
import { app } from "electron";
import { hostPlatform } from "../../core/platform";

/**
 * The kernel drivers of the graphics cards the speech library's Linux build
 * runs Whisper on, through Vulkan: Intel's, AMD's and NVIDIA's on an x64
 * desktop (docs/architecture.md section 8, "Where speech runs"). A virtual
 * or display-only device is none of them, and neither is a processor
 * standing in for a card, which would take minutes over a sentence.
 */
const LINUX_GRAPHICS_DRIVERS = new Set(["i915", "xe", "amdgpu", "nvidia", "nouveau"]);

/**
 * Whether a Linux computer has a graphics card for speech: a render node the
 * kernel made for one of those cards (`/sys/class/drm/renderD*`, whose
 * device names its driver).
 */
export function linuxGraphicsCard(sysfs = "/sys"): boolean {
  const drm = join(sysfs, "class", "drm");
  let nodes: string[];
  try {
    nodes = readdirSync(drm).filter((entry) => entry.startsWith("renderD"));
  } catch {
    return false;
  }
  return nodes.some((node) => {
    try {
      return LINUX_GRAPHICS_DRIVERS.has(
        basename(readlinkSync(join(drm, node, "device", "driver"))),
      );
    } catch {
      return false;
    }
  });
}

/**
 * The PCI vendor Windows gives its own display adapters: Microsoft Basic
 * Render Driver, the software Direct3D adapter (WARP) that runs on the
 * processor, and a virtual machine's display, such as Hyper-V Video.
 * ONNX Runtime reports Basic Render Driver as a GPU and its WebGPU runs
 * Whisper there: one pass took over 20 minutes at full processor load on a
 * Windows 11 machine with no other adapter (#1686).
 */
export const WINDOWS_SOFTWARE_VENDOR = 0x1414;

/** A display adapter as Chromium reads it (Electron's `app.getGPUInfo("basic")`, `gpuDevice`). */
export type GraphicsAdapter = { vendorId: number; deviceId: number };

/**
 * Whether a Windows PC's adapters include a graphics card for speech: one
 * from any vendor but Microsoft's own. A reading with no vendor at all says
 * nothing, so it leaves the answer to what the speech library lists, as
 * before this check existed.
 */
export function windowsGraphicsCard(adapters: readonly GraphicsAdapter[]): boolean {
  const known = adapters.filter((adapter) => adapter.vendorId !== 0);
  if (known.length === 0) return true;
  return known.some((adapter) => adapter.vendorId !== WINDOWS_SOFTWARE_VENDOR);
}

/** How long Chromium has to read a Windows PC's adapters before the library decides alone. */
const GPU_INFO_TIMEOUT_MS = 10_000;

/** What `graphicsCardReading` found: the answer, and the adapters it read for the voice log. */
export type GraphicsCardReading = { present: boolean; seen: string };

const hex = (value: number) => `0x${value.toString(16).padStart(4, "0")}`;

async function windowsAdapters(): Promise<GraphicsAdapter[] | string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const info = (await Promise.race([
      app.getGPUInfo("basic"),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("no answer in time")), GPU_INFO_TIMEOUT_MS);
      }),
    ])) as { gpuDevice?: GraphicsAdapter[] };
    return info.gpuDevice ?? [];
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether this computer has a graphics card its speech library can run on,
 * and what was read to say so. Every Mac has one (Metal); Linux reads the
 * kernel's render nodes; Windows reads its display adapters and refuses
 * Microsoft's own software and virtual ones. A development or end-to-end
 * run stands in the answer with INFINITARY_GRAPHICS_CARD (`present` or
 * `absent`), as it does the microphone's.
 */
export async function graphicsCardReading(
  platform: string = hostPlatform(),
): Promise<GraphicsCardReading> {
  if (!app.isPackaged) {
    const standIn = settingFrom(process.env, "GRAPHICS_CARD")?.trim();
    if (standIn === "present" || standIn === "absent")
      return { present: standIn === "present", seen: `stand-in ${standIn}` };
  }
  if (platform === "linux") {
    const present = linuxGraphicsCard();
    // i18n-exempt: a voice log line, never shown to a person
    return { present, seen: present ? "a render node" : "no render node" };
  }
  if (platform === "win32") {
    const adapters = await windowsAdapters();
    if (typeof adapters === "string")
      // i18n-exempt: a voice log line, never shown to a person
      return { present: true, seen: `adapters unread (${adapters})` };
    const seen = adapters.map((adapter) => `${hex(adapter.vendorId)}:${hex(adapter.deviceId)}`);
    return {
      present: windowsGraphicsCard(adapters),
      // i18n-exempt: a voice log line, never shown to a person
      seen: `adapters ${seen.join(", ") || "none"}`,
    };
  }
  // i18n-exempt: a voice log line, never shown to a person
  return { present: true, seen: "Metal" };
}
