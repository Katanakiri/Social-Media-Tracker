import { dayOffset, today, type CompareMode, type Query } from './model.ts';

type Period = Pick<Query,'start'|'end'>;
const monthStart = (day:string) => day.slice(0,7) + '-01';
const shiftMonth = (day:string, months:number) => {
  const date = new Date(monthStart(day)+'T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth()+months);
  return date.toISOString().slice(0,10);
};

export function periodDays(start:string,end:string) {
  return Math.round((Date.parse(end)-Date.parse(start))/86400000)+1;
}

export function completedMonths(months:number, reference = today()):Period {
  return {start:shiftMonth(reference,-months),end:dayOffset(monthStart(reference),-1)};
}

export function calendarPreset(value:string, reference = today()):Period {
  if (value !== 'lastYear') return completedMonths(parseInt(value,10),reference);
  const year = Number(reference.slice(0,4))-1;
  return {start:year+'-01-01',end:year+'-12-31'};
}

export function comparisonMode(query: Pick<Query,'compareMode'|'compareStart'|'compareEnd'>):CompareMode {
  return query.compareMode ?? (query.compareStart && query.compareEnd ? 'custom' : 'previous');
}

export function comparisonPeriod(query: Query):Period {
  const {start,end} = query;
  const endOfPrevious = dayOffset(start,-1);
  const mode = comparisonMode(query);
  if (mode === 'custom' && query.compareStart && query.compareEnd) return {start:query.compareStart,end:query.compareEnd};
  if (mode === 'month') return completedMonths(1,start);
  if (mode === 'year') {
    const lastYear = (day:string) => {
      const month = shiftMonth(day,-12);
      return dayOffset(month,Math.min(Number(day.slice(8))-1,periodDays(month,dayOffset(shiftMonth(month,1),-1))-1));
    };
    return {start:lastYear(start),end:lastYear(end)};
  }
  if (start === monthStart(start) && end === dayOffset(shiftMonth(end,1),-1)) {
    const months = (Number(end.slice(0,4))-Number(start.slice(0,4)))*12 + Number(end.slice(5,7))-Number(start.slice(5,7))+1;
    return completedMonths(months,start);
  }
  return {start:dayOffset(endOfPrevious,1-periodDays(start,end)),end:endOfPrevious};
}

export function monthPeriods({start,end}:Period):Period[] {
  const periods:Period[] = [];
  for (let month=monthStart(start); month<=end; month=shiftMonth(month,1)) {
    const last = dayOffset(shiftMonth(month,1),-1);
    periods.push({start:month < start ? start : month,end:last > end ? end : last});
  }
  return periods;
}
