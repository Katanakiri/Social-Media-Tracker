import { useEffect, useId, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Cable, ChevronRight, CircleCheck, ExternalLink, Plus, RefreshCw, Settings2, Trash2, Users, X } from 'lucide-react';
import { dayOffset, metricLabel, metrics, observationFields, platforms, statuses, today, type Account, type Analysis, type Content, type Customer, type HistoryProgress, type ImportMapping, type Language, type Metric, type Platform, type PublicChannel, type Query } from '../shared/model.ts';
import { amount, api, Coverage, Dialog, field, fileData, form, format, isSafeUrl, optionalNumber, PlatformIcon, useResource, type Translate } from './ui.tsx';
import { entirePeriod, PeriodFields } from './periods.tsx';
import { HistoryState } from './history.tsx';

export interface State {
  customers:Customer[]; accounts:Array<Account & {customer:string}>; supported:Platform[];
  connectors:Partial<Record<Platform,boolean>>; schedulerPaused:boolean; smtp:boolean; callbackBase?:string; youtubeMonitoring?:boolean;
}
export type Operate = (run:()=>Promise<unknown>, success?:string) => Promise<boolean>;
interface Props { state:State; lang:Language; t:Translate; operate:Operate; version:number; query:Query; search:string }

function AccountOptions({state}:{state:State}) {
  return <>{state.accounts.filter(account => !account.demo && !account.monitoring).map(account => <option value={account.id} key={account.id}>
    {account.customer} · {account.platform} · {account.handle}</option>)}</>;
}

function connectionStatusLabel(account:Account,t:Translate) {
  if (account.demo) return 'Demo';
  if (account.monitoring) return t('Öffentliches Monitoring','Public monitoring');
  if (account.connectionStatus === 'connected') return t('Verbunden','Connected');
  if (account.connectionStatus === 'reauthorize') return t('Anmeldung erforderlich','Sign-in required');
  if (account.connectionStatus === 'error') return t('Abruffehler','Sync error');
  return t('Import','Import');
}

export function CustomerForm({customer,groups=[],t,operate,close}:{customer?:Customer;groups?:string[];t:Translate;operate:Operate;close:()=>void}) {
  const groupList = useId();
  const [logo,setLogo] = useState<string|null>(customer?.logo ?? null);
  const [busy,setBusy] = useState(false);
  return <form className="form-grid" onSubmit={async event => {
    const data = form(event); setBusy(true);
    const ok = await operate(() => api(customer ? '/customers/'+customer.id : '/customers',customer ? 'PUT' : 'POST',
      {name:field(data,'name'),group:field(data,'group'),email:field(data,'email'),color:field(data,'color'),logo}),t('Kunde gespeichert','Customer saved'));
    setBusy(false); if (ok) close();
  }}>
    <label className="wide">{t('Kundenname','Customer name')}<input name="name" required maxLength={120} autoFocus
      placeholder={t('z. B. Studio Nord','e.g. Studio North')} defaultValue={customer?.name}/></label>
    <label>{t('Berichtsgruppe (optional)','Report group (optional)')}<input name="group" maxLength={80} list={groupList}
      placeholder={t('z. B. Studio-Verbund','e.g. Studio group')} defaultValue={customer?.group}/>
      <datalist id={groupList}>{groups.map(group => <option value={group} key={group}/>)}</datalist></label>
    <label>{t('Akzentfarbe','Accent color')}<input name="color" type="color" defaultValue={customer?.color ?? '#7657e8'}/></label>
    <label className="wide">{t('E-Mail für Berichte (optional)','Report email (optional)')}<input name="email" type="email"
      defaultValue={customer?.email} maxLength={254} autoComplete="email"/></label>
    <label className="wide">{t('Logo (PNG oder JPEG)','Logo (PNG or JPEG)')}<input type="file" accept="image/png,image/jpeg" onChange={async event => {
      const file = event.target.files?.[0];
      if (file) await operate(async () => setLogo(await fileData(file,250000)));
    }}/></label>
    {logo && <div className="wide inline"><img className="customer-logo" src={logo} alt=""/><button className="text-btn" type="button" onClick={() => setLogo(null)}>{t('Entfernen','Remove')}</button></div>}
    <button className="button primary wide" disabled={busy}>{t('Kunde speichern','Save customer')}</button>
  </form>;
}

export function CustomersPage({state,t,operate,search,onDeleted}:{state:State;t:Translate;operate:Operate;search:string;
    onDeleted:(id:string,accountIds:string[])=>void}) {
  const [edit,setEdit] = useState<Customer>();
  const [add,setAdd] = useState<string>();
  const [remove,setRemove] = useState<Account>();
  const [deleteCustomer,setDeleteCustomer] = useState<Customer>();
  const [deleting,setDeleting] = useState(false);
  const customers = state.customers.filter(customer => [customer.name,customer.group,...state.accounts.filter(account => account.customerId === customer.id)
    .map(account => [account.handle,account.connectionLabel,account.platform].join(' '))].join(' ').toLowerCase().includes(search.toLowerCase()));
  return <>
    <div className="client-grid">
      {customers.map(customer => {
        const accounts = state.accounts.filter(account => account.customerId === customer.id);
        return <section className="panel client" key={customer.id}>
          <div className="panel-title"><div className="inline">{customer.logo ? <img className="customer-logo" src={customer.logo} alt=""/> :
            <span className="customer-logo initial" style={{background:customer.color+'23',color:customer.color}}>{customer.name.slice(0,2).toUpperCase()}</span>}
            <div><h2>{customer.name}</h2><p>{customer.group || t('Kundenprofil','Customer profile')}</p>
              {customer.email && <small>{customer.email}</small>}</div></div>
            <button type="button" className="icon-btn" title={t('Kunde bearbeiten','Edit customer')} onClick={() => setEdit(customer)}><Settings2 size={17}/></button></div>
          <div className="account-list">{accounts.map(account => <div className="account-line" key={account.id}><ProfileIcon platform={account.platform} photo={account.connectionImage}/>
            <div><b>{account.connectionLabel || account.handle}</b><small>{account.platform}</small></div>
            <span className={'badge '+(account.connectionStatus === 'connected'?'good':'')}>{connectionStatusLabel(account,t)}</span>
            <button className="icon-btn" type="button" title={t('Account entfernen','Remove account')} onClick={() => setRemove(account)}><X size={15}/></button></div>)}
            {!accounts.length && <p className="muted">{t('Noch keine Plattform-Accounts','No platform accounts yet')}</p>}</div>
          <div className="customer-actions">
            {!customer.demo && state.supported.some(provider => state.connectors[provider]) &&
              <a className="button secondary" href={'?connectCustomer='+encodeURIComponent(customer.id)+'#connections'}><Cable size={16}/>
                {t('Account verbinden','Connect account')}</a>}
            <button className="button secondary" onClick={() => setAdd(customer.id)}><Plus size={16}/>{t('Manuell hinzufügen','Add manually')}</button>
            <button className="text-btn delete-customer" onClick={() => setDeleteCustomer(customer)}><Trash2 size={15}/>{t('Kunde löschen','Delete customer')}</button>
          </div>
        </section>;
      })}
    </div>
    {!customers.length && <div className="panel empty"><Users size={30}/><h2>{t('Keine Kundenprofile','No customer profiles')}</h2><p>{t('Lege ein Kundenprofil an, um Plattform-Accounts zu bündeln.','Create a customer profile to organize platform accounts.')}</p></div>}
    {edit && <Dialog title={t('Kunde bearbeiten','Edit customer')} onClose={() => setEdit(undefined)}>
      <CustomerForm customer={edit} groups={[...new Set(state.customers.map(customer => customer.group).filter(Boolean))]}
        t={t} operate={operate} close={() => setEdit(undefined)}/>
      <button className="text-btn delete-customer edit-delete" onClick={() => {setDeleteCustomer(edit);setEdit(undefined);}}>
        <Trash2 size={15}/>{t('Kunde löschen','Delete customer')}</button>
    </Dialog>}
    {deleteCustomer && <Dialog title={t('Kunde dauerhaft löschen','Permanently delete customer')} onClose={() => {if (!deleting) setDeleteCustomer(undefined);}}>
      <p><strong>{deleteCustomer.name}</strong></p>
      <p className="muted">{t('Verknüpfte Accounts, Messwerte, Zugangsdaten, Monitoring-PDFs und kundenspezifische Zeitpläne werden dauerhaft gelöscht. Ausstehende automatische Sendungen werden gestoppt.',
        'Linked accounts, observations, credentials, monitoring PDFs and customer schedules are permanently deleted. Pending scheduled deliveries are stopped.')}</p>
      <div className="inline">
        <button className="button secondary" disabled={deleting} onClick={() => setDeleteCustomer(undefined)}>{t('Abbrechen','Cancel')}</button>
        <button className="button danger" disabled={deleting} onClick={async () => {
          const id = deleteCustomer.id;
          setDeleting(true);
          if (await operate(() => api('/customers/'+id,'DELETE'),t('Kunde gelöscht','Customer deleted'))) {
            onDeleted(id,state.accounts.filter(account => account.customerId === id).map(account => account.id));
            setDeleteCustomer(undefined);
          }
          setDeleting(false);
        }}><Trash2 size={15}/>{t('Dauerhaft löschen','Delete permanently')}</button>
      </div>
    </Dialog>}
    {remove && <Dialog title={t('Account entfernen','Remove account')} onClose={() => setRemove(undefined)}>
      <p>{remove.platform} · {remove.connectionLabel || remove.handle}</p><p className="muted">{remove.monitoring
        ? t('Momentaufnahmen, öffentliche Inhalte und zugehörige Monitoring-PDFs werden gelöscht.',
          'Snapshots, public content and associated monitoring PDFs will be deleted.')
        : t('Messwerte, Inhalte und Zugangsdaten dieses Accounts werden gelöscht. Archivierte Berichte bleiben erhalten.',
          'This deletes the account’s observations, content and credentials. Archived reports are retained.')}</p>
      <button className="button danger" onClick={async () => {
        if (await operate(() => api('/accounts/'+remove.id,'DELETE'),t('Account entfernt','Account removed'))) setRemove(undefined);
      }}>{t('Account dauerhaft entfernen','Permanently remove account')}</button></Dialog>}
    {add && <Dialog title={t('Plattform-Account hinzufügen','Add platform account')} onClose={() => setAdd(undefined)}>
      <form className="form-grid" onSubmit={async event => {
        const data = form(event);
        if (await operate(() => api('/accounts','POST',{customerId:add,platform:field(data,'platform'),handle:field(data,'handle')}),
          t('Account hinzugefügt','Account added'))) setAdd(undefined);
      }}>
        <label>{t('Plattform','Platform')}<select name="platform">{platforms.map(platform => <option key={platform}>{platform}</option>)}</select></label>
        <label>{t('Accountname','Account name')}<input name="handle" placeholder="@account" maxLength={120} required autoFocus/></label>
        <button className="button primary wide">{t('Account hinzufügen','Add account')}</button>
      </form></Dialog>}
  </>;
}

type ImportFile = { format:'csv'|'xlsx'; data:string; columns:string[] };
type ImportPreview = { count:number; errors:Array<{row:number;message:string}>;
  preview:Array<{day:string;metric:Metric;value:number|null}>; committed:boolean };

function ImportPanel({state,t,lang,operate,accountId,setAccount}: Pick<Props,'state'|'t'|'lang'|'operate'>
    & {accountId:string;setAccount:(id:string)=>void}) {
  const [file,setFile] = useState<ImportFile>();
  const [mode,setMode] = useState<ImportMapping['mode']>('wide');
  const [assigned,setAssigned] = useState<Record<string,number>>({});
  const [currency,setCurrency] = useState('');
  const [preview,setPreview] = useState<ImportPreview>();
  const [busy,setBusy] = useState(false);
  const keys = (Object.keys(metrics) as Metric[]).filter(key => key !== 'engagement');
  const fieldLabels = {day:t('Datum','Date'),metric:t('Kennzahl','Metric'),value:t('Wert','Value'),status:'Status',currency:t('Währung','Currency')};
  const shown = mode === 'long' ? observationFields : ['day',...keys] as const;
  const chosen = Object.fromEntries(shown.flatMap(key => assigned[key] === undefined ? [] : [[key,assigned[key]]]));
  const valid = chosen.day !== undefined && new Set(Object.values(chosen)).size === Object.keys(chosen).length
    && (mode === 'long' ? chosen.metric !== undefined && (chosen.value !== undefined || chosen.status !== undefined)
      : Object.keys(chosen).length > 1 && (chosen.revenue === undefined || /^[A-Z]{3}$/.test(currency)));

  function autoAssign(columns:string[], format:ImportMapping['mode']) {
    const eligible = format === 'long' ? observationFields : ['day',...keys] as const;
    const matches = eligible.flatMap(key => {
      const labels = key === 'day' ? ['day','date','datum','tag'] : [key,
        ...(Object.hasOwn(metrics,key) ? metrics[key as Metric].slice(0,2) : [])];
      const index = columns.findIndex(column => labels.some(label => column.toLowerCase() === label.toLowerCase()));
      return index < 0 ? [] : [[key,index] as const];
    });
    setAssigned(Object.fromEntries(matches));
  }

  async function load(input?:File) {
    setFile(undefined);
    setPreview(undefined);
    if (!input) return;
    setBusy(true);
    await operate(async () => {
      const format = input.name.toLowerCase().endsWith('.xlsx') ? 'xlsx' : 'csv';
      const data = (await fileData(input)).split(',')[1];
      const {columns} = await api<{columns:string[]}>('/import/columns','POST',{format,data});
      const next = columns.some(column => column.toLowerCase() === 'metric') ? 'long' : 'wide';
      setMode(next);
      autoAssign(columns,next);
      setFile({format,data,columns});
    });
    setBusy(false);
  }

  async function importFile(commit:boolean) {
    if (!accountId || !file || !valid) return;
    setBusy(true);
    await operate(async () => {
      const {day,...metrics} = chosen;
      const mapping:ImportMapping = mode === 'long' ? {mode:'long',columns:chosen}
        : {mode:'wide',day,columns:metrics,currency:currency || undefined};
      const result = await api<ImportPreview>('/import','POST',{accountId,format:file.format,data:file.data,mapping,commit});
      setPreview(result);
    });
    setBusy(false);
  }

  return <section className="panel section-panel">
    <div className="panel-title"><div><h2>{t('Datei importieren','Import a file')}</h2>
      <p>{t('CSV oder XLSX mit Spaltenzuordnung und Vorschau','CSV or XLSX with column mapping and preview')}</p></div><ArrowUpFromLine size={21}/></div>
    <div className="form-grid">
      <label className="wide">{t('Ziel-Account','Target account')}<select value={accountId} disabled={busy} onChange={event => {
        setAccount(event.target.value); setPreview(undefined);
      }}><option value="">{t('Account wählen','Select account')}</option><AccountOptions state={state}/></select></label>
      <label className="wide">{t('Datei','File')}<input type="file" accept=".csv,.xlsx" disabled={busy} onChange={event => void load(event.target.files?.[0])}/></label>
      {!file && <div className="hint wide">{t('Erste Zeile: Spaltennamen','First row: column names')}<br/><code>Datum;Aufrufe;Likes</code><br/><code>01.12.2026;1250;48</code></div>}
      {file && <>
        <label className="wide">{t('Tabellenaufbau','Table layout')}<select value={mode} disabled={busy} onChange={event => {
          const next = event.target.value as ImportMapping['mode'];
          setMode(next); autoAssign(file.columns,next); setPreview(undefined);
        }}><option value="wide">{t('Eine Spalte pro Kennzahl','One column per metric')}</option>
          <option value="long">{t('Eine Kennzahl pro Zeile','One metric per row')}</option></select></label>
        {shown.map(key => <label key={key}>{Object.hasOwn(fieldLabels,key) ? fieldLabels[key as keyof typeof fieldLabels] : metricLabel(key as Metric,lang)}
          <select value={assigned[key] ?? ''} disabled={busy} onChange={event => {
            const next = {...assigned};
            if (event.target.value === '') delete next[key];
            else next[key] = Number(event.target.value);
            setAssigned(next); setPreview(undefined);
          }}>
            <option value="">—</option>
            {file.columns.map((column,index) => <option value={index} key={index}>{index+1} · {column || t('Ohne Titel','Untitled')}</option>)}
          </select></label>)}
        {mode === 'wide' && chosen.revenue !== undefined && <label>{t('Währung','Currency')}<input maxLength={3} value={currency} placeholder="EUR"
          disabled={busy} onChange={event => {setCurrency(event.target.value.toUpperCase());setPreview(undefined);}}/></label>}
        {mode === 'long' && <p className="hint wide">{t('In der Kennzahlspalte stehen Schlüssel wie views, likes oder comments.',
          'Use keys such as views, likes, or comments in the metric column.')}</p>}
        {!valid && <p className="hint wide">{t('Ordne die benötigten Felder unterschiedlichen Spalten zu.','Assign the required fields to distinct columns.')}</p>}
        <button className="button secondary wide" disabled={busy || !accountId || !valid} onClick={() => void importFile(false)}>{t('Datei prüfen','Validate file')}</button>
      </>}
    </div>
    {preview && <div className="stack" aria-live="polite">
      <b>{preview.count} {preview.committed ? t('Messwerte importiert','observations imported') : t('gültige Messwerte','valid observations')}</b>
      {preview.errors.map((error,index) => <small className="error-text" key={index}>{t('Zeile','Row')} {error.row} · {error.message}</small>)}
      {!preview.committed && preview.preview.map((item,index) => <small key={index}>{item.day} · {metricLabel(item.metric,lang)} · {format(item.value,lang)}</small>)}
      {!preview.committed && preview.count > 0 && !preview.errors.length && <button className="button primary" disabled={busy} onClick={() => void importFile(true)}>
        {t('Daten übernehmen','Import rows')}</button>}
    </div>}
  </section>;
}

export function DataPage({state,t,lang,operate}:Props) {
  const [selected,setSelected] = useState('');
  const [metric,setMetric] = useState<Metric>('views');
  const current = state.accounts.some(account => account.id === selected && !account.demo) ? selected
    : state.accounts.find(account => !account.demo)?.id ?? '';
  return <div className="workspace-grid">
    <ImportPanel state={state} t={t} lang={lang} operate={operate} accountId={current} setAccount={setSelected}/>
    <section className="panel section-panel"><div className="panel-title"><div><h2>{t('Kennzahl erfassen','Record a metric')}</h2><p>{t('Messwert ergänzen oder Datenlücke markieren','Add a value or mark a gap')}</p></div><Plus size={21}/></div>
      <form className="form-grid" onSubmit={async event => {
        const data = form(event);
        await operate(() => api('/observations','POST',{accountId:field(data,'account'),day:field(data,'day'),
          metric,status:field(data,'status'),value:optionalNumber(data,'value'),currency:field(data,'currency').toUpperCase()}),
        t('Messwert gespeichert','Observation saved'));
      }}>
        <label className="wide">{t('Account','Account')}<select name="account" required><option value="">{t('Account wählen','Select account')}</option><AccountOptions state={state}/></select></label>
        <label>{t('Kennzahl','Metric')}<select value={metric} onChange={event => setMetric(event.target.value as Metric)}>
          {(Object.keys(metrics) as Metric[]).filter(key => key !== 'engagement').map(key => <option key={key} value={key}>{metricLabel(key,lang)}</option>)}</select></label>
        <label>{t('Datum','Date')}<input type="date" name="day" defaultValue={dayOffset(today(),-1)} required/></label>
        <label>{t('Wert','Value')}<input type="number" step="any" min="0" name="value"/></label>
        <label>Status<select name="status">{statuses.map((status,index) => <option key={status} value={status}>{[
          t('Erfasst','Observed'),t('Fehlend','Missing'),t('Ausstehend','Pending'),t('Eingeschränkt','Restricted'),t('Nicht verfügbar','Unavailable'),
          t('Ohne Tageswert','No daily value')][index]}</option>)}</select></label>
        {metric === 'revenue' && <label>{t('Währung','Currency')}<input name="currency" defaultValue="EUR" pattern="[A-Za-z]{3}" required/></label>}
        <button className="button primary wide">{t('Speichern','Save')}</button>
      </form>
    </section>
    <section className="panel section-panel full"><div className="panel-title"><div><h2>{t('Daten exportieren','Export data')}</h2>
      <p>{t('Beobachtungen inklusive Quelle, Status und Währung','Observations including source, status, and currency')}</p></div>
      <div className="inline">{['csv','xlsx'].map(type => <a key={type} className="button secondary" href={'/api/export?format='+type+(current?'&accountId='+current:'')}><ArrowDownToLine size={16}/>{type.toUpperCase()}</a>)}</div></div></section>
  </div>;
}

export function ContentPage({state,t,lang,operate,query,search,version,analysis}:Props & {analysis?:Analysis}) {
  const [sort,setSort] = useState('views');
  const [page,setPage] = useState(1);
  const [add,setAdd] = useState(false);
  const [detail,setDetail] = useState<(Content & {platform:Platform;customer:string;monitoring?:number;capturedAt?:number|null})>();
  const url = new URLSearchParams(Object.entries({start:query.start,end:query.end,customerId:query.customerId,accountId:query.accountId,
    customerGroup:query.customerGroup,platform:query.platform,search,sort,page:String(page)}).filter((entry): entry is [string,string] => !!entry[1]));
  const {data,error} = useResource<{items:Array<Content & {platform:Platform;customer:string;monitoring?:number;capturedAt?:number|null}>;count:number}>('/contents?'+url,version);
  return <section className="panel section-panel">
    {analysis && (analysis.accounts.length > 0 || !analysis.publicMonitoring.length) && <div className="banner"><div><b>{t('Aufrufe im Zeitraum für die gewählten Accounts','Views in the period for the selected accounts')}</b>
      <small>{query.start} – {query.end} · {amount(analysis.summary.views,'views',lang)}</small></div>
      <Coverage stat={analysis.summary.views} t={t}/></div>}
    <div className="panel-title"><div><h2>{t('Inhaltsranking nach Lebenszeitstand','Content ranking by lifetime totals')}</h2>
      <p>{t('Der Zeitraum filtert nach Veröffentlichung (UTC). Die Zahlen sind kumulierte Stände zum angegebenen Abrufdatum.',
        'The date filters publication (UTC). The numbers are cumulative totals as of the collection date shown.')}</p></div>
      <div className="inline"><select value={sort} aria-label={t('Sortierung','Sort by')} onChange={event => {setSort(event.target.value);setPage(1);}}>
        {(['views','likes','comments','shares'] as const).map(key => <option value={key} key={key}>{metricLabel(key,lang)}</option>)}
        <option value="published">{t('Veröffentlichung','Published')}</option></select>
        <button className="button primary" onClick={() => setAdd(true)}><Plus size={16}/>{t('Inhalt','Content')}</button></div></div>
    {error && <p className="error-text">{error}</p>}
    <div className="table-scroll"><table><thead><tr><th>{t('Inhalt','Content')}</th><th>{t('Plattform','Platform')}</th><th>{t('Datum','Date')}</th>
      {(['views','likes','comments','shares'] as const).map(key => <th key={key}>{metricLabel(key,lang)} {t('gesamt','total')}</th>)}</tr></thead><tbody>
      {(data?.items ?? []).map(item => <tr key={item.id}><td><button className="text-btn content-title" onClick={() => setDetail(item)}>{item.title}<ChevronRight size={14}/></button><small>{item.kind} · {item.customer}</small></td>
        <td><div className="inline"><PlatformIcon platform={item.platform}/><div>{item.platform}
          {!!item.monitoring && <small>{t('Öffentliches Monitoring','Public monitoring')}</small>}</div></div></td><td>{item.published.slice(0,10)}
          {!!item.capturedAt && <small>{t('Stand','Collected')} · {new Date(item.capturedAt).toISOString().slice(0,10)}</small>}</td>
        {(['views','likes','comments','shares'] as const).map(key => <td key={key}>{format(item[key],lang)}</td>)}</tr>)}
      {!data?.items.length && <tr><td className="table-empty" colSpan={7}>{t('Keine Inhalte im ausgewählten Zeitraum','No content in the selected range')}</td></tr>}
    </tbody></table></div>
    {(page > 1 || (data?.count ?? 0) > 30) && <div className="inline pagination">
      <button className="button secondary" disabled={page === 1} onClick={() => setPage(page-1)}>{t('Zurück','Previous')}</button>
      <span>{page} / {Math.max(1,Math.ceil((data?.count ?? 0)/30))}</span><button className="button secondary" disabled={(data?.count ?? 0) <= page*30} onClick={() => setPage(page+1)}>{t('Weiter','Next')}</button></div>}
    {detail && <Dialog title={detail.title} onClose={() => setDetail(undefined)}><p>{detail.platform} · {detail.kind} · {detail.published.slice(0,10)}</p>
      <p><b>{t('Zuletzt erfasster Lebenszeitstand','Last recorded lifetime totals')}</b></p>
      <dl className="detail-grid">{(['views','likes','comments','shares'] as const).map(key => <div key={key}><dt>{metricLabel(key,lang)}</dt><dd>{format(detail[key],lang)}</dd></div>)}</dl>
      {!detail.monitoring && <ContentSamples contentId={detail.id} t={t} lang={lang} version={version}/>}
      {!!detail.monitoring && <p className="muted">{t('Die öffentliche API liefert den kumulierten Videostand beim Abruf. Historische Tageszahlen pro Video sind dafür nicht verfügbar.',
        'The public API returns cumulative video totals at collection time. Historical daily counts per video are unavailable in this mode.')}</p>}
      {detail.platform === 'YouTube' && <YouTubeVideoDetails id={detail.id} t={t} version={version}/>}
      {isSafeUrl(detail.url) && <a className="button secondary" href={detail.url} target="_blank" rel="noreferrer"><ExternalLink size={16}/>{t('Auf Plattform ansehen','Open on platform')}</a>}</Dialog>}
    {add && <Dialog title={t('Inhalt erfassen','Record content')} onClose={() => setAdd(false)}><form className="form-grid" onSubmit={async event => {
      const data = form(event);
      if (await operate(() => api('/contents','POST',{accountId:field(data,'account'),title:field(data,'title'),kind:field(data,'kind'),
        published:field(data,'published'),url:field(data,'url'),views:optionalNumber(data,'views'),likes:optionalNumber(data,'likes'),
        comments:optionalNumber(data,'comments'),shares:optionalNumber(data,'shares')}),t('Inhalt gespeichert','Content saved'))) setAdd(false);
    }}>
      <label className="wide">Account<select name="account" required><option value="">{t('Account wählen','Select account')}</option><AccountOptions state={state}/></select></label>
      <label className="wide">{t('Titel','Title')}<input name="title" required maxLength={120}/></label>
      <label>{t('Typ','Type')}<select name="kind">{['Post','Video','Reel','Short','Story'].map(key => <option key={key}>{key}</option>)}</select></label>
      <label>{t('Veröffentlicht','Published')}<input name="published" type="date" defaultValue={today()} required/></label>
      <label className="wide">{t('Link (optional)','Link (optional)')}<input name="url" type="url"/></label>
      {(['views','likes','comments','shares'] as const).map(key => <label key={key}>{metricLabel(key,lang)}<input name={key} type="number" min="0"/></label>)}
      <button className="button primary wide">{t('Speichern','Save')}</button>
    </form></Dialog>}
  </section>;
}

function YouTubeVideoDetails({id,t,version}:{id:string;t:Translate;version:number}) {
  const {data} = useResource<{details:Record<string,unknown>|null}>('/contents/'+id+'/youtube',version);
  if (!data?.details || !Object.keys(data.details).length) return null;
  return <details className="audit"><summary>{t('Weitere YouTube-Metadaten','Additional YouTube metadata')}</summary>
    <pre className="metadata-value">{JSON.stringify(data.details,null,2)}</pre></details>;
}

function ContentSamples({contentId,t,lang,version}:{contentId:string;t:Translate;lang:Language;version:number}) {
  const {data} = useResource<Array<Pick<Content,'views'|'likes'|'shares'|'comments'> & {day:string}>>('/contents/'+contentId+'/samples',version);
  if (!data?.length) return <p className="muted">{t('Keine historischen Messpunkte vorhanden','No historical snapshots available')}</p>;
  const fields = ['views','likes','comments','shares'] as const;
  return <div className="table-scroll history"><table><thead><tr><th>{t('Messdatum · Lebenszeitstand','Observed on · lifetime totals')}</th>
    {fields.map(key => <th key={key}>{metricLabel(key,lang)}</th>)}</tr></thead><tbody>
      {data.map(sample => <tr key={sample.day}><td>{sample.day}</td>{fields.map(key => <td key={key}>{format(sample[key],lang)}</td>)}</tr>)}
  </tbody></table></div>;
}

function ProfileIcon({platform,photo}:{platform:Platform;photo?:string | null}) {
  const [unavailable,setUnavailable] = useState<string>();
  return photo && photo !== unavailable
    ? <img className="customer-logo" src={photo} alt="" referrerPolicy="no-referrer" onError={() => setUnavailable(photo)}/>
    : <PlatformIcon platform={platform}/>;
}

function ChooseAuthorizedAccount({id,state,t,operate,close}:{id:string;state:State;t:Translate;operate:Operate;close:()=>void}) {
  const path = '/connections/pending/'+encodeURIComponent(id);
  const {data,error,loading} = useResource<{provider:Platform;customerId:string;
    assets:Array<{id:string;label:string;photo?:string;handle?:string}>}>(path,0);
  const [busy,setBusy] = useState(false);
  const customer = state.customers.find(item => item.id === data?.customerId);
  return <Dialog title={t('Autorisierten Account wählen','Choose an authorized account')} onClose={() => {if (!busy) close();}}>
    {customer && <p>{customer.name} · {data?.provider}</p>}
    {loading && <p>{t('Lädt …','Loading…')}</p>}
    {error && <p role="alert">{error}</p>}
    {data && <div className="stack">{data.assets.map(asset => <button key={asset.id} className="button secondary" disabled={busy}
      onClick={async () => {
        setBusy(true);
        if (await operate(() => api(path,'POST',{assetId:asset.id}),t('Account verbunden','Account connected'))) close();
        setBusy(false);
      }}><ProfileIcon platform={data.provider} photo={asset.photo}/>{asset.label}{asset.handle && <small>{asset.handle}</small>}</button>)}</div>}
  </Dialog>;
}

function PublicYouTubeDialog({customers,t,operate,close,onAdded}:{customers:Customer[];t:Translate;operate:Operate;close:()=>void;
    onAdded:(id:string,channel:PublicChannel)=>void}) {
  const [busy,setBusy] = useState(false);
  const [results,setResults] = useState<PublicChannel[]>();
  const [customerId,setCustomerId] = useState(customers.length === 1 ? customers[0].id : '');
  return <Dialog title={t('Öffentlichen YouTube-Kanal hinzufügen','Add a public YouTube channel')} onClose={() => {if (!busy) close();}}>
    <form className="form-grid" onSubmit={async event => {
      const input = form(event);
      setBusy(true);
      setResults(undefined);
      await operate(async () => setResults((await api<{channels:PublicChannel[]}>('/monitoring/youtube/search','POST',{query:field(input,'query')})).channels));
      setBusy(false);
    }}>
      <label className="wide">{t('Kundenprofil','Customer profile')}<select required value={customerId} onChange={event => setCustomerId(event.target.value)}>
        <option value="">—</option>{customers.map(customer => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></label>
      <label className="wide">{t('Kanalname, @Handle, Kanal-ID oder YouTube-URL','Channel name, @handle, channel ID or YouTube URL')}
        <input name="query" maxLength={500} required autoFocus/></label>
      <button className="button secondary wide" disabled={busy}>{t('Kanal suchen','Find channel')}</button>
    </form>
    {results?.length === 0 && <p role="status">{t('Kein öffentlicher Kanal gefunden.','No public channel found.')}</p>}
    {results && <div className="stack">{results.map(channel => <button key={channel.id} type="button" className="button secondary"
      disabled={busy || !customerId} onClick={async () => {
        setBusy(true);
        let id:string|undefined;
        const saved = await operate(async () => {
          ({id} = await api<{id:string}>('/monitoring/youtube','POST',{customerId,channelId:channel.id,deferUploads:true}));
        },t('Öffentlicher Kanal hinzugefügt','Public channel added'));
        if (saved && id) {close();onAdded(id,channel);}
        else setBusy(false);
      }}><ProfileIcon platform="YouTube" photo={channel.photo}/><span>{channel.label}<small>{channel.id}</small></span><Plus size={16}/></button>)}</div>}
  </Dialog>;
}

export function ConnectionsPage({state,t,operate,query,version}:Props) {
  const customers = state.customers.filter(customer => !customer.demo);
  const [quickCustomer,setQuickCustomer] = useState(() => new URLSearchParams(location.search).get('connectCustomer') ?? '');
  const [openConnect,setOpenConnect] = useState(!!quickCustomer);
  const [openPublic,setOpenPublic] = useState(false);
  const [pending,setPending] = useState(() => new URLSearchParams(location.search).get('chooseAccount'));
  const [disconnect,setDisconnect] = useState<Account>();
  const [logs,setLogs] = useState<string>();
  const [syncAccount,setSyncAccount] = useState<Pick<Account,'id'|'platform'|'handle'|'monitoring'|'connectionLabel'>>();
  const [syncing,setSyncing] = useState(false);
  const [syncNotice,setSyncNotice] = useState('');
  const [syncProgress,setSyncProgress] = useState<HistoryProgress>();
  const [authorizing,setAuthorizing] = useState(false);
  const results = useResource<Array<{time:string;status:string;message:string}>>(logs ? '/accounts/'+logs+'/logs' : '/notices',version);
  const local = ['127.0.0.1','localhost','[::1]'].includes(location.hostname);
  const configured = state.supported.filter(provider => state.connectors[provider]);
  useEffect(() => {
    setSyncProgress(undefined);
    if (!syncAccount) return;
    let current = true;
    const poll = () => {
      void api<{progress:HistoryProgress|null}>('/accounts/'+syncAccount.id+'/sync-progress').then(({progress}) => {
        if (current) setSyncProgress(progress ?? undefined);
      }).catch(() => undefined);
    };
    poll();
    const interval = syncing ? setInterval(poll,400) : undefined;
    return () => {current = false;clearInterval(interval);};
  },[syncAccount,syncing]);
  const runPublicSync = async (account:NonNullable<typeof syncAccount>) => {
    setSyncAccount(account);
    setSyncNotice('');
    setSyncing(true);
    const ok = await operate(() => api('/accounts/'+account.id+'/sync','POST',{}),t('Momentaufnahme gespeichert','Snapshot saved'));
    if (ok) setSyncNotice(t('Kanalstand und Uploads wurden aktualisiert.','Channel snapshot and uploads were updated.'));
    setSyncing(false);
  };
  const begin = async (path:string,body:object) => {
    if (authorizing) return;
    setAuthorizing(true);
    if (!await operate(async () => {
      const response = await api<{url:string}>(path,'POST',body);
      location.assign(response.url);
    })) setAuthorizing(false);
  };
  const close = (param:string) => {
    const url = new URL(location.href);
    url.searchParams.delete(param);
    history.replaceState(null,'',url);
  };
  return <>
    {!local && <p className="hint">{t('Öffne die App lokal auf deinem PC, um einen Account zu verbinden.',
      'Open the app locally on your PC to connect an account.')}</p>}
    <section className="panel section-panel">
      <div className="panel-title"><div><h2>{t('Account-Verbindungen','Account connections')}</h2><p>{t('Verbinde Accounts mit deinen Kundenprofilen und prüfe den letzten Abruf.',
        'Connect accounts to your customer profiles and check the last sync.')}</p></div>
        <div className="inline">
          <button className="button secondary" disabled={!local || !state.youtubeMonitoring || !customers.length} onClick={() => setOpenPublic(true)}>
            <Plus size={16}/>{t('Öffentlichen Kanal hinzufügen','Add public channel')}</button>
          <button className="button primary" disabled={!local || !configured.length || !customers.length} onClick={() => setOpenConnect(true)}>
            <Cable size={17}/>{t('Account verbinden','Connect account')}</button>
        </div></div>
      {!state.youtubeMonitoring && <p className="hint">{t('Für öffentliches YouTube-Monitoring hinterlege einen YouTube-API-Schlüssel.',
        'Save a YouTube API key for public YouTube monitoring.')} <a href="#settings">{t('Plattform-Integrationen','Platform integrations')}</a></p>}
      <div className="table-scroll"><table><thead><tr><th>Account</th><th>Status</th><th>{t('Letzter Abruf (UTC)','Last sync (UTC)')}</th><th>{t('Nächster Abruf (UTC)','Next sync (UTC)')}</th><th>{t('Aktionen','Actions')}</th></tr></thead><tbody>
        {state.accounts.filter(account => !account.demo).map(account => <tr key={account.id}><td><div className="inline"><ProfileIcon platform={account.platform} photo={account.connectionImage}/>
          <div><b>{account.connectionLabel || account.handle}</b><small>{account.customer} · {account.platform}</small>
            {account.connectionLabel && account.handle !== account.connectionLabel && <small>{account.handle}</small>}
            {account.createdAt && <small>{t('Erstellt (UTC)','Created (UTC)')} · {account.createdAt.slice(0,10)}</small>}</div></div></td><td>
          <span className={'badge '+(account.connectionStatus === 'connected'?'good':'')}>{connectionStatusLabel(account,t)}</span>
          {account.connectionError && <small className="error-text">{account.connectionError}</small>}
          {account.quota && <small title={account.quota}>{t('API-Auslastung verfügbar','API usage available')}</small>}</td>
          <td>{account.lastSync?.slice(0,16).replace('T',' ') ?? '—'}</td><td>{account.nextSync?.slice(0,16).replace('T',' ') ?? '—'}</td><td><div className="inline">
            {configured.includes(account.platform) && (account.monitoring || !account.connectionStatus || account.connectionStatus === 'reauthorize') &&
              <button className="button secondary small-btn" disabled={!local || authorizing} onClick={() => void begin('/accounts/'+account.id+'/connect',{})}>
                {account.connectionStatus === 'reauthorize' ? t('Erneut anmelden','Sign in again') : t('Account verbinden','Connect account')}</button>}
            {!!account.monitoring && <button className="button secondary small-btn" disabled={!state.youtubeMonitoring || syncing}
              onClick={() => void runPublicSync(account)}><RefreshCw size={15}/>{t('Jetzt abrufen','Sync now')}</button>}
            {!account.monitoring && account.connectionStatus && <>{account.connectionStatus !== 'reauthorize' && <button className="button secondary small-btn"
              onClick={() => {setSyncNotice('');setSyncAccount(account);}}><RefreshCw size={15}/>{t('Jetzt abrufen','Sync now')}</button>}
            <button className="icon-btn" title={t('Verbindung trennen','Disconnect')} onClick={() => setDisconnect(account)}><X size={16}/></button></>}
            {(!!account.monitoring || account.connectionStatus) && <button className="text-btn" onClick={() => setLogs(account.id)}>{t('Protokoll','Log')}</button>}
            </div></td></tr>)}
        {!state.accounts.some(account => !account.demo) && <tr><td colSpan={5} className="table-empty">{t('Verbinde einen Account mit einem Kundenprofil.',
          'Connect an account to a customer profile.')}</td></tr>}
      </tbody></table></div>
    </section>
    {openPublic && <PublicYouTubeDialog customers={customers} t={t} operate={operate} close={() => setOpenPublic(false)}
      onAdded={(id,channel) => void runPublicSync({id,platform:'YouTube',handle:channel.id,connectionLabel:channel.label,monitoring:1})}/>}
    {syncAccount && <Dialog title={t('Daten abrufen','Sync data')} onClose={() => {if (!syncing) setSyncAccount(undefined);}}>
      <p>{syncAccount.connectionLabel || syncAccount.handle} · {syncAccount.platform}</p>
      <HistoryState state={syncProgress} t={t}/>
      {syncNotice ? <p role="status">{syncNotice}</p> : syncAccount.monitoring ? <button className="button primary"
        disabled={syncing}
        onClick={() => void runPublicSync(syncAccount)}><RefreshCw size={15}/>{syncing ? t('Ruft ab …','Syncing…')
          : syncProgress?.uploads?.paused ? t('Abruf fortsetzen','Resume sync') : t('Abruf starten','Start sync')}</button>
        : <form className="form-grid" onSubmit={async event => {
        const values = form(event);
        setSyncing(true);
        const ok = await operate(async () => {
          const result = await api<{history?:'limited'|'snapshots'}>('/accounts/'+syncAccount.id+'/sync','POST',
            {start:field(values,'start'),end:field(values,'end'),refreshExisting:values.has('refreshExisting')});
          if (result.history === 'limited') setSyncNotice(t('Abruf abgeschlossen. Für Teile des Zeitraums bietet die Plattform keine Historie an.',
            'Sync completed. Parts of this range are outside the provider’s available history.'));
          else if (result.history === 'snapshots') setSyncNotice(t('Abruf abgeschlossen. Dieser Anbieter liefert hier aktuelle Momentaufnahmen.',
            'Sync completed. This integration provides current snapshots.'));
          else setSyncAccount(undefined);
        },t('Abruf abgeschlossen','Sync completed'));
        if (ok) setLogs(undefined);
        setSyncing(false);
      }}>
        <PeriodFields initial={query} t={t} loadAvailable={() => entirePeriod({accountId:syncAccount.id},t)}/>
        {['YouTube','Instagram'].includes(syncAccount.platform) && <label className="wide choice"><input name="refreshExisting" type="checkbox"/>
          {t('Bereits erfasste Historie erneut abrufen','Refresh previously recorded history')}</label>}
        <button className="button primary wide" disabled={syncing}><RefreshCw size={15}/>{syncing ? t('Ruft ab …','Syncing…') : t('Abruf starten','Start sync')}</button>
      </form>}
    </Dialog>}
    {openConnect && <Dialog title={t('Account verbinden','Connect account')} onClose={() => {setOpenConnect(false);close('connectCustomer');}}>
      <form className="form-grid" onSubmit={event => {
        const data = form(event);
        void begin('/connections/start',{provider:field(data,'provider'),customerId:field(data,'customerId')});
      }}>
        <label>{t('Kundenprofil','Customer profile')}<select name="customerId" required value={quickCustomer || (customers.length === 1 ? customers[0].id : '')}
          onChange={event => setQuickCustomer(event.target.value)}><option value="">—</option>{customers.map(customer =>
            <option value={customer.id} key={customer.id}>{customer.name}</option>)}</select></label>
        <label>{t('Plattform','Platform')}<select name="provider" required>{configured.map(provider =>
          <option value={provider} key={provider}>{provider}</option>)}</select></label>
        <button className="button primary wide" disabled={!local || !configured.length || !customers.length || authorizing}><ExternalLink size={16}/>
          {t('Zum Anbieter und anmelden','Continue to provider')}</button>
      </form>
    </Dialog>}
    {pending && <ChooseAuthorizedAccount id={pending} state={state} t={t} operate={operate} close={() => {setPending(null);close('chooseAccount');}}/>}
    {disconnect && <Dialog title={t('Verbindung trennen','Disconnect account')} onClose={() => setDisconnect(undefined)}>
      <p>{disconnect.connectionLabel || disconnect.handle}</p>
      <p>{t('Die App entfernt die lokale Anmeldung und behält bisherige Messwerte. Das Profil kannst du unter Kunden & Accounts vollständig löschen.',
        'The app removes the local sign-in and keeps existing measurements. Delete the profile under Customers & accounts to remove it completely.')}</p>
      <button className="button danger" onClick={async () => {
        if (await operate(() => api('/accounts/'+disconnect.id+'/disconnect','POST',{}),t('Verbindung getrennt','Disconnected'))) setDisconnect(undefined);
      }}>{t('Jetzt trennen','Disconnect now')}</button>
    </Dialog>}
    {logs && <Dialog title={t('Abrufprotokoll','Sync log')} onClose={() => setLogs(undefined)}><div className="stack">
      {results.loading ? t('Lädt …','Loading…') : !results.data?.length ? t('Keine Einträge','No entries')
        : results.data.map((log,index) => <div className="inline" key={index}><CircleCheck size={15}/><span>{log.time.slice(0,16)} · {log.status}<small>{log.message}</small></span></div>)}</div></Dialog>}
  </>;
}
