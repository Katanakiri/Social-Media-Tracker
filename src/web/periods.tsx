import { useState } from 'react';
import { type CompareMode, type Query } from '../shared/model.ts';
import { comparisonMode, calendarPreset } from '../shared/periods.ts';
import { field, type Translate } from './ui.tsx';

export function CalendarMonths({t}:{t:Translate}) {
  return <>{[1,3,4,6,12].map(months => <option key={months} value={months+'m'}>{months === 1
    ? t('Letzter voller Monat','Last full month') : t('Letzte '+months+' volle Monate','Last '+months+' full months')}</option>)}
    <option value="lastYear">{t('Letztes Kalenderjahr','Last calendar year')}</option></>;
}

export function ComparisonOptions({t}:{t:Translate}) {
  return <>
    <option value="previous">{t('Vorheriger Zeitraum','Previous period')}</option>
    <option value="month">{t('Monat vor dem Zeitraum','Month before the range')}</option>
    <option value="year">{t('Gleiche Daten im Vorjahr','Same dates last year')}</option>
    <option value="custom">{t('Eigener Vergleichszeitraum','Custom comparison period')}</option>
  </>;
}

export function PeriodFields({initial,t}:{initial:Query;t:Translate}) {
  const [range,setRange] = useState({start:initial.start,end:initial.end});
  return <>
    <label>{t('Schnellauswahl','Quick date range')}<select value="" onChange={event => setRange(calendarPreset(event.target.value))}>
      <option value="" disabled>{t('Volle Monate auswählen','Choose full months')}</option><CalendarMonths t={t}/>
    </select></label>
    <label>{t('Beginn','Start')}<input name="start" type="date" value={range.start} onChange={event => setRange({...range,start:event.target.value})} required/></label>
    <label>{t('Ende','End')}<input name="end" type="date" value={range.end} onChange={event => setRange({...range,end:event.target.value})} required/></label>
  </>;
}

export function ComparisonFields({initial,t}:{initial:Query;t:Translate}) {
  const [mode,setMode] = useState(comparisonMode(initial));
  return <>
    <label>{t('Vergleichszeitraum','Comparison period')}<select name="compareMode" value={mode} onChange={event => setMode(event.target.value as CompareMode)}>
      <ComparisonOptions t={t}/>
    </select></label>
    {mode === 'custom' && <>
      <label>{t('Vergleich ab','Compare from')}<input name="compareStart" type="date" defaultValue={initial.compareStart} required/></label>
      <label>{t('Vergleich bis','Compare until')}<input name="compareEnd" type="date" defaultValue={initial.compareEnd} required/></label>
    </>}
  </>;
}

export function comparisonFields(data:FormData):Pick<Query,'compareMode'|'compareStart'|'compareEnd'> {
  return {
    compareMode:field(data,'compareMode') as CompareMode,
    compareStart:field(data,'compareStart') || undefined,
    compareEnd:field(data,'compareEnd') || undefined,
  };
}
