import * as Schema from "effect/Schema";
import * as NodeEvents from "node:events";

import { type App, openPage, waitFor } from "./smokeApp.ts";

const Message = Schema.fromJsonString(
  Schema.Struct({
    /** Absent in an event. */
    id: Schema.optionalKey(Schema.Finite),
    method: Schema.optionalKey(Schema.String),
    params: Schema.optionalKey(Schema.Unknown),
    result: Schema.optionalKey(Schema.Unknown),
    error: Schema.optionalKey(Schema.Struct({ message: Schema.String })),
  }),
);
type Message = typeof Message.Type;
const decodeMessage = Schema.decodeUnknownSync(Message);

const Nothing = Schema.Unknown;
const Evaluated = Schema.Struct({ result: Schema.Struct({ value: Schema.String }) });
const Root = Schema.Struct({ root: Schema.Struct({ backendNodeId: Schema.Finite }) });
const Found = Schema.Struct({
  nodes: Schema.Array(
    Schema.Struct({
      ignored: Schema.Boolean,
      name: Schema.optionalKey(Schema.Struct({ value: Schema.String })),
      properties: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            name: Schema.String,
            value: Schema.Struct({ value: Schema.optionalKey(Schema.Unknown) }),
          }),
        ),
      ),
      backendDOMNodeId: Schema.Finite,
    }),
  ),
});
const Quads = Schema.Struct({ quads: Schema.Array(Schema.Array(Schema.Finite)) });
const Picture = Schema.Struct({ data: Schema.String });
const decodePaused = Schema.decodeUnknownSync(Schema.Struct({ requestId: Schema.String }));
const decodeTexts = Schema.decodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeField = Schema.decodeSync(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])),
);

/** Gives the color of one pixel, after `paintIt` has painted it. */
const colorOf = (paintIt: string) => `(async () => {
  const paint = new OffscreenCanvas(1, 1).getContext("2d");
  ${paintIt}
  const [red, green, blue] = paint.getImageData(0, 0, 1, 1).data;
  return "#" + [red, green, blue].map((part) => part.toString(16).padStart(2, "0")).join("");
})()`;

type Role = "button" | "heading" | "slider";
type Node = (typeof Found.Type)["nodes"][number];

const isOff = (node: Node | undefined) =>
  node?.properties?.some((each) => each.name === "disabled" && each.value.value === true) === true;

const ENTER = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" };

const connect = async (url: string) => {
  const socket = new WebSocket(url);
  const answers = new Map<number, (message: Message) => void>();
  const listeners = new Map<string, (params: unknown) => void>();
  let lastId = 0;
  socket.addEventListener("message", ({ data }) => {
    const message = decodeMessage(data);
    if (message.id === undefined) listeners.get(message.method ?? "")?.(message.params);
    else answers.get(message.id)?.(message);
  });
  await NodeEvents.EventEmitter.once(socket, "open", { signal: AbortSignal.timeout(5000) });

  const ask = async <S extends Schema.ConstraintDecoder<unknown>>(
    method: string,
    params: object,
    result: S,
  ): Promise<S["Type"]> => {
    lastId += 1;
    const id = lastId;
    const answer = await new Promise<Message>((resolve, reject) => {
      answers.set(id, resolve);
      setTimeout(() => reject(new Error(`DevTools did not answer ${method}.`)), 10_000).unref();
      socket.send(JSON.stringify({ id, method, params }));
    });
    answers.delete(id);
    if (answer.error !== undefined) throw new Error(`${method}: ${answer.error.message}`);
    return Schema.decodeUnknownSync(result)(answer.result);
  };
  return { ask, listeners, close: () => socket.close() };
};

/** Uses the open window as a person does: it finds a control by its role and name, and clicks it. */
export const openScreen = async (app: App) => {
  const page = await openPage(app.address);
  if (page === undefined) throw new Error("Genta has no open window.");
  const { ask, listeners, close } = await connect(page.webSocketDebuggerUrl);
  // Without it, a page behind another window gets no focus events.
  await ask("Emulation.setFocusEmulationEnabled", { enabled: true }, Nothing);

  const evaluate = async (expression: string) => {
    const params = { expression, awaitPromise: true };
    return (await ask("Runtime.evaluate", params, Evaluated)).result.value;
  };

  const showPage = (display: "none" | "") =>
    evaluate(`document.documentElement.style.display = "${display}"`);

  /** The controls that a screen reader would find. */
  const all = async (role: Role, name: string | RegExp) => {
    const { root } = await ask("DOM.getDocument", { depth: 0 }, Root);
    const { nodes } = await ask(
      "Accessibility.queryAXTree",
      { backendNodeId: root.backendNodeId, role },
      Found,
    );
    return nodes.filter((node) => {
      const text = node.name?.value ?? "";
      return !node.ignored && (typeof name === "string" ? text === name : name.test(text));
    });
  };

  const find = (role: Role, name: string | RegExp) =>
    waitFor(`one ${role} "${name}"`, async () => {
      const found = await all(role, name);
      return found.length === 1 ? found[0] : undefined;
    });

  /** Where a control is, once a person could use it. */
  const boxOf = async (role: Role, name: string | RegExp) => {
    const { backendDOMNodeId: backendNodeId } = await waitFor(
      `a ${role} "${name}" to use`,
      async () => {
        const [node, ...others] = await all(role, name);
        return others.length > 0 || isOff(node) ? undefined : node;
      },
    );
    await ask("DOM.scrollIntoViewIfNeeded", { backendNodeId }, Nothing);
    const { quads } = await ask("DOM.getContentQuads", { backendNodeId }, Quads);
    const [left = 0, top = 0, , , right = 0, bottom = 0] = quads[0] ?? [];
    return { left, right, y: (top + bottom) / 2 };
  };

  const click = async (role: Role, name: string | RegExp) => {
    const { left, right, y } = await boxOf(role, name);
    const mouse = { x: (left + right) / 2, y, button: "left", clickCount: 1 };
    await ask(
      "Input.dispatchMouseEvent",
      { ...mouse, type: "mouseMoved", button: "none" },
      Nothing,
    );
    await ask("Input.dispatchMouseEvent", { ...mouse, type: "mousePressed" }, Nothing);
    await ask("Input.dispatchMouseEvent", { ...mouse, type: "mouseReleased" }, Nothing);
  };

  /** Pulls the handle of a slider from one end to the other. */
  const drag = async (name: string | RegExp, to: "lowest" | "highest") => {
    const { left, right, y } = await boxOf("slider", name);
    // Both ends lie inside the handle.
    const ends = [right - 4, left + 4] as const;
    const [from, until] = to === "lowest" ? ends : ([ends[1], ends[0]] as const);
    const mouse = { y, button: "left", clickCount: 1 };
    const send = (type: string, x: number, buttons: number) =>
      ask("Input.dispatchMouseEvent", { ...mouse, type, x, buttons }, Nothing);
    await send("mousePressed", from, 1);
    await send("mouseMoved", (from + until) / 2, 1);
    await send("mouseMoved", until, 1);
    await send("mouseReleased", until, 0);
  };

  const press = async (key: typeof ENTER | { readonly key: string; readonly text: string }) => {
    await ask("Input.dispatchKeyEvent", { ...key, type: "keyDown" }, Nothing);
    await ask("Input.dispatchKeyEvent", { ...key, type: "keyUp", text: undefined }, Nothing);
  };

  const focusedField = async () => {
    const [label, value] = decodeField(
      await evaluate(
        `JSON.stringify([document.activeElement?.getAttribute("aria-label") ?? "", document.activeElement?.value ?? ""])`,
      ),
    );
    return { label, value };
  };

  /** Types into the field that has the focus, and replaces what the screen selected in it. */
  const type = async (name: RegExp, text: string) => {
    await waitFor(`the focus in ${name}`, async () =>
      name.test((await focusedField()).label) ? true : undefined,
    );
    // oxlint-disable-next-line eslint/no-await-in-loop -- a person presses one key at a time
    for (const key of text) await press({ key, text: key });
    await waitFor(`"${text}" in ${name}`, async () =>
      (await focusedField()).value === text ? true : undefined,
    );
  };

  return {
    pageId: page.id,
    evaluate,
    find,
    click,
    drag,
    type,
    pressEnter: () => press(ENTER),
    isOff: async (role: Role, name: string | RegExp) => isOff(await find(role, name)),
    /** What the screen says about something that went wrong or is missing. */
    alerts: async () =>
      decodeTexts(
        await evaluate(
          `JSON.stringify([...document.querySelectorAll('[role="alert"]')].map((each) => each.innerText))`,
        ),
      ),
    lacks: async (role: Role, name: string | RegExp) => (await all(role, name)).length === 0,

    /** Loads the page again without its script, so that only the preload has run. */
    reloadWithoutScript: async () => {
      listeners.set("Fetch.requestPaused", (params) => {
        const { requestId } = decodePaused(params);
        void ask("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, Nothing);
      });
      await ask("Fetch.enable", { patterns: [{ resourceType: "Script" }] }, Nothing);
      await ask("Page.reload", {}, Nothing);
      await waitFor("the page without its script", async () =>
        (await evaluate(
          `[document.readyState, typeof window.genta, document.getElementById("app")?.childElementCount].join(" ")`,
        )) === "complete object 0"
          ? true
          : undefined,
      );
    },
    reload: async () => {
      await ask("Fetch.disable", {}, Nothing);
      await ask("Page.reload", {}, Nothing);
    },

    pageBackground: () =>
      evaluate(
        colorOf(`paint.fillStyle = getComputedStyle(document.body).backgroundColor;
          paint.fillRect(0, 0, 1, 1);`),
      ),
    /** The color that the window paints itself. It hides the page for a moment to see it. */
    windowBackground: async () => {
      await showPage("none");
      try {
        const clip = { x: 0, y: 0, width: 1, height: 1, scale: 1 };
        const { data } = await ask("Page.captureScreenshot", { format: "png", clip }, Picture);
        return await evaluate(
          colorOf(`const bytes = Uint8Array.from(atob("${data}"), (each) => each.charCodeAt(0));
            paint.drawImage(await createImageBitmap(new Blob([bytes])), 0, 0);`),
        );
      } finally {
        await showPage("");
      }
    },

    pretendTheme: (value: "light" | "dark") =>
      ask(
        "Emulation.setEmulatedMedia",
        { features: [{ name: "prefers-color-scheme", value }] },
        Nothing,
      ),
    picture: async () =>
      Buffer.from((await ask("Page.captureScreenshot", { format: "png" }, Picture)).data, "base64"),
    close,
  };
};
export type ScreenPage = Awaited<ReturnType<typeof openScreen>>;
