import { assert, describe, it } from "@effect/vitest";
import { LocalTime } from "@genta/desktop/bells/localTime";
import { Bell, everyDay, type Week } from "@genta/desktop/bells/schedule";
import * as Schema from "effect/Schema";

import * as Editing from "./editing.ts";

const decodeBell = Schema.decodeSync(Bell);
const bell = (time: string, name: string, sound: string | null = null) =>
  decodeBell({ time, name, sound });
const week = (days: Partial<Week>): Week => ({ ...everyDay(() => []), ...days });

const STUDY = [bell("07:15", "Persiapan"), bell("07:30", "Mulai"), bell("16:30", "Selesai")];
const FRIDAY = [bell("07:15", "Senam pagi")];
const LIVE = week({ monday: STUDY, tuesday: STUDY, wednesday: STUDY, friday: FRIDAY });

const rowNamed = (editing: Editing.Editing, name: string) => {
  const row = editing.rows.find((each) => each.name === name);
  assert.isDefined(row);
  return row;
};
const times = (editing: Editing.Editing) => editing.rows.map((row) => row.time);

describe("parseTime", () => {
  it.each([
    ["7", "07:00"],
    ["730", "07:30"],
    ["0730", "07:30"],
    ["7.30", "07:30"],
    ["7:30", "07:30"],
    ["7,30", "07:30"],
    [" 16.05 ", "16:05"],
    ["0", "00:00"],
    ["2359", "23:59"],
  ])("reads %s", (typed, time) => {
    assert.strictEqual(Editing.parseTime(typed), time);
  });

  it.each(["", "24", "7.60", "2400", "7.3", "pagi", "07.30.00", "-7"])("refuses %s", (typed) => {
    assert.isUndefined(Editing.parseTime(typed));
  });
});

describe("isNoSuchTime", () => {
  it.each([
    ["25.00", true],
    ["24", true],
    ["7.60", true],
    [" 2400 ", true],
    ["16.45", false],
    ["7.3", false],
    ["pagi", false],
    ["", false],
  ])("tells a time that no clock shows from other text: %s", (typed, expected) => {
    assert.strictEqual(Editing.isNoSuchTime(typed), expected);
  });
});

describe("start", () => {
  it("picks every day that shares the list", () => {
    assert.deepStrictEqual(Editing.start(LIVE, "tuesday").days, ["monday", "tuesday", "wednesday"]);
  });

  it("picks only the day itself when that day has no bells", () => {
    assert.deepStrictEqual(Editing.start(LIVE, "sunday").days, ["sunday"]);
  });

  it("picks no day when Genta has no bells at all, so that the user has to choose", () => {
    assert.deepStrictEqual(Editing.start(week({}), "tuesday").days, []);
  });

  it("tells lists apart by sound", () => {
    const live = week({
      monday: [bell("07:00", "Masuk", "a.mp3")],
      tuesday: [bell("07:00", "Masuk")],
    });
    assert.deepStrictEqual(Editing.start(live, "monday").days, ["monday"]);
  });
});

describe("weekOf", () => {
  it("changes nothing before the first edit", () => {
    assert.deepStrictEqual(Editing.weekOf(Editing.start(LIVE, "monday")), LIVE);
  });

  it("puts the list on the picked days and leaves the other days alone", () => {
    const start = Editing.start(LIVE, "monday");
    const renamed = Editing.setName(start, rowNamed(start, "Mulai").id, "Masuk");
    const edited = [bell("07:15", "Persiapan"), bell("07:30", "Masuk"), bell("16:30", "Selesai")];
    assert.deepStrictEqual(
      Editing.weekOf(renamed),
      week({ monday: edited, tuesday: edited, wednesday: edited, friday: FRIDAY }),
    );
  });

  it("gives a day its own bells back when the user drops it from the list", () => {
    const start = Editing.start(LIVE, "monday");
    const edited = Editing.toggleDay(
      Editing.setName(start, rowNamed(start, "Mulai").id, "Masuk"),
      "wednesday",
    );
    assert.deepStrictEqual(Editing.weekOf(edited).wednesday, STUDY);
    assert.deepStrictEqual(edited.days, ["monday", "tuesday"]);
  });

  it("keeps the days in week order, whatever the order of the clicks", () => {
    const start = Editing.toggleDay(Editing.start(LIVE, "friday"), "monday");
    assert.deepStrictEqual(start.days, ["monday", "friday"]);
  });

  it("orders the bells by time", () => {
    const start = Editing.start(LIVE, "monday");
    const moved = Editing.setTime(start, rowNamed(start, "Selesai").id, "6");
    assert.deepStrictEqual(
      Editing.weekOf(moved).monday.map(({ name }) => name),
      ["Selesai", "Persiapan", "Mulai"],
    );
  });

  it("keeps the sound of a bell whose time and name change", () => {
    const start = Editing.start(
      week({ monday: [bell("07:00", "Masuk", "lonceng.mp3")] }),
      "monday",
    );
    const { id } = rowNamed(start, "Masuk");
    const edited = Editing.setName(Editing.setTime(start, id, "645"), id, "Datang");
    assert.deepStrictEqual(Editing.weekOf(edited).monday, [bell("06:45", "Datang", "lonceng.mp3")]);
  });

  it("gives a new bell the sound that ships with Genta", () => {
    const { editing, id } = Editing.add(Editing.start(LIVE, "sunday"));
    const edited = Editing.setName(Editing.setTime(editing, id, "8"), id, "Kerja bakti");
    assert.deepStrictEqual(Editing.weekOf(edited).sunday, [bell("08:00", "Kerja bakti")]);
  });

  it("leaves out a bell without a time, and names a bell that the user left without a name", () => {
    const first = Editing.add(Editing.start(LIVE, "sunday"));
    const named = Editing.setName(first.editing, first.id, "Tanpa jam");
    const second = Editing.add(named);
    const edited = Editing.setTime(second.editing, second.id, "9");
    assert.deepStrictEqual(Editing.weekOf(edited).sunday, [bell("09:00", "Bel")]);
    assert.strictEqual(Editing.withoutTime(edited)?.id, first.id);
  });
});

describe("setTime", () => {
  it("keeps the old time and the typed text when it cannot read the text", () => {
    const start = Editing.start(LIVE, "friday");
    const { id } = rowNamed(start, "Senam pagi");
    const typo = Editing.setTime(start, id, "25");
    assert.deepStrictEqual(Editing.weekOf(typo), LIVE);
    assert.strictEqual(rowNamed(typo, "Senam pagi").mistyped, "25");
    assert.strictEqual(Editing.withoutTime(typo)?.id, id);
    assert.deepStrictEqual(Editing.setTime(typo, id, "7.15"), start);
  });

  it("does not take the time away from a bell when the user empties the field", () => {
    const start = Editing.start(LIVE, "friday");
    const emptied = Editing.setTime(start, rowNamed(start, "Senam pagi").id, "");
    assert.deepStrictEqual(Editing.weekOf(emptied), LIVE);
    assert.isDefined(Editing.withoutTime(emptied));
  });

  it("saves no guess that the user replaced with something unreadable", () => {
    const { editing, id } = Editing.add(Editing.start(LIVE, "monday"));
    const typo = Editing.setName(Editing.setTime(editing, id, "25"), id, "Baru");
    assert.deepStrictEqual(Editing.weekOf(typo), LIVE);
    assert.strictEqual(Editing.withoutTime(typo)?.id, id);
    const emptied = Editing.setTime(editing, id, "");
    assert.isUndefined(Editing.withoutTime(emptied));
  });
});

const lost = (editing: Editing.Editing) => Editing.losses(editing, LIVE);

describe("losses", () => {
  it("counts no day whose own bells the user edits", () => {
    const start = Editing.start(LIVE, "monday");
    const renamed = Editing.setName(start, rowNamed(start, "Mulai").id, "Masuk");
    assert.deepStrictEqual(lost(renamed), { isEmpty: false, days: [] });
  });

  it("finds a day with other bells that the user adds, but not an empty one", () => {
    const start = Editing.start(LIVE, "monday");
    const added = Editing.toggleDay(Editing.toggleDay(start, "friday"), "saturday");
    assert.deepStrictEqual(lost(added), { isEmpty: false, days: ["friday"] });
  });

  it("finds every day that a cleared list empties", () => {
    const cleared = Editing.clear(Editing.start(LIVE, "monday"));
    assert.deepStrictEqual(lost(cleared), {
      isEmpty: true,
      days: ["monday", "tuesday", "wednesday"],
    });
    assert.deepStrictEqual(lost(Editing.clear(Editing.start(LIVE, "sunday"))).days, []);
  });

  it("still knows them after the user closed the window", () => {
    const again = (editing: Editing.Editing) =>
      lost(Editing.resume(LIVE, Editing.weekOf(editing))).days;
    const start = Editing.start(LIVE, "monday");
    const copied = Editing.toggleDay(start, "friday");
    assert.deepStrictEqual(again(copied), ["friday"]);
    const renamed = Editing.setName(copied, rowNamed(copied, "Mulai").id, "Masuk");
    assert.deepStrictEqual(again(renamed), ["monday", "tuesday", "wednesday", "friday"]);
    assert.deepStrictEqual(again(Editing.setName(start, rowNamed(start, "Mulai").id, "Masuk")), []);
  });
});

describe("add", () => {
  it("guesses no time for the first two bells", () => {
    const first = Editing.add(Editing.start(LIVE, "sunday"));
    assert.deepStrictEqual(times(first.editing), [null]);
    const second = Editing.add(Editing.setTime(first.editing, first.id, "7"));
    assert.deepStrictEqual(times(second.editing), [LocalTime.make("07:00"), null]);
  });

  it("repeats the gap between the last two bells from the third bell on", () => {
    const { editing, id } = Editing.add(
      Editing.start(week({ monday: [bell("07:15", "A"), bell("08:00", "B")] }), "monday"),
    );
    assert.strictEqual(editing.rows.find((row) => row.id === id)?.time, "08:45");
  });

  it.each([
    ["the guess falls after midnight", ["12:00", "18:30"]],
    ["the last two bells share a minute", ["07:00", "07:00"]],
  ])("guesses nothing when %s", (_case, [one = "", two = ""]) => {
    const { editing, id } = Editing.add(
      Editing.start(week({ monday: [bell(one, "A"), bell(two, "B")] }), "monday"),
    );
    assert.isNull(editing.rows.find((row) => row.id === id)?.time);
  });

  it("never saves a guess that the user has not touched, and returns to it instead of adding", () => {
    const first = Editing.add(Editing.start(LIVE, "monday"));
    assert.deepStrictEqual(Editing.weekOf(first.editing), LIVE);
    assert.deepStrictEqual(Editing.add(first.editing), first);
  });

  it("saves a guess once the user names the bell", () => {
    const { editing, id } = Editing.add(
      Editing.start(week({ monday: [bell("07:00", "A"), bell("08:00", "B")] }), "monday"),
    );
    assert.deepStrictEqual(
      Editing.weekOf(Editing.setName(editing, id, "C")).monday.at(-1),
      bell("09:00", "C"),
    );
  });
});

describe("clear", () => {
  it("empties the picked days, and undoes it", () => {
    const start = Editing.start(LIVE, "monday");
    const cleared = Editing.clear(start);
    assert.deepStrictEqual(Editing.weekOf(cleared), week({ friday: FRIDAY }));
    assert.deepStrictEqual(Editing.weekOf(Editing.restore(cleared)), LIVE);
  });
});

describe("resume", () => {
  it("finds no change in a draft that equals the live week", () => {
    assert.deepStrictEqual(Editing.changedDays(LIVE, week({ ...LIVE })), []);
  });

  it("goes on with the bells and the days that the user left", () => {
    const start = Editing.toggleDay(Editing.start(LIVE, "monday"), "wednesday");
    const draft = Editing.weekOf(Editing.setName(start, rowNamed(start, "Mulai").id, "Masuk"));
    const resumed = Editing.resume(LIVE, draft);
    assert.deepStrictEqual(resumed.days, ["monday", "tuesday"]);
    assert.deepStrictEqual(Editing.weekOf(resumed), draft);
    const dropped = Editing.toggleDay(resumed, "tuesday");
    assert.deepStrictEqual(Editing.weekOf(dropped).tuesday, STUDY);
  });

  it("does not put a cleared list on days that were empty before", () => {
    const draft = Editing.weekOf(Editing.clear(Editing.start(LIVE, "friday")));
    assert.deepStrictEqual(Editing.resume(LIVE, draft).days, ["friday"]);
  });

  it("loses no change when the draft holds two different lists", () => {
    const draft = week({ ...LIVE, monday: FRIDAY, sunday: STUDY });
    const resumed = Editing.resume(LIVE, draft);
    assert.deepStrictEqual(resumed.days, ["monday"]);
    assert.deepStrictEqual(Editing.weekOf(resumed), draft);
  });
});
