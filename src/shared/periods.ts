import { dayOffset, today, type Analysis, type CompareMode, type Metric, type Query } from './model.ts';

export type Period = Pick<Query,'start'|'end'>;
const monthStart = (day:string) => day.slice(0,7) + '-01';
const firstDay = '0000-01-01';
const monthCount = (start:string,end:string) =>
  (Number(end.slice(0,4))-Number(start.slice(0,4)))*12 + Number(end.slice(5,7))-Number(start.slice(5,7))+1;
const shiftMonth = (day:string, months:number) => {
  const date = new Date(monthStart(day)+'T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth()+months);
  return date.getUTCFullYear() < 0 ? firstDay : date.toISOString().split('T')[0];
};
const monthEnd = (day:string) => {
  const date = new Date(monthStart(day)+'T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth()+1,0);
  return date.toISOString().slice(0,10);
};
const shiftPast = (day:string, offset:number) => dayOffset(day,-Math.min(offset,periodDays(firstDay,day)-1));

export function periodDays(start:string,end:string) {
  return Math.round((Date.parse(end)-Date.parse(start))/86400000)+1;
}

export function completedMonths(months:number, reference = today()):Period {
  return {start:shiftMonth(reference,-months),end:shiftPast(monthStart(reference),1)};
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
  const endOfPrevious = shiftPast(start,1);
  const mode = comparisonMode(query);
  if (mode === 'custom' && query.compareStart && query.compareEnd) return {start:query.compareStart,end:query.compareEnd};
  if (mode === 'month') return completedMonths(1,start);
  if (mode === 'year') {
    const lastYear = (day:string) => {
      const month = shiftMonth(day,-12);
      return dayOffset(month,Math.min(Number(day.slice(8))-1,periodDays(month,monthEnd(month))-1));
    };
    return {start:lastYear(start),end:lastYear(end)};
  }
  if (start === monthStart(start) && end === monthEnd(end)) {
    return completedMonths(monthCount(start,end),start);
  }
  return {start:shiftPast(endOfPrevious,periodDays(start,end)-1),end:endOfPrevious};
}

export function monthPeriods({start,end}:Period):Period[] {
  const periods:Period[] = [];
  for (let month=monthStart(start); month<=end; month=shiftMonth(month,1)) {
    const last = monthEnd(month);
    periods.push({start:month < start ? start : month,end:last > end ? end : last});
    if (last >= end) break;
  }
  return periods;
}

export function yearPeriods({start,end}:Period):Period[] | undefined {
  if (monthCount(start,end) <= 120) return;
  const first = Number(start.slice(0,4)), last = Number(end.slice(0,4));
  const step = Math.ceil((last-first+1)/120);
  const year = (year:number) => String(year).padStart(4,'0');
  const periods:Period[] = [];
  for (let from=first; from<=last; from+=step) {
    const to = from+step-1;
    periods.push({start:from === first ? start : year(from)+'-01-01',end:to >= last ? end : year(to)+'-12-31'});
  }
  return periods;
}

export function* dateWindows({start,end}:Period, batchDays:number):Generator<Period> {
  const days = periodDays(start,end);
  for (let offset=0; offset<days; offset+=batchDays) {
    yield {start:dayOffset(start,offset),end:dayOffset(start,Math.min(offset+batchDays,days)-1)};
  }
}

export type TrendInterval = 'day'|'month'|'year';
export type TrendPoint = Period & {value:number | null};

export function metricTrend(analysis:Analysis, metric:Metric):{interval:TrendInterval;points:TrendPoint[]} {
  if (periodDays(analysis.query.start,analysis.query.end) <= 62) {
    return {interval:'day',points:analysis.series.map(point => ({start:point.day,end:point.day,value:point[metric] ?? null}))};
  }
  return {interval:analysis.yearRanges ? 'year' : 'month',points:(analysis.yearRanges ?? analysis.months).map(({start,end,metrics}) => {
    const stat = metrics[metric];
    return {start,end,value:analysis.summary[metric].limitation === 'mixedCurrency' ? null
      : stat.daily ? stat.daily.value : stat.complete ? stat.value : null};
  })};
}
