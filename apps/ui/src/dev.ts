import { STATES } from "./fakeStates.ts";

const isState = (name: string): name is keyof typeof STATES => Object.hasOwn(STATES, name);

const name = location.hash.slice(1);
const fake = STATES[isState(name) ? name : "normal"]();

// The real Genta speaks about once a second, and the screen reports a silent one.
// oxlint-disable-next-line effecttsgo/global-timers -- The fake lives outside of any Effect runtime.
setInterval(fake.repeat, 1000);
addEventListener("hashchange", () => location.reload());

/** A Genta in the state that the hash of the address names, such as `#missed`. */
export const bridge = fake.bridge;
