import { Temporal } from '@js-temporal/polyfill';

function localDay(instant: string, timeZone: string) {
  return Temporal.Instant.from(instant).toZonedDateTimeISO(timeZone).toPlainDate();
}

function dueOn(day: Temporal.PlainDate, hour: number, timeZone: string) {
  return day.toZonedDateTime({timeZone,plainTime:{hour}}).toInstant().toString({smallestUnit:'millisecond'});
}

export function scheduledDay(due: string, timeZone: string) {
  return localDay(due,timeZone).toString();
}

export function nextDue(now: Date, hour: number, timeZone: string) {
  const timestamp = now.toISOString();
  const day = localDay(timestamp,timeZone);
  const today = dueOn(day,hour,timeZone);
  return today > timestamp ? today : dueOn(day.add({days:1}),hour,timeZone);
}

export function advanceDue(due: string, every: number, hour: number, timeZone: string) {
  return dueOn(localDay(due,timeZone).add({days:every}),hour,timeZone);
}
