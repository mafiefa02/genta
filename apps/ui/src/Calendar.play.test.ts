import { assert, describe, layer } from "@effect/vitest";
import { LocalDate, LocalMinute } from "@genta/desktop/bells/localTime";
import * as Effect from "effect/Effect";
import { HtmlLocator } from "effect/ui/html/testing";
import * as Locator from "effect/ui/testing/Locator";

import { makeFakeGenta, NO_BELLS, planned, WEEK } from "./fakeGenta.ts";
import {
  ANNOUNCEMENT,
  dates,
  DRAFT,
  FASTING_WEEK,
  LATER,
  SONG,
  STATES,
  usualSound,
} from "./fakeStates.ts";
import { alert, button, type Fake, field, heading, Host, open, row, show } from "./play.testkit.ts";

const now = HtmlLocator.role("region", { name: "Sekarang" });
const says = (text: string | RegExp) => Locator.text(text);
const newDate = field("Tanggal baru");
/** The name of the row that somebody has only given its dates. */
const emptyName = Locator.make("the empty name", (root) =>
  Locator.all(root, field(/^Nama/)).filter((node) => HtmlLocator.value(node) === ""),
);
const LEAVE = dates("2027-01-21", "2027-01-21", "Cuti bersama");
const HOURS = dates("2027-02-08", "2027-03-09", "Jam Ramadan", FASTING_WEEK);

type Play = Effect.Success<ReturnType<typeof open>>;

const calendarsOf = ({ fake }: Play) =>
  fake.commands.flatMap((command) => (command._tag === "SaveCalendar" ? [command.calendar] : []));
const saved = (play: Play) =>
  calendarsOf(play)
    .at(-1)
    ?.rows.map(({ from, to, name }) => `${from} ${to} ${name}`);

const openCalendar = Effect.fnUntraced(function* (fake: Fake) {
  const play = yield* open(fake);
  yield* play.click(button("Kalender"));
  return play;
});

/** Types as a person does: the dates, Enter, the name. */
const typeRow = Effect.fnUntraced(function* (play: Play, typed: string, name: string) {
  yield* play.expect(newDate).toBeFocused();
  yield* play.type(newDate, typed);
  yield* play.press("Enter");
  yield* play.expect(emptyName).toBeFocused();
  yield* play.type(emptyName, name);
});

layer(Host, { buildPerTest: true })("Calendar", (it) => {
  describe("the day view", () => {
    it.effect("offers the calendar in one word, and says nothing else of it", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.normal());
        yield* play.expect(button("Kalender")).toExist();
        yield* play.expect(now).toHaveText(/^Selasa, 19 Januari11.48Makan siang12.00/);
        yield* play.expect(button(/^Akhiri/)).toBeAbsent();
      }),
    );

    it.effect("announces a day off of the coming days, and why its bells are quiet", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.ahead());
        yield* play.expect(heading).toHaveText("12.00");
        yield* play.expect(now).toHaveText(/Kamis libur: Cuti bersama/);
        yield* play.click(button("Kamis"));
        yield* play.expect(says("Kamis, 21 Januari, libur: Cuti bersama.")).toExist();
        yield* play.expect(row("07.15")).toHaveText("07.15Persiapan");
        yield* play.expect(row("07.15")).toHaveAttribute("class", /text-muted-foreground/);
        yield* play.expect(button("Kamis")).toHaveAttribute("title", "Libur: Cuti bersama");
      }),
    );

    it.effect("says on a day off that it is one, until when, and when a bell rings again", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.dayOff());
        yield* play.expect(heading).toHaveText("Hari ini libur");
        yield* play
          .expect(now)
          .toHaveText(/Perawatan mesin, sampai.besok\.\s?Berbunyi lagi Kamis, 07.15\./);
        yield* play.expect(row("12.00")).toHaveText("12.00Makan siang");
        yield* play.expect(row("12.00")).toHaveAttribute("class", /text-muted-foreground/);
        yield* play.expect(button("Senyapkan hari ini")).toBeAbsent();
        yield* play.expect(button("Bunyikan bel")).toBeEnabled();
        yield* play.expect(alert).toBeAbsent();
      }),
    );

    it.effect("keeps what rang before somebody made the day a day off", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.dayOffToday());
        // A name that Genta gave says nothing new.
        yield* play.expect(now).toHaveText(/Hari ini liburBerbunyi lagi Rabu, 07.15\./);
        yield* play.expect(HtmlLocator.role("img", { name: "Berbunyi" })).toHaveCount(4);
        yield* play.expect(row("12.00")).toHaveText("12.00Makan siang");
      }),
    );

    it.effect("takes the name of the day off that ends last", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.daysOffTogether());
        yield* play.expect(now).toHaveText(/Perawatan mesin, sampai/);
        yield* play.click(button("Akhiri libur sekarang"));
        yield* play.expect(heading).toHaveText("Hari ini libur");
        yield* play
          .expect(
            says(
              "“Perawatan mesin” berakhir, termasuk hari-hari berikutnya. Hari ini masih libur: Rapat tahunan.",
            ),
          )
          .toExist();
      }),
    );

    it.effect("promises no bell when there is none within a year", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.dayOffForever());
        yield* play
          .expect(now)
          .toHaveText(/sampai.1.Maret.2028\.\s?Tidak ada bel dalam setahun ke depan\./);
      }),
    );

    it.effect("names a day off that ends in another year", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.newYear());
        yield* play.expect(now).toHaveText(/Libur akhir tahun, sampai.Senin\./);
        yield* play.expect(now).toHaveText(/Berbunyi lagi Selasa depan, 07.15\./);
        yield* play.click(button("Kalender"));
        yield* play.expect(field("Tanggal Libur akhir tahun")).toHaveValue("28 Des–3 Jan 2028");
      }),
    );

    it.effect("names a stretch with other bells", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.stretch());
        yield* play.expect(heading).toHaveText("12.00");
        yield* play.expect(now).toHaveText(/Jam Ramadan sampai.9.Maret/);
        yield* play.expect(row("12.00")).toHaveText("12.00IstirahatBerikutnya");
        yield* play.expect(row("16.30")).toBeAbsent();
        yield* play.click(button("Jumat"));
        yield* play.expect(row("11.30")).toHaveText("11.30Selesai");
      }),
    );

    it.effect.each([
      { state: STATES.lastDay, follows: "Besok libur: Libur Lebaran" },
      { state: STATES.lastDayThenUsual, follows: "Besok kembali ke jadwal biasa" },
      {
        state: () =>
          makeFakeGenta(
            show({
              minute: LocalMinute.make("2027-03-09 11:48"),
              ...planned({
                rows: [HOURS],
                later: { ...LATER, from: LocalDate.make("2027-03-10") },
              }),
            }),
          ),
        follows: "Besok mulai jadwal baru",
      },
    ])("says on the last day of a stretch what follows: $follows", ({ state, follows }) =>
      Effect.gen(function* () {
        const play = yield* open(state());
        yield* play.expect(now).toHaveText(/Jam Ramadan, hari terakhir/);
        yield* play.expect(now).toHaveText(new RegExp(follows));
      }),
    );

    it.effect("says that the usual week comes back after a stretch", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.lastDayThenUsual());
        yield* play.click(button("Jumat"));
        yield* play.expect(says("Jumat, 12 Maret, kembali ke jadwal biasa.")).toExist();
        yield* play.expect(row("07.15")).toHaveText("07.15Senam pagi");
        yield* play.click(button("Rabu"));
        yield* play.expect(says("Besok kembali ke jadwal biasa.")).toExist();
      }),
    );

    it.effect("says that a new schedule waits, and shows it", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.later());
        yield* play.expect(says("Jadwal baru mulai Senin, 1 Februari.")).toExist();
        yield* play.expect(row("07.15")).toHaveText(/^07.15Persiapan/);
        yield* play.click(button("Lihat"));
        yield* play.expect(heading).toHaveCount(2);
        yield* play.expect(row("06.45")).toHaveText("06.45Persiapan");
        yield* play.click(button("Kembali"));
        yield* play.expect(button("Kalender")).toExist();
      }),
    );

    it.effect("shows a later week on its own weekdays once they are near", () =>
      Effect.gen(function* () {
        const minute = LocalMinute.make("2027-01-28 11:48");
        const play = yield* open(makeFakeGenta(show({ minute, ...planned({ later: LATER }) })));
        yield* play.click(button("Senin"));
        yield* play.expect(says("Senin, 1 Februari, memakai jadwal baru.")).toExist();
        yield* play.expect(row("06.45")).toExist();
        yield* play.click(button("Jumat"));
        yield* play.expect(row("06.45")).toBeAbsent();
      }),
    );
  });

  describe("a problem on a special day", () => {
    it.effect.each([
      {
        state: STATES.dayOffSpeaker,
        title: "Pengeras suara tidak ditemukan",
        note: /Hari ini libur: Perawatan mesin, sampai.besok/,
      },
      {
        state: STATES.dayOffFailing,
        title: "Genta bermasalah",
        note: /Hari ini libur: Perawatan mesin, sampai.besok/,
      },
      {
        state: STATES.stretchSpeaker,
        title: "Pengeras suara tidak ditemukan",
        note: /Jam Ramadan sampai.9.Maret/,
      },
      {
        state: STATES.stretchFailing,
        title: "Genta bermasalah",
        note: /Jam Ramadan sampai.9.Maret/,
      },
    ])("keeps the headline, and the day keeps its name: $title, $note", ({ state, title, note }) =>
      Effect.gen(function* () {
        const play = yield* open(state());
        yield* play.expect(heading).toHaveText(title);
        yield* play.expect(alert).toExist();
        yield* play.expect(now).toHaveText(note);
      }),
    );

    it.effect("shows a bell that was missed before the day off", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.dayOffMissed());
        yield* play.expect(alert).toHaveText(/^Bel 10.00 terlewat/);
        yield* play.expect(heading).toHaveText("Hari ini libur");
        yield* play.expect(row("10.00")).toHaveText(/Terlewat$/);
      }),
    );

    it.effect("shows a bell that a stretch missed", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.stretchMissed());
        yield* play.expect(alert).toHaveText(/^Bel 10.15 terlewat/);
        yield* play.expect(row("10.15")).toHaveText(/Terlewat$/);
      }),
    );

    it.effect("promises a bell at volume 0 only if somebody raises it, and none for today", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.dayOffVolume());
        yield* play.expect(heading).toHaveText("Hari ini libur");
        yield* play.expect(now).toHaveText(/Berbunyi lagi Kamis, 07.15, jika volume dinaikkan\./);
        yield* play.expect(now).toHaveText(/^(?!.*Naikkan volume)/);
      }),
    );

    it.effect("says that the day is muted too, because the mute outlives an early end", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.dayOffMuted());
        yield* play.expect(now).toHaveText(/Hari ini juga disenyapkan\./);
        yield* play.click(button("Akhiri libur sekarang"));
        yield* play.expect(heading).toHaveText("Disenyapkan hari ini");
        yield* play.expect(button("Batalkan senyap")).toExist();
      }),
    );

    it.effect("still says that it is a day off while somebody rings by hand", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.dayOff());
        yield* play.click(button("Bunyikan bel"));
        yield* play.expect(heading).toHaveText("Bel sedang berbunyi");
        yield* play.expect(says(/^Hari ini libur\. Perawatan mesin/)).toExist();
      }),
    );

    it.effect("shows the sound of a bell of a stretch, and names the bell when it is gone", () =>
      Effect.gen(function* () {
        const there = yield* open(STATES.stretchSound());
        yield* there.expect(row("12.00")).toHaveText("12.00IstirahatPengumuman pulangBerikutnya");
        const gone = yield* open(STATES.stretchSoundMissing());
        yield* gone
          .expect(now)
          .toHaveText(/“Pengumuman pulang” hilang Istirahat memakai bel bawaan/);
      }),
    );
  });

  describe("an early end", () => {
    it.effect("ends a day off at once, says when a bell rings, and has a way back", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.dayOff());
        yield* play.click(button("Akhiri libur sekarang"));
        assert.deepStrictEqual(play.sent(), ["EndRow"]);
        yield* play.expect(heading).toHaveText("12.00");
        yield* play
          .expect(
            says(
              "“Perawatan mesin” berakhir, termasuk hari-hari berikutnya. Bel berikutnya hari ini, 12.00.",
            ),
          )
          .toExist();
        yield* play.click(button("Urungkan"));
        yield* play.expect(heading).toHaveText("Hari ini libur");
        yield* play.expect(button("Urungkan")).toBeAbsent();
      }),
    );

    it.effect.each([
      { to: "2027-01-19", scope: undefined, ended: "“Rapat” berakhir. Bel berikutnya" },
      { to: "2027-01-20", scope: "Termasuk besok.", ended: "“Rapat” berakhir, termasuk hari" },
      { to: "2027-01-22", scope: "Termasuk besok sampai Jumat.", ended: "berakhir, termasuk hari" },
      { to: "2027-03-02", scope: "Termasuk besok sampai 2 Maret.", ended: "berakhir, termasuk" },
    ])(
      "says before the click how many days it takes, and after it: until $to",
      ({ to, scope, ended }) =>
        Effect.gen(function* () {
          const rows = [dates("2027-01-18", to, "Rapat")];
          const play = yield* open(makeFakeGenta(show(planned({ rows }))));
          const end = button("Akhiri libur sekarang");

          if (scope === undefined) yield* play.expect(says(/^Termasuk/)).toBeAbsent();
          else {
            yield* play.expect(says(scope)).toExist();
            yield* play.expect(end).toHaveAttribute("aria-describedby", "end-note");
          }
          yield* play.click(end);
          yield* play.expect(says(new RegExp(ended))).toExist();
        }),
    );

    it.effect("offers the way back only on the day of the end, also in a new window", () =>
      Effect.gen(function* () {
        const fake = STATES.stretch();
        const play = yield* open(fake);
        yield* play.click(button("Akhiri sekarang: Jam Ramadan"));
        const same = yield* open(fake);
        yield* same.expect(button("Urungkan")).toExist();
        const { snapshot } = fake.now();
        const minute = LocalMinute.make("2027-02-17 07:00");
        fake.tell({ _tag: "Snapshot", snapshot: { ...snapshot, minute } });
        yield* same.expect(button("Urungkan")).toBeAbsent();
        const next = yield* open(fake);
        yield* next.expect(button("Kalender")).toExist();
        yield* next.expect(button("Urungkan")).toBeAbsent();
      }),
    );

    it.effect("offers it when the page does not know the day, or knows that of another row", () =>
      Effect.gen(function* () {
        const { snapshot } = show(planned({}));
        const { id, name, from, to } = HOURS;
        const calendar = { ...snapshot.calendar, ended: { id, name, from, to } };
        const minute = LocalMinute.make("2027-02-20 11:48");
        const unknown = { _tag: "Snapshot", snapshot: { ...snapshot, minute, calendar } } as const;
        const play = yield* open(makeFakeGenta(unknown));
        yield* play.expect(button("Urungkan")).toExist();
        const other = yield* open(STATES.dayOff());
        yield* other.click(button("Akhiri libur sekarang"));
        const again = yield* open(makeFakeGenta(unknown));
        yield* again.expect(button("Urungkan")).toExist();
      }),
    );

    it.effect("still offers it after the user drops what waits", () =>
      Effect.gen(function* () {
        const fake = makeFakeGenta(
          show({
            draft: DRAFT,
            ...planned({ rows: [dates("2027-01-18", "2027-01-20", "Rapat")] }),
          }),
        );
        const play = yield* open(fake);
        yield* play.click(button("Akhiri libur sekarang"));
        yield* play.click(button("Buang"));
        yield* play.expect(button("Urungkan")).toExist();
        const again = yield* open(fake);
        yield* again.expect(button("Urungkan")).toExist();
      }),
    );

    it.effect("ends a stretch too", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.stretch());
        yield* play.click(button("Akhiri sekarang: Jam Ramadan"));
        yield* play.expect(row("12.00")).toHaveText(/^12.00Makan siang/);
        yield* play.expect(row("10.00")).toHaveCount(1);
        yield* play.expect(button("Urungkan")).toExist();
      }),
    );

    it.effect("closes the open calendar, which would bring the row back", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.dayOff());
        yield* play.click(button("Tambah tanggal"));
        yield* typeRow(play, "21/1", "Cuti bersama");
        yield* play.blur(field(/^Nama Kam/));
        yield* play.click(button("Akhiri libur sekarang"));
        yield* play.expect(button("Urungkan")).toExist();
        // The other edit still waits, and has lost nothing.
        yield* play.click(button("Kalender"));
        yield* play.expect(field("Tanggal Cuti bersama")).toHaveValue("Kam, 21 Jan");
        yield* play.expect(field("Tanggal Perawatan mesin")).toBeAbsent();
      }),
    );

    it.effect("says that Genta did not end it", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.refusingCalendar());
        yield* play.click(button("Akhiri libur sekarang"));
        yield* play
          .expect(alert)
          .toHaveText("Belum berakhir. Penyimpanan Genta bermasalah. Coba lagi.");
        yield* play.expect(heading).toHaveText("Hari ini libur");
      }),
    );

    it.effect("takes the news calmly when the row is over already", () =>
      Effect.gen(function* () {
        const fake = STATES.dayOff();
        const play = yield* open(fake);
        // Midnight passed in Genta, and the page has not heard of it.
        fake.replaceQuietly(show({}));
        yield* play.click(button("Akhiri libur sekarang"));
        yield* play
          .expect(HtmlLocator.role("status"))
          .toHaveText("Kalender sudah berubah. Ini keadaan yang terbaru.");
        yield* play.expect(alert).toBeAbsent();
        fake.tell(show({ minute: LocalMinute.make("2027-01-19 11:49") }));
        yield* play.expect(heading).toHaveText("12.00");
        yield* play.expect(HtmlLocator.role("status")).toBeAbsent();
      }),
    );

    it.effect("names both rows when a draft has taken the dates meanwhile", () =>
      Effect.gen(function* () {
        const fake = STATES.stretch();
        const play = yield* open(fake);
        yield* play.click(button("Akhiri sekarang: Jam Ramadan"));
        yield* play.click(button("Kalender"));
        yield* play.click(button("Tambah tanggal"));
        yield* typeRow(play, "1/3-5/3", "Jam ujian");
        yield* play.click(button("Tanpa bel: Jam ujian"));
        yield* play.click(button("Hapus Persiapan 07.15"));
        yield* play.click(button("Batal"));
        yield* play.expect(button("Tanpa bel: Jam ujian")).toExist();
        yield* play.click(button("Tanpa bel: Jam ujian"));
        yield* play.click(button("Hapus Persiapan 07.15"));
        // The window closes in the middle of the edit.
        const again = yield* open(fake);
        yield* again.click(button("Urungkan"));
        yield* again
          .expect(alert)
          .toHaveText(
            "Belum kembali. “Jam ujian” dan “Jam Ramadan” jatuh pada tanggal yang sama. Ubah salah satunya.",
          );
      }),
    );
  });

  describe("the list of dates", () => {
    it.effect("takes a holiday with the keyboard alone, and tells its weekday", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.normal());
        yield* play.expect(says("Tulis 21/1, atau 10-16/3 untuk beberapa hari.")).toExist();
        yield* play.expect(button("Tutup")).toExist();
        yield* typeRow(play, "21/1", "Cuti bersama");
        yield* play.expect(field("Tanggal Cuti bersama")).toHaveValue("Kam, 21 Jan");
        yield* play.expect(says("Belum berlaku: kalender. Bel hari ini tidak berubah.")).toExist();
        yield* play.expect(button("Berlakukan")).toBeEnabled();
        yield* play.press("Enter");
        yield* play.expect(newDate).toBeFocused();
        yield* play.press("Enter");
        yield* play.expect(newDate).toBeAbsent();
        yield* play.expect(button("Tambah tanggal")).toBeFocused();
        yield* play.click(button("Berlakukan"));
        assert.deepStrictEqual(play.sent(), [
          "SaveCalendar",
          "SaveCalendar",
          "SaveCalendar",
          "Publish",
        ]);
        assert.deepStrictEqual(saved(play), ["2027-01-21 2027-01-21 Cuti bersama"]);
        yield* play.expect(says("Sudah berlaku.")).toExist();
        yield* play.expect(button("Tutup")).toBeFocused();
        yield* play.expect(now).toHaveText(/Kamis libur: Cuti bersama/);
        yield* play.click(button("Tutup"));
        yield* play.expect(button("Ubah")).toExist();
      }),
    );

    it.effect("gives a row without a name one that says what it does", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.normal());
        yield* typeRow(play, "21/1", "");
        yield* play.press("Enter");
        yield* play.expect(field("Nama Kam, 21 Jan")).toHaveValue("Libur");
      }),
    );

    it.effect("says what a day off does to today before it counts, and does it then", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.normal());
        yield* typeRow(play, "19/1-20/1", "Perawatan mesin");
        yield* play
          .expect(
            says("Belum berlaku: kalender. Jika diberlakukan, 6 bel hari ini tidak akan berbunyi."),
          )
          .toExist();
        yield* play.expect(now).toHaveText(/Makan siang12.00/);
        yield* play.click(button("Berlakukan"));
        yield* play.expect(says("Hari ini libur")).toExist();
      }),
    );

    it.effect.each([
      { minute: "2027-01-19 16:15", words: "bel 16.30 hari ini tidak akan berbunyi" },
      { minute: "2027-01-19 17:00", words: "hari ini libur" },
    ])("counts only the bells that are still to come: $words", ({ minute, words }) =>
      Effect.gen(function* () {
        const play = yield* openCalendar(makeFakeGenta(show({ minute: LocalMinute.make(minute) })));
        yield* typeRow(play, "19/1", "Rapat");
        yield* play.expect(says(`Belum berlaku: kalender. Jika diberlakukan, ${words}.`)).toExist();
      }),
    );

    it.effect("says that the end of a day off brings bells back today", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.dayOff());
        yield* play.click(button("Hapus Perawatan mesin"));
        yield* play
          .expect(
            says(
              "Belum berlaku: kalender. Jika diberlakukan, bel hari ini berbunyi lagi mulai 12.00.",
            ),
          )
          .toExist();
      }),
    );

    it.effect.each([
      { typed: "31/2", words: "Tanggal “31/2” tidak ada." },
      { typed: "lusa", words: "Tanggal “lusa” tidak terbaca. Tulis seperti 21/1." },
      { typed: "16/3-10/3", words: "Tanggal akhir ada sebelum tanggal mulai." },
      { typed: "18/1/2027", words: "Tanggal “18/1/2027” sudah lewat." },
    ])("keeps what is no date, and says why: $typed", ({ typed, words }) =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.normal());
        yield* play.type(newDate, typed);
        yield* play.expect(alert).toBeAbsent();
        yield* play.press("Enter");
        yield* play.expect(alert).toHaveText(words);
        yield* play.expect(newDate).toBeFocused();
        yield* play.expect(newDate).toHaveValue(typed);
        yield* play.expect(newDate).toHaveAttribute("aria-invalid", "true");
        yield* play.expect(newDate).toHaveAttribute("aria-describedby", "calendar-note");
        yield* play.type(newDate, "21/1");
        yield* play.expect(alert).toBeAbsent();
      }),
    );

    it.effect(
      "shows in every empty date field how to write one, with keys that a keyboard has",
      () =>
        Effect.gen(function* () {
          const play = yield* openCalendar(STATES.ahead());
          yield* play.click(button("Tambah tanggal"));
          yield* play.expect(newDate).toHaveAttribute("placeholder", "21/1 atau 10-16/3");
          yield* play.type(newDate, "10-16/3");
          yield* play.press("Enter");
          yield* play.expect(field(/^Nama 10–16 Mar/)).toExist();
        }),
    );

    it.effect("asks for the dates of a row that has only a name", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.normal());
        yield* play.fill("Nama", "Cuti bersama");
        yield* play.click(button("Berlakukan"));
        yield* play.expect(alert).toHaveText("Isi tanggal untuk “Cuti bersama”.");
        yield* play.expect(field("Tanggal Cuti bersama")).toBeFocused();
        assert.notInclude(play.sent(), "Publish");
      }),
    );

    it.effect("removes a date, names it, and brings it back", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.ahead());
        yield* play.click(button("Hapus Cuti bersama"));
        yield* play.expect(button("Hapus Perawatan mesin")).toBeFocused();
        yield* play.expect(says("Belum berlaku: “Cuti bersama” dihapus.")).toExist();
        // The left side still tells what counts.
        yield* play.expect(now).toHaveText(/Kamis libur: Cuti bersama/);
        yield* play.click(button("Urungkan"));
        yield* play.expect(says("Belum ada perubahan.")).toExist();
        yield* play.click(button("Hapus Cuti bersama"));
        yield* play.click(button("Berlakukan"));
        yield* play.expect(now).toHaveText(/^(?!.*Kamis libur)/);
      }),
    );

    it.effect("drops only the dates, and leaves a week and a sound waiting", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.allWaiting());
        yield* play.expect(says(/^Belum berlaku: bel Selasa–Rabu, kalender, suara\./)).toExist();
        yield* play.click(button("Batal"));
        yield* play.expect(says("Perubahan kalender dibatalkan.")).toExist();
        yield* play.expect(field("Tanggal Cuti bersama")).toBeAbsent();
        assert.deepStrictEqual(play.sent(), ["SaveCalendar"]);
        yield* play.click(button("Tutup"));
        yield* play.expect(says(/^Belum berlaku: bel Selasa–Rabu, suara\./)).toExist();
        // The bar of the day view is the one place that drops all of it.
        yield* play.click(button("Buang"));
        yield* play.expect(button("Ubah")).toExist();
        yield* play.expect(button("Buang")).toBeAbsent();
        assert.deepStrictEqual(play.sent(), ["SaveCalendar", "DiscardDraft"]);
      }),
    );

    it.effect("brings a year of typed dates back after a slip, also what is no date yet", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.ahead());
        yield* play.click(button("Hapus Cuti bersama"));
        yield* play.click(button("Tambah tanggal"));
        yield* typeRow(play, "17/8", "Hari Kemerdekaan");
        yield* play.press("Enter");
        yield* play.type(newDate, "31/2");
        yield* play.click(button("Batal"));
        yield* play.expect(field("Tanggal Hari Kemerdekaan")).toBeAbsent();
        yield* play.expect(field("Tanggal Cuti bersama")).toExist();
        yield* play.expect(alert).toBeAbsent();
        yield* play.click(button("Urungkan"));
        yield* play.expect(field("Tanggal Hari Kemerdekaan")).toHaveValue("Sel, 17 Agu");
        yield* play.expect(field("Tanggal Cuti bersama")).toBeAbsent();
        yield* play.expect(newDate).toHaveValue("31/2");
        assert.include(saved(play) ?? [], "2027-08-17 2027-08-17 Hari Kemerdekaan");
      }),
    );

    it.effect("takes the way back away once the list changes again", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.calendarWaiting());
        yield* play.click(button("Batal"));
        yield* play.expect(button("Urungkan")).toExist();
        yield* play.click(button("Tambah tanggal"));
        yield* typeRow(play, "1/3", "Rapat");
        yield* play.press("Enter");
        yield* play.expect(button("Urungkan")).toBeAbsent();
      }),
    );

    it.effect("keeps the dates on the screen when Genta did not drop them", () =>
      Effect.gen(function* () {
        const refusal = { SaveCalendar: "not-saved" } as const;
        const play = yield* openCalendar(
          makeFakeGenta(show(planned({}, { rows: [LEAVE] })), { refusal }),
        );
        yield* play.click(button("Batal"));
        yield* play.expect(alert).toHaveText(/^Kalender belum tersimpan/);
        yield* play.expect(field("Tanggal Cuti bersama")).toExist();
      }),
    );

    it.effect("says that Genta did not save it, and keeps it on the screen", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.refusingCalendar());
        yield* play.fill("Nama 18–20 Jan", "Servis");
        yield* play
          .expect(alert)
          .toHaveText("Kalender belum tersimpan. Penyimpanan Genta bermasalah. Coba lagi.");
        yield* play.click(button("Berlakukan"));
        yield* play.expect(alert).toHaveText(/^Kalender belum tersimpan/);
        yield* play.expect(field("Nama 18–20 Jan")).toHaveValue("Servis");
      }),
    );

    it.effect("lets the dates with bells stand out among the days off", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.ahead());
        const muted = /text-muted-foreground/;
        yield* play.expect(button("Tanpa bel: Cuti bersama")).toHaveAttribute("class", muted);
        yield* play
          .expect(button("Bel khusus: Jam Ramadan"))
          .toHaveAttribute("class", /^(?!.*text-muted)/);
        yield* play.expect(says("Hari lainnya")).toExist();
      }),
    );

    it.effect("gives a nameless row with bells the word that its label has", () =>
      Effect.gen(function* () {
        const nameless = dates("2027-01-21", "2027-01-21", "Libur", FASTING_WEEK);
        const play = yield* openCalendar(makeFakeGenta(show(planned({ rows: [nameless] }))));
        yield* play.fill("Nama Kam, 21 Jan", "");
        yield* play.expect(field("Nama Kam, 21 Jan")).toHaveValue("Bel khusus");
      }),
    );

    it.effect("holds twenty dates and long names", () =>
      Effect.gen(function* () {
        const many = yield* openCalendar(STATES.manyRows());
        yield* many.expect(field(/^Tanggal/)).toHaveCount(20);
        const long = yield* openCalendar(STATES.longDates());
        yield* long.expect(field(/^Tanggal/)).toHaveCount(4);
        yield* long.expect(field("Nama 28 Des 2028–3 Jan 2029")).toExist();
      }),
    );
  });

  describe("bells of a row", () => {
    const openBells = Effect.fnUntraced(function* (play: Play, typed: string, name: string) {
      yield* typeRow(play, typed, name);
      yield* play.click(button(`Tanpa bel: ${name}`));
    });

    it.effect("start as a copy of the usual ones, and warn about days that keep them", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.normal());
        yield* openBells(play, "8/2-9/3", "Jam Ramadan");
        yield* play.expect(says("8 Feb–9 Mar")).toExist();
        assert.lengthOf(play.bells(), WEEK.tuesday.length);
        yield* play.expect(Locator.attr("aria-pressed", "true")).toHaveCount(3);
        yield* play
          .expect(says("“Jam Ramadan” masih libur. Bel ini salinan jadwal biasa."))
          .toExist();
        yield* play.fill("Jam Persiapan", "8");
        yield* play
          .expect(
            says(
              "Belum berlaku: “Jam Ramadan” tidak lagi libur. Senin dan Jumat memakai jadwal biasa.",
            ),
          )
          .toExist();
        yield* play.click(button("Senin"));
        yield* play
          .expect(
            says("Belum berlaku: “Jam Ramadan” tidak lagi libur. Jumat memakai jadwal biasa."),
          )
          .toExist();
        yield* play.click(button("Berlakukan"));
        yield* play.expect(says("Sudah berlaku.")).toExist();
        yield* play.expect(button("Bel khusus: Jam Ramadan")).toExist();
        const bells = calendarsOf(play).at(-1)?.rows[0]?.bells;
        assert.strictEqual(bells?.monday[1]?.time, "08:00");
        assert.deepStrictEqual(bells?.friday, WEEK.friday);
      }),
    );

    it.effect("give a Saturday the bells of a working day, and need no choice of days", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.normal());
        yield* openBells(play, "23/1", "Sabtu masuk");
        assert.lengthOf(play.bells(), WEEK.tuesday.length);
        yield* play.expect(says("Berlaku pada")).toBeAbsent();
        yield* play.click(button("Pakai bel ini"));
        yield* play.click(button("Berlakukan"));
        yield* play.click(button("Tutup"));
        yield* play.click(button("Sabtu"));
        yield* play.expect(says("Sabtu, 23 Januari, memakai Sabtu masuk.")).toExist();
        yield* play.expect(row("07.15")).toHaveText("07.15Persiapan");
      }),
    );

    it.effect("leave a day off alone when somebody only looks at them", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.ahead());
        yield* play.click(button("Tanpa bel: Cuti bersama"));
        yield* play
          .expect(says("“Cuti bersama” masih libur. Bel ini salinan jadwal biasa."))
          .toExist();
        yield* play.expect(button("Berlakukan")).toBeDisabled();
        // Going through a field changes nothing, and neither does a change that is taken back.
        yield* play.focus(field("Nama bel 16.30"));
        yield* play.press("Enter");
        yield* play.press("Enter");
        yield* play.press("Enter");
        yield* play.expect(button("Berlakukan")).toBeDisabled();
        yield* play.fill("Nama bel 16.30", "Pulang");
        yield* play.expect(button("Berlakukan")).toBeEnabled();
        yield* play.fill("Nama bel 16.30", "Selesai");
        yield* play.expect(button("Berlakukan")).toBeDisabled();
        yield* play.click(button("Kembali"));
        yield* play.expect(button("Tanpa bel: Cuti bersama")).toBeFocused();
        yield* play.expect(says("Belum ada perubahan.")).toExist();
        assert.isTrue(
          calendarsOf(play)
            .at(-1)
            ?.rows.some(({ bells, name }) => name === "Cuti bersama" && bells === null),
        );
      }),
    );

    it.effect("take a day off away only after the screen has said so", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.ahead());
        yield* play.click(button("Tanpa bel: Cuti bersama"));
        yield* play.click(button("Pakai bel ini"));
        yield* play.expect(says("Belum berlaku: “Cuti bersama” tidak lagi libur.")).toExist();
        yield* play.expect(button("Pakai bel ini")).toBeAbsent();
        yield* play.expect(now).toHaveText(/Kamis libur: Cuti bersama/);
        yield* play.click(button("Berlakukan"));
        yield* play.expect(button("Bel khusus: Cuti bersama")).toExist();
        yield* play.expect(now).toHaveText(/Kamis mulai Cuti bersama/);
      }),
    );

    it.effect("say when they ring already today", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.dayOff());
        yield* play.click(button("Tanpa bel: Perawatan mesin"));
        yield* play.click(button("Pakai bel ini"));
        yield* play
          .expect(
            says(
              "Belum berlaku: “Perawatan mesin” tidak lagi libur. Jika diberlakukan, bel hari ini berbunyi lagi mulai 12.00.",
            ),
          )
          .toExist();
      }),
    );

    it.effect("stay in the draft when the user goes back to the list", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.normal());
        yield* openBells(play, "8/2-9/3", "Jam Ramadan");
        yield* play.fill("Jam Persiapan", "8");
        yield* play.click(button("Kembali"));
        yield* play.expect(button("Bel khusus: Jam Ramadan")).toBeFocused();
        assert.strictEqual(calendarsOf(play).at(-1)?.rows[0]?.bells?.wednesday[1]?.time, "08:00");
        assert.notInclude(play.sent(), "Publish");
        yield* play.click(button("Berlakukan"));
        yield* play.expect(says("Sudah berlaku.")).toExist();
      }),
    );

    it.effect("go back to the day view when they were opened there", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.stretch());
        yield* play.click(button("Ubah"));
        yield* play.click(button("Hapus Istirahat 12.00"));
        yield* play.click(button("Kembali"));
        yield* play.expect(row("12.00")).toExist();
        yield* play
          .expect(
            says(
              "Belum berlaku: kalender. Jika diberlakukan, bel 12.00 hari ini tidak akan berbunyi.",
            ),
          )
          .toExist();
      }),
    );

    it.effect("ask for what is missing before they go back", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.stretch());
        yield* play.click(button("Ubah"));
        yield* play.click(button("Tambah bel"));
        yield* play.fill("Jam bel baru", "");
        yield* play.fill(/^Nama bel ?$/, "Doa");
        yield* play.click(button("Kembali"));
        yield* play.expect(alert).toHaveText("Isi jam untuk “Doa”.");
        yield* play.expect(field("Jam Doa")).toBeFocused();
        yield* play.fill("Jam Doa", "14");
        for (const day of ["Senin", "Selasa", "Rabu", "Kamis"]) {
          yield* play.click(button(day));
        }
        yield* play.expect(alert).toBeAbsent();
        yield* play.click(button("Kembali"));
        yield* play.expect(alert).toHaveText("Pilih hari untuk bel ini.");
        yield* play.click(button("Selasa"));
        yield* play.expect(alert).toBeAbsent();
        yield* play.click(button("Kembali"));
        yield* play.expect(button("Kalender")).toExist();
      }),
    );

    it.effect("stay on the screen when Genta did not save them", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.refusingCalendar());
        yield* play.click(button("Bel khusus: Jam Ramadan"));
        yield* play.click(button("Ubah"));
        yield* play.click(button("Hapus Istirahat 12.00"));
        yield* play.click(button("Kembali"));
        yield* play.expect(alert).toHaveText(/^Kalender belum tersimpan/);
        yield* play.expect(button("Tambah bel")).toExist();
      }),
    );

    it.effect("have the same way back for the usual week and a later one", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.later());
        yield* play.click(button("Lihat bel jadwal biasa"));
        yield* play.click(button("Ubah"));
        yield* play.fill("Nama bel 16.30", "Pulang");
        yield* play.click(button("Kembali"));
        assert.strictEqual(play.drafts("tuesday").at(-1)?.at(-1), "16:30 Pulang");
        yield* play.click(button("Lihat bel jadwal baru"));
        yield* play.click(button("Ubah"));
        yield* play.fill("Mulai berlaku", "8/2");
        yield* play.click(button("Kembali"));
        yield* play.expect(says("Mulai Sen, 8 Feb")).toExist();
      }),
    );

    it.effect("start with an empty bell when there are no usual ones", () =>
      Effect.gen(function* () {
        const live = NO_BELLS;
        const play = yield* openCalendar(
          makeFakeGenta(show({ live, ...planned({ rows: [LEAVE] }) })),
        );
        yield* play.click(button("Tanpa bel: Cuti bersama"));
        yield* play.expect(field("Jam bel baru")).toBeFocused();
        yield* play.expect(says("Tanpa bel, tanggal ini tetap libur.")).toExist();
        yield* play.expect(button("Berlakukan")).toBeDisabled();
        yield* play.type(field("Jam bel baru"), "9");
        yield* play.press("Enter");
        yield* play.click(button("Berlakukan"));
        yield* play.expect(button("Bel khusus: Cuti bersama")).toExist();
      }),
    );

    it.effect("go back to the list without a change, and the row stays", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.normal());
        yield* openBells(play, "8/2-9/3", "Jam Ramadan");
        yield* play.fill("Jam Persiapan", "8");
        yield* play.click(button("Batal"));
        yield* play.expect(button("Tanpa bel: Jam Ramadan")).toExist();
        assert.isNull(calendarsOf(play).at(-1)?.rows[0]?.bells);
        assert.notInclude(play.sent(), "DiscardDraft");
        yield* play.click(button("Urungkan"));
        yield* play.expect(button("Bel khusus: Jam Ramadan")).toExist();
        assert.strictEqual(calendarsOf(play).at(-1)?.rows[0]?.bells?.wednesday[1]?.time, "08:00");
      }),
    );

    it.effect("make a day off again when all of them are gone", () =>
      Effect.gen(function* () {
        const one = dates("2027-02-08", "2027-02-08", "Upacara", {
          ...NO_BELLS,
          monday: FASTING_WEEK.monday,
        });
        const play = yield* openCalendar(makeFakeGenta(show(planned({ rows: [one] }))));
        yield* play.click(button("Bel khusus: Upacara"));
        yield* play.click(button("Hapus semua"));
        yield* play.expect(says("Belum berlaku: “Upacara” menjadi libur.")).toExist();
        yield* play.click(button("Berlakukan"));
        yield* play.expect(button("Tanpa bel: Upacara")).toExist();
      }),
    );

    it.effect("can be seen day by day, and edited from there", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.stretch());
        yield* play.click(button("Bel khusus: Jam Ramadan"));
        yield* play.expect(row("15.00")).toExist();
        yield* play.click(button("Jumat"));
        yield* play.expect(row("15.00")).toBeAbsent();
        yield* play.click(button("Ubah"));
        yield* play.fill("Nama bel 11.30", "Pulang");
        yield* play.expect(says("Belum berlaku: bel “Jam Ramadan”.")).toExist();
        yield* play.click(button("Batal"));
        yield* play.click(button("Bel khusus: Jam Ramadan"));
        yield* play.click(button("Kembali"));
        yield* play.expect(button("Bel khusus: Jam Ramadan")).toBeFocused();
      }),
    );

    it.effect("change today when today is one of the dates", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.stretch());
        yield* play.click(button("Ubah"));
        yield* play.click(button("Hapus Istirahat 12.00"));
        yield* play
          .expect(
            says(
              "Belum berlaku: bel “Jam Ramadan”. Jika diberlakukan, bel 12.00 hari ini tidak akan berbunyi.",
            ),
          )
          .toExist();
        yield* play.click(button("Berlakukan"));
        yield* play.expect(button("Ubah")).toExist();
        yield* play.expect(row("12.00")).toBeAbsent();
        // The usual week keeps its own.
        assert.notInclude(play.sent(), "SaveDraft");
      }),
    );

    it.effect("cannot share a date with the bells of another row", () =>
      Effect.gen(function* () {
        const both = "“Jam Ramadan” dan “Jam ujian” jatuh pada tanggal yang sama.";
        const words = `${both} Ubah salah satunya.`;
        const fake = STATES.stretch();
        const play = yield* openCalendar(fake);
        yield* play.click(button("Tambah tanggal"));
        yield* openBells(play, "1/3-5/3", "Jam ujian");
        yield* play.click(button("Senin"));
        // The dates are in the list, and not here.
        yield* play.expect(alert).toHaveText(`${both} Kembali, lalu ubah tanggalnya.`);
        yield* play.expect(button("Berlakukan")).toBeDisabled();
        // Genta refuses it, so the page keeps it for the next window.
        const again = yield* open(fake);
        yield* again.expect(says(words)).toExist();
        yield* again.expect(button("Berlakukan")).toBeAbsent();
        yield* again.click(button("Lanjutkan"));
        yield* again.expect(alert).toHaveText(words);
        yield* again.expect(button("Berlakukan")).toBeDisabled();
        yield* play.click(button("Kembali"));
        yield* play.expect(button("Bel khusus: Jam ujian")).toExist();
        yield* play.expect(alert).toHaveText(words);
        yield* play.expect(button("Berlakukan")).toBeDisabled();
        yield* play.focus(field("Tanggal Jam ujian"));
        yield* play.type(field("Tanggal Jam ujian"), "1/4-5/4");
        yield* play.press("Enter");
        yield* play.expect(alert).toBeAbsent();
        yield* play.click(button("Berlakukan"));
        yield* play.expect(says("Sudah berlaku.")).toExist();
        const bells = calendarsOf(play)
          .at(-1)
          ?.rows.find(({ name }) => name === "Jam ujian")?.bells;
        assert.deepStrictEqual(bells?.monday, WEEK.tuesday);
      }),
    );

    it.effect("can hold a day off inside of them", () =>
      Effect.gen(function* () {
        const play = yield* openCalendar(STATES.stretch());
        yield* play.click(button("Tambah tanggal"));
        yield* typeRow(play, "2/3", "Rapat");
        yield* play.expect(alert).toBeAbsent();
        yield* play.expect(button("Berlakukan")).toBeEnabled();
      }),
    );

    it.effect("keep a sound of their own", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.stretchSound());
        yield* play.click(button("Ubah"));
        yield* play.expect(button("Suara Istirahat 12.00: Pengumuman pulang")).toExist();
        yield* play.fill("Jam Istirahat", "1205");
        const bells = calendarsOf(play).at(-1)?.rows[0]?.bells?.tuesday;
        assert.strictEqual(bells?.find(({ name }) => name === "Istirahat")?.sound, ANNOUNCEMENT);
      }),
    );
  });

  describe("a week that begins later", () => {
    const start = field("Mulai berlaku");
    const edit = Effect.fnUntraced(function* (fake: Fake) {
      const play = yield* open(fake);
      yield* play.click(button("Ubah"));
      return play;
    });

    it.effect("leaves the old one in force until its date", () =>
      Effect.gen(function* () {
        const play = yield* edit(STATES.normal());
        yield* play.expect(start).toHaveValue("sekarang");
        yield* play.fill("Mulai berlaku", "1/2");
        yield* play.expect(start).toHaveValue("Sen, 1 Feb");
        yield* play.expect(says("Belum ada perubahan.")).toExist();
        yield* play.fill("Jam Persiapan", "7");
        yield* play.expect(says("Belum berlaku: jadwal baru mulai Senin, 1 Februari.")).toExist();
        yield* play.click(button("Berlakukan"));
        yield* play.expect(says("Jadwal baru mulai Senin, 1 Februari.")).toExist();
        yield* play.expect(row("07.15")).toHaveText(/^07.15Persiapan/);
        const { later } = calendarsOf(play).at(-1) ?? {};
        assert.strictEqual(later?.from, LATER.from);
        assert.strictEqual(later?.week.tuesday[0]?.time, "07:00");
        assert.deepStrictEqual(play.fake.commands.at(-2), { _tag: "SaveDraft", week: WEEK });
      }),
    );

    it.effect("says how to write its date while the field has the focus, until there is one", () =>
      Effect.gen(function* () {
        const play = yield* edit(STATES.normal());
        const hint = says("Tulis tanggal mulai, misalnya 1/2.");
        yield* play.expect(hint).toBeAbsent();
        yield* play.focus(start);
        yield* play.expect(hint).toExist();
        yield* play.type(start, "1");
        yield* play.type(start, "1/2");
        yield* play.expect(hint).toBeAbsent();
        yield* play.type(start, "lusa");
        yield* play.expect(hint).toExist();
        yield* play.blur(start);
        yield* play.expect(hint).toBeAbsent();
        yield* play.expect(alert).toHaveText(/^Tanggal “lusa” tidak terbaca/);
      }),
    );

    it.effect("moves back to now", () =>
      Effect.gen(function* () {
        const play = yield* edit(STATES.normal());
        yield* play.fill("Mulai berlaku", "1/2");
        yield* play.fill("Jam Persiapan", "7");
        yield* play.fill("Mulai berlaku", "sekarang");
        yield* play.expect(says("Belum berlaku: bel Selasa–Kamis.")).toExist();
        assert.isNull(calendarsOf(play).at(-1)?.later);
        assert.strictEqual(play.drafts("tuesday").at(-1)?.[0], "07:00 Persiapan");
      }),
    );

    it.effect("says why a start is no date, and does not go live with it", () =>
      Effect.gen(function* () {
        const play = yield* edit(STATES.normal());
        yield* play.fill("Jam Persiapan", "7");
        yield* play.fill("Mulai berlaku", "31/2");
        yield* play.expect(alert).toHaveText("Tanggal “31/2” tidak ada.");
        yield* play.click(button("Berlakukan"));
        yield* play.expect(start).toBeFocused();
        assert.notInclude(play.sent(), "Publish");
      }),
    );

    it.effect("goes on where the user left it", () =>
      Effect.gen(function* () {
        const fake = STATES.normal();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const play = yield* edit(fake);
            yield* play.fill("Mulai berlaku", "1/2");
            yield* play.fill("Jam Persiapan", "7");
          }),
        );
        const play = yield* open(fake);
        yield* play.expect(says("Belum berlaku: jadwal baru mulai Senin, 1 Februari.")).toExist();
        yield* play.click(button("Lanjutkan"));
        yield* play.expect(start).toHaveValue("Sen, 1 Feb");
        assert.strictEqual(play.bells()[0], "07.00 Persiapan");
        yield* play.expect(says("Belum berlaku: jadwal baru mulai Senin, 1 Februari.")).toExist();
      }),
    );

    it.effect("keeps its date while its bells have no weekday", () =>
      Effect.gen(function* () {
        const fake = STATES.normal();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const play = yield* edit(fake);
            yield* play.fill("Mulai berlaku", "1/2");
            yield* play.click(button("Selasa"));
            yield* play.click(button("Rabu"));
            yield* play.click(button("Kamis"));
          }),
        );
        const play = yield* open(fake);
        yield* play.expect(says("Belum berlaku: 10 bel belum punya hari.")).toExist();
        yield* play.click(button("Lanjutkan"));
        yield* play.expect(start).toHaveValue("Sen, 1 Feb");
      }),
    );

    it.effect("does not change with the present one, and says so", () =>
      Effect.gen(function* () {
        const play = yield* edit(STATES.later());
        yield* play.fill("Nama bel 16.30", "Pulang");
        yield* play
          .expect(
            says(
              "Belum berlaku: bel Selasa–Kamis sampai 31 Januari. Jika diberlakukan, bel hari ini berubah.",
            ),
          )
          .toExist();
        yield* play.fill("Mulai berlaku", "15/2");
        yield* play
          .expect(
            says(
              "Belum berlaku: jadwal baru mulai Senin, 15 Februari, menggantikan yang mulai 1 Februari.",
            ),
          )
          .toExist();
      }),
    );

    it.effect("can get other bells and another date, or be taken away", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.later());
        yield* play.click(button("Lihat"));
        yield* play.click(button("Ubah"));
        yield* play.expect(start).toHaveValue("Sen, 1 Feb");
        yield* play.fill("Mulai berlaku", "8/2");
        yield* play.expect(says("Belum berlaku: jadwal baru mulai Senin, 8 Februari.")).toExist();
        yield* play.click(button("Berlakukan"));
        yield* play.expect(says("Mulai Sen, 8 Feb")).toExist();
        yield* play.click(button("Batalkan jadwal baru"));
        yield* play.expect(says("Belum berlaku: jadwal baru dibatalkan.")).toExist();
        yield* play.click(button("Urungkan"));
        yield* play.expect(says("Belum ada perubahan.")).toExist();
      }),
    );

    it.effect("is no question on the first run, where no old one could stay", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.first());
        yield* play.click(button("Tambah bel"));
        yield* play.expect(start).toBeAbsent();
      }),
    );
  });

  describe("an unfinished change of the calendar", () => {
    it.effect("survives a closed window, and names what it does to today", () =>
      Effect.gen(function* () {
        const fake = STATES.normal();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const play = yield* openCalendar(fake);
            yield* typeRow(play, "19/1", "Rapat");
            yield* play.press("Enter");
          }),
        );
        const play = yield* open(fake);
        yield* play
          .expect(
            says("Belum berlaku: kalender. Jika diberlakukan, 6 bel hari ini tidak akan berbunyi."),
          )
          .toExist();
        yield* play.expect(heading).toHaveText("12.00");
        // "Kalender" opens the dates, and the bells of the week can still be edited.
        yield* play.expect(button("Lanjutkan")).toBeAbsent();
        yield* play.expect(button("Ubah")).toExist();
        yield* play.click(button("Kalender"));
        yield* play.expect(field("Nama Sel, 19 Jan")).toHaveValue("Rapat");
        yield* play.click(button("Berlakukan"));
        yield* play.expect(says("Hari ini libur")).toExist();
      }),
    );

    it.effect("keeps a row that has no dates yet, and cannot go live with it", () =>
      Effect.gen(function* () {
        const fake = STATES.normal();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const play = yield* openCalendar(fake);
            yield* play.type(newDate, "31/2");
            yield* play.press("Enter");
            yield* play.fill(/^Nama/, "Cuti bersama");
          }),
        );
        const play = yield* open(fake);
        yield* play.expect(says("Belum berlaku: 1 tanggal belum lengkap.")).toExist();
        yield* play.expect(button("Berlakukan")).toBeAbsent();
        yield* play.click(button("Lanjutkan"));
        yield* play.expect(alert).toHaveText("Tanggal “31/2” tidak ada.");
        yield* play.expect(field("Tanggal Cuti bersama")).toHaveValue("31/2");
        yield* play.click(button("Batal"));
        yield* play.click(button("Tutup"));
        yield* play.expect(button("Lanjutkan")).toBeAbsent();
        yield* play.expect(button("Buang")).toBeAbsent();
      }),
    );

    it.effect.each([
      { name: "dates", state: STATES.calendarWaiting, words: "Belum berlaku: kalender." },
      {
        name: "dates and a sound",
        state: () =>
          makeFakeGenta(show({ ...usualSound(null, SONG), ...planned({}, { rows: [LEAVE] }) }), {
            files: [SONG],
          }),
        words: "Belum berlaku: kalender, suara. Jika diberlakukan, suara bel hari ini berubah.",
      },
      {
        name: "dates and bells",
        state: () =>
          makeFakeGenta(
            show({
              draft: { ...DRAFT, tuesday: WEEK.tuesday },
              ...planned({}, { rows: [LEAVE] }),
            }),
          ),
        words: "Belum berlaku: bel Rabu, kalender.",
      },
      {
        name: "all of it",
        state: STATES.allWaiting,
        words:
          "Belum berlaku: bel Selasa–Rabu, kalender, suara. Jika diberlakukan, 6 bel hari ini tidak akan berbunyi.",
      },
    ])("names everything that waits: $name", ({ state, words }) =>
      Effect.gen(function* () {
        const play = yield* open(state());
        yield* play.expect(says(words)).toExist();
        yield* play.click(button("Buang"));
        yield* play.expect(says(words)).toBeAbsent();
        yield* play.expect(button("Ubah")).toExist();
      }),
    );

    it.effect("names bells that ring again only when nothing else silences them", () =>
      Effect.gen(function* () {
        const repair = dates("2027-01-18", "2027-01-20", "Perawatan mesin");
        const play = yield* open(
          makeFakeGenta(show({ muted: true, ...planned({ rows: [repair] }, {}) })),
        );
        yield* play
          .expect(says("Belum berlaku: kalender. Jika diberlakukan, hari ini tidak lagi libur."))
          .toExist();
      }),
    );

    it.effect("offers no edit of bells that the waiting calendar has dropped", () =>
      Effect.gen(function* () {
        const minute = LocalMinute.make("2027-02-16 11:48");
        const play = yield* open(
          makeFakeGenta(show({ minute, ...planned({ rows: [HOURS] }, {}) })),
        );
        yield* play.expect(row("15.00")).toExist();
        yield* play.expect(button("Ubah")).toBeAbsent();
      }),
    );

    it.effect("keeps the way to the calendar when there are no bells yet", () =>
      Effect.gen(function* () {
        const live = NO_BELLS;
        const play = yield* open(makeFakeGenta(show({ live, ...planned({}, { rows: [LEAVE] }) })));
        yield* play.expect(button("Kalender")).toExist();
        yield* play.expect(button("Tambah bel")).toExist();
      }),
    );

    it.effect("goes live from the day view", () =>
      Effect.gen(function* () {
        const play = yield* open(STATES.todayWaiting());
        yield* play.click(button("Berlakukan"));
        yield* play.expect(heading).toHaveText("Hari ini libur");
      }),
    );
  });
});
