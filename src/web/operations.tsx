import { useEffect, useState } from 'react';
import { Archive, ArrowDownToLine, Bell, Cable, Eye, FileText, Mail, Plus, Save, Settings2, ShieldCheck, Trash2 } from 'lucide-react';
import { metricLabel, metrics, platforms, catchupModes, reportTitle, type Customer, type HistoryProgress, type Language, type Metric, type Platform, type Query, type Report, type ReportTemplate } from '../shared/model.ts';
import { type Rule } from '../server/automation.ts';
import type { Operate, State } from './accounts.tsx';
import { api, Dialog, field, form, PlatformIcon, useResource, type Translate } from './ui.tsx';
import { ComparisonFields, PeriodFields, comparisonFields, comparisonScope, entirePeriod } from './periods.tsx';
import { fetchHistory, HistoryState } from './history.tsx';

interface Common { state:State; lang:Language;t:Translate;operate:Operate;version:number;query:Query }
type MetricMode = 'numbers' | 'area' | 'bar';
const reportDefaults:Partial<Record<Metric,MetricMode>> = {
  views:'area', clicks:'numbers', likes:'numbers', subscribersGained:'numbers', impressions:'numbers',
};
const metricKeys = Object.keys(metrics) as Metric[];
const scopeValue = (query:Query) => query.customerGroup ? 'group:'+query.customerGroup : query.customerId ?? '';

export function ReportsPage({state,lang,t,operate,version,query}:Common) {
  const {data:archive} = useResource<Report[]>('/reports',version);
  const {data:templates} = useResource<ReportTemplate[]>('/templates',version);
  const [chosen,setChosen] = useState<ReportTemplate>();
  const [display,setDisplay] = useState(reportDefaults);
  const [overview,setOverview] = useState(true);
  const [selection,setSelection] = useState(scopeValue(query));
  const [preferredLanguage,setPreferredLanguage] = useState<Language>();
  const [customTitle,setCustomTitle] = useState<string>();
  const [preview,setPreview] = useState<string>();
  const [sending,setSending] = useState<Report>();
  const [busy,setBusy] = useState(false);
  const [history,setHistory] = useState<HistoryProgress>();
  useEffect(() => () => { if (preview?.startsWith('blob:')) URL.revokeObjectURL(preview); },[preview]);

  const initial = chosen ?? query;
  const language = preferredLanguage ?? lang;
  const group = selection.startsWith('group:') ? selection.slice(6) : undefined;
  const reportScope = (data:FormData) => ({customerId:group ? undefined : selection || undefined,customerGroup:group,
    platform:(field(data,'platform') || undefined) as Platform | undefined,accountId:field(data,'account') || undefined});
  const groups = [...new Set(state.customers.map(customer => customer.group).filter(Boolean))].sort();
  const selected = metricKeys.filter(metric => display[metric] !== undefined);
  const compareExpanded = !!(initial.comparePlatform || initial.compareAccountId || initial.compareCustomerId);
  const contacts = (report:Report) => state.customers.filter(customer => customer.email && report.customerIds?.includes(customer.id));
  const missingScope = (template:ReportTemplate) => !!template.customerGroup && !groups.includes(template.customerGroup)
    || [template.customerId,template.compareCustomerId].some(id => id && !state.customers.some(customer => customer.id === id))
    || [template.accountId,template.compareAccountId].some(id => id && !state.accounts.some(account => account.id === id));

  function loadTemplate(template?:ReportTemplate) {
    setChosen(template);
    setSelection(scopeValue(template ?? query));
    setPreferredLanguage(template?.language);
    const title = template?.title;
    setCustomTitle(title && !['Social-Media-Bericht','Social media report','Social Media Report'].includes(title) ? title : undefined);
    setOverview(template ? template.overviewChart ?? template.chart === 'donut' : true);
    if (!template) setDisplay(reportDefaults);
    else setDisplay(Object.fromEntries(template.metrics.map((metric,index) => [metric,
      template.metricCharts?.[metric] ?? (template.metricCharts || index !== 0 || template.chart === 'donut' ? 'numbers' : template.chart)])));
  }

  return <div className="workspace-grid">
    <section className="panel section-panel full"><div className="panel-title"><div><h2>{t('Bericht erstellen','Create a report')}</h2>
      <p>{t('Kennzahlen, Zeitraum und Layout für deinen PDF-Bericht','Choose metrics, a date range, and your PDF layout')}</p></div><FileText size={22}/></div>
      {(templates?.length ?? 0) > 0 && <label className="template-picker">{t('Vorlage laden','Load template')}<select value={chosen?.id ?? ''} onChange={event => {
        loadTemplate(templates?.find(template => template.id === event.target.value));
      }}><option value="">{t('Neue Konfiguration','New configuration')}</option>{templates?.map(template => {
        const missing = missingScope(template);
        return <option value={template.id} key={template.id} disabled={missing}>{template.title}{missing
          ? ' · '+t('Profil nicht verfügbar','Profile unavailable') : ''}</option>;
      })}</select></label>}
      <form className="form-grid report-form" key={chosen?.id ?? JSON.stringify(query)} onSubmit={async event => {
        const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
        const data = form(event);
        const options = {title:customTitle?.trim() || undefined,start:field(data,'start'),end:field(data,'end'),
          ...reportScope(data),...comparisonFields(data),
          compareCustomerId:field(data,'compareCustomerId') || undefined,comparePlatform:(field(data,'comparePlatform') || undefined) as Platform | undefined,
          compareAccountId:field(data,'compareAccountId') || undefined,metrics:selected,overviewChart:overview,
          metricCharts:Object.fromEntries(selected.flatMap(metric => display[metric] === 'numbers' ? [] : [[metric,display[metric]]])),
          color:field(data,'color'),language,layout:field(data,'layout')};
        setBusy(true);
        setHistory(undefined);
        const prepare = async () => {
          await fetchHistory(options,selected,setHistory).catch(() => undefined);
        };
        if (action === 'preview') await operate(async () => {
          await prepare();
          const result = await fetch('/api/reports/preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(options)});
          if (!result.ok) throw new Error((await result.json()).error ?? 'Preview failed');
          setPreview(URL.createObjectURL(await result.blob()));
        });
        else if (action === 'send') await operate(async () => {
          await prepare();
          const {id} = await api<{id:string}>('/reports','POST',options);
          const reports = await api<Report[]>('/reports');
          const report = reports.find(item => item.id === id);
          if (report?.publicExpiresAt) setPreview('/api/reports/'+id+'/pdf');
          else if (report) setSending(report);
        },t('Bericht archiviert','Report archived'));
        else await operate(async () => {
          if (action !== 'template') await prepare();
          return api(action === 'template' ? '/templates' : action === 'separate' ? '/reports/separate' : '/reports','POST',options);
        },
          action === 'template' ? t('Vorlage gespeichert','Template saved') : action === 'separate' ? t('Einzelberichte archiviert','Individual reports archived') : t('Bericht archiviert','Report archived'));
        setBusy(false);
      }}>
        <HistoryState state={history} t={t}/>
        <label>{t('Titel','Title')}<input name="title" value={customTitle ?? reportTitle(language)} onChange={event => {
          setCustomTitle(event.target.value);
        }} placeholder={reportTitle(language)} maxLength={120}/></label>
        <label>{t('Kunde oder Kundengruppe','Customer or group')}<select name="customer" value={selection} onChange={event => setSelection(event.target.value)}>
          <option value="">{t('Alle Kunden','All customers')}</option>
          <optgroup label={t('Einzelkunden','Individual customers')}>{state.customers.map(customer => <option value={customer.id} key={customer.id}>{customer.name}</option>)}</optgroup>
          {groups.length > 0 && <optgroup label={t('Kundengruppen','Customer groups')}>{groups.map(name => <option key={name} value={'group:'+name}>{name}</option>)}</optgroup>}
        </select></label>
        <label>{t('Plattform','Platform')}<select name="platform" defaultValue={initial.platform ?? ''}><option value="">{t('Alle Plattformen','All platforms')}</option>
          {platforms.map(platform => <option key={platform}>{platform}</option>)}</select></label>
        <label>Account<select key={selection} name="account" disabled={!!group} defaultValue={selection === scopeValue(initial) ? initial.accountId ?? '' : ''}>
          <option value="">{t('Alle Accounts','All accounts')}</option>
          {state.accounts.filter(account => !selection || account.customerId === selection).map(account => <option value={account.id} key={account.id}>
            {account.platform} · {account.monitoring ? account.connectionLabel || account.handle : account.handle}{!!account.monitoring && ' · '+t('Öffentlich','Public')}</option>)}</select></label>
        <PeriodFields initial={initial} t={t} loadAvailable={data => entirePeriod(reportScope(data),t)}/>
        <ComparisonFields initial={initial} t={t} loadAvailable={data => entirePeriod(comparisonScope(data,reportScope(data)),t)}/>
        <label>Layout<select name="layout" defaultValue={chosen?.layout ?? 'standard'}><option value="standard">Standard</option><option value="compact">{t('Kompakt','Compact')}</option></select></label>
        <label>{t('Sprache','Language')}<select name="language" value={language} onChange={event => setPreferredLanguage(event.target.value as Language)}>
          <option value="de">Deutsch</option><option value="en">English</option></select></label>
        <label>{t('Akzentfarbe','Accent color')}<input name="color" type="color" defaultValue={chosen?.color ?? '#7657e8'}/></label>
        <details className="audit wide" open={compareExpanded || undefined}>
          <summary>{t('Anderen Kunden oder Account vergleichen','Compare a different customer or account')}</summary>
          <div className="form-grid comparison-fields">
            <label>{t('Vergleichskunde','Comparison customer')}<select name="compareCustomerId" defaultValue={initial.compareCustomerId ?? ''}>
              <option value="">{t('Keine zusätzliche Auswahl','No additional selection')}</option>
              {state.customers.map(customer => <option value={customer.id} key={customer.id}>{customer.name}</option>)}</select></label>
            <label>{t('Vergleichsplattform','Comparison platform')}<select name="comparePlatform" defaultValue={initial.comparePlatform ?? ''}>
              <option value="">{t('Keine zusätzliche Auswahl','No additional selection')}</option>
              {platforms.map(platform => <option key={platform}>{platform}</option>)}</select></label>
            <label className="wide">{t('Vergleichsaccount','Comparison account')}<select name="compareAccountId" defaultValue={initial.compareAccountId ?? ''}>
              <option value="">{t('Keine zusätzliche Auswahl','No additional selection')}</option>
              {state.accounts.map(account => <option value={account.id} key={account.id}>{account.platform} · {account.monitoring ? account.connectionLabel || account.handle : account.handle}</option>)}</select></label>
          </div>
        </details>
        <fieldset className="wide report-metrics">
          <legend>{t('Darstellung je Kennzahl','Display for each metric')}</legend>
          <label className="choice"><input type="checkbox" checked={overview} onChange={event => setOverview(event.target.checked)}/>
            {t('Übersichtsdiagramm: Aufrufe je Plattform','Overview chart: views by platform')}</label>
          <div className="report-metric-grid">{metricKeys.map(metric => <label key={metric}>{metricLabel(metric,lang)}
            <select aria-label={metricLabel(metric,lang)} value={display[metric] ?? ''} onChange={event => {
              const mode = event.target.value as MetricMode | '';
              setDisplay(previous => ({...previous,[metric]:mode || undefined}));
            }}>
              <option value="">{t('Ausblenden','Hide')}</option>
              <option value="numbers">{t('Nur Zahlen','Numbers only')}</option>
              <option value="area">{t('Zahlen + Linie','Numbers + line')}</option>
              <option value="bar">{t('Zahlen + Balken','Numbers + bars')}</option>
            </select></label>)}</div>
        </fieldset>
        {group && <p className="hint wide">{t('Der Gruppenbericht enthält eine Gesamtübersicht und die Zahlen je Kunde. „Einzel-PDFs erstellen“ legt je Kunde einen eigenen Bericht im Archiv ab.',
          'A group report includes an overview and figures for each customer. Create individual PDFs to archive one report per customer.')}</p>}
        <div className="inline wide">
          <button className="button secondary" value="preview" disabled={busy || !selected.length}><Eye size={16}/>{t('Vorschau','Preview')}</button>
          <button className="button secondary" value="template" disabled={busy || !selected.length}><Save size={16}/>{t('Vorlage speichern','Save template')}</button>
          {group && <button className="button secondary" value="separate" disabled={busy || !selected.length}>{t('Einzel-PDFs erstellen','Create individual PDFs')}</button>}
          {selection && state.smtp && <button className="button secondary" value="send" disabled={busy || !selected.length}><Mail size={16}/>{t('Erstellen und Versand öffnen','Create and open delivery')}</button>}
          <button className="button primary" value="archive" disabled={busy || !selected.length}><Archive size={16}/>{t('PDF erstellen','Create PDF')}</button>
        </div>
      </form>
    </section>
    <section className="panel section-panel full"><div className="panel-title"><div><h2>{t('Berichtsarchiv','Report archive')}</h2>
      <p>{t('Gespeicherte PDFs und Versandstatus','Saved PDFs and delivery status')}</p></div><Archive size={21}/></div>
      <div className="table-scroll"><table><thead><tr><th>{t('Bericht','Report')}</th><th>{t('Zeitraum','Range')}</th><th>Status</th><th>PDF</th></tr></thead><tbody>
        {(archive ?? []).map(report => <tr key={report.id}><td><b>{report.title}</b><small>{report.created.slice(0,10)}</small>
          {!!report.publicExpiresAt && <small>{t('Monitoring · Ablauf (UTC)','Monitoring · expires (UTC)')} · {new Date(report.publicExpiresAt).toISOString().slice(0,16).replace('T',' ')}</small>}</td>
          <td>{report.start} – {report.end}</td><td><span className="badge">{deliveryLabel(report.delivery,t)}</span></td><td><div className="inline">
            <button type="button" className="icon-btn" title={t('Vorschau','Preview')} onClick={() => setPreview('/api/reports/'+report.id+'/pdf')}><Eye size={17}/></button>
            <a className="icon-btn" title={t('PDF herunterladen','Download PDF')} href={'/api/reports/'+report.id+'/pdf'} download><ArrowDownToLine size={17}/></a>
            {report.delivery === 'review' && <button className="button secondary small-btn" onClick={() => void operate(() => api('/reports/'+report.id+'/approve','POST',{}),t('Versand verarbeitet','Delivery processed'))}>{t('Zeitplan-Versand freigeben','Approve scheduled delivery')}</button>}
            {!report.publicExpiresAt && !['review','queued'].includes(report.delivery) && !!report.customerIds?.length &&
              <button className="button secondary small-btn" onClick={() => setSending(report)}><Mail size={15}/>{t('Per E-Mail senden','Send by email')}</button>}
          </div></td></tr>)}
        {!archive?.length && <tr><td className="table-empty" colSpan={4}>{t('Noch keine archivierten Berichte','No archived reports yet')}</td></tr>}
      </tbody></table></div>
    </section>
    {preview && <Dialog title={t('PDF-Vorschau','PDF preview')} onClose={() => setPreview(undefined)}><iframe className="pdf-preview" title="PDF" src={preview+'#navpanes=0&view=FitH'}/>
      <a className="button secondary" href={preview} download="report.pdf"><ArrowDownToLine size={16}/>{t('Herunterladen','Download')}</a></Dialog>}
    {sending && <SendReportDialog report={sending} customers={contacts(sending)} smtp={state.smtp} t={t}
      operate={operate} close={() => setSending(undefined)}/>}
  </div>;
}

function deliveryLabel(status:string,t:Translate) {
  return {archived:t('Archiviert','Archived'),queued:t('In Warteschlange','Queued'),review:t('Freigabe erforderlich','Approval required'),
    sent:t('Gesendet','Sent'),uncertain:t('Versand unbestätigt','Delivery unconfirmed')}[status] ?? status;
}

function SendReportDialog({report,customers,smtp,t,operate,close}:{report:Report;customers:Customer[];smtp:boolean;
    t:Translate;operate:Operate;close:()=>void}) {
  const [customerId,setCustomerId] = useState(customers.length === 1 ? customers[0].id : '');
  const [busy,setBusy] = useState(false);
  const [result,setResult] = useState('');
  const recipient = customers.find(customer => customer.id === customerId);
  return <Dialog title={t('Bericht per E-Mail senden','Email report')} onClose={() => {if (!busy) close();}}>
    <p><strong>{report.title}</strong></p>
    {!smtp && <p><a className="text-btn" href="#automations">{t('E-Mail-Versand einrichten','Set up email delivery')}</a></p>}
    {!customers.length && <p>{t('Hinterlege zuerst eine E-Mail-Adresse beim Kundenprofil.','Add an email address to the customer profile first.')}</p>}
    {!!customers.length && <form className="form-grid" onSubmit={async event => {
      event.preventDefault();
      if (!recipient || busy || result) return;
      setBusy(true);
      await operate(async () => {
        const response = await api<{delivery:string;alreadySent:boolean}>('/reports/'+report.id+'/send','POST',
          {customerId:recipient.id,email:recipient.email});
        setResult(response.alreadySent ? t('Dieses PDF wurde bereits an diese Adresse gesendet.','This PDF was already sent to this address.')
          : deliveryLabel(response.delivery,t));
      });
      setBusy(false);
    }}>
      <label className="wide">{t('Empfänger','Recipient')}<select value={customerId} disabled={busy || !!result} onChange={event => setCustomerId(event.target.value)} required>
        <option value="">{t('Kunde wählen','Choose customer')}</option>{customers.map(customer =>
          <option value={customer.id} key={customer.id}>{customer.name} · {customer.email}</option>)}</select></label>
      <p className="hint wide">{t('Die gewählte Adresse erhält das vollständige PDF einschließlich aller enthaltenen Kunden und Vergleiche.',
        'The selected address receives the complete PDF, including any customers and comparisons shown in it.')}</p>
      {result ? <p className="wide" role="status">{result}</p>
        : <button className="button primary wide" disabled={!smtp || !recipient || busy}><Mail size={16}/>
          {busy ? t('Wird gesendet …','Sending…') : t('PDF jetzt senden','Send PDF now')}</button>}
    </form>}
  </Dialog>;
}

function modeLabel(mode:string,t:Translate) {
  return {archive:t('Nur archivieren','Archive only'),latest:t('Jüngsten versenden','Send latest'),all:t('Alle versenden','Send all'),
    review:t('Manuelle Freigabe','Manual approval'),skip:t('Überspringen','Skip')}[mode] ?? mode;
}

function taskLabel(kind:Rule['kind'],t:Translate) {
  return {reports:t('Berichte','Reports'),sync:t('Datensynchronisation','Data sync'),backup:'Backup'}[kind];
}

function scheduleTime(due:string, zone:string, lang:Language) {
  return new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : 'en-US',{
    dateStyle:'short',timeStyle:'short',timeZone:zone,
  }).format(new Date(due));
}

export function OperationsPage({state,lang,t,operate,version}:Common) {
  const {data:automation} = useResource<{rules:Rule[];jobs:Array<{id:string;customer:string;due:string;status:string;detail:string}>}>('/automations',version);
  const {data:templates} = useResource<ReportTemplate[]>('/templates',version);
  const {data:goals} = useResource<Array<{id:string;customer:string;metric:Metric;target:number;mode:string;active:number}>>('/goals',version);
  const {data:notices} = useResource<Array<{id:string;at:string;kind:string;message:string}>>('/notices',version);
  const [editing,setEditing] = useState<Partial<Rule>>();
  const [smtp,setSmtp] = useState(false);
  const [goal,setGoal] = useState(false);
  const [scope,setScope] = useState('global');
  const [kind,setKind] = useState('reports');
  const groups = [...new Set(state.customers.map(customer => customer.group).filter(Boolean))];
  const edit = (rule:Partial<Rule> = {}) => {setScope(rule.scope ?? 'global');setKind(rule.kind ?? 'reports');setEditing(rule);};
  const scopeLabel = (rule:Rule) => rule.scope === 'global' ? t('Alle Kunden','All customers') : rule.scope === 'group' ? rule.target
    : state.customers.find(customer => customer.id === rule.target)?.name ?? rule.target;
  const effective = (customer:Customer,kind:Rule['kind']) => {
    const rules = automation?.rules.filter(rule => rule.kind === kind) ?? [];
    const rule = rules.find(rule => rule.scope === 'customer' && rule.target === customer.id)
      ?? rules.find(rule => rule.scope === 'group' && rule.target === customer.group) ?? rules.find(rule => rule.scope === 'global');
    const zone = rule?.timeZone ?? 'UTC';
    return rule ? (rule.enabled ? scheduleTime(rule.next,zone,lang)+' ('+zone+')' : t('Pausiert','Paused'))+' · '+scopeLabel(rule) : '—';
  };
  return <div className="workspace-grid">
    <section className="panel section-panel full"><div className="panel-title"><div><h2>{t('Zeitpläne','Schedules')}</h2>
      <p>{t('Berichte, Abrufe und Backups in der gewählten Zeitzone','Reports, syncs, and backups in the selected time zone')}</p></div><div className="inline">
        <button className="button secondary" onClick={() => setSmtp(true)}><Mail size={16}/>{t('E-Mail einrichten','Set up email')} {state.smtp ? '✓' : ''}</button>
        <button className="button secondary" onClick={() => void operate(() => api('/scheduler','PUT',{paused:!state.schedulerPaused}))}>{state.schedulerPaused ? t('Fortsetzen','Resume') : t('Pausieren','Pause')}</button>
        <button className="button primary" onClick={() => edit()}><Plus size={16}/>{t('Zeitplan','Schedule')}</button></div></div>
      <div className="table-scroll"><table><thead><tr><th>{t('Aufgabe','Task')}</th><th>{t('Geltungsbereich','Scope')}</th><th>{t('Versand','Delivery')}</th><th>{t('Nachholmodus','Catch-up mode')}</th><th>{t('Nächster Lauf','Next run')}</th><th>Status</th></tr></thead>
        <tbody>{(automation?.rules ?? []).map(rule => <tr key={rule.id}><td><button className="text-btn" onClick={() => edit(rule)}>{taskLabel(rule.kind,t)}</button></td>
          <td>{scopeLabel(rule)}</td><td>{rule.kind === 'reports' ? rule.useCustomerEmail || rule.recipients.length
            ? <>{rule.useCustomerEmail && <small>{t('Kunden-E-Mail','Customer email')}</small>}
              {!!rule.recipients.length && <small>{rule.recipients.length} {t('feste Empfänger','fixed recipients')}</small>}</>
            : t('Nur Archiv','Archive only') : '—'}</td>
          <td>{modeLabel(rule.mode,t)}</td><td>{scheduleTime(rule.next,rule.timeZone ?? 'UTC',lang)}<small>{rule.timeZone ?? 'UTC'}</small></td>
          <td>{rule.enabled ? t('Aktiv','Active') : t('Pausiert','Paused')}</td></tr>)}
          {!automation?.rules.length && <tr><td colSpan={6} className="table-empty">{t('Noch keine Zeitpläne','No schedules yet')}</td></tr>}</tbody></table></div>
      {!!automation?.rules.length && <details className="audit"><summary>{t('Wirksame Zeitpläne pro Kunde','Effective customer schedules')}</summary><div className="table-scroll">
        <table><thead><tr><th>{t('Kunde','Customer')}</th><th>{t('Berichte','Reports')}</th><th>{t('Abruf','Sync')}</th><th>Backup</th></tr></thead><tbody>
          {state.customers.filter(customer => !customer.demo).map(customer => <tr key={customer.id}><td>{customer.name}</td>
            {(['reports','sync','backup'] as const).map(kind => <td key={kind}>{effective(customer,kind)}</td>)}</tr>)}</tbody></table></div></details>}
    </section>
    <section className="panel section-panel"><div className="panel-title"><div><h2>{t('KPI-Ziele','KPI goals')}</h2>
      <p>{t('Schwellenwerte für abgeschlossene 7-Tage-Fenster','Thresholds over completed 7-day windows')}</p></div>
      <button className="button secondary" onClick={() => setGoal(true)}><Plus size={16}/>{t('Ziel','Goal')}</button></div>
      <div className="stack">{(goals ?? []).map(item => <div className="goal-line" key={item.id}><div><b>{item.customer} · {metricLabel(item.metric,lang)}</b>
        <small>{item.mode === 'change' ? '± ' : '≥ '}{item.target}{item.mode === 'change' ? '%' : ''} {item.active ? ' · '+t('Erreicht','Reached') : ''}</small></div>
        <button className="icon-btn" title={t('Ziel entfernen','Remove goal')} onClick={() => void operate(() => api('/goals/'+item.id,'DELETE'))}><Trash2 size={16}/></button></div>)}
        {!goals?.length && <p className="muted">{t('Noch keine Zielwerte','No goals yet')}</p>}</div>
    </section>
    <section className="panel section-panel"><div className="panel-title"><div><h2>{t('Benachrichtigungen','Notifications')}</h2><p>{t('Ziele, Änderungen und Fehler','Goals, changes, and failures')}</p></div><Bell size={20}/></div>
      <div className="stack">{(notices ?? []).slice(0,8).map(item => <div className="notice" key={item.id}><b>{item.message}</b><small>{item.at.slice(0,16).replace('T',' ')}</small></div>)}
        {!notices?.length && <p className="muted">{t('Keine neuen Meldungen','No notifications')}</p>}</div></section>
    <section className="panel section-panel full"><div className="panel-title"><div><h2>{t('Laufhistorie','Run history')}</h2><p>{t('Verarbeitete und übersprungene Aufgaben','Processed and skipped jobs')}</p></div></div>
      <div className="table-scroll"><table><thead><tr><th>{t('Kunde','Customer')}</th><th>{t('Fällig (UTC)','Due (UTC)')}</th><th>Status</th><th>{t('Details','Details')}</th></tr></thead>
        <tbody>{(automation?.jobs ?? []).map(job => <tr key={job.id}><td>{job.customer}</td><td>{job.due.slice(0,16).replace('T',' ')}</td><td>{job.status}</td><td>{job.detail || '—'}</td></tr>)}
          {!automation?.jobs.length && <tr><td colSpan={4} className="table-empty">{t('Noch keine Läufe','No runs yet')}</td></tr>}</tbody></table></div></section>
    {editing && <Dialog title={t('Zeitplan konfigurieren','Configure schedule')} onClose={() => setEditing(undefined)}>
      <form className="form-grid" onSubmit={async event => {
        const data = form(event);
        if (await operate(() => api('/automations','PUT',{kind,scope,target:field(data,'target'),enabled:data.has('enabled'),
          hour:Number(field(data,'hour')),every:Number(field(data,'every')),timeZone:field(data,'timeZone'),
          mode:field(data,'mode'),templateId:field(data,'template') || undefined,useCustomerEmail:data.has('useCustomerEmail'),
          recipients:field(data,'recipients').split(/[;,\n]/).map(value => value.trim()).filter(Boolean)}),t('Zeitplan gespeichert','Schedule saved'))) setEditing(undefined);
      }}>
        <label>{t('Aufgabe','Task')}<select value={kind} onChange={event => setKind(event.target.value)}><option value="reports">{t('Berichte','Reports')}</option><option value="sync">{t('Datensynchronisation','Data sync')}</option><option value="backup">Backup</option></select></label>
        <label>{t('Ebene','Scope')}<select value={scope} onChange={event => setScope(event.target.value)}><option value="global">{t('Alle Kunden','All customers')}</option><option value="group">{t('Gruppe','Group')}</option><option value="customer">{t('Kunde','Customer')}</option></select></label>
        {scope !== 'global' && <label className="wide">{t('Ziel','Target')}<select name="target" defaultValue={editing.target} required><option value="">—</option>
          {scope === 'group' ? groups.map(group => <option key={group}>{group}</option>) : state.customers.filter(item => !item.demo).map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>}
        <label>{t('Intervall (Tage)','Interval (days)')}<input type="number" min="1" max="90" name="every" required defaultValue={editing.every ?? 1}/></label>
        <label>{t('Lokale Stunde','Local hour')}<input type="number" min="0" max="23" name="hour" required defaultValue={editing.hour ?? 8}/></label>
        <label className="wide">{t('Zeitzone','Time zone')}<input list="schedule-time-zones" name="timeZone" required
          defaultValue={editing.timeZone ?? (editing.id ? 'UTC' : 'Europe/Berlin')}/>
          <datalist id="schedule-time-zones">{['UTC',...Intl.supportedValuesOf('timeZone')].map(zone => <option value={zone} key={zone}/>)}</datalist></label>
        <label className="wide">{t('Bei verpassten Läufen','When runs are missed')}<select name="mode" key={kind} defaultValue={editing.mode ?? (kind === 'reports' ? 'latest' : 'archive')}>
          {(kind === 'reports' ? catchupModes : ['archive','skip']).map(mode => <option key={mode} value={mode}>{kind !== 'reports' && mode === 'archive' ? t('Nachholen','Catch up') : modeLabel(mode,t)}</option>)}</select></label>
        {kind === 'reports' && <><label className="wide">{t('Berichtsvorlage','Report template')}<select name="template" required defaultValue={editing.templateId}><option value="">—</option>
          {(templates ?? []).map(item => <option value={item.id} key={item.id}>{item.title}</option>)}</select></label>
          <label className="choice wide"><input name="useCustomerEmail" type="checkbox" defaultChecked={editing.useCustomerEmail}/>
            {t('An die hinterlegte Kunden-E-Mail senden','Send to the saved customer email')}</label>
          <label className="wide">{t('Feste Empfänger (optional, durch Komma getrennt)','Fixed recipients (optional, comma separated)')}
            <input name="recipients" defaultValue={editing.recipients?.join(', ')}/></label>
          <p className="hint wide">{t('Ohne Empfänger wird nur archiviert. Ein Gruppenzeitplan erzeugt je Kunde ein separates PDF.',
            'With no recipients, reports are archived only. A group schedule creates a separate PDF for each customer.')}</p></>}
        <label className="choice wide"><input name="enabled" type="checkbox" defaultChecked={editing.enabled ?? true}/>{t('Zeitplan aktiv','Schedule active')}</label>
        <button className="button primary wide">{t('Zeitplan speichern','Save schedule')}</button>
      </form></Dialog>}
    {smtp && <Dialog title="SMTP" onClose={() => setSmtp(false)}><form className="form-grid" onSubmit={async event => {
      const data = form(event);
      if (await operate(() => api('/smtp','PUT',{host:field(data,'host'),port:Number(field(data,'port')),secure:data.has('secure'),
        from:field(data,'from'),user:field(data,'user'),password:field(data,'password')}),t('SMTP gespeichert','SMTP settings saved'))) setSmtp(false);
    }}><label>Host<input name="host" required/></label><label>Port<input type="number" name="port" defaultValue="587" min="1" max="65535" required/></label>
      <label className="wide">{t('Absender','Sender')}<input name="from" type="email" required/></label><label>{t('Benutzer','User')}<input name="user"/></label>
      <label>{t('Passwort','Password')}<input name="password" type="password" autoComplete="new-password"/></label>
      <label className="choice wide"><input name="secure" type="checkbox"/>{t('Direktes TLS (Port 465)','Implicit TLS (port 465)')}</label>
      <button className="button primary">{t('Speichern','Save')}</button>
      {state.smtp && <button className="button secondary" type="button" onClick={() => void operate(
        () => api('/smtp/verify','POST',{}),t('SMTP-Verbindung erfolgreich geprüft','SMTP connection verified'))}>{t('Gespeicherten Zugang testen','Test saved settings')}</button>}
      </form></Dialog>}
    {goal && <Dialog title={t('KPI-Ziel hinzufügen','Add KPI goal')} onClose={() => setGoal(false)}><form className="form-grid" onSubmit={async event => {
      const data = form(event);
      if (await operate(() => api('/goals','POST',{customerId:field(data,'customer'),metric:field(data,'metric'),mode:field(data,'mode'),target:Number(field(data,'target'))}),
        t('Ziel gespeichert','Goal saved'))) setGoal(false);
    }}><label className="wide">{t('Kunde','Customer')}<select name="customer" required><option value="">—</option>{state.customers.filter(item => !item.demo).map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
      <label>{t('Kennzahl','Metric')}<select name="metric">{(Object.keys(metrics) as Metric[]).map(key => <option key={key} value={key}>{metricLabel(key,lang)}</option>)}</select></label>
      <label>{t('Bedingung','Condition')}<select name="mode"><option value="target">{t('Zielwert erreicht','Threshold reached')}</option><option value="change">{t('Absolute Änderung (%)','Absolute change (%)')}</option></select></label>
      <label className="wide">{t('Schwelle','Threshold')}<input type="number" step="any" min="0.00001" name="target" required/></label>
      <button className="button primary wide">{t('Ziel speichern','Save goal')}</button></form></Dialog>}
  </div>;
}

function EditPlatformIntegration({provider,callback,t,operate,close}:{provider:Platform;callback:string;t:Translate;operate:Operate;close:()=>void}) {
  const path = '/providers/'+provider;
  const {data:settings,error} = useResource<{clientId?:string;redirect?:string;graphVersion?:string;monetary?:boolean;demographics?:boolean;
    hasClientSecret:boolean;hasApiKey:boolean}>(path,0);
  const [desktop,setDesktop] = useState<{clientId:string;clientSecret:string}>();
  const [busy,setBusy] = useState(false);
  return <Dialog title={provider+' · '+t('Plattform-Integration','Platform integration')} onClose={() => {if (!busy) close();}}>
    {error && <p role="alert">{error}</p>}
    {!settings && !error && <p>{t('Lädt …','Loading…')}</p>}
    {settings && <form className="form-grid" onSubmit={async event => {
      const data = form(event);
      setBusy(true);
      if (await operate(() => api(path,'PUT',{clientId:field(data,'clientId') || undefined,clientSecret:field(data,'clientSecret') || undefined,
        apiKey:data.has('clearApiKey') ? '' : field(data,'apiKey') || undefined,redirect:field(data,'redirect') || null,
        graphVersion:field(data,'graphVersion') || null,monetary:data.has('monetary'),demographics:data.has('demographics')}),
        t('Plattform-Integration gespeichert','Platform integration saved'))) close();
      setBusy(false);
    }}>
      {provider === 'YouTube' && <><p className="muted wide">{t('Für öffentliches Monitoring genügt ein Schlüssel für die YouTube Data API v3. Für verbundene Kanäle aktiviere zusätzlich die YouTube Analytics API und verwende einen Desktop-OAuth-Client.',
        'For public monitoring, use a YouTube Data API v3 key. For connected channels, also enable the YouTube Analytics API and use a Desktop OAuth client.')}</p>
        <label className="wide">{t('Google-Desktop-JSON laden','Load Google Desktop JSON')}
          <input type="file" accept=".json,application/json" onChange={event => {
            const file = event.target.files?.[0];
            if (!file) return;
            void operate(async () => {
              if (file.size > 20000) throw new Error(t('Wähle die heruntergeladene OAuth-JSON-Datei.','Choose the downloaded OAuth JSON file.'));
              let config: {client_id?:unknown;client_secret?:unknown} | undefined;
              try { config = JSON.parse(await file.text())?.installed; }
              catch { throw new Error(t('Die OAuth-JSON-Datei konnte nicht gelesen werden.','Could not read the OAuth JSON file.')); }
              if (typeof config?.client_id !== 'string' || typeof config?.client_secret !== 'string') {
                throw new Error(t('Wähle eine OAuth-JSON für eine Google-Desktop-App.','Choose an OAuth JSON file for a Google Desktop app.'));
              }
              setDesktop({clientId:config.client_id,clientSecret:config.client_secret});
            });
          }}/></label></>}
      <label>{t('Client-ID','Client ID')}<input key={desktop?.clientId ?? 'manual-id'} name="clientId"
        defaultValue={desktop?.clientId ?? settings.clientId} required={provider !== 'YouTube'} autoComplete="off"/></label>
      <label>{t('Client-Secret','Client secret')}<input key={desktop?.clientSecret ?? 'manual-secret'} type="password" name="clientSecret"
        defaultValue={desktop?.clientSecret} required={provider !== 'YouTube' && !settings.hasClientSecret} autoComplete="new-password"
        placeholder={settings.hasClientSecret ? t('Gespeichert','Saved') : undefined}/></label>
      <label className="wide">{t('Callback-Adresse','Callback address')}<input name="redirect" type="url" placeholder={callback}
        defaultValue={settings.redirect}/></label>
      <p className="hint wide">{t('Standardadresse für diese Installation','Default address for this installation')}<br/><code>{callback}</code></p>
      {(provider === 'Instagram' || provider === 'Facebook') && <label>Graph API<input name="graphVersion" placeholder="v24.0" defaultValue={settings.graphVersion}/></label>}
      {provider === 'YouTube' && <>
        <label className="wide">{t('API-Schlüssel für öffentliches Monitoring','API key for public monitoring')}
          <input name="apiKey" type="password" autoComplete="new-password" placeholder={settings.hasApiKey ? t('Gespeichert','Saved') : t('Optional','Optional')}/></label>
        {settings.hasApiKey && <label className="choice wide"><input name="clearApiKey" type="checkbox"/>{t('Gespeicherten API-Schlüssel entfernen','Remove the saved API key')}</label>}
        <label className="choice wide"><input name="monetary" type="checkbox" defaultChecked={settings.monetary}/>{t('Monetarisierungs-Statistiken anfragen','Request monetization statistics')}</label>
        <label className="choice wide"><input name="demographics" type="checkbox" defaultChecked={settings.demographics}/>{t('Aggregierte Zielgruppendaten abrufen','Fetch aggregate audience data')}</label>
      </>}
      <button className="button primary wide" disabled={busy}>{t('Speichern','Save')}</button>
    </form>}
  </Dialog>;
}

export function SettingsPage({state,t,operate,lang,setLang,dark,setDark}:{state:State;t:Translate;operate:Operate;lang:Language;
    setLang:(value:Language)=>void;dark:boolean;setDark:(value:boolean)=>void}) {
  const [confirm,setConfirm] = useState(false);
  const [provider,setProvider] = useState<Platform>();
  const local = ['127.0.0.1','localhost','[::1]'].includes(location.hostname);
  return <div className="workspace-grid">
    <section className="panel section-panel"><div className="panel-title"><div><h2>{t('Darstellung','Appearance')}</h2><p>{t('Sprache und Farbschema','Language and color scheme')}</p></div></div>
      <div className="form-grid"><label>{t('Sprache','Language')}<select value={lang} onChange={event => setLang(event.target.value as Language)}><option value="de">Deutsch</option><option value="en">English</option></select></label>
        <label>{t('Farbschema','Theme')}<select value={dark ? 'dark' : 'light'} onChange={event => setDark(event.target.value === 'dark')}><option value="light">{t('Hell','Light')}</option><option value="dark">{t('Dunkel','Dark')}</option></select></label></div></section>
    <section className="panel section-panel"><div className="panel-title"><div><h2>{t('Datensicherung','Backup')}</h2>
      <p>{t('SQLite-Kopie mit Historie, Logos und Berichten','SQLite copy with history, logos, and reports')}</p></div><ShieldCheck size={21}/></div>
      <a className="button secondary" href="/api/backup"><ArrowDownToLine size={16}/>{t('Backup herunterladen','Download backup')}</a>
      <p className="hint">{t('Anwendung vor Wiederherstellung stoppen. Zugangsdaten müssen anschließend neu verbunden werden.','Stop the application before restoring. Reconnect credentials afterward.')}
        <br/><code>npm start -- --restore tracker-backup.sqlite</code></p></section>
    <section className="panel section-panel full"><div className="panel-title"><div><h2>{t('Plattform-Integrationen','Platform integrations')}</h2>
      <p>{t('Verwaltung der Entwickler-Apps für diese Installation','Manage developer apps for this installation')}</p></div><Cable size={21}/></div>
      {!local && <p className="hint">{t('Öffne die App lokal auf deinem PC, um eine Integration einzurichten.','Open the app locally on your PC to configure an integration.')}</p>}
      <div className="provider-grid">{state.supported.map(item => <div className="provider" key={item}><PlatformIcon platform={item}/>
        <div><h3>{item}</h3><span className="muted">{state.connectors[item] ? t('Eingerichtet','Configured')
          : item === 'YouTube' && state.youtubeMonitoring ? t('Monitoring eingerichtet','Monitoring configured')
          : t('Einrichtung erforderlich','Setup required')}</span></div>
        <button className="icon-btn" type="button" title={t('Konfigurieren','Configure')} aria-label={t('Konfigurieren','Configure')}
          disabled={!local} onClick={() => setProvider(item)}><Settings2 size={18}/></button>
      </div>)}</div>
    </section>
    <section className="panel section-panel full"><div className="panel-title"><div><h2>{t('Beispieldaten','Sample data')}</h2><p>{t('Gekennzeichnete Datensätze für eine Vorschau des Dashboards','Labeled example records for exploring the dashboard')}</p></div></div>
      <div className="inline"><button className="button secondary" onClick={() => void operate(() => api('/demo','POST',{}),t('Demo geladen','Demo loaded'))}><Plus size={16}/>{t('Demo laden','Load demo')}</button>
        {state.customers.some(customer => customer.demo) && <button className="button secondary" onClick={() => setConfirm(true)}><Trash2 size={16}/>{t('Demo entfernen','Remove demo')}</button>}</div>
    </section>
    {confirm && <Dialog title={t('Beispieldaten entfernen','Remove sample data')} onClose={() => setConfirm(false)}>
      <p>{t('Kundenprofile, Accounts und Messwerte der Demo werden gelöscht. Archivierte PDFs bleiben verfügbar.','Demo profiles, accounts, and observations will be deleted. Archived PDFs remain available.')}</p>
      <button className="button danger" onClick={async () => {if (await operate(() => api('/demo','DELETE'))) setConfirm(false);}}>{t('Beispieldaten löschen','Delete sample data')}</button>
    </Dialog>}
    {provider && <EditPlatformIntegration provider={provider} callback={(state.callbackBase ?? 'http://127.0.0.1:3000')+'/api/oauth/callback/'+provider}
      t={t} operate={operate} close={() => setProvider(undefined)}/>}
  </div>;
}
