import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";

const CONVO = "4a7a3c5e-0f0b-4c2c-9d0e-2c8a8f1b9e11";
const ACTION = "9b1d2f3e-1111-4222-8333-444455556666";

const pendingAction = {
  id: ACTION,
  type: "BOOK_APPOINTMENT",
  status: "PENDING",
  createdAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
  summary: {
    business: "CLINIC",
    title: "New appointment at CareWell Clinic",
    lines: [
      { label: "Doctor", value: "Dr. Amelia Hart (General Practice)" },
      { label: "When", value: "Mon, Jan 4, 2027 at 10:00 AM" },
    ],
    totals: [{ label: "Consultation fee (pay at clinic)", value: "$60.00" }],
  },
};

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));

function mockFetch(routes: Record<string, () => Promise<Response>>) {
  const fn = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${String(input)}`;
    const handler = Object.entries(routes).find(([pattern]) => key.includes(pattern))?.[1];
    return handler ? handler() : json({ error: { code: "NOT_FOUND", message: "no route" } }, 404);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe("chat UI", () => {
  it("shows a booking summary and confirms it with the Confirm button", async () => {
    const fetchMock = mockFetch({
      "GET /api/health": () => json({ status: "ok", database: "up", aiMode: "mock", demoMode: true, timezone: "UTC" }),
      "POST /api/chat/messages": () =>
        json({
          conversationId: CONVO,
          aiMode: "mock",
          confirmation: null,
          pendingAction,
          message: { id: "m1", role: "ASSISTANT", content: "Here's the summary. Shall I go ahead?", metadata: { pendingAction }, createdAt: new Date().toISOString() },
        }),
      [`POST /api/chat/conversations/${CONVO}/actions/${ACTION}/confirm`]: () =>
        json({
          alreadyConfirmed: false,
          confirmation: { business: "CLINIC", type: "BOOK_APPOINTMENT", title: "Appointment booked", reference: "DEMO-CW-ABC234", status: "BOOKED", isDemo: true, lines: [] },
          message: {
            id: "m2",
            role: "ASSISTANT",
            content: "✅ Appointment booked.",
            createdAt: new Date().toISOString(),
            metadata: {
              confirmation: { business: "CLINIC", type: "BOOK_APPOINTMENT", title: "Appointment booked", reference: "DEMO-CW-ABC234", status: "BOOKED", isDemo: true, lines: [] },
            },
          },
        }),
    });
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText("Mock AI (local)")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Message"), "Book Dr Hart Monday 10am{Enter}");

    expect(await screen.findByText("New appointment at CareWell Clinic")).toBeInTheDocument();
    expect(screen.getByText("$60.00")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    expect(await screen.findByText("DEMO-CW-ABC234")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm" })).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining(`/actions/${ACTION}/confirm`), expect.objectContaining({ method: "POST" }));
    // The conversation is remembered in local history.
    expect(JSON.parse(localStorage.getItem("booking-assistant.conversations.v1") ?? "[]")[0].id).toBe(CONVO);
  });

  it("shows an error with Retry when the AI service fails", async () => {
    let attempts = 0;
    mockFetch({
      "GET /api/health": () => json({ status: "ok", database: "up", aiMode: "openai", demoMode: false, timezone: "UTC" }),
      "POST /api/chat/messages": () => {
        attempts += 1;
        return attempts === 1
          ? json({ error: { code: "AI_PROVIDER_ERROR", message: "The AI assistant is temporarily unavailable." } }, 502)
          : json({
              conversationId: CONVO,
              aiMode: "openai",
              confirmation: null,
              pendingAction: null,
              message: { id: "m1", role: "ASSISTANT", content: "Hello again!", metadata: null, createdAt: new Date().toISOString() },
            });
      },
    });
    const user = userEvent.setup();
    render(<App />);
    await user.type(screen.getByLabelText("Message"), "Hi{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("temporarily unavailable");
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Hello again!")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });

  it("cancels a summary with the Cancel button", async () => {
    mockFetch({
      "GET /api/health": () => json({ status: "ok", database: "up", aiMode: "mock", demoMode: true, timezone: "UTC" }),
      "POST /api/chat/messages": () =>
        json({
          conversationId: CONVO,
          aiMode: "mock",
          confirmation: null,
          pendingAction,
          message: { id: "m1", role: "ASSISTANT", content: "Summary ready.", metadata: { pendingAction }, createdAt: new Date().toISOString() },
        }),
      "/discard": () =>
        json({ message: { id: "m3", role: "ASSISTANT", content: "Okay, I've cancelled that.", metadata: null, createdAt: new Date().toISOString() } }),
    });
    const user = userEvent.setup();
    render(<App />);
    await user.type(screen.getByLabelText("Message"), "book{Enter}");
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Okay, I've cancelled that.")).toBeInTheDocument();
    expect(screen.getByText("This summary is no longer awaiting confirmation.")).toBeInTheDocument();
  });
});
