import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";

export const App = Html.component({
  name: "App",
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.main
      .class("p-6")
      .children(
        h.h1.class("text-xl font-semibold").children("Genta"),
        h.p.children("Jadwal bel sekolah akan ditampilkan di sini."),
      ),
});
