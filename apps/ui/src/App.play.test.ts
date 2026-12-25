import { assert, describe, layer } from "@effect/vitest";
import { LocalTime } from "@genta/desktop/bells/localTime";
import { everyDay } from "@genta/desktop/bells/schedule";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { HtmlLocator, HtmlPlay, TestGlobalEvents } from "effect/ui/html/testing";
import * as Locator from "effect/ui/testing/Locator";
import * as TestHost from "effect/ui/testing/TestHost";

import { App } from "./App.ts";
import { Volume } from "./definition.ts";
import { makeFakeGenta, NO_BELLS, WEEK } from "./fakeGenta.ts";
import {
  ANNOUNCEMENT,
  DRAFT,
  EVENING,
  happened,
  SONG,
  SOUND_WEEK,
  STATES,
  usualSound,
} from "./fakeStates.ts";
import { Genta } from "./genta.ts";
import {
  alert,
  button,
  type Fake,
  field,
  heading,
  Host,
  open,
  row,
  show,
  slider,
} from "./play.testkit.ts";
import { Undated } from "./undated.ts";

/** Types two bells on the first run, and closes the window before a weekday is picked. */
const typeAndClose = (fake: Fake) =>
  Effect.scoped(
    Effect.gen(function* () {
      const play = yield* open(fake);
      yield* play.click(button("Tambah bel"));
      yield* play.fill("Jam bel baru", "7");
      yield* play.fill("Nama bel 07.00", "Masuk");
      yield* play.click(button("Tambah bel"));
      yield* play.fill("Jam bel baru", "12");
      yield* play.fill("Nama bel 12.00", "Istirahat");
      assert.deepStrictEqual(play.sent(), []);
    }),
  );

const option = (name: string) =>
  Locator.make(`the sound ${name}`, (root) =>
    Locator.elements(root).filter(
      (node) => node.tag === "li" && Locator.textOf(node).startsWith(name),
    ),
  );

const refuseMalformed = () => Promise.reject(new TypeError("Invalid command"));

layer(Host, { buildPerTest: true })("App", (it) => {
  describe("today", () => {
    it.effect("shows the next bell and what happened to the earlier ones", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.normal());
        yield* play.expect(heading).toHaveText("12.00");
        yield* play.expect(Locator.text("12 menit lagi")).toExist();
        yield* play.expect(Locator.text("11.48")).toExist();
        yield* play.expect(row("12.00")).toHaveText(/Berikutnya$/);
        yield* play.expect(HtmlLocator.role("img", { name: "Berbunyi" })).toHaveCount(4);
        yield* play.expect(alert).toBeAbsent();
      }),
    );

    it.effect("shows the bells of another day without a status", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.normal());
        yield* play.click(button("Senin"));
        yield* play.expect(row("07.00")).toHaveText(/Apel pagi$/);
        yield* play.expect(row("12.00")).toHaveText(/Makan siang$/);
        yield* play.click(button("Minggu"));
        yield* play.expect(Locator.text("Tidak ada bel pada hari Minggu.")).toExist();
      }),
    );

    it.effect("opens on the day of the next bell when today has none", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.none());
        yield* play.expect(heading).toHaveText("Tidak ada bel hari ini");
        yield* play.expect(Locator.text("Berikutnya Senin, 07.00.")).toExist();
        yield* play.expect(button("Senin")).toHaveAttribute("aria-pressed", "true");
      }),
    );

    it.effect("says that the bells of today are over", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.done());
        yield* play.expect(heading).toHaveText("Bel hari ini selesai");
        yield* play.expect(button("Senyapkan hari ini")).toBeAbsent();
      }),
    );

    it.effect("keeps the bells that were added after their time, and claims nothing of them", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.addedLate());
        const times = Locator.all(play.root.container, HtmlLocator.role("listitem")).map((node) =>
          Locator.textOf(node).slice(0, 5),
        );
        assert.deepStrictEqual(
          times,
          WEEK.tuesday.map(({ time }) => time.replace(":", ".")),
        );
        yield* play.expect(row("07.15")).toHaveText("07.15Persiapan");
        yield* play.expect(row("07.15")).toHaveAttribute("class", /text-muted-foreground/);
        yield* play.expect(row("10.00")).toHaveText("10.00Lanjut");
        yield* play.expect(row("12.00")).toHaveText(/Berikutnya$/);
        yield* play.expect(HtmlLocator.role("img", { name: "Berbunyi" })).toBeAbsent();
        yield* play.expect(alert).toBeAbsent();
      }),
    );

    it.effect("does not deny the bells of today when all were added after their time", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.addedAfterAll());
        yield* play.expect(heading).toHaveText("Bel hari ini selesai");
        yield* play.expect(row("16.30")).toHaveText("16.30Selesai");
        yield* play.expect(Locator.text("Tidak ada bel pada hari Selasa.")).toBeAbsent();
      }),
    );

    it.effect("shows a second equal bell that was added after the first one rang", () =>
      Effect.gen(function* () {
        const [first, ...rest] = WEEK.tuesday;
        assert.isDefined(first);
        const live = { ...WEEK, tuesday: [first, first, ...rest] };
        const play = yield* open(makeFakeGenta(show({ live, today: happened({}) })));
        yield* play.expect(row("07.15")).toHaveCount(2);
        yield* play.expect(HtmlLocator.role("img", { name: "Berbunyi" })).toHaveCount(4);
      }),
    );

    it.effect("shows a bell that was renamed after it rang once, under the name that rang", () =>
      Effect.gen(function* () {
        const [first, ...rest] = WEEK.tuesday;
        assert.isDefined(first);
        const live = { ...WEEK, tuesday: [{ ...first, name: "Apel" }, ...rest] };
        const play = yield* open(makeFakeGenta(show({ live, today: happened({}) })));
        yield* play.expect(row("07.15")).toHaveCount(1);
        yield* play.expect(row("07.15")).toHaveText(/^07.15Persiapan/);
        yield* play.expect(HtmlLocator.role("img", { name: "Berbunyi" })).toHaveCount(4);
      }),
    );

    it.effect("still shows a bell that was added beside one that rang in its minute", () =>
      Effect.gen(function* () {
        const [first, ...rest] = WEEK.tuesday;
        assert.isDefined(first);
        // The new one comes first in the list, and must not take the place of the one that rang.
        const live = { ...WEEK, tuesday: [{ ...first, name: "Apel" }, first, ...rest] };
        const play = yield* open(makeFakeGenta(show({ live, today: happened({}) })));
        yield* play.expect(row("07.15")).toHaveCount(2);
        yield* play.expect(Locator.text("Persiapan")).toHaveCount(1);
        yield* play.expect(Locator.text("Apel")).toHaveCount(1);
      }),
    );

    it.effect("shows every status in words", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.statuses());
        yield* play.expect(row("07.15")).toHaveText(/Memakai bel bawaan$/);
        yield* play.expect(row("07.30")).toHaveText(/Terhenti$/);
        yield* play.expect(row("09.45")).toHaveText(/Gagal$/);
        yield* play.expect(row("10.00")).toHaveText(/Terlewat$/);
        yield* play.expect(row("12.00")).toHaveText(/Sedang berbunyi$/);
        yield* play.expect(row("13.00")).toHaveText(/Belum berbunyi$/);
        yield* play.expect(row("15.00")).toHaveText(/Senyap$/);
      }),
    );

    it.effect("says that a scheduled bell rings, and which bell comes after it", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.ringing());
        yield* play.expect(heading).toHaveText("Bel sedang berbunyi");
        yield* play.expect(Locator.text("Makan siang, 12.00")).toExist();
        yield* play.expect(Locator.text("Berikutnya Lanjut, 13.00.")).toExist();
        yield* play.click(button("Hentikan bel"));
        yield* play.expect(heading).toHaveText("13.00");
      }),
    );

    it.effect("says that a sound plays although no bell of today rings", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.sounding());
        yield* play.expect(heading).toHaveText("Bel sedang berbunyi");
        yield* play.expect(Locator.text("Berikutnya Makan siang, 12.00.")).toExist();
      }),
    );

    it.effect("still says that the day is muted while the user rings by hand", () =>
      Effect.gen(function* () {
        const play = yield* open(makeFakeGenta(show({ muted: true, sounding: true })));
        yield* play.expect(heading).toHaveText("Bel sedang berbunyi");
        yield* play
          .expect(Locator.text("Disenyapkan hari ini. Berbunyi lagi Rabu, 07.15."))
          .toExist();
      }),
    );

    it.effect("follows the updates of Genta", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.normal());
        play.fake.tell(
          show({ today: happened({ "12:00": { status: "ringing" } }), sounding: true }),
        );
        yield* play.expect(row("12.00")).toHaveText(/Sedang berbunyi$/);
      }),
    );
  });

  describe("a bell that did not ring", () => {
    it.effect.each([
      { problem: null, words: "Bel 10.00 terlewat. Komputer atau Genta tidak siap saat itu." },
      {
        problem: "no-speaker",
        words: "Bel 10.00 terlewat. Pengeras suara tidak ditemukan saat itu.",
      },
      {
        problem: "sound-unplayable",
        words:
          "Bel 10.00 terlewat. Berkas suaranya rusak atau hilang saat itu. Pasang ulang Genta.",
      },
      {
        problem: "player-failed",
        words:
          "Bel 10.00 terlewat. Pemutar suara bermasalah saat itu. Bel berikutnya tetap akan dicoba.",
      },
    ] as const)("says why: $problem", ({ problem, words }) =>
      Effect.gen(function* () {
        const today = happened({ "10:00": { status: "missed", problem } });
        const play = yield* open(makeFakeGenta(show({ today })));
        yield* play.expect(alert).toHaveText(words);
        yield* play.expect(row("10.00")).toHaveText(/Terlewat$/);
      }),
    );

    it.effect("counts several, and explains the last one", () =>
      Effect.gen(function* () {
        const today = happened({
          "09:45": { status: "missed", problem: "no-speaker" },
          "10:00": { status: "failed" },
        });
        const play = yield* open(makeFakeGenta(show({ today })));
        yield* play
          .expect(alert)
          .toHaveText(
            "2 bel tidak berbunyi semestinya, terakhir 10.00. Suaranya tidak terdengar sampai selesai.",
          );
      }),
    );

    it.effect("comes before the next bell", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.missed());
        yield* play
          .expect(HtmlLocator.role("region", { name: "Sekarang" }))
          .toHaveText(/Bel 10.00 terlewat.*Makan siang12.0012 menit lagi/);
      }),
    );

    it.effect.each([
      { changes: { "16:30": { status: "missed" } }, words: "1 bel terlewat hari ini" },
      {
        changes: { "15:00": { status: "failed" }, "16:30": { status: "failed" } },
        words: "2 bel gagal berbunyi hari ini",
      },
      {
        changes: { "15:00": { status: "failed" }, "16:30": { status: "missed" } },
        words: "2 bel tidak berbunyi semestinya hari ini",
      },
    ] as const)("is the headline after the last bell: $words", ({ changes, words }) =>
      Effect.gen(function* () {
        const { minute } = EVENING;
        const today = happened(changes, EVENING);
        const play = yield* open(makeFakeGenta(show({ minute, today })));
        yield* play.expect(heading).toHaveText(words);
        yield* play.expect(alert).toHaveText(/16.30/);
        yield* play.expect(Locator.text(/selesai. Berikutnya Rabu, 07.15.$/)).toExist();
      }),
    );

    it.effect("says what to do while Genta still tries", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.retrying());
        yield* play
          .expect(alert)
          .toHaveText(
            "Bel 12.00 belum berbunyi. Pengeras suara tidak ditemukan. Sambungkan pengeras suara. Genta masih mencoba.",
          );
        yield* play.expect(heading).toHaveText("12.00");
        yield* play.expect(Locator.text("Belum berbunyi")).toHaveCount(2);
        yield* play.expect(Locator.text("Sekarang")).toBeAbsent();
      }),
    );

    it.effect("leaves the bell after a sounding one to the list", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.statuses());
        yield* play.expect(heading).toHaveText("Bel sedang berbunyi");
        yield* play.expect(Locator.text("Makan siang, 12.00")).toExist();
        yield* play.expect(Locator.text(/^Berikutnya Lanjut/)).toBeAbsent();
      }),
    );

    it.effect("stays on the screen when Genta has no bells left", () =>
      Effect.gen(function* () {
        const today = happened({ "10:00": { status: "missed" } });
        const play = yield* open(makeFakeGenta(show({ today, live: NO_BELLS, next: null })));
        yield* play.expect(alert).toHaveText(/^Bel 10.00 terlewat/);
      }),
    );
  });

  describe("sound", () => {
    it.effect("cannot be missed when the speaker is gone", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.speaker());
        yield* play.expect(heading).toHaveText("Pengeras suara tidak ditemukan");
        yield* play
          .expect(alert)
          .toHaveText(/Bel 12.00 tidak akan berbunyi. Sambungkan pengeras suara ke komputer ini.$/);
        yield* play.expect(row("12.00")).toHaveText(/Tidak akan berbunyi$/);
        yield* play.expect(row("13.00")).toHaveText(/Tidak akan berbunyi$/);
        yield* play.expect(row("16.30")).toHaveText(/Tidak akan berbunyi$/);
        yield* play.expect(button("Bunyikan bel")).toBeDisabled();
        play.fake.tell(show({}));
        yield* play.expect(heading).toHaveText("12.00");
      }),
    );

    it.effect.each([
      { when: "after the last bell", state: STATES.speakerDone },
      {
        when: "on a muted day",
        state: () => makeFakeGenta(show({ speaker: "absent", muted: true })),
      },
      { when: "without bells", state: STATES.firstSpeaker },
    ])("says only what to do about the speaker $when", ({ state }) =>
      Effect.gen(function* () {
        const play = yield* open(state());
        yield* play
          .expect(alert)
          .toHaveText("Pengeras suara tidak ditemukanSambungkan pengeras suara ke komputer ini.");
      }),
    );

    it.effect("does not give up a bell that a new speaker can still ring", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.speakerRetrying());
        yield* play.expect(alert).toHaveText(/Bel 12.00 belum berbunyi. Sambungkan/);
        yield* play.expect(row("12.00")).toHaveText(/Belum berbunyi$/);
      }),
    );

    it.effect("rings by hand, and stops", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.normal());
        yield* play.click(button("Bunyikan bel"));
        yield* play.click(button("Hentikan bel"));
        yield* play.expect(button("Bunyikan bel")).toBeEnabled();
        assert.deepStrictEqual(play.sent(), ["RingNow", "Stop"]);
      }),
    );

    it.effect("mutes the rest of today, and undoes it", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.normal());
        yield* play.click(button("Senyapkan hari ini"));
        yield* play.expect(heading).toHaveText("Disenyapkan hari ini");
        yield* play.expect(Locator.text("Berbunyi lagi Rabu, 07.15.")).toExist();
        yield* play.expect(row("12.00")).toHaveText(/Senyap$/);
        yield* play.click(button("Batalkan senyap"));
        yield* play.expect(heading).toHaveText("12.00");
      }),
    );

    it.effect("says that bells are silent at volume 0, and what brings them back", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.silentVolume());
        const remedy = Locator.text(/^Naikkan volume agar bel berbunyi\./);
        yield* play.expect(heading).toHaveText("Volume 0, bel senyap");
        yield* play.expect(remedy).toHaveCount(1);
        yield* play.expect(row("10.00")).toHaveText(/Lanjut$/);
        yield* play.expect(row("12.00")).toHaveText(/Senyap$/);
        yield* play.expect(row("16.30")).toHaveText(/Senyap$/);
        yield* play.expect(button("Bunyikan bel")).toBeDisabled();
        yield* play.expect(alert).toBeAbsent();
        yield* play.click(button("Senyapkan hari ini"));
        yield* play.expect(heading).toHaveText("Volume 0, bel senyap");
        yield* play
          .expect(remedy)
          .toHaveText("Naikkan volume agar bel berbunyi. Hari ini juga disenyapkan.");
        yield* play.click(button("Batalkan senyap"));
        yield* play.change(slider, "40");
        yield* play.expect(heading).toHaveText("12.00");
        yield* play.expect(remedy).toBeAbsent();
        yield* play.expect(button("Bunyikan bel")).toBeEnabled();
      }),
    );

    it.effect("says so on the first run too", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.firstSilentVolume());
        yield* play.expect(heading).toHaveText("Belum ada bel");
        yield* play.expect(Locator.text("Naikkan volume agar bel berbunyi.")).toHaveCount(1);
        yield* play.click(button("Tambah bel"));
        yield* play.expect(Locator.text("Naikkan volume agar bel berbunyi.")).toHaveCount(1);
      }),
    );

    it.effect("still says so when something else takes the place of the headline", () =>
      Effect.gen(function* () {
        const volume = Volume.make(0);
        const play = yield* open(makeFakeGenta(show({ volume, speaker: "absent" })));
        yield* play.expect(heading).toHaveText("Pengeras suara tidak ditemukan");
        yield* play.expect(Locator.text("Naikkan volume agar bel berbunyi.")).toHaveCount(1);
        play.fake.tell(show({ volume, sounding: true }));
        yield* play.expect(heading).toHaveText("Bel sedang berbunyi");
        yield* play
          .expect(Locator.text("Volume 0, bel senyap. Naikkan volume agar bel berbunyi."))
          .toExist();
      }),
    );

    it.effect("can still stop a sound after the volume went to 0", () =>
      Effect.gen(function* () {
        const volume = Volume.make(0);
        const play = yield* open(makeFakeGenta(show({ volume, sounding: true })));
        yield* play.expect(heading).toHaveText("Bel sedang berbunyi");
        yield* play.expect(button("Hentikan bel")).toBeEnabled();
      }),
    );

    it.effect("sends the volume only when the user lets go of the slider", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.normal());
        yield* play.type(slider, "40");
        play.fake.repeat();
        yield* play.expect(slider).toHaveValue("40");
        assert.deepStrictEqual(play.sent(), []);
        yield* play.change(slider, "35");
        yield* play.expect(slider).toHaveValue("35");
        assert.deepStrictEqual(play.sent(), ["SetVolume"]);
      }),
    );
  });

  describe("trouble", () => {
    it.effect("shows nothing that looks like data before the first update", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.silent());
        yield* play.expect(Locator.tag("main")).toHaveText("");
        yield* TestClock.adjust("11 seconds");
        yield* play.expect(heading).toHaveText("Genta tidak menjawab");
      }),
    );

    it.effect("stops showing old data when Genta goes silent, and comes back with it", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.normal());
        yield* TestClock.adjust("80 seconds");
        yield* play.expect(heading).toHaveText("12.00");
        yield* TestClock.adjust("11 seconds");
        yield* play.expect(heading).toHaveText("Genta tidak menjawab");
        yield* play.expect(Locator.text("Makan siang")).toBeAbsent();
        play.fake.repeat();
        yield* play.expect(heading).toHaveText("12.00");
      }),
    );

    it.effect("says so when the page runs without Genta", () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(App, {});
        yield* play.expect(heading).toHaveText("Genta tidak menjawab");
      }).pipe(Effect.provide(Layer.merge(Genta.layerMissing, Undated.layer))),
    );

    it.effect("says that bells may not ring while Genta is failing", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.failingSpeaker());
        yield* play.expect(heading).toHaveText("Genta bermasalah");
        yield* play.expect(Locator.text(/^Bel mungkin tidak berbunyi sejak 19 Januari/)).toExist();
        yield* play.expect(Locator.text("SqlError: database disk image is malformed")).toExist();
        yield* play
          .expect(Locator.text("Pengeras suara tidak ditemukan. Sambungkan pengeras suara."))
          .toExist();
      }),
    );

    it.effect("trusts no coming bell while Genta is failing", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.failing());
        yield* play.expect(row("12.00")).toHaveText(/Mungkin tidak berbunyi$/);
        yield* play.expect(row("16.30")).toHaveText(/Mungkin tidak berbunyi$/);
        yield* play.expect(Locator.text("Berikutnya")).toBeAbsent();
      }),
    );

    it.effect("says that the schedule cannot be read", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.unreadable());
        yield* play.expect(heading).toHaveText("Jadwal tidak dapat dibaca");
        yield* play.expect(HtmlLocator.role("list")).toBeAbsent();
        // Genta repeats nothing while nothing changes.
        yield* TestClock.adjust("5 minutes");
        yield* play.expect(heading).toHaveText("Jadwal tidak dapat dibaca");
      }),
    );

    it.effect.each([
      {
        name: "Bunyikan bel",
        words: "Bel tidak berbunyi. Pemutar suara bermasalah. Bel berikutnya tetap akan dicoba.",
      },
      {
        name: "Senyapkan hari ini",
        words: "Pilihan senyap belum berubah. Penyimpanan Genta bermasalah. Coba lagi.",
      },
    ])("says that Genta refused: $name", ({ name, words }) =>
      Effect.gen(function* () {
        const play = yield* open(STATES.refusing());
        yield* play.click(button(name));
        yield* play.expect(alert).toHaveText(words);
      }),
    );

    it.effect("puts the slider back when Genta refused the volume", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.refusing());
        yield* play.change(slider, "10");
        yield* play.expect(alert).toHaveText(/^Volume belum berubah/);
        yield* play.expect(slider).toHaveValue("70");
      }),
    );

    it.effect("says so when the main process rejects a command", () =>
      Effect.gen(function* () {
        const fake = STATES.normal();
        const play = yield* open({ ...fake, bridge: { ...fake.bridge, run: refuseMalformed } });
        yield* play.click(button("Bunyikan bel"));
        yield* play
          .expect(alert)
          .toHaveText(/^Bel tidak berbunyi. Genta tidak dapat menjalankannya/);
      }),
    );
  });

  describe("first run", () => {
    it.effect("takes the whole window, and leads to a schedule that is live", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.first());
        yield* play.expect(heading).toHaveText("Belum ada bel");
        yield* play.click(button("Tambah bel"));
        yield* play.expect(field("Jam bel baru")).toBeFocused();
        yield* play.fill("Jam bel baru", "7");
        yield* play.fill("Nama bel 07.00", "Masuk");
        yield* play.expect(Locator.text("Pilih hari untuk bel ini.")).toExist();
        yield* play.expect(button("Berlakukan")).toBeDisabled();
        yield* play.click(button("Jumat"));
        yield* play.click(button("Berlakukan"));
        yield* play.expect(button("Jumat")).toHaveAttribute("aria-pressed", "true");
        yield* play.expect(row("07.00")).toHaveText("07.00Masuk");
      }),
    );

    it.effect("asks for the time when Enter leaves it empty, until there is one", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.first());
        yield* play.click(button("Tambah bel"));
        const time = field("Jam bel baru");
        yield* play.expect(time).toHaveAttribute("placeholder", "Jam");
        yield* play.expect(alert).toBeAbsent();
        yield* play.press("Enter");
        yield* play.expect(alert).toHaveText("Isi jam bel ini.");
        yield* play.expect(time).toBeFocused();
        yield* play.expect(time).toHaveAttribute("aria-invalid", "true");
        yield* play.expect(time).toHaveAttribute("aria-describedby", "editor-note");
        // Neither an empty field nor a mistake yet.
        yield* play.type(time, "07.");
        yield* play.expect(alert).toBeAbsent();
        yield* play.type(time, "07.30");
        yield* play.press("Enter");
        yield* play.expect(alert).toBeAbsent();
        yield* play.expect(field("Nama bel 07.30")).toBeFocused();
      }),
    );

    it.effect("asks for the time from the name too", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.first());
        yield* play.click(button("Tambah bel"));
        yield* play.focus(field("Nama bel"));
        yield* play.press("Enter");
        yield* play.expect(alert).toHaveText("Isi jam bel ini.");
        yield* play.expect(field("Jam bel baru")).toBeFocused();
      }),
    );

    it.effect("does not insist on a second bell that the user leaves untouched", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.first());
        yield* play.click(button("Tambah bel"));
        yield* play.fill("Jam bel baru", "7");
        yield* play.fill("Nama bel 07.00", "Masuk");
        yield* play.click(button("Tambah bel"));
        yield* play.press("Enter");
        yield* play.expect(alert).toHaveText("Isi jam bel ini.");
        yield* play.blur(field("Jam bel baru"));
        yield* play.expect(Locator.text("Pilih hari untuk bel ini.")).toExist();
      }),
    );

    it.effect("keeps the split when something is wrong", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.firstSpeaker());
        yield* play.expect(heading).toHaveText("Pengeras suara tidak ditemukan");
        yield* play.expect(button("Tambah bel")).toExist();
      }),
    );
  });

  describe("bells without a weekday", () => {
    const WAITING = "Belum berlaku: 2 bel belum punya hari.";

    it.effect("are still there after the window closed, and wait for a day", () =>
      Effect.gen(function* () {
        const fake = STATES.first();
        yield* typeAndClose(fake);
        const play = yield* open(fake);
        yield* play.expect(Locator.text(WAITING)).toExist();
        // Nothing can go live before the user has picked a day.
        yield* play.expect(button("Berlakukan")).toBeAbsent();
        yield* play.click(button("Lanjutkan"));
        assert.deepStrictEqual(play.bells(), ["07.00 Masuk", "12.00 Istirahat"]);
        yield* play.expect(Locator.attr("aria-pressed", "true")).toBeAbsent();
        yield* play.expect(Locator.text("Pilih hari untuk bel ini.")).toExist();
        yield* play.click(button("Jumat"));
        yield* play.click(button("Berlakukan"));
        yield* play.expect(row("12.00")).toHaveText("12.00Istirahat");
        yield* play.expect(Locator.text(WAITING)).toBeAbsent();
      }),
    );

    it.effect("are a usual draft as soon as they have a day", () =>
      Effect.gen(function* () {
        const fake = STATES.first();
        yield* typeAndClose(fake);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const play = yield* open(fake);
            yield* play.click(button("Lanjutkan"));
            yield* play.click(button("Jumat"));
          }),
        );
        const play = yield* open(fake);
        yield* play.expect(Locator.text("Belum berlaku: bel Jumat.")).toExist();
        yield* play.expect(Locator.text(WAITING)).toBeAbsent();
      }),
    );

    it.effect.each(["Buang", "Batal"])("go away for good: %s", (name) =>
      Effect.gen(function* () {
        const fake = STATES.first();
        yield* typeAndClose(fake);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const play = yield* open(fake);
            if (name === "Batal") yield* play.click(button("Lanjutkan"));
            yield* play.click(button(name));
            yield* play.expect(heading).toHaveText("Belum ada bel");
            yield* play.expect(button("Tambah bel")).toExist();
          }),
        );
        const play = yield* open(fake);
        yield* play.expect(Locator.text(WAITING)).toBeAbsent();
      }),
    );

    it.effect("wait too when the user takes the last day away from a list", () =>
      Effect.gen(function* () {
        const fake = STATES.normal();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const play = yield* open(fake);
            yield* play.click(button("Jumat"));
            yield* play.click(button("Ubah"));
            yield* play.fill("Nama bel 11.30", "Pulang");
            yield* play.click(button("Jumat"));
            // The day has its own bells again, so nothing waits for it.
            assert.deepStrictEqual(play.drafts("friday").at(-1)?.at(-1), "11:30 Selesai");
          }),
        );
        const play = yield* open(fake);
        yield* play.expect(heading).toHaveText("12.00");
        yield* play.expect(Locator.text("Belum berlaku: 5 bel belum punya hari.")).toExist();
        yield* play.expect(button("Ubah")).toBeAbsent();
        yield* play.click(button("Lanjutkan"));
        assert.strictEqual(play.bells().at(-1), "11.30 Pulang");
        yield* play.click(button("Sabtu"));
        assert.strictEqual(play.drafts("saturday").at(-1)?.at(-1), "11:30 Pulang");
        assert.strictEqual(play.drafts("friday").at(-1)?.at(-1), "11:30 Selesai");
      }),
    );

    it.effect("keep what is no bell yet, but not an untouched row", () =>
      Effect.gen(function* () {
        const fake = STATES.first();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const play = yield* open(fake);
            yield* play.click(button("Tambah bel"));
            yield* play.fill("Jam bel baru", "7.5");
            yield* play.fill(/^Nama bel/, "Masuk");
            yield* play.click(button("Tambah bel"));
          }),
        );
        const play = yield* open(fake);
        yield* play.click(button("Lanjutkan"));
        assert.deepStrictEqual(play.bells(), ["7.5 Masuk"]);
      }),
    );
  });

  describe("editing", () => {
    const edit = Effect.fnUntraced(function* (fake = STATES.normal()) {
      const play = yield* open(fake);
      yield* play.click(button("Ubah"));
      return play;
    });

    it.effect("starts with the days that share the list", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        yield* play.expect(Locator.attr("aria-pressed", "true")).toHaveCount(3);
        yield* play.expect(button("Senin")).toHaveAttribute("aria-pressed", "false");
        yield* play.expect(Locator.text("Belum ada perubahan.")).toExist();
        yield* play.expect(button("Berlakukan")).toBeDisabled();
      }),
    );

    it.effect("says that the old bells stay until the user applies the change", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        const waiting = Locator.text(
          "Belum berlaku: bel Selasa–Kamis. Jika diberlakukan, bel hari ini berubah.",
        );
        yield* play.focus(field("Nama bel 16.30"));
        yield* play.type(field("Nama bel 16.30"), "Pulang");
        // The button must be ready before the click on it ends the edit.
        yield* play.expect(waiting).toExist();
        yield* play.expect(button("Berlakukan")).toBeEnabled();
        yield* play.type(field("Nama bel 16.30"), "Selesai");
        yield* play.blur(field("Nama bel 16.30"));
        yield* play.expect(waiting).toBeAbsent();
        yield* play.expect(button("Berlakukan")).toBeDisabled();
      }),
    );

    it.effect("names the day whose bells the list replaces", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        yield* play.click(button("Jumat"));
        const warning = Locator.text("Belum berlaku: bel Jumat diganti dengan daftar ini.");
        yield* play.expect(warning).toExist();
        yield* play.click(button("Jumat"));
        yield* play.expect(warning).toBeAbsent();
        yield* play.click(button("Sabtu"));
        yield* play.expect(Locator.text("Belum berlaku: bel Sabtu.")).toExist();
      }),
    );

    it.effect("names the days that a cleared list empties", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        yield* play.click(button("Hapus semua"));
        yield* play
          .expect(
            Locator.text(
              "Belum berlaku: semua bel Selasa–Kamis dihapus. Jika diberlakukan, 6 bel hari ini tidak akan berbunyi.",
            ),
          )
          .toExist();
        yield* play.click(button("Urungkan"));
        yield* play.expect(Locator.text("Belum ada perubahan.")).toExist();
      }),
    );

    it.effect("keeps a time that does not exist, and says which times do", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        const time = field("Jam Selesai");
        yield* play.focus(time);
        yield* play.type(time, "25.00");
        yield* play.expect(alert).toBeAbsent();
        yield* play.blur(time);
        yield* play
          .expect(alert)
          .toHaveText("Jam “25.00” tidak ada. Tulis dari 00.00 sampai 23.59.");
        yield* play.expect(time).toHaveValue("25.00");
        yield* play.expect(time).toHaveAttribute("aria-invalid", "true");
        yield* play.expect(time).toHaveAttribute("aria-describedby", "editor-note");
        yield* play.click(button("Berlakukan"));
        yield* play.expect(time).toBeFocused();
        assert.deepStrictEqual(play.sent(), []);
        yield* play.type(time, "16.4");
        yield* play.expect(alert).toHaveText("Jam “16.4” tidak terbaca. Tulis seperti 07.30.");
        yield* play.type(time, "16.45");
        yield* play.expect(alert).toBeAbsent();
        yield* play.blur(time);
        yield* play.expect(time).toHaveValue("16.45");
        assert.strictEqual(play.drafts("tuesday").at(-1)?.at(-1), "16:45 Selesai");
      }),
    );

    it.effect("stays in the time field when Enter leaves a time that it cannot read", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        yield* play.focus(field("Jam Selesai"));
        yield* play.type(field("Jam Selesai"), "7.5");
        yield* play.press("Enter");
        yield* play.expect(field("Jam Selesai")).toBeFocused();
        yield* play.expect(field("Jam Selesai")).toHaveValue("7.5");
        yield* play.expect(alert).toHaveText("Jam “7.5” tidak terbaca. Tulis seperti 07.30.");
      }),
    );

    it.effect("asks for the time again when the user empties the field", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        yield* play.fill("Jam Selesai", " ");
        yield* play.expect(alert).toHaveText("Isi jam untuk “Selesai”.");
        yield* play.expect(field("Jam Selesai")).toHaveAttribute("aria-invalid", "true");
      }),
    );

    it.effect("saves a change when the user leaves the field, and not before", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        yield* play.focus(field("Jam Selesai"));
        yield* play.type(field("Jam Selesai"), "1645");
        assert.deepStrictEqual(play.sent(), []);
        yield* play.blur(field("Jam Selesai"));
        yield* play.expect(field("Jam Selesai")).toHaveValue("16.45");
        assert.strictEqual(play.drafts("tuesday").at(-1)?.at(-1), "16:45 Selesai");
        yield* play.focus(field("Jam Selesai"));
        yield* play.blur(field("Jam Selesai"));
        assert.deepStrictEqual(play.sent(), ["SaveDraft"]);
      }),
    );

    it.effect("moves with Enter from the time to the name to the next bell", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        yield* play.focus(field("Jam Beres-beres"));
        yield* play.press("Enter");
        yield* play.expect(field("Nama bel 16.15")).toBeFocused();
        yield* play.press("Enter");
        yield* play.expect(field("Jam Selesai")).toBeFocused();
      }),
    );

    it.effect("adds bells with Enter alone, and drops the last untouched one", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        yield* play.focus(field("Nama bel 16.30"));
        yield* play.press("Enter");
        // The last two bells are 15 minutes apart.
        yield* play.expect(field("Jam bel baru")).toHaveValue("16.45");
        yield* play.expect(field("Jam bel baru")).toBeFocused();
        yield* play.press("Enter");
        yield* play.type(field("Nama bel 16.45"), "Gerbang ditutup");
        yield* play.press("Enter");
        yield* play.expect(field("Jam bel baru")).toHaveValue("17.00");
        yield* play.press("Enter");
        yield* play.press("Enter");
        yield* play.expect(field("Jam bel baru")).toBeAbsent();
        yield* play.expect(button("Tambah bel")).toBeFocused();
        assert.strictEqual(play.drafts("tuesday").at(-1)?.at(-1), "16:45 Gerbang ditutup");
      }),
    );

    it.effect("keeps the order of the list until the click that ended the edit is over", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        yield* play.fill("Jam Selesai", "6");
        assert.strictEqual(play.bells().at(-1), "06.00 Selesai");
        yield* TestGlobalEvents.fire("document", "click");
        yield* TestHost.settle;
        assert.strictEqual(play.bells()[0], "06.00 Selesai");
      }),
    );

    it.effect("sorts at once when the user leaves a time with Tab", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        yield* play.focus(field("Jam Selesai"));
        yield* play.type(field("Jam Selesai"), "6");
        yield* play.press("Tab");
        assert.strictEqual(play.bells()[0], "06.00 Selesai");
      }),
    );

    it.effect("removes a bell, and leaves the focus next to it", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        yield* play.click(button("Hapus Mulai 07.30"));
        yield* play.expect(button("Hapus Jeda pagi 09.45")).toBeFocused();
        assert.notInclude(play.drafts("wednesday").at(-1) ?? ["07:30 Mulai"], "07:30 Mulai");
      }),
    );

    it.effect("clears the list, and undoes it", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        yield* play.click(button("Hapus semua"));
        yield* play.expect(Locator.text("Tidak ada bel.")).toExist();
        assert.deepStrictEqual(play.drafts("tuesday").at(-1), []);
        yield* play.click(button("Urungkan"));
        assert.lengthOf(play.bells(), 10);
        assert.lengthOf(play.drafts("tuesday").at(-1) ?? [], 10);
      }),
    );

    it.effect("applies the list to a day that the user adds", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        yield* play.click(button("Sabtu"));
        assert.lengthOf(play.drafts("saturday").at(-1) ?? [], 10);
      }),
    );

    it.effect("makes the list live, and shows it", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        yield* play.fill("Nama bel 16.30", "Pulang");
        yield* play.click(button("Berlakukan"));
        assert.deepStrictEqual(play.sent(), ["SaveDraft", "SaveDraft", "Publish"]);
        yield* play.expect(button("Ubah")).toExist();
        yield* play.expect(row("16.30")).toHaveText(/^16.30Pulang/);
      }),
    );

    it.effect("stays until Genta shows the new bells, which can come after its answer", () =>
      Effect.gen(function* () {
        const play = yield* edit(makeFakeGenta(show({}), { isLate: true }));
        yield* play.fill("Nama bel 16.30", "Pulang");
        yield* play.click(button("Berlakukan"));
        yield* play.expect(button("Batal")).toExist();
        yield* play.expect(alert).toBeAbsent();
        play.fake.repeat();
        yield* play.expect(row("16.30")).toHaveText(/^16.30Pulang/);
      }),
    );

    it.effect("drops the change", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        yield* play.fill("Nama bel 16.30", "Pulang");
        yield* play.click(button("Batal"));
        assert.deepStrictEqual(play.sent(), ["SaveDraft", "SaveDraft"]);
        assert.strictEqual(play.drafts("tuesday").at(-1)?.at(-1), "16:30 Selesai");
        yield* play.expect(row("16.30")).toHaveText(/^16.30Selesai/);
        yield* play.expect(button("Buang")).toBeAbsent();
      }),
    );

    it.effect("drops only the bells, and leaves a sound and the calendar waiting", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.allWaiting());
        yield* play.click(button("Lanjutkan"));
        yield* play.click(button("Batal"));
        yield* play.expect(Locator.text(/^Belum berlaku: kalender, suara\./)).toExist();
        yield* play.expect(row("16.30")).toExist();
        assert.notInclude(play.sent(), "DiscardDraft");
      }),
    );

    it.effect("asks for the time of a bell that has none", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.none());
        yield* play.click(button("Minggu"));
        yield* play.click(button("Tambah bel"));
        yield* play.fill(/^Nama bel/, "Kerja bakti");
        yield* play.click(button("Berlakukan"));
        yield* play.expect(alert).toHaveText("Isi jam untuk “Kerja bakti”.");
        yield* play.expect(field("Jam Kerja bakti")).toBeFocused();
        yield* play.expect(field("Jam Kerja bakti")).toHaveAttribute("aria-invalid", "true");
        yield* play.type(field("Jam Kerja bakti"), "8");
        yield* play.blur(field("Jam Kerja bakti"));
        yield* play.expect(alert).toBeAbsent();
      }),
    );

    it.effect("says that the change is not saved, and keeps it on the screen", () =>
      Effect.gen(function* () {
        const play = yield* edit(STATES.refusing());
        yield* play.fill("Nama bel 16.30", "Pulang");
        yield* play.expect(alert).toHaveText(/^Perubahan belum tersimpan/);
        yield* play.click(button("Berlakukan"));
        yield* play.expect(alert).toHaveText(/^Perubahan belum tersimpan/);
        assert.notInclude(play.sent(), "Publish");
        assert.strictEqual(play.bells().at(-1), "16.30 Pulang");
      }),
    );

    it.effect("keeps the list while Genta cannot read the schedule", () =>
      Effect.gen(function* () {
        const play = yield* edit();
        yield* play.fill("Nama bel 16.30", "Pulang");
        play.fake.tell({ _tag: "Unreadable" });
        yield* play.expect(heading).toHaveText("Jadwal tidak dapat dibaca");
        assert.strictEqual(play.bells().at(-1), "16.30 Pulang");
      }),
    );
  });

  describe("an unfinished change", () => {
    const WAITING =
      "Belum berlaku: bel Selasa–Rabu. Jika diberlakukan, 6 bel hari ini tidak akan berbunyi.";

    it.effect("waits below the bells that are live", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.draft());
        yield* play.expect(Locator.text(WAITING)).toExist();
        yield* play.expect(row("16.30")).toExist();
        yield* play.expect(button("Ubah")).toBeAbsent();
      }),
    );

    it.effect("goes on where the user left it", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.draft());
        yield* play.click(button("Lanjutkan"));
        assert.lengthOf(play.bells(), DRAFT.tuesday.length);
        yield* play.expect(Locator.attr("aria-pressed", "true")).toHaveCount(2);
        assert.deepStrictEqual(play.sent(), []);
      }),
    );

    it.effect("goes live", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.draft());
        yield* play.click(button("Berlakukan"));
        yield* play.expect(Locator.text(WAITING)).toBeAbsent();
        yield* play.expect(row("16.30")).toBeAbsent();
      }),
    );

    it.effect("goes away", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.draft());
        yield* play.click(button("Buang"));
        yield* play.expect(Locator.text(WAITING)).toBeAbsent();
        yield* play.expect(row("16.30")).toExist();
      }),
    );

    it.effect("names a sound that some bells of today would play", () =>
      Effect.gen(function* () {
        const minute = EVENING.minute;
        const play = yield* open(
          makeFakeGenta(show({ minute, ...usualSound(null, SONG) }), { files: [SONG] }),
        );
        // Every bell of today is over, so there is nothing to say about today.
        yield* play.expect(Locator.text("Belum berlaku: suara “Lagu istirahat”.")).toExist();
      }),
    );

    it.effect.each([
      { name: "one bell goes", drop: "16:30", words: "bel 16.30 hari ini tidak akan berbunyi" },
      { name: "a bell comes", add: "17:00", words: "bel hari ini bertambah" },
      {
        name: "one goes and one comes",
        drop: "16:30",
        add: "17:00",
        words: "bel hari ini berubah",
      },
    ])("says what the button does to today: $name", ({ drop, add, words }) =>
      Effect.gen(function* () {
        const tuesday = [
          ...WEEK.tuesday.filter(({ time }) => time !== drop),
          ...(add === undefined
            ? []
            : [{ time: LocalTime.make(add), name: "Pulang", sound: null }]),
        ];
        const play = yield* open(makeFakeGenta(show({ draft: { ...WEEK, tuesday } })));
        yield* play
          .expect(Locator.text(`Belum berlaku: bel Selasa. Jika diberlakukan, ${words}.`))
          .toExist();
      }),
    );

    it.effect("names many scattered days by their number", () =>
      Effect.gen(function* () {
        const draft = { ...WEEK, monday: [], wednesday: [], friday: [] };
        const play = yield* open(makeFakeGenta(show({ draft })));
        yield* play.expect(Locator.text("Belum berlaku: bel 3 hari.")).toExist();
      }),
    );

    it.effect("says that Genta refused to apply it", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.refusingDraft());
        yield* play.click(button("Berlakukan"));
        yield* play.expect(alert).toHaveText(/^Belum berlaku. Penyimpanan Genta bermasalah/);
        yield* play.expect(button("Lanjutkan")).toExist();
      }),
    );

    it.effect("shows even when no bell is live yet", () =>
      Effect.gen(function* () {
        const draft = { ...NO_BELLS, friday: WEEK.friday };
        const play = yield* open(makeFakeGenta(show({ live: NO_BELLS, draft })));
        yield* play.expect(Locator.text("Belum berlaku: bel Jumat.")).toExist();
      }),
    );
  });

  describe("the usual sound", () => {
    const usual = button(/^Suara biasa:/);
    const NOTE = "Belum berlaku.";
    const WAITS =
      "Belum berlaku: suara “Lagu istirahat”. Jika diberlakukan, suara bel hari ini berubah.";

    const choose = Effect.fnUntraced(function* (fake: Fake, name = "Lagu istirahat") {
      const play = yield* open(fake);
      yield* play.click(usual);
      yield* play.click(button(name));
      return play;
    });

    it.effect("is the bell of Genta for a person who never touches sounds", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.normal());
        yield* play.expect(usual).toHaveText("Bel bawaan");
        yield* play.expect(row("12.00")).toHaveText("12.00Makan siangBerikutnya");
        yield* play.click(usual);
        yield* play.expect(button("Bel bawaan")).toHaveAttribute("aria-pressed", "true");
        yield* play.expect(button("Dengarkan Bel bawaan")).toExist();
        yield* play.expect(button(/^Hapus suara/)).toBeAbsent();
        yield* play.expect(button("Tambah suara…")).toExist();
      }),
    );

    it.effect("waits in the bar of a draft, while the old one still rings", () =>
      Effect.gen(function* () {
        const play = yield* choose(STATES.soundUnused());
        assert.deepInclude(play.fake.commands, { _tag: "ChooseUsualSound", sound: SONG });
        yield* play.expect(usual).toHaveText("Lagu istirahat");
        yield* play.expect(Locator.text(NOTE)).toExist();
        yield* play.expect(usual).toHaveAttribute("aria-describedby", "usual-note");
        yield* play.expect(Locator.text(WAITS)).toExist();
        yield* play.expect(row("12.00")).toHaveText("12.00Makan siangBerikutnya");
        // There are no bells to go on with, and they can still be edited.
        yield* play.expect(button("Lanjutkan")).toBeAbsent();
        yield* play.expect(button("Ubah")).toExist();
      }),
    );

    it.effect("goes live with the button, and earlier bells keep what they played", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.soundWaiting());
        yield* play.click(button("Berlakukan"));
        assert.deepStrictEqual(play.sent(), ["Publish"]);
        yield* play.expect(usual).toHaveText("Lagu istirahat");
        yield* play.expect(Locator.text(NOTE)).toBeAbsent();
        yield* play.expect(button("Berlakukan")).toBeAbsent();
        yield* play.expect(row("10.00")).toHaveText(/^10.00LanjutBel bawaan/);
        yield* play.expect(row("12.00")).toHaveText("12.00Makan siangBerikutnya");
      }),
    );

    it.effect("goes away with the other button", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.soundWaiting());
        yield* play.click(button("Buang"));
        yield* play.expect(usual).toHaveText("Bel bawaan");
        yield* play.expect(button("Buang")).toBeAbsent();
      }),
    );

    it.effect("names the old sound when that is a file too", () =>
      Effect.gen(function* () {
        const fake = makeFakeGenta(show(usualSound(SONG, ANNOUNCEMENT)), {
          files: [SONG, ANNOUNCEMENT],
        });
        const play = yield* open(fake);
        yield* play.expect(Locator.attr("title", "Bel masih memakai “Lagu istirahat”.")).toExist();
      }),
    );

    it.effect("waits together with bells", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.bothWaiting());
        yield* play
          .expect(
            Locator.text(
              "Belum berlaku: bel Selasa–Rabu, suara. Jika diberlakukan, 6 bel hari ini tidak akan berbunyi.",
            ),
          )
          .toExist();
        yield* play.expect(button("Lanjutkan")).toExist();
      }),
    );

    it.effect("is a change in the editor, which makes it live with the bells", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.soundUnused());
        yield* play.click(button("Ubah"));
        yield* play.click(usual);
        yield* play.click(button("Lagu istirahat"));
        yield* play.expect(Locator.text(WAITS)).toExist();
        yield* play.fill("Nama bel 16.30", "Pulang");
        yield* play
          .expect(
            Locator.text(
              "Belum berlaku: bel Selasa–Kamis, suara. Jika diberlakukan, bel hari ini berubah.",
            ),
          )
          .toExist();
        yield* play.click(button("Berlakukan"));
        yield* play.expect(button("Ubah")).toExist();
        yield* play.expect(usual).toHaveText("Lagu istirahat");
        yield* play.expect(Locator.text(/belum berlaku/i)).toBeAbsent();
      }),
    );

    it.effect("keeps the editor open until Genta shows that it is live", () =>
      Effect.gen(function* () {
        const fake = makeFakeGenta(show(usualSound(null, SONG)), { files: [SONG], isLate: true });
        const play = yield* open(fake);
        yield* play.click(button("Ubah"));
        yield* play.click(button("Berlakukan"));
        yield* play.expect(button("Batal")).toExist();
        fake.repeat();
        yield* play.expect(button("Batal")).toBeAbsent();
        yield* play.expect(button("Berlakukan")).toBeAbsent();
      }),
    );

    it.effect("says that Genta did not take the choice", () =>
      Effect.gen(function* () {
        const refusal = { ChooseUsualSound: "not-saved" } as const;
        const play = yield* choose(makeFakeGenta(show({}), { files: [SONG], refusal }));
        yield* play
          .expect(alert)
          .toHaveText("Suara belum diganti. Penyimpanan Genta bermasalah. Coba lagi.");
        yield* play.expect(usual).toHaveText("Bel bawaan");
      }),
    );
  });

  describe("a bell with a sound of its own", () => {
    const edit = Effect.fnUntraced(function* (fake: Fake) {
      const play = yield* open(fake);
      yield* play.click(button("Ubah"));
      return Object.assign(play, {
        soundOf: (name: string) =>
          play.fake.commands
            .flatMap((command) => (command._tag === "SaveDraft" ? [command.week.tuesday] : []))
            .at(-1)
            ?.find((bell) => bell.name === name)?.sound,
      });
    });

    it.effect("shows it beside its name, and no other bell does", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.sounds());
        yield* play.expect(row("12.00")).toHaveText("12.00Makan siangLagu istirahatBerikutnya");
        yield* play.expect(row("16.30")).toHaveText("16.30SelesaiPengumuman pulang");
        yield* play.expect(row("13.00")).toHaveText("13.00Lanjut");
        yield* play.click(button("Jumat"));
        yield* play.expect(row("11.30")).toHaveText("11.30SelesaiPengumuman pulang");
      }),
    );

    it.effect("gets it from the note in its name field, and gives it back", () =>
      Effect.gen(function* () {
        const play = yield* edit(STATES.soundUnused());
        yield* play.click(button("Suara Mulai 07.30: suara biasa"));
        yield* play
          .expect(button("Suara biasa (Bel bawaan)"))
          .toHaveAttribute("aria-pressed", "true");
        // It is the usual sound already.
        yield* play.expect(button("Bel bawaan")).toBeAbsent();
        yield* play.click(button("Lagu istirahat"));
        assert.strictEqual(play.soundOf("Mulai"), SONG);
        yield* play.expect(Locator.text(/^Belum berlaku/)).toExist();
        yield* play.click(button("Suara Mulai 07.30: Lagu istirahat"));
        yield* play.click(button("Suara biasa (Bel bawaan)"));
        assert.isNull(play.soundOf("Mulai"));
        yield* play.expect(Locator.text("Belum ada perubahan.")).toExist();
      }),
    );

    it.effect("can keep the bell of Genta when the usual sound is another one", () =>
      Effect.gen(function* () {
        const play = yield* edit(makeFakeGenta(show(usualSound(SONG)), { files: [SONG] }));
        yield* play.click(button(/^Suara Mulai/));
        yield* play.expect(button("Lagu istirahat")).toBeAbsent();
        yield* play.click(button("Bel bawaan"));
        assert.strictEqual(play.soundOf("Mulai"), ":shipped");
        yield* play.expect(button("Suara Mulai 07.30: Bel bawaan")).toExist();
        yield* play.click(button("Berlakukan"));
        yield* play.expect(row("07.30")).toHaveText(/^07.30Mulai/);
      }),
    );

    it.effect("still says so when the usual sound becomes the same", () =>
      Effect.gen(function* () {
        const live = SOUND_WEEK;
        const fake = makeFakeGenta(show({ live, ...usualSound(SONG) }), {
          files: [SONG, ANNOUNCEMENT],
        });
        const play = yield* edit(fake);
        yield* play.click(button("Suara Makan siang 12.00: Lagu istirahat"));
        yield* play.expect(button("Lagu istirahat")).toHaveAttribute("aria-pressed", "true");
        yield* play
          .expect(button("Suara biasa (Lagu istirahat)"))
          .toHaveAttribute("aria-pressed", "false");
      }),
    );

    it.effect("is a bell as soon as it has a sound, although nobody typed", () =>
      Effect.gen(function* () {
        const play = yield* edit(STATES.soundUnused());
        yield* play.click(button("Tambah bel"));
        yield* play.click(button("Suara bel baru 16.45: suara biasa"));
        yield* play.click(button("Lagu istirahat"));
        assert.strictEqual(play.drafts("tuesday").at(-1)?.at(-1), "16:45 Bel");
      }),
    );
  });

  describe("the list of sounds", () => {
    const openList = Effect.fnUntraced(function* (fake: Fake) {
      const play = yield* open(fake);
      yield* play.click(button(/^Suara biasa:/));
      return play;
    });
    const openListOfBell = Effect.fnUntraced(function* (fake: Fake) {
      const play = yield* open(fake);
      yield* play.click(button("Ubah"));
      yield* play.click(button(/^Suara Mulai/));
      return play;
    });
    it.effect("counts the bells of a sound in use, and offers to remove another", () =>
      Effect.gen(function* () {
        const live = {
          ...SOUND_WEEK,
          friday: [],
          ...Object.fromEntries(
            (["monday", "tuesday", "wednesday", "thursday"] as const).map((day) => [
              day,
              SOUND_WEEK[day].map((bell) =>
                bell.sound === ANNOUNCEMENT ? { ...bell, sound: null } : bell,
              ),
            ]),
          ),
        };
        const play = yield* openList(
          makeFakeGenta(show({ live }), { files: [SONG, ANNOUNCEMENT] }),
        );
        yield* play.expect(option("Lagu istirahat")).toHaveText("Lagu istirahat4 bel");
        yield* play.expect(button("Hapus suara Lagu istirahat")).toBeAbsent();
        yield* play.expect(option("Bel bawaan")).toHaveText("Bel bawaan");
        yield* play.click(button("Hapus suara Pengumuman pulang"));
        assert.deepStrictEqual(play.fake.commands.at(-1), {
          _tag: "RemoveSound",
          sound: ANNOUNCEMENT,
        });
        yield* play.expect(option("Pengumuman pulang")).toBeAbsent();
        yield* play.expect(option("Lagu istirahat")).toExist();
      }),
    );

    it.effect("does not offer to remove a sound that no bell plays but Genta still needs", () =>
      Effect.gen(function* () {
        const live = NO_BELLS;
        const draft = { ...NO_BELLS, friday: WEEK.friday };
        const play = yield* openList(
          makeFakeGenta(show({ live, draft, ...usualSound(SONG, null) }), { files: [SONG] }),
        );
        yield* play.expect(option("Lagu istirahat")).toHaveText("Lagu istirahatDipakai");
      }),
    );

    it.effect("does not offer to remove the sound of a bell that has no weekday yet", () =>
      Effect.gen(function* () {
        const play = yield* open(
          makeFakeGenta(show({ live: NO_BELLS }), { files: [SONG, ANNOUNCEMENT] }),
        );
        yield* play.click(button("Tambah bel"));
        yield* play.fill("Jam bel baru", "7");
        yield* play.click(button(/^Suara bel baru/));
        yield* play.click(button("Lagu istirahat"));
        yield* play.click(button("Suara bel baru 07.00: Lagu istirahat"));
        yield* play.expect(button("Hapus suara Lagu istirahat")).toBeAbsent();
        yield* play.expect(button("Hapus suara Pengumuman pulang")).toExist();
      }),
    );

    it.effect("says why Genta kept a sound that a bell took meanwhile", () =>
      Effect.gen(function* () {
        const removal = { _tag: "Refused", why: "in-use" } as const;
        const play = yield* openList(makeFakeGenta(show({}), { files: [SONG], removal }));
        yield* play.click(button("Hapus suara Lagu istirahat"));
        yield* play
          .expect(alert)
          .toHaveText("“Lagu istirahat” masih dipakai. Pilih suara lain untuk belnya dahulu.");
      }),
    );

    it.effect("only shows a new sound when nobody chose it for a bell", () =>
      Effect.gen(function* () {
        const play = yield* openList(STATES.normal());
        yield* play.click(button("Tambah suara…"));
        play.fake.closeFileWindow({ _tag: "Added", sound: SONG });
        yield* play.expect(button("Lagu istirahat")).toHaveAttribute("aria-pressed", "false");
        yield* play.expect(alert).toBeAbsent();
        assert.deepStrictEqual(play.sent(), ["AddSound"]);
      }),
    );

    it.effect("gives a new sound to the bell that asked for it", () =>
      Effect.gen(function* () {
        const play = yield* openListOfBell(STATES.normal());
        yield* play.click(button("Tambah suara…"));
        play.fake.closeFileWindow({ _tag: "Added", sound: SONG });
        yield* play.expect(button("Suara Mulai 07.30: Lagu istirahat")).toExist();
        yield* play.expect(button("Lagu istirahat")).toHaveAttribute("aria-pressed", "true");
        assert.deepStrictEqual(play.sent(), ["AddSound", "SaveDraft"]);
      }),
    );

    it.effect("holds nothing else up while the file window is open, and opens only one", () =>
      Effect.gen(function* () {
        const play = yield* openList(STATES.soundUnused());
        yield* play.click(button("Tambah suara…"));
        yield* play.click(button("Tambah suara…"));
        yield* play.click(button("Dengarkan Lagu istirahat"));
        assert.deepStrictEqual(play.sent(), ["AddSound", "HearSound"]);
      }),
    );

    it.effect("shows nothing when the person closes the file window", () =>
      Effect.gen(function* () {
        const play = yield* openList(STATES.normal());
        yield* play.click(button("Tambah suara…"));
        play.fake.closeFileWindow({ _tag: "Cancelled" });
        yield* play.expect(alert).toBeAbsent();
        // It can be opened again.
        yield* play.click(button("Tambah suara…"));
        assert.deepStrictEqual(play.sent(), ["AddSound", "AddSound"]);
      }),
    );

    it.effect.each([
      {
        reply: { _tag: "Refused", why: "unplayable" },
        words: "Berkas itu tidak dapat dibunyikan. Pilih berkas lain.",
      },
      {
        reply: { _tag: "Refused", why: "too-large" },
        words: "Berkas itu lebih dari 100 MB. Pilih berkas yang lebih kecil.",
      },
      {
        reply: { _tag: "Refused", why: "bad-name" },
        words: "Nama berkas itu tidak dapat dipakai. Ganti namanya, lalu tambahkan lagi.",
      },
      {
        reply: { _tag: "Failed", reason: "no-speaker" },
        words:
          "Genta perlu pengeras suara untuk memeriksa suara baru. Sambungkan pengeras suara, lalu tambahkan lagi.",
      },
      {
        reply: { _tag: "Failed", reason: "not-saved" },
        words: "Suara belum ditambahkan. Penyimpanan Genta bermasalah. Coba lagi.",
      },
    ] as const)("says why a file is no sound: $words", ({ reply, words }) =>
      Effect.gen(function* () {
        const play = yield* openList(STATES.normal());
        yield* play.click(button("Tambah suara…"));
        play.fake.closeFileWindow(reply);
        yield* play.expect(alert).toHaveText(words);
        yield* play.click(button("Tambah suara…"));
        yield* play.expect(alert).toBeAbsent();
      }),
    );

    it.effect("does not let a person look for a file that Genta cannot check", () =>
      Effect.gen(function* () {
        const play = yield* openList(STATES.speaker());
        yield* play.click(button("Tambah suara…"));
        yield* play.expect(Locator.text(/^Genta perlu pengeras suara/)).toExist();
        assert.deepStrictEqual(play.sent(), []);
      }),
    );

    it.effect("plays a sound only when asked, names it, and stops it", () =>
      Effect.gen(function* () {
        const play = yield* openListOfBell(STATES.soundUnused());
        assert.deepStrictEqual(play.sent(), []);
        yield* play.click(button("Dengarkan Lagu istirahat"));
        yield* play.expect(heading).toHaveText("Lagu istirahat sedang diputar");
        yield* play.expect(Locator.text("Berikutnya Makan siang, 12.00.")).toExist();
        yield* play.click(button("Hentikan Lagu istirahat"));
        yield* play.expect(heading).toHaveText("12.00");
        yield* play.click(button("Dengarkan Lagu istirahat"));
        yield* play.click(button("Dengarkan Pengumuman pulang"));
        yield* play.expect(heading).toHaveText("Pengumuman pulang sedang diputar");
        yield* play.click(button("Hentikan suara"));
        yield* play.expect(heading).toHaveText("12.00");
        assert.deepStrictEqual(play.sent(), [
          "HearSound",
          "StopHearing",
          "HearSound",
          "HearSound",
          "StopHearing",
        ]);
      }),
    );

    it.effect("ends a sound when it closes", () =>
      Effect.gen(function* () {
        const play = yield* openList(STATES.soundUnused());
        yield* play.click(button("Dengarkan Lagu istirahat"));
        yield* play.click(button("Bel bawaan"));
        yield* play.expect(button("Tambah suara…")).toBeAbsent();
        yield* play.expect(heading).toHaveText("12.00");
        assert.include(play.sent(), "StopHearing");
      }),
    );

    it.effect.each([
      { when: "at volume 0", state: STATES.silentVolume },
      { when: "without a speaker", state: STATES.speaker },
      { when: "while a bell rings", state: STATES.ringing },
    ])("plays nothing $when", ({ state }) =>
      Effect.gen(function* () {
        const play = yield* openList(state());
        yield* play.expect(button("Dengarkan Bel bawaan")).toBeDisabled();
      }),
    );

    it.effect("says that a sound cannot be heard", () =>
      Effect.gen(function* () {
        const refusal = { HearSound: "sound-unplayable" } as const;
        const play = yield* openList(makeFakeGenta(show({}), { files: [SONG], refusal }));
        yield* play.click(button("Dengarkan Lagu istirahat"));
        yield* play
          .expect(alert)
          .toHaveText("“Lagu istirahat” tidak dapat diputar. Berkasnya rusak atau hilang.");
        yield* play.click(button("Dengarkan Bel bawaan"));
        yield* play
          .expect(alert)
          .toHaveText(
            "Bel bawaan tidak dapat diputar. Berkasnya rusak atau hilang. Pasang ulang Genta.",
          );
      }),
    );

    it.effect("moves with the arrows, and goes round", () =>
      Effect.gen(function* () {
        const play = yield* openList(STATES.soundUnused());
        yield* play.focus(button("Bel bawaan"));
        yield* play.press("ArrowDown");
        yield* play.expect(button("Lagu istirahat")).toBeFocused();
        yield* play.press("ArrowUp");
        yield* play.press("ArrowUp");
        yield* play.expect(button("Tambah suara…")).toBeFocused();
      }),
    );
  });

  describe("a sound whose file is gone", () => {
    const lost = HtmlLocator.role("status");

    it.effect("says which bell it concerns, and that the bell still rings", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.soundMissing());
        yield* play.expect(heading).toHaveText("12.00");
        yield* play
          .expect(lost)
          .toHaveText(
            "“Lagu istirahat” hilang Makan siang memakai bel bawaan sampai berkasnya ditambahkan lagi.",
          );
        yield* play
          .expect(row("12.00"))
          .toHaveText("12.00Makan siangLagu istirahat hilangBerikutnya");
        yield* play.expect(row("16.30")).toHaveText("16.30SelesaiPengumuman pulang");
        // The bell rings, so nothing is as wrong as a silent bell.
        yield* play.expect(alert).toBeAbsent();
      }),
    );

    it.effect("speaks of the usual sound when that one is gone, and counts no bells", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.usualMissing());
        yield* play
          .expect(lost)
          .toHaveText(
            "“Lagu istirahat” hilang Semua bel dengan suara biasa memakai bel bawaan sampai berkasnya ditambahkan lagi.",
          );
        yield* play.expect(button("Suara biasa: Lagu istirahat, hilang")).toExist();
        yield* play.expect(row("12.00")).toHaveText("12.00Makan siangBerikutnya");
      }),
    );

    it.effect("names two bells of many, because a count would take in the whole week", () =>
      Effect.gen(function* () {
        const live = everyDay((day) =>
          WEEK[day].map((bell) => Object.assign({}, bell, { sound: SONG })),
        );
        const play = yield* open(makeFakeGenta(show({ live })));
        yield* play
          .expect(lost)
          .toHaveText(
            "“Lagu istirahat” hilang Apel pagi, Persiapan, dan bel lainnya memakai bel bawaan sampai berkasnya ditambahkan lagi.",
          );
      }),
    );

    it.effect("claims nothing about a bell that rang before", () =>
      Effect.gen(function* () {
        const minute = EVENING.minute;
        const fake = makeFakeGenta(show({ live: SOUND_WEEK, minute }), { files: [ANNOUNCEMENT] });
        const play = yield* open(fake);
        yield* play.expect(row("12.00")).toHaveText(/^12.00Makan siangLagu istirahat$/);
      }),
    );

    it.effect("comes back with the file, and needs no publish", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.soundMissing());
        yield* play.click(button(/^Suara biasa:/));
        yield* play.expect(button("Dengarkan Lagu istirahat")).toBeAbsent();
        yield* play.expect(Locator.text("Hilang")).toExist();
        yield* play.click(button("Tambah suara…"));
        play.fake.closeFileWindow({ _tag: "Added", sound: SONG });
        yield* play.expect(lost).toBeAbsent();
        yield* play.expect(button("Dengarkan Lagu istirahat")).toExist();
        assert.deepStrictEqual(play.sent(), ["AddSound"]);
      }),
    );

    it.effect("shows in the editor too", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.soundMissing());
        yield* play.click(button("Ubah"));
        yield* play.expect(button("Suara Makan siang 12.00: Lagu istirahat, hilang")).toExist();
      }),
    );
  });
});
