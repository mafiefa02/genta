import {
  dateOf as localDateOf,
  type LocalMinute,
  type LocalTime,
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

const MONTHS = [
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

export const showTime = (time: LocalTime) => time.replace(":", ".");

export const timeOf = (minute: LocalMinute) => showTime(localTimeOf(minute));

export const dateOf = (minute: LocalMinute) => {
  const month = MONTHS[Number(minute.slice(5, 7)) - 1];
  return `${DAY[weekday(minute)]}, ${Number(minute.slice(8, 10))} ${month}`;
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

export const dayAndTime = (now: LocalMinute, due: LocalMinute) => {
  const day = DAY[weekday(due)];
  return `${weekday(due) === weekday(now) ? `${day} depan` : day}, ${timeOf(due)}`;
};

/** Names days that are in week order. */
export const daysOf = (days: ReadonlyArray<Weekday>) => {
  const [first] = days;
  const last = days.at(-1);
  if (first === undefined || last === undefined) return "";
  const isRun = WEEKDAYS.indexOf(last) - WEEKDAYS.indexOf(first) === days.length - 1;
  return isRun && days.length > 1
    ? `${DAY[first]}–${DAY[last]}`
    : days.map((day) => DAY[day]).join(", ");
};
