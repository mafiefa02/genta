import { assert, describe, it } from "@effect/vitest";

import { readingsOf } from "./windowsSpeaker.ts";

describe("the speaker meter", () => {
  it("reads the time and the peak, also when there is no speaker", () => {
    assert.deepStrictEqual(readingsOf("[1766630000000,4212]"), [{ at: 1766630000000, peak: 4212 }]);
    assert.deepStrictEqual(readingsOf("[1766630000000,-10000]"), [
      { at: 1766630000000, peak: -10000 },
    ]);
  });

  it.each(["", "#< CLIXML", "Add-Type : error", "1766630000000", "[1766630000000,", "[1,2,3]"])(
    "drops a line that is no reading: %j",
    (line) => {
      assert.deepStrictEqual(readingsOf(line), []);
    },
  );
});
