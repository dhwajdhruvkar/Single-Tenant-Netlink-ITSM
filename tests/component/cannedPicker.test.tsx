// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MessageComposer } from "@/ui/tickets/MessageComposer";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
afterEach(cleanup);
const canned = [{ id: "c1", name: "Reset", body: "Please reset your password at the portal." }, { id: "c2", name: "Thanks", body: "Thanks for letting us know." }];

describe("canned response picker", () => {
  it("is absent without canned responses (employees never see it)", () => {
    render(<MessageComposer reference="INC1" version={0} canNote={false} />);
    expect(screen.queryByLabelText("Insert a canned response")).toBeNull();
  });
  it("inserts the text into the reply box without sending it, appends to what is already typed, and can be edited", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    render(<MessageComposer reference="INC1" version={0} canNote canned={canned} />);
    const box = screen.getByLabelText("Reply") as HTMLTextAreaElement;
    fireEvent.change(screen.getByLabelText("Insert a canned response"), { target: { value: "c1" } });
    expect(box.value).toBe("Please reset your password at the portal.");
    fireEvent.change(box, { target: { value: "Hi Sam,  " } });
    fireEvent.change(screen.getByLabelText("Insert a canned response"), { target: { value: "c2" } });
    expect(box.value).toBe("Hi Sam,\n\nThanks for letting us know.");
    fireEvent.change(box, { target: { value: box.value + " Regards" } });
    expect(box.value.endsWith("Regards")).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
  it("the choice is shown as text, so markup in a canned response is inert", () => {
    render(<MessageComposer reference="INC1" version={0} canNote canned={[{ id: "x", name: "<b>Bold</b>", body: "<img src=x onerror=alert(1)>" }]} />);
    expect(document.querySelector("option b, img")).toBeNull();
    fireEvent.change(screen.getByLabelText("Insert a canned response"), { target: { value: "x" } });
    expect((screen.getByLabelText("Reply") as HTMLTextAreaElement).value).toBe("<img src=x onerror=alert(1)>");
    expect(document.querySelector("img")).toBeNull();
  });
});
