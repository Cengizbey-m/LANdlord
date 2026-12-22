import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FloorMessage, Station } from "../../shared/station.ts";
import { Counter } from "../src/Counter.tsx";
import { Kiosk } from "../src/Kiosk.tsx";
import { clock, money } from "../src/time.ts";

const station = (id: string, more: Partial<Station> = {}): Station => ({
  id,
  kind: id.startsWith("pc") ? "pc" : "console",
  centsPerHour: 800,
  status: "free",
  session: null,
  ...more,
});
const AMIRA = station("pc-01", { status: "playing", session: { id: 7, player: "Amira", secondsLeft: 3600 } });

class FakeSocket {
  static all: FakeSocket[] = [];
  sent: string[] = [];
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: (event: { code: number }) => void;
  constructor() {
    FakeSocket.all.push(this);
  }
  send(text: string) {
    this.sent.push(text);
  }
  close() {
    this.sent.push("closed");
  }
  says(message: FloorMessage) {
    act(() => this.onmessage?.({ data: JSON.stringify(message) }));
  }
}

const answers = vi.fn<(url: string, init?: RequestInit) => Response>();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  FakeSocket.all = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => answers(url, init));
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  answers.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function openFloor(stations: Station[]) {
  const user = userEvent.setup();
  render(<Counter />);
  await user.type(screen.getByLabelText("Staff token"), "secret{Enter}");
  const socket = FakeSocket.all.at(-1)!;
  act(() => socket.onopen?.());
  socket.says({ full: true, stations });
  return { user, socket };
}
const tile = (id: string) => within(screen.getByRole("article", { name: id }));

describe("the counter", () => {
  it("signs in over the socket and shows the floor", async () => {
    const { socket } = await openFloor([AMIRA, station("pc-02"), station("pc-03", { status: "offline" })]);
    expect(socket.sent).toEqual(["secret"]);
    expect(tile("pc-01").getByText("Amira")).toBeTruthy();
    expect(tile("pc-01").getByText("1:00:00")).toBeTruthy();
    expect(tile("pc-03").getByRole<HTMLButtonElement>("button", { name: "Start" }).disabled).toBe(true);
    expect(screen.getByRole("status").textContent).toBe("Live");
  });

  it("changes one tile when one station changes", async () => {
    const { socket } = await openFloor([AMIRA, station("pc-02")]);
    socket.says({ full: false, stations: [station("pc-01")] });
    expect(screen.queryByText("Amira")).toBeNull();
    expect(screen.getAllByRole("article")).toHaveLength(2);
  });

  it("starts a session with the chosen time", async () => {
    const { user } = await openFloor([station("pc-02")]);
    answers.mockReturnValue(json({ session: 8 }, 201));
    await user.click(tile("pc-02").getByRole("button", { name: "Start" }));
    await user.type(screen.getByLabelText("Player"), "Sam");
    await user.click(screen.getByLabelText("2 h"));
    await user.click(screen.getByRole("button", { name: "Start, $18.08 at most" }));
    const [url, init] = answers.mock.calls[0]!;
    expect([url, JSON.parse(String(init?.body))]).toEqual(["/api/stations/pc-02/sessions", { player: "Sam", minutes: 120 }]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the form open when somebody else was faster", async () => {
    const { user } = await openFloor([station("pc-02")]);
    answers.mockReturnValue(json({ message: "pc-02 already has a player" }, 409));
    await user.click(tile("pc-02").getByRole("button", { name: "Start" }));
    await user.type(screen.getByLabelText("Player"), "Sam{Enter}");
    expect((await screen.findByRole("alert")).textContent).toBe("pc-02 already has a player");
  });

  it("shows the receipt when a session ends", async () => {
    const { user } = await openFloor([AMIRA]);
    answers.mockReturnValue(json({ minutes: 45, subtotalCents: 600, hstCents: 78, totalCents: 678 }));
    await user.click(tile("pc-01").getByRole("button", { name: "End" }));
    const receipt = within(await screen.findByRole("dialog", { name: "Receipt for Amira" }));
    expect(receipt.getByText("$6.78")).toBeTruthy();
  });

  it("asks for the token again when the server refuses it", async () => {
    const { socket } = await openFloor([]);
    act(() => socket.onclose?.({ code: 4401 }));
    expect(screen.getByRole("alert").textContent).toBe("That token was not accepted.");
  });

  it("reconnects by itself after a lost connection, more slowly each time", async () => {
    const { socket } = await openFloor([AMIRA]);
    vi.useFakeTimers();
    act(() => socket.onclose?.({ code: 1006 }));
    expect(screen.getByRole("status").textContent).toBe("Connecting…");
    act(() => void vi.advanceTimersByTime(1000));
    expect(FakeSocket.all).toHaveLength(2);
    act(() => FakeSocket.all[1]!.onclose?.({ code: 1006 }));
    act(() => void vi.advanceTimersByTime(1000));
    expect(FakeSocket.all).toHaveLength(2);
    act(() => void vi.advanceTimersByTime(1000));
    expect(FakeSocket.all).toHaveLength(3);
  });
});

describe("the kiosk", () => {
  it("counts down on its own between two answers and when the server is away", async () => {
    vi.useFakeTimers();
    answers.mockReturnValueOnce(json({ id: "pc-01", centsPerHour: 800, secondsLeft: 302 })).mockImplementation(() => {
      throw new Error("offline");
    });
    render(<Kiosk station="pc-01" />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByRole("timer").textContent).toBe("5:02");
    await act(() => vi.advanceTimersByTimeAsync(4000));
    expect(screen.getByRole("timer").textContent).toBe("4:58");
    expect(screen.getByText(/Almost done/)).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(298_000));
    expect(screen.getByText("Ask at the counter to start")).toBeTruthy();
  });
});

describe("formatting", () => {
  it("writes time and money the way people read them", () => {
    expect([clock(3725), clock(65), clock(0), clock(-3)]).toEqual(["1:02:05", "1:05", "0:00", "0:00"]);
    expect(money(904)).toBe("$9.04");
  });
});
