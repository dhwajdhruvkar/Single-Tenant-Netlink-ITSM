// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GroupsAdmin, type GroupView } from "@/ui/admin/GroupsAdmin";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const group = (over: Partial<GroupView> = {}): GroupView => ({ id: "g1", name: "Desk", description: null, email: null, isTriage: false, strategy: "manual", active: true, members: [], teamsWebhookUrlRef: null, ...over });

describe("Teams settings on a group", () => {
  it("shows nothing when the server gave no Teams information", () => {
    render(<GroupsAdmin groups={[group()]} />);
    expect(screen.queryByLabelText(/Teams webhook setting name/)).toBeNull();
  });
  it.each([
    ["switched off", { enabled: false, configured: false }, null, /switched off/],
    ["no channel", { enabled: true, configured: false }, null, /No Teams channel/],
    ["setting missing", { enabled: true, configured: false }, "TEAMS_WEBHOOK_DESK", /NOT present/],
    ["setting present", { enabled: true, configured: true }, "TEAMS_WEBHOOK_DESK", /setting is present/],
  ])("%s", (_n, status, ref, text) => {
    render(<GroupsAdmin groups={[group({ teamsWebhookUrlRef: ref })]} teams={{ g1: status }} />);
    expect(screen.getByText(text)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/https?:\/\//); // a URL is never rendered
  });
  it("saves the setting NAME in upper case, and the test button is only available when it can work", () => {
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, json: async () => ({}) } as Response);
    render(<GroupsAdmin groups={[group()]} teams={{ g1: { enabled: true, configured: false } }} />);
    const test = screen.getByRole("button", { name: "Send test message" }) as HTMLButtonElement;
    expect(test.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Teams webhook setting name/), { target: { value: "teams_webhook_desk" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/admin/groups/g1");
    expect(JSON.parse(String(init.body))).toEqual({ teamsWebhookUrlRef: "TEAMS_WEBHOOK_DESK" });
  });
});
