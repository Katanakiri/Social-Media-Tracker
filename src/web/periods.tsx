import { useState } from 'react';
import { type CompareMode, type Query } from '../shared/model.ts';
import { comparisonMode, calendarPreset, type Period } from '../shared/periods.ts';
import { api, field, type Translate } from './ui.tsx';

type DateScope = Pick<Query,'customerId'|'customerGroup'|'platform'|'accountId'>;
type LoadPeriod = (data:FormData) => Promise<Period>;

export async function entirePeriod(scope:DateScope,t:Translate) {
  const params = new URLSearchParams(Object.entries({customerId:scope.customerId,customerGroup:scope.customerGroup,
    platform:scope.platform,accountId:scope.accountId}).filter((entry):entry is [string,string] => !!entry[1]));
  const {period} = await api<{period:Period|null}>('/analysis/available-period?'+params);
  if (!period) throw new Error(t('Für diese Auswahl sind noch keine historischen Daten gespeichert.',
    'No historical data has been recorded for this selection yet.'));
  return period;
}

export function comparisonScope(data:FormData,primary:DateScope):DateScope {
  const customerId = field(data,'compareCustomerId') || undefined;
  const accountId = field(data,'compareAccountId') || undefined;
  const platform = (field(data,'comparePlatform') || undefined) as Query['platform'];
  return customerId || accountId || platform ? {customerId,accountId,platform} : primary;
}

export function EntirePeriodOption({t}:{t:Translate}) {
  return <option value="available">{t('Gesamter verfügbarer Zeitraum','Entire available period')}</option>;
}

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

export function PeriodFields({initial,t,loadAvailable}:{initial:Period;t:Translate;loadAvailable:LoadPeriod}) {
  const [range,setRange] = useState({start:initial.start,end:initial.end});
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState('');
  return <>
    <label>{t('Schnellauswahl','Quick date range')}<select value="" disabled={loading} onChange={async event => {
      const {form,value} = event.currentTarget;
      setError('');
      if (value !== 'available') {setRange(calendarPreset(value));return;}
      if (!form) return;
      setLoading(true);
      try {setRange(await loadAvailable(new FormData(form)));}
      catch (error) {setError((error as Error).message);}
      finally {setLoading(false);}
    }}>
      <option value="" disabled>{t('Zeitraum auswählen','Choose a date range')}</option><CalendarMonths t={t}/><EntirePeriodOption t={t}/>
    </select></label>
    <label>{t('Beginn','Start')}<input name="start" type="date" value={range.start} onChange={event => setRange({...range,start:event.target.value})} required/></label>
    <label>{t('Ende','End')}<input name="end" type="date" min={range.start} value={range.end} onChange={event => setRange({...range,end:event.target.value})} required/></label>
    {error && <p className="error-text wide" role="alert">{error}</p>}
  </>;
}

export function ComparisonFields({initial,t,loadAvailable}:{initial:Query;t:Translate;loadAvailable:LoadPeriod}) {
  const [mode,setMode] = useState(comparisonMode(initial));
  const [range,setRange] = useState({start:initial.compareStart ?? '',end:initial.compareEnd ?? ''});
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState('');
  return <>
    <label>{t('Vergleichszeitraum','Comparison period')}<select name="compareMode" value={mode} onChange={async event => {
      const {form,value} = event.currentTarget;
      setError('');
      if (value !== 'available') {setMode(value as CompareMode);return;}
      if (!form || loading) return;
      setLoading(true);
      try {setRange(await loadAvailable(new FormData(form)));setMode('custom');}
      catch (error) {setError((error as Error).message);}
      finally {setLoading(false);}
    }}>
      <ComparisonOptions t={t}/><EntirePeriodOption t={t}/>
    </select></label>
    {mode === 'custom' && <>
      <label>{t('Vergleich ab','Compare from')}<input name="compareStart" type="date" value={range.start}
        onChange={event => setRange({...range,start:event.target.value})} required/></label>
      <label>{t('Vergleich bis','Compare until')}<input name="compareEnd" type="date" min={range.start} value={range.end}
        onChange={event => setRange({...range,end:event.target.value})} required/></label>
    </>}
    {error && <p className="error-text wide" role="alert">{error}</p>}
  </>;
}

export function comparisonFields(data:FormData):Pick<Query,'compareMode'|'compareStart'|'compareEnd'> {
  return {
    compareMode:field(data,'compareMode') as CompareMode,
    compareStart:field(data,'compareStart') || undefined,
    compareEnd:field(data,'compareEnd') || undefined,
  };
}
