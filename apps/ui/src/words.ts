import {
  addDays,
  dateOf as localDateOf,
  type LocalDate,
  type LocalMinute,
  showTime,
  timeOf as localTimeOf,
  type Weekday,
  weekdayOf,
} from "@genta/desktop/bells/localTime";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";

export const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const satisfies ReadonlyArray<Weekday>;

export const DAY = {
  monday: "Senin",
  tuesday: "Selasa",
  wednesday: "Rabu",
  thursday: "Kamis",
  friday: "Jumat",
  saturday: "Sabtu",
  sunday: "Minggu",
} as const satisfies Record<Weekday, string>;

export const MONTHS = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];

export const weekday = (minute: LocalMinute) => weekdayOf(localDateOf(minute));

export const timeOf = (minute: LocalMinute) => showTime(localTimeOf(minute));

const partsOf = (date: LocalDate, today: LocalDate) => ({
  day: Number(date.slice(8)),
  month: MONTHS[Number(date.slice(5, 7)) - 1] ?? "",
  // Everybody takes a date without a year for one of this year.
  year: date.slice(0, 4) === today.slice(0, 4) ? "" : ` ${date.slice(0, 4)}`,
});

/** Such as `21 Januari`. */
export const dayAndMonth = (date: LocalDate, today: LocalDate) => {
  const { day, month, year } = partsOf(date, today);
  return `${day} ${month}${year}`;
};

/** Such as `Kamis, 21 Januari`. */
export const fullDate = (date: LocalDate, today: LocalDate) =>
  `${DAY[weekdayOf(date)]}, ${dayAndMonth(date, today)}`;

export const dateOf = (minute: LocalMinute) => {
  const today = localDateOf(minute);
  return fullDate(today, today);
};

/** The dates of a row as its field shows them. The field reads each of these forms too. */
export const shortDates = (
  { from, to }: { readonly from: LocalDate; readonly to: LocalDate },
  today: LocalDate,
) => {
  const [start, end] = [partsOf(from, today), partsOf(to, today)];
  const last = `${end.day} ${end.month.slice(0, 3)}${end.year}`;
  if (from === to) return `${DAY[weekdayOf(from)].slice(0, 3)}, ${last}`;
  if (from.slice(0, 7) === to.slice(0, 7)) return `${start.day}–${last}`;
  // The year at the end tells the one of the start, unless both are other years.
  const year = start.year === end.year ? "" : start.year;
  return `${start.day} ${start.month.slice(0, 3)}${year}–${last}`;
};

// Both minutes carry no time zone, so UTC only serves to subtract them.
const minutesBetween = (from: LocalMinute, to: LocalMinute) => {
  const [start, end] = [from, to].map((each) => DateTime.makeUnsafe(`${each.replace(" ", "T")}Z`));
  return start && end ? Duration.toMinutes(DateTime.distance(start, end)) : 0;
};

export const countdown = (now: LocalMinute, due: LocalMinute) => {
  const total = minutesBetween(now, due);
  if (total <= 0) return "Sekarang";
  const parts = [
    { count: Math.floor(total / 60), unit: "jam" },
    { count: total % 60, unit: "menit" },
  ];
  return [
    ...parts.flatMap(({ count, unit }) => (count > 0 ? [`${count} ${unit}`] : [])),
    "lagi",
  ].join(" ");
};

/** Whether the weekday alone tells which date is meant. */
const isNear = (date: LocalDate, today: LocalDate) => date < addDays(today, 7);

export const dayAndTime = (now: LocalMinute, due: LocalMinute) => {
  const [today, date] = [localDateOf(now), localDateOf(due)];
  const name = DAY[weekdayOf(date)];
  const day =
    date === today
      ? "hari ini"
      : isNear(date, today)
        ? name
        : date === addDays(today, 7)
          ? `${name} depan`
          : fullDate(date, today);
  return `${day}, ${timeOf(due)}`;
};

/** Names the last date of something that lasts longer than today. */
export const until = (date: LocalDate, today: LocalDate) => {
  if (date === addDays(today, 1)) return "besok";
  return isNear(date, today) ? DAY[weekdayOf(date)] : dayAndMonth(date, today);
};

/** Such as `jadwal, kalender, dan suara`. */
export const listOf = (parts: ReadonlyArray<string>) =>
  parts.length < 3 ? parts.join(" dan ") : `${parts.slice(0, -1).join(", ")}, dan ${parts.at(-1)}`;

const LONGEST_NAME = 32;

/** A name that a person gave, short enough for a sentence with something else to say. */
export const quoted = (name: string) =>
  `“${name.length > LONGEST_NAME ? `${name.slice(0, LONGEST_NAME - 1).trimEnd()}…` : name}”`;

/** Names days that are in week order. */
export const daysOf = (days: ReadonlyArray<Weekday>) => {
  const [first] = days;
  const last = days.at(-1);
  if (first === undefined || last === undefined) return "";
  const isRun = WEEKDAYS.indexOf(last) - WEEKDAYS.indexOf(first) === days.length - 1;
  return isRun && days.length > 1
    ? `${DAY[first]}–${DAY[last]}`
    : listOf(days.map((day) => DAY[day]));
};

/** The same in a few words, for a sentence that names more than days. */
export const someDaysOf = (days: ReadonlyArray<Weekday>) => {
  const all = daysOf(days);
  return all.includes(",") ? `${days.length} hari` : all;
};
