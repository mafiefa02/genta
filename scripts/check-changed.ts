import * as NodeChildProcess from "node:child_process";

const base = NodeChildProcess.execFileSync(
  "git",
  ["merge-base", "HEAD", process.argv[2] ?? "origin/main"],
  { encoding: "utf8" },
).trim();

const steps = [["effect-tsgo", "vp", "check"], ["knip"], ["vp", "test", "run", "--changed", base]];

const failed = steps.filter(([command = "", ...args]) => {
  console.log(`\n> ${command} ${args.join(" ")}`);
  return NodeChildProcess.spawnSync(command, args, { stdio: "inherit" }).status !== 0;
});

if (failed.length > 0) {
  console.error(`\nFailed: ${failed.map((step) => step.join(" ")).join(", ")}`);
  process.exitCode = 1;
}
