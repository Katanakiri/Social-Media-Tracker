import { type HistoryProgress, type Metric, type Query } from '../shared/model.ts';
import { api, type Translate } from './ui.tsx';

export async function fetchHistory(query:Query,metrics:Metric[] | undefined,update:(value:HistoryProgress)=>void,signal?:AbortSignal) {
  let state = await api<HistoryProgress>('/history','POST',{...query,metrics});
  while (!signal?.aborted) {
    update(state);
    if (state.status === 'done') return state;
    await new Promise(resolve => setTimeout(resolve,300));
    if (signal?.aborted) return;
    state = await api<HistoryProgress>('/history/'+state.id);
  }
}

export function HistoryState({state,t}:{state?:HistoryProgress;t:Translate}) {
  if (!state || state.status === 'done' && !state.failed) return null;
  const label = t('Historische Daten abrufen','Fetching historical data');
  return <div className="banner wide history-progress" role="status" aria-live="polite">
    <div><b>{state.status === 'done'
      ? t('Einige Abschnitte konnten nicht abgerufen werden. Die Auswertung zeigt den gespeicherten Stand.',
        'Some intervals could not be loaded. The analysis shows the saved data.') : label}</b>
      {state.status !== 'done' && state.current && <small>{state.current.account} · {state.current.start} – {state.current.end}</small>}</div>
    {state.status !== 'done' && <><progress aria-label={label} max={state.total || undefined} value={state.total ? state.completed : undefined}/>
      {state.total > 0 && <span>{state.completed}/{state.total} {t('Abschnitte','intervals')}</span>}</>}
  </div>;
}
