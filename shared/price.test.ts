import { describe, expect, it } from "vitest";
import { price } from "./price.ts";

const at = (time: string) => new Date(`2026-12-20T${time}Z`);

describe("price", () => {
  it("charges the time that was played, with HST", () => {
    expect(price(800, at("12:00:00"), at("13:30:00"))).toEqual({ minutes: 90, subtotalCents: 1200, hstCents: 156, totalCents: 1356 });
  });

  it("counts a started minute as a whole one", () => {
    expect(price(800, at("12:00:00"), at("12:20:01")).minutes).toBe(21);
  });

  it("never charges less than fifteen minutes", () => {
    expect(price(800, at("12:00:00"), at("12:01:00")).subtotalCents).toBe(200);
  });

  it("rounds each amount to a whole cent once", () => {
    expect(price(799, at("12:00:00"), at("12:17:00"))).toEqual({ minutes: 17, subtotalCents: 226, hstCents: 29, totalCents: 255 });
  });
});
