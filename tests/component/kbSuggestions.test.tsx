// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KbSuggestions } from "@/ui/knowledge/KbSuggestions";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });
const reply = (items: unknown[], ok = true) => vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok, json: async () => ({ data: items }) } as Response);
const settle = async (ms = 700) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

describe("KbSuggestions", () => {
  it("stays silent for short subjects and does not call the server", async () => {
    const f = reply([]);
    render(<KbSuggestions subject="vpn" />);
    await settle();
    expect(f).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Suggested articles")).toBeNull();
  });
  it("waits for the typing to pause, asks once, and lists safe links that open in a new tab", async () => {
    const f = reply([{ slug: "vpn-help", title: "Connect to the VPN", excerpt: "Install the client." }, { slug: "x", title: "<img src=x onerror=alert(1)>", excerpt: "<b>bold</b>" }]);
    const { rerender } = render(<KbSuggestions subject="vp" />);
    rerender(<KbSuggestions subject="vpn d" />);
    rerender(<KbSuggestions subject="vpn drops" />);
    await settle(300);
    expect(f).not.toHaveBeenCalled();
    await settle(400);
    expect(f).toHaveBeenCalledTimes(1);
    expect(String(f.mock.calls[0][0])).toBe("/api/kb/suggest?q=vpn%20drops");
    const link = screen.getByRole("link", { name: "Connect to the VPN" });
    expect(link.getAttribute("href")).toBe("/kb/vpn-help");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(document.querySelector("img, b")).toBeNull(); // titles and excerpts are text
  });
  it("shows nothing when the server errors, nothing matches, or the subject has moved on", async () => {
    reply([], false);
    const { rerender } = render(<KbSuggestions subject="printer jams" />);
    await settle();
    expect(screen.queryByLabelText("Suggested articles")).toBeNull();
    reply([{ slug: "p", title: "Printers", excerpt: "e" }]);
    rerender(<KbSuggestions subject="printer jams again" />);
    await settle();
    expect(screen.getByRole("link", { name: "Printers" })).toBeTruthy();
    rerender(<KbSuggestions subject="" />);
    expect(screen.queryByLabelText("Suggested articles")).toBeNull();
  });
});
