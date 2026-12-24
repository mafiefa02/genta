import { strict } from "@effect/tsgo/oxlint-presets";
import { defineConfig } from "vite-plus";

const GENERATED = ["**/dist/**", "**/dist-electron/**", "**/release/**", "pnpm-lock.yaml"];
const TESTS = "**/*.test.ts";

/** Effect rules that `strict` leaves off. The bell needs a clock that tests can move. */
const EFFECT_SERVICES_OVER_GLOBALS = {
  "effecttsgo/any-unknown-in-error-context": "error",
  "effecttsgo/crypto-random-uuid": "error",
  "effecttsgo/crypto-random-uuid-in-effect": "error",
  "effecttsgo/extends-native-error": "error",
  "effecttsgo/global-console": "error",
  "effecttsgo/global-console-in-effect": "error",
  "effecttsgo/global-date": "error",
  "effecttsgo/global-date-in-effect": "error",
  "effecttsgo/global-fetch": "error",
  "effecttsgo/global-fetch-in-effect": "error",
  "effecttsgo/global-random": "error",
  "effecttsgo/global-random-in-effect": "error",
  "effecttsgo/global-timers": "error",
  "effecttsgo/global-timers-in-effect": "error",
  "effecttsgo/instance-of-schema": "error",
  "effecttsgo/node-builtin-import": "error",
  "effecttsgo/prefer-schema-tagged-error": "error",
  "effecttsgo/process-env": "error",
  "effecttsgo/process-env-in-effect": "error",
  "effecttsgo/promise-all-in-effect": "error",
  "effecttsgo/promise-race-in-effect": "error",
  "effecttsgo/unsafe-effect-type-assertion": "error",
} as const;

export default defineConfig({
  test: {
    include: ["{apps/*/src,oxlint-plugin-genta/rules}/**/*.test.ts"],
    allowOnly: !process.env.CI,
  },
  staged: {
    // In order, so lint reads the formatted file.
    "*": [
      "vp fmt --no-error-on-unmatched-pattern",
      "effect-tsgo vp lint --no-error-on-unmatched-pattern",
    ],
  },
  fmt: {
    ignorePatterns: GENERATED,
    sortTailwindcss: { stylesheet: "./apps/ui/src/index.css" },
  },
  lint: {
    // `effecttsgo` rules exist only in the Effect build of Oxlint, so lint runs through `effect-tsgo vp`.
    extends: [strict],
    ignorePatterns: GENERATED,
    plugins: ["typescript", "unicorn", "oxc"],
    jsPlugins: ["./oxlint-plugin-genta/index.ts"],
    // A rule is an error or it is off: warnings fail nothing, so nobody fixes them.
    categories: { correctness: "error", suspicious: "error", perf: "error" },
    options: { typeAware: true, typeCheck: true, reportUnusedDisableDirectives: "error" },
    rules: {
      // Effect UI is experimental, and Genta is built on it.
      "effecttsgo/experimental-api-usage": "off",
      "effecttsgo/unstable-api-usage": "off",
      // Effect discriminates on `_tag`.
      "eslint/no-underscore-dangle": "off",
      // Asks for a brand type argument on every Schema class.
      "effecttsgo/schema-class-missing-brand": "off",
      "genta/namespace-node-imports": "error",
      "genta/no-inline-schema-compile": "error",
      "genta/no-low-value-comments": "error",
      "genta/no-manual-effect-runtime-in-tests": "error",
      "genta/no-mock-soup-in-tests": "error",
      "genta/no-polling-loop-in-tests": "error",
      "genta/no-real-time-wait-in-tests": "error",
      "genta/no-test-in-loop": "error",
      "genta/no-test-timeout-or-unreasoned-skip": "error",
      "genta/no-unbounded-retry": "error",
      "genta/no-unscoped-has": "error",
      "genta/no-wall-clock-in-tests": "error",
      "genta/prefer-catch-tags": "error",
      "genta/prefer-effect-fn": "error",
      "genta/require-error-cause": "error",
      "genta/require-suppression-reason": "error",
    },
    overrides: [
      { files: ["apps/*/src/**"], rules: EFFECT_SERVICES_OVER_GLOBALS },
      { files: ["apps/*/src/**"], rules: { "genta/no-dom-test-environment": "error" } },
      {
        files: ["apps/*/src/**"],
        excludeFiles: [TESTS],
        rules: { "genta/no-em-dash-copy": "error" },
      },
      { files: ["apps/ui/src/**"], rules: { "genta/no-outset-state-indicators": "error" } },
      {
        files: [TESTS, "oxlint-plugin-genta/test/**"],
        rules: {
          "effecttsgo/effect-fn-opportunity": "off",
          "effecttsgo/global-json-in-effect": "off",
          "effecttsgo/strict-effect-provide": "off",
          "genta/prefer-effect-fn": "off",
        },
      },
      {
        // Oxlint hands rules untyped syntax nodes. Each rule checks `type` before it narrows one.
        files: ["oxlint-plugin-genta/**"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "unicorn/consistent-function-scoping": "off",
        },
      },
    ],
  },
});
