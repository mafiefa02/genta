import { assert, describe, it } from "@effect/vitest";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";

import { LocalMinute, LocalTime } from "../bells/localTime.ts";
import { Problem } from "../bells/soundPlayer.ts";
import * as Problems from "./problems.ts";

describe("problems", () => {
  it("fit into a tooltip of Windows", () => {
    const time = LocalTime.make("23:59");
    const bellsWith = (problem: Problem | null) =>
      (["missed", "failed", "coming"] as const).map((status) => ({ time, status, problem }));
    const troubles = [
      Problems.NO_BELLS,
      Problems.UNREADABLE,
      Problems.aboutSpeaker([], LocalMinute.make("2027-01-18 23:59")),
      ...Arr.makeBy(12, (month) =>
        Problems.aboutFailing(DateTime.makeUnsafe({ year: 2027, month: month + 1, day: 28 })),
      ),
      ...[...Problem.literals, null].flatMap((problem) => {
        const bells = bellsWith(problem);
        // A day has room for a three-digit number of bells.
        const many = Arr.makeBy(100, () => bells.slice(0, 2)).flat();
        return [
          Problems.aboutBells(bells),
          Problems.aboutBells(many),
          Problems.aboutRetry(bells),
          Problems.aboutSpeaker(bells, null),
        ];
      }),
    ];
    const tooLong = troubles
      .filter((trouble) => trouble !== null)
      .map((trouble) => Problems.tooltipOf({ icon: "wrong", trouble }))
      .filter((tooltip) => tooltip.length > 127);
    assert.deepStrictEqual(tooLong, []);
  });
});
