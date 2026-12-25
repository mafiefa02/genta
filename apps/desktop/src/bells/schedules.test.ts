import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { layerDatabase } from "./database.ts";
import { LocalTime } from "./localTime.ts";
import {
  type DayPlan,
  DayPlanId,
  everyDay,
  NO_DATES,
  type Schedule,
  ScheduleId,
  SHIPPED_BELL,
} from "./schedule.ts";
import { Schedules } from "./schedules.ts";
import { SoundFile } from "./soundPlayer.ts";

const isSoundFile = Schema.is(SoundFile);

const SchedulesTest = Schedules.layer.pipe(Layer.provide(layerDatabase(":memory:")));

const regular: DayPlan = {
  id: DayPlanId.make("regular"),
  name: "Hari biasa",
  bells: [
    { time: LocalTime.make("06:45"), name: "Masuk", sound: null },
    { time: LocalTime.make("12:00"), name: "Pulang", sound: SoundFile.make("pulang.mp3") },
  ],
};

const semester: Schedule = {
  id: ScheduleId.make("semester"),
  name: "Semester 1",
  sound: SoundFile.make("lonceng.mp3"),
  calendar: NO_DATES,
  ...everyDay((day) => (day === "sunday" ? null : regular.id)),
};

it.effect("gives back what was saved, with the latest edit", () =>
  Effect.gen(function* () {
    const schedules = yield* Schedules;
    yield* schedules.saveDayPlan(regular);
    yield* schedules.saveSchedule(semester);
    yield* schedules.saveDayPlan({ ...regular, name: "Hari Senin" });
    yield* schedules.saveSchedule({ ...semester, saturday: null });
    assert.deepStrictEqual(yield* schedules.dayPlans, [{ ...regular, name: "Hari Senin" }]);
    assert.deepStrictEqual(yield* schedules.schedules, [{ ...semester, saturday: null }]);
  }).pipe(Effect.provide(SchedulesTest)),
);

it.effect("refuses a schedule whose day plan does not exist", () =>
  Effect.gen(function* () {
    const schedules = yield* Schedules;
    const error = yield* Effect.flip(schedules.saveSchedule(semester));
    assert.strictEqual(error._tag, "SqlError");
    assert.deepStrictEqual(yield* schedules.schedules, []);
  }).pipe(Effect.provide(SchedulesTest)),
);

it.each(["Bel #1 50%.mp3", "bel.sekolah.mp3", "..mp3"])("takes the sound name %j", (name) => {
  assert.isTrue(isSoundFile(name));
});

it.each([
  SHIPPED_BELL,
  "",
  "..",
  "a/b.mp3",
  "a\\b.mp3",
  "C:bel.mp3",
  "bel.mp3:x",
  "bel\n.mp3",
  "bel.mp3\0",
])("refuses the sound name %j", (name) => {
  assert.isFalse(isSoundFile(name));
});
