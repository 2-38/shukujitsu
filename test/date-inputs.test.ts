import { expect, it } from "vitest";
import { addCalendarDays, isValidIsoDate } from "../src/date.js";

it("preserve four-digit early years across calendar arithmetic", () => {
  expect(addCalendarDays("0099-12-31", 1)).toBe("0100-01-01");
  expect(isValidIsoDate("0004-02-29")).toBe(true);
  expect(isValidIsoDate("0003-02-29")).toBe(false);
});
