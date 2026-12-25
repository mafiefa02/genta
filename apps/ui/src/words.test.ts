import { assert, describe, it } from "@effect/vitest";
import { LocalMinute } from "@genta/desktop/bells/localTime";

import * as Words from "./words.ts";

const at = (minute: string) => LocalMinute.make(minute);

describe("words", () => {
  it("writes the date and the time of Genta's clock", () => {
    assert.strictEqual(Words.dateOf(at("2027-01-19 11:48")), "Selasa, 19 Januari");
    assert.strictEqual(Words.timeOf(at("2027-01-19 07:05")), "07.05");
  });

  it.each([
    ["2027-01-19 11:48", "Sekarang"],
    ["2027-01-19 12:00", "12 menit lagi"],
    ["2027-01-19 12:48", "1 jam lagi"],
    ["2027-01-19 14:03", "2 jam 15 menit lagi"],
  ])("counts down to %s", (due, words) => {
    assert.strictEqual(Words.countdown(at("2027-01-19 11:48"), at(due)), words);
  });

  it("tells the same weekday of next week from today", () => {
    const now = at("2027-01-19 17:00");
    assert.strictEqual(Words.dayAndTime(now, at("2027-01-20 07:15")), "Rabu, 07.15");
    assert.strictEqual(Words.dayAndTime(now, at("2027-01-26 07:15")), "Selasa depan, 07.15");
  });

  it.each([
    [["monday"], "Senin"],
    [["monday", "tuesday", "wednesday"], "Senin–Rabu"],
    [["monday", "wednesday", "sunday"], "Senin, Rabu, dan Minggu"],
  ] as const)("names the days %s", (days, words) => {
    assert.strictEqual(Words.daysOf(days), words);
  });
});
