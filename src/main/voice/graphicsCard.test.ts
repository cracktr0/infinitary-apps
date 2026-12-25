import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { isPackaged: true } }));

import { windowsGraphicsCard } from "./graphicsCard";

// #1686: on a Windows PC whose only adapter was Microsoft Basic Render Driver, the software
// Direct3D adapter, Whisper took the processor for over 20 minutes; dictation should hide
// there, as it does on a Linux computer with no graphics card (docs/composer.md, "Voice").
describe("a Windows PC's graphics card for speech", () => {
  // Chromium's readings (`app.getGPUInfo("basic").gpuDevice`): the Windows check machine's
  // Basic Render Driver (vendor 0x1414, device 0x8c, from #1686's reproduction) and an Intel
  // UHD Graphics 770 (0x8086:0x4680, #1517's reporter's card).
  const basicRender = { vendorId: 0x1414, deviceId: 0x8c };
  const uhd770 = { vendorId: 0x8086, deviceId: 0x4680 };

  it("refuses a PC whose only adapter is Microsoft's software one", () => {
    expect(windowsGraphicsCard([basicRender])).toBe(false);
  });

  it("counts a real card beside Microsoft's software adapter", () => {
    expect(windowsGraphicsCard([uhd770, basicRender])).toBe(true);
  });

  it("leaves a reading that names no vendor to the speech library", () => {
    expect(windowsGraphicsCard([])).toBe(true);
    expect(windowsGraphicsCard([{ vendorId: 0, deviceId: 0 }])).toBe(true);
  });
});
