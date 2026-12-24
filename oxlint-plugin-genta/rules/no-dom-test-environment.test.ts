import { describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("genta/no-dom-test-environment");

describe("genta/no-dom-test-environment", () => {
  rule.valid("allows similarly named packages", 'import "jsdom-helper";');
  // Joined here, because Vitest would read a whole pragma out of this file's own text.
  const pragma = ["@vitest", "environment"].join("-");
  rule.invalid("rejects line pragmas", `// ${pragma} jsdom\nexport {};`);
  rule.invalid("rejects jsdom imports", 'import { JSDOM } from "jsdom";');
  rule.invalid("rejects dynamic imports", 'const dom = import("happy-dom");');
  rule.invalid("rejects CommonJS imports", 'const dom = require("jsdom");');
  rule.invalid("rejects re-exports", 'export { JSDOM } from "jsdom";');
});
