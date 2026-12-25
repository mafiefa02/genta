import { assert, describe, it } from "@effect/vitest";
import { LocalDate, LocalMinute } from "@genta/desktop/bells/localTime";
import { CalendarRowId, NO_DATES } from "@genta/desktop/bells/schedule";

import * as Dates from "./dates.ts";
import { WEEK } from "./fakeGenta.ts";
import { shortDates } from "./words.ts";

const date = (text: string) => LocalDate.make(text);
const TODAY = date("2027-01-19");
const NOW = LocalMinute.make("2027-01-19 11:48");

describe("parseDates", () => {
  it.each([
    ["21/1", "2027-01-21"],
    [" 21/01 ", "2027-01-21"],
    ["21.1", "2027-01-21"],
    ["21-1", "2027-01-21"],
    ["21 1", "2027-01-21"],
    ["21 jan", "2027-01-21"],
    ["21jan", "2027-01-21"],
    ["21 Januari", "2027-01-21"],
    ["Kam, 21 Jan", "2027-01-21"],
    ["21", "2027-01-21"],
    ["19/1", "2027-01-19"],
    ["21/1/2028", "2028-01-21"],
    ["21-01-2028", "2028-01-21"],
    ["21/1/28", "2028-01-21"],
    ["21 Jan 2028", "2028-01-21"],
  ])("reads %s as one date", (typed, expected) => {
    assert.deepStrictEqual(Dates.parseDates(typed, TODAY), {
      from: date(expected),
      to: date(expected),
    });
  });

  it.each([
    ["10/3–16/3", "2027-03-10", "2027-03-16"],
    ["10/3-16/3", "2027-03-10", "2027-03-16"],
    ["10/3 - 16/3", "2027-03-10", "2027-03-16"],
    ["10-16/3", "2027-03-10", "2027-03-16"],
    ["10-16 mar", "2027-03-10", "2027-03-16"],
    ["10/3-16", "2027-03-10", "2027-03-16"],
    ["10 maret sampai 16 maret", "2027-03-10", "2027-03-16"],
    ["10/3 s/d 16/3", "2027-03-10", "2027-03-16"],
    ["10-3-2027 - 16-3-2027", "2027-03-10", "2027-03-16"],
    ["8 Feb–9 Mar", "2027-02-08", "2027-03-09"],
    // Today is inside of it, so it is not the one of next year.
    ["18/1-20/1", "2027-01-18", "2027-01-20"],
    ["28/12-3/1", "2027-12-28", "2028-01-03"],
    ["28 Des–3 Jan 2028", "2027-12-28", "2028-01-03"],
    ["28/12/2027-3/1", "2027-12-28", "2028-01-03"],
  ])("reads %s as a range", (typed, from, to) => {
    assert.deepStrictEqual(Dates.parseDates(typed, TODAY), { from: date(from), to: date(to) });
  });

  it.each([
    ["18/1", "2027-01-19", "2028-01-18"],
    ["1/1", "2027-12-27", "2028-01-01"],
    ["3", "2027-12-27", "2028-01-03"],
    // This year has no such date, and the next one has it.
    ["29/2", "2027-01-19", "2028-02-29"],
  ])("takes %s without a year for the next one", (typed, today, expected) => {
    const found = Dates.parseDates(typed, date(today));
    assert.deepStrictEqual(found, { from: date(expected), to: date(expected) });
  });

  it.each([
    ["", "unreadable"],
    ["besok", "unreadable"],
    ["21/1/1/1", "unreadable"],
    ["1/2-3/2-5/2", "unreadable"],
    ["21 januwari", "unreadable"],
    ["31/2", "missing"],
    ["32/1", "missing"],
    ["21/13", "missing"],
    ["30/2-3/3", "missing"],
    ["16/3-10/3", "backwards"],
    ["10/4-16/3", "backwards"],
    ["16/3/2027-10/3/2027", "backwards"],
    ["18/1/2027", "past"],
    ["1/1/2027-5/1/2027", "past"],
  ] as const)("refuses %s as %s", (typed, why) => {
    assert.strictEqual(Dates.parseDates(typed, TODAY), why);
  });

  it.each([
    ["2027-01-21", "2027-01-21"],
    ["2027-03-10", "2027-03-16"],
    ["2027-02-08", "2027-03-09"],
    ["2027-12-28", "2028-01-03"],
    ["2028-01-18", "2028-01-18"],
    ["2028-01-18", "2028-01-20"],
    ["2028-12-28", "2029-01-03"],
    ["2028-02-08", "2028-03-09"],
  ])("reads back what the field shows for %s to %s", (from, to) => {
    const dates = { from: date(from), to: date(to) };
    assert.deepStrictEqual(Dates.parseDates(shortDates(dates, TODAY), TODAY), dates);
  });
});

describe("parseStart", () => {
  it.each([
    ["1/2", { startsOn: "2027-02-01" }],
    ["sekarang", { startsOn: null }],
    ["", { startsOn: null }],
    ["19/1", { startsOn: null }],
    ["1/2-5/2", { why: "unreadable" }],
    ["31/2", { why: "missing" }],
  ])("reads %s", (typed, expected) => {
    assert.deepEqual(Dates.parseStart(typed, TODAY), expected);
  });
});

const row = (id: string, typed: string, fields: Partial<Dates.DateRow> = {}): Dates.DateRow => {
  const dates = Dates.parseDates(typed, TODAY);
  if (typeof dates === "string") throw new Error(`${typed} is ${dates}.`);
  return { id: CalendarRowId.make(id), name: id, dates, mistyped: null, bells: null, ...fields };
};
const list = (...rows: ReadonlyArray<Dates.DateRow>): Dates.Listing => ({ rows, later: null });

const calendarOf = (...rows: ReadonlyArray<Dates.DateRow>) => Dates.split(list(...rows)).calendar;
const names = (...rows: ReadonlyArray<Dates.DateRow>) =>
  calendarOf(...rows).rows.map(({ name }) => name);

describe("split", () => {
  it("keeps what Genta would not take, and saves the rest", () => {
    const typo = row("typo", "21/1", { mistyped: "31/2" });
    const undated = row("undated", "21/1", { dates: null });
    const hours = row("hours", "8/2-9/3", { bells: WEEK });
    const clash = row("clash", "9/3-12/3", { bells: WEEK });
    const dayOff = row("off", "8/3");
    const blank = row("blank", "21/1", { name: "", dates: null });
    const { calendar, unfinished } = Dates.split(list(typo, undated, hours, clash, dayOff, blank));
    // A date that was fine before the typo stays, so that no list loses a row by itself.
    assert.deepStrictEqual(
      calendar.rows.map(({ id }) => id as string),
      ["typo", "hours", "off"],
    );
    assert.deepStrictEqual(unfinished, [typo, undated, clash]);
    assert.deepStrictEqual(Dates.listingOf(calendar, unfinished).rows, [
      typo,
      hours,
      dayOff,
      clash,
      undated,
    ]);
  });

  it("names a row that the user left without a name by what it does", () => {
    const nameless = { name: "" };
    assert.deepStrictEqual(
      names(row("a", "21/1", nameless), row("b", "22/1", { ...nameless, bells: WEEK })),
      ["Libur", "Bel khusus"],
    );
    assert.deepStrictEqual(names(row("Libur", "21/1", { bells: WEEK })), ["Bel khusus"]);
  });

  it("does not care about the order of the rows", () => {
    const [one, two] = [row("a", "21/1"), row("b", "22/1")];
    assert.isTrue(Dates.sameCalendar(calendarOf(one, two), calendarOf(two, one)));
    assert.isFalse(Dates.sameCalendar(calendarOf(one, two), calendarOf(one)));
  });
});

describe("add", () => {
  it("gives every row an id of its own, and returns to an untouched one", () => {
    const first = Dates.add(Dates.listingOf(NO_DATES, []), NOW);
    assert.deepStrictEqual(Dates.add(first.listing, NOW), first);
    const named = Dates.setName(first.listing, first.id, "Cuti");
    const second = Dates.add(named, NOW);
    assert.notStrictEqual(second.id, first.id);
    const rest = { ...second.listing, rows: second.listing.rows.slice(1) };
    assert.notStrictEqual(Dates.add(Dates.setName(rest, second.id, "B"), NOW).id, second.id);
  });
});
