import { useState } from 'react';
import { Activity, ArrowDownToLine, ArrowRight, BarChart3, CalendarDays, ChevronDown, Eye, Heart, MessageSquare, MousePointer2, Settings2, Share2, UserPlus, Users, ChartNoAxesCombined, CircleHelp } from 'lucide-react';
import { ResponsiveContainer, AreaChart, Area, BarChart, Bar, CartesianGrid, XAxis, YAxis, Tooltip, Pie, PieChart, Cell, ReferenceLine } from 'recharts';
import { dailyBaseline, dashboardRange, dayOffset, defaults, isPartialValue, metricLabel, metrics, platforms, sourceLabel, today, type Account, type Analysis, type Chart, type CompareMode, type Content, type Customer, type Language, type Metric, type Platform, type PublicSnapshot, type Query } from '../shared/model.ts';
import { calendarPreset, comparisonMode, metricTrend } from '../shared/periods.ts';
import { amount, Change, colors, Coverage, Dialog, format, PlatformIcon, shortDate, useResource, type Translate } from './ui.tsx';
import { CalendarMonths, ComparisonFields, ComparisonOptions, EntirePeriodOption, PeriodFields, comparisonFields, comparisonScope, entirePeriod } from './periods.tsx';

const kpiIcons = {views:Eye,clicks:MousePointer2,subscribersGained:UserPlus,likes:Heart,comments:MessageSquare,shares:Share2,followers:Users,impressions:BarChart3,
  reach:Users,watchMinutes:Activity,retention:Activity,revenue:ChartNoAxesCombined,engagement:Heart};

export function FilterBar({query,setQuery,customers,accounts,lang,t}:{query:Query;setQuery:(query:Query)=>void;customers:Customer[];
    accounts:Array<Pick<Account,'id'|'customerId'|'handle'|'platform'|'connectionLabel'|'monitoring'>>;lang:Language;t:Translate}) {
  const [open,setOpen] = useState<'dates'|'compare'>();
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState('');
  const end = dayOffset(today(),-1);
  async function preset(value:string) {
    setError('');
    if (value === 'custom') { setOpen('dates'); return; }
    if (value === 'available') {
      setLoading(true);
      try {
        const range = await entirePeriod(query,t);
        setQuery({...query,...range,compareMode:comparisonMode(query) === 'custom' ? 'previous' : comparisonMode(query),
          compareStart:undefined,compareEnd:undefined});
      } catch (error) {setError((error as Error).message);}
      finally {setLoading(false);}
      return;
    }
    const next = value.endsWith('m') || value === 'lastYear' ? calendarPreset(value)
      : value === 'default' ? dashboardRange() : {start:dayOffset(end,1-Number(value)),end};
    setQuery({...query,...next,compareMode:comparisonMode(query) === 'custom' ? 'previous' : comparisonMode(query),
      compareStart:undefined,compareEnd:undefined});
  }
  const dates = new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : 'en-US',{dateStyle:'medium',timeZone:'UTC'});
  return <><div className="filters">
    <label className="select-shell"><Users size={15}/><select aria-label={t('Kunde','Customer')} disabled={loading} value={query.customerId ?? ''} onChange={event => setQuery({...query,customerId:event.target.value || undefined,accountId:undefined})}>
      <option value="">{t('Alle Kunden','All customers')}</option>{customers.map(customer => <option value={customer.id} key={customer.id}>{customer.name}</option>)}
    </select><ChevronDown size={13}/></label>
    <label className="select-shell"><GlobeIcon/><select aria-label={t('Plattform','Platform')} disabled={loading} value={query.platform ?? ''} onChange={event => setQuery({...query,platform:(event.target.value || undefined) as Platform | undefined,accountId:undefined})}>
      <option value="">{t('Alle Plattformen','All platforms')}</option>{platforms.map(platform => <option key={platform}>{platform}</option>)}</select><ChevronDown size={13}/></label>
    <label className="select-shell account-filter"><select aria-label={t('Account','Account')} disabled={loading} value={query.accountId ?? ''} onChange={event => setQuery({...query,accountId:event.target.value || undefined})}>
      <option value="">{t('Alle Accounts','All accounts')}</option>{accounts.filter(account => (!query.customerId || account.customerId === query.customerId) && (!query.platform || account.platform === query.platform))
        .map(account => <option value={account.id} key={account.id}>{account.platform} · {account.monitoring ? account.connectionLabel || account.handle : account.handle}
          {!!account.monitoring && ' · '+t('Öffentlich','Public')}</option>)}</select><ChevronDown size={13}/></label>
    <div className="filter-spacer"/>
    <label className="select-shell date-select"><CalendarDays size={15}/><select aria-label={t('Zeitraum','Date range')} disabled={loading} value="" onChange={event => void preset(event.target.value)}>
      <option value="" disabled>{dates.format(new Date(query.start))} – {dates.format(new Date(query.end))}</option>
      <option value="1">{t('Letzter Tag','Last day')}</option><option value="2">{t('Letzte 2 Tage','Last 2 days')}</option>
      <option value="7">{t('Letzte 7 Tage','Last 7 days')}</option><option value="default">{t('Letzte 30 Tage','Last 30 days')}</option>
      <option value="90">{t('Letzte 90 Tage','Last 90 days')}</option><CalendarMonths t={t}/>
      <EntirePeriodOption t={t}/><option value="custom">{t('Benutzerdefiniert','Custom dates')}</option>
    </select><ChevronDown size={13}/></label>
    <label className="select-shell compare-select"><select aria-label={t('Vergleichszeitraum','Comparison period')} disabled={loading} value={comparisonMode(query)} onChange={event => {
      const mode = event.target.value as CompareMode;
      if (mode === 'custom') { setOpen('compare'); return; }
      setQuery({...query,compareMode:mode,compareStart:undefined,compareEnd:undefined});
    }}><ComparisonOptions t={t}/></select><ChevronDown size={13}/></label>
    {comparisonMode(query) === 'custom' && <button className="text-btn" onClick={() => setOpen('compare')}>{t('Vergleich bearbeiten','Edit comparison')}</button>}
    {open && <Dialog title={t('Zeiträume vergleichen','Compare date ranges')} onClose={() => setOpen(undefined)}>
      <form className="form-grid" onSubmit={event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        setQuery({...query,start:String(data.get('start')),end:String(data.get('end')),...comparisonFields(data),
          compareCustomerId:String(data.get('compareCustomerId') || '') || undefined,
          compareAccountId:String(data.get('compareAccountId') || '') || undefined,
          comparePlatform:(String(data.get('comparePlatform') || '') || undefined) as Platform | undefined});
        setOpen(undefined);
      }}>
        <PeriodFields initial={query} t={t} loadAvailable={() => entirePeriod(query,t)}/>
        <ComparisonFields initial={open === 'compare' ? {...query,compareMode:'custom'} : query} t={t}
          loadAvailable={data => entirePeriod(comparisonScope(data,query),t)}/>
        <label>{t('Vergleichskunde','Comparison customer')}<select name="compareCustomerId" defaultValue={query.compareCustomerId ?? ''}>
          <option value="">{t('Keine zusätzliche Auswahl','No additional selection')}</option>
          {customers.map(customer => <option value={customer.id} key={customer.id}>{customer.name}</option>)}</select></label>
        <label>{t('Vergleichsplattform','Comparison platform')}<select name="comparePlatform" defaultValue={query.comparePlatform ?? ''}>
          <option value="">{t('Keine zusätzliche Auswahl','No additional selection')}</option>
          {platforms.map(platform => <option key={platform}>{platform}</option>)}</select></label>
        <label className="wide">{t('Vergleichsaccount','Comparison account')}<select name="compareAccountId" defaultValue={query.compareAccountId ?? ''}>
          <option value="">{t('Keine zusätzliche Auswahl','No additional selection')}</option>
          {accounts.map(account => <option value={account.id} key={account.id}>{account.platform} · {account.monitoring ? account.connectionLabel || account.handle : account.handle}</option>)}</select></label>
        <button className="button primary wide">{t('Anwenden','Apply')}</button>
      </form>
    </Dialog>}
  </div>{error && <p className="error-text" role="alert">{error}</p>}</>;
}
function GlobeIcon() { return <Activity size={15}/>; }

function PublicMonitoring({data,lang,t,search}:{data:Analysis;lang:Language;t:Translate;search:string}) {
  const rows = data.publicMonitoring.filter(row => [row.label,row.customer,row.channelId].join(' ').toLowerCase().includes(search.toLowerCase()));
  const dates = new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : 'en-US',{dateStyle:'medium',timeStyle:'short',timeZone:'UTC'});
  const snapshot = (value:PublicSnapshot|null) => value ? <>
    <small>{dates.format(value.capturedAt)} UTC</small>
    <b>{t('Aufrufe','Views')} · {format(value.views,lang)}</b>
    <small>{t('Abonnenten','Subscribers')} · {format(value.subscribers,lang)}</small>
    <small>{t('Öffentliche Videos','Public videos')} · {format(value.videos,lang)}</small>
  </> : <small>{t('Kein Messpunkt','No snapshot')}</small>;
  return <section className="panel accounts-overview">
    <div className="panel-title"><div><h2>{t('Öffentliches YouTube-Monitoring','Public YouTube monitoring')}</h2>
      <p>{t('Kumulierte Kanalstände aus der YouTube Data API. Historische Messpunkte beginnen mit dem ersten Abruf.',
        'Cumulative channel snapshots from the YouTube Data API. Historical snapshots begin with the first sync.')}</p></div></div>
    <div className="table-scroll"><table><thead><tr><th>{t('YouTube-Kanal','YouTube channel')}</th>
      <th>{t('Letzter Abruf','Latest snapshot')}</th>
      <th>{t('Stand im Zeitraum','In-period snapshot')}<small>{data.query.start} – {data.query.end}</small></th>
      <th>{t('Vergleichszeitraum','Comparison period')}<small>{data.query.compareStart} – {data.query.compareEnd}</small></th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.accountId}><td><div className="inline"><PlatformIcon platform="YouTube"/><div>
        <a href={'https://www.youtube.com/channel/'+row.channelId} target="_blank" rel="noreferrer"><b>{row.label}</b></a>
        <small>{row.customer}</small></div></div></td><td>{snapshot(row.latest)}</td><td>{snapshot(row.current)}</td><td>{snapshot(row.previous)}</td></tr>)}
      {!rows.length && <tr><td colSpan={4} className="table-empty">{t('Keine passenden Kanäle','No matching channels')}</td></tr>}</tbody>
    </table></div>
  </section>;
}

function PublicVideoTable({query,lang,t,search,version}:{query:Query;lang:Language;t:Translate;search:string;version:number}) {
  const [page,setPage] = useState(1);
  const {start,end,accountId,customerId,customerGroup,platform} = query;
  const params = new URLSearchParams(Object.entries({start,end,accountId,customerId,customerGroup,platform,
    monitoringOnly:'true',sort:'published',page:String(page),search}).filter((entry):entry is [string,string] => !!entry[1]));
  const {data,loading,error} = useResource<{items:Array<Content & {capturedAt:number|null;handle:string}>;count:number}>('/contents?'+params,version);
  return <section className="panel accounts-overview">
    <div className="panel-title"><div><h2>{t('Im Zeitraum veröffentlichte Videos','Videos published in the selected period')}</h2>
      <p>{t('Kumulierte öffentliche Videozähler zum jeweiligen Abruf · Veröffentlichung und Erfassung in UTC.',
        'Cumulative public video counters at collection time · publication and collection in UTC.')}</p></div></div>
    <div className="table-scroll"><table><thead><tr><th>{t('Video','Video')}</th><th>{t('Datum','Date')}</th>
      {(['views','likes','comments'] as const).map(metric => <th key={metric}>{metricLabel(metric,lang)}</th>)}</tr></thead>
      <tbody>{data?.items.map(video => <tr key={video.id}><td><a href={video.url} target="_blank" rel="noreferrer"><b>{video.title}</b></a>
        <small>{video.handle}</small></td><td>{video.published.slice(0,10)}{!!video.capturedAt &&
          <small>{t('Stand','Collected')} · {new Date(video.capturedAt).toISOString().slice(0,10)}</small>}</td>
        <td>{format(video.views,lang)}</td><td>{format(video.likes,lang)}</td><td>{format(video.comments,lang)}</td></tr>)}
        {!data?.items.length && <tr><td colSpan={5} className="table-empty">{error || (loading ? t('Lädt …','Loading…')
          : t('Keine gespeicherten öffentlichen Videos aus diesem Veröffentlichungszeitraum','No saved public videos published in this period'))}</td></tr>}
      </tbody></table></div>
    {(page > 1 || (data?.count ?? 0) > 30) && <div className="inline pagination">
      <button className="button secondary" disabled={page === 1} onClick={() => setPage(page-1)}>{t('Zurück','Previous')}</button>
      <span>{page} / {Math.max(1,Math.ceil((data?.count ?? 0)/30))}</span>
      <button className="button secondary" disabled={(data?.count ?? 0) <= page*30} onClick={() => setPage(page+1)}>{t('Weiter','Next')}</button>
    </div>}
  </section>;
}

export function Dashboard({data,lang,t,onNav,search,version}:{data?:Analysis;lang:Language;t:Translate;onNav:(page:string)=>void;search:string;version:number}) {
  const [selected,setSelected] = useState<Metric[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('tracker-kpis') || 'null');
      if (Array.isArray(saved) && saved.length && saved.every(item => Object.hasOwn(metrics,item))) return saved;
    } catch { /* default */ }
    return defaults;
  });
  const [chart,setChart] = useState<Chart>(() => localStorage.getItem('tracker-chart') === 'bar' ? 'bar' : 'area');
  const [active,setActive] = useState<Metric>('views');
  const [edit,setEdit] = useState(false);
  const [sort,setSort] = useState<'views'|'likes'|'followers'>('views');
  const distributed = (data?.byPlatform ?? []).filter(item => item.complete && item.value !== null);
  const distribution = distributed.length === data?.byPlatform.length ? distributed : [];
  const total = distribution.reduce((sum,item) => sum + (item.value ?? 0),0);
  const sortRank = (stat:Analysis['summary'][Metric]) => stat.value === null ? 2 : Number(isPartialValue(stat.value,stat.coverage));
  const rows = [...(data?.accounts ?? [])].filter(account => [account.handle,account.customer,account.platform].join(' ').toLowerCase().includes(search.toLowerCase()))
    .sort((a,b) => sortRank(a[sort]) - sortRank(b[sort])
      || (b[sort].value ?? -1) - (a[sort].value ?? -1));
  const {interval,points:chartData} = data ? metricTrend(data,active) : {interval:'day',points:[]};
  const yearly = interval === 'year';
  const monthly = interval === 'month';
  const monthLabel = new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : 'en-US',{month:'short',year:'2-digit',timeZone:'UTC'});
  const chartDate = (day:string) => yearly ? day.slice(0,4) : monthly ? monthLabel.format(new Date(day)) : shortDate(day,lang);
  const flow = metrics[active][2] === 'flow';
  const hasSeries = chartData.some(point => point.value != null);
  const baseline = data ? dailyBaseline(data.summary[active]) : null;
  const dailyMetrics = [...new Set<Metric>(['views','clicks','likes','subscribersGained','impressions',...selected])]
    .filter(metric => metrics[metric][2] === 'flow');
  const publicMonitoring = data?.publicMonitoring.length ? <><PublicMonitoring data={data} lang={lang} t={t} search={search}/>
    <PublicVideoTable key={JSON.stringify([data.query,search])} query={data.query} lang={lang} t={t} search={search} version={version}/></> : null;
  if (publicMonitoring && !data?.accounts.length) return publicMonitoring;
  return <>
    <div className="section-title"><h2>{t('Kennzahlen im Überblick','Key metrics')}</h2><button className="text-btn" onClick={() => setEdit(true)}><Settings2 size={16}/>{t('Anpassen','Customize')}</button></div>
    {(data?.query.compareAccountId || data?.query.compareCustomerId || data?.query.comparePlatform) && <p className="comparison-note muted">
      {t('Karten verwenden den gewählten Vergleichsbereich. Die Plattformtabelle vergleicht jeden Account mit seiner eigenen Historie.',
        'Cards use the selected comparison scope. The platform table compares each account with its own history.')}</p>}
    <div className="stats-grid">{selected.map((metric,index) => {
      const stat = data?.summary[metric], Icon = kpiIcons[metric];
      return <button className="stat-card" key={metric} onClick={() => setActive(metric)} data-active={active === metric}>
        <div className="stat-top"><span className={'stat-icon tone-'+(index%4)}><Icon size={19}/></span><Change stat={stat} lang={lang} t={t} perDay={metrics[metric][2] === 'flow'}/></div>
        <span className="stat-label">{metricLabel(metric,lang)}</span><strong>{amount(stat,metric,lang)}</strong>
        <Coverage stat={stat} t={t}/>
      </button>;
    })}</div>
    {publicMonitoring}
    <div className="chart-grid">
      <section className="panel chart-panel">
        <div className="panel-title"><div><h2>{t('Performance-Verlauf','Performance over time')}</h2><p>{yearly
          ? flow ? t('Durchschnitt erfasster Tage je Jahresabschnitt','Average of covered days per year interval') : t('Werte je Jahresabschnitt','Values by year interval')
          : monthly ? flow ? t('Durchschnitt erfasster Tage je Monat','Average of covered days per month') : t('Monatliche Werte','Monthly values')
          : t('Tägliche Entwicklung im ausgewählten Zeitraum','Daily performance in the selected range')}</p></div>
          <div className="chart-controls"><select aria-label={t('Aktive Kennzahl','Active metric')} value={active} onChange={event => setActive(event.target.value as Metric)}>
            {(Object.keys(metrics) as Metric[]).map(metric => <option key={metric} value={metric}>{metricLabel(metric,lang)}</option>)}</select>
            <div className="segmented"><button type="button" title={t('Linie','Line')} className={chart==='area'?'selected':''} onClick={() => {setChart('area');localStorage.setItem('tracker-chart','area');}}><ChartNoAxesCombined size={16}/></button>
              <button type="button" title={t('Balken','Bars')} className={chart==='bar'?'selected':''} onClick={() => {setChart('bar');localStorage.setItem('tracker-chart','bar');}}><BarChart3 size={16}/></button></div></div></div>
        <div className="chart-area">
          {hasSeries ? <ResponsiveContainer width="100%" height="100%">
            {chart === 'area' ? <AreaChart data={chartData} margin={{top:12,right:14,left:-20,bottom:0}}>
              <defs><linearGradient id="chartTint" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#7958ed" stopOpacity={0.29}/><stop offset="100%" stopColor="#7958ed" stopOpacity={0.01}/></linearGradient></defs>
              <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="4 4"/>
              <XAxis dataKey="start" tickFormatter={chartDate} minTickGap={37} tickLine={false} axisLine={false} tick={{fontSize:11,fill:'var(--muted)'}}/>
              <YAxis tickFormatter={value => format(value,lang,true)} tickLine={false} axisLine={false} tick={{fontSize:11,fill:'var(--muted)'}}/>
              <Tooltip labelFormatter={value => chartDate(String(value))} formatter={value => [format(Number(value),lang),metricLabel(active,lang)]} contentStyle={{background:'var(--panel)',borderColor:'var(--line)',borderRadius:10}}/>
              <Area type="monotone" dataKey="value" stroke="#7958ed" strokeWidth={2.6} fill="url(#chartTint)" isAnimationActive={false} connectNulls={false}
                dot={chartData.length === 1 || chartData.some(point => point.value === null)}/>
              {baseline !== null && <ReferenceLine y={baseline} stroke="var(--muted)" strokeDasharray="5 4" ifOverflow="extendDomain"/>}
            </AreaChart> : <BarChart data={chartData} margin={{top:12,right:14,left:-20,bottom:0}}>
              <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="4 4"/>
              <XAxis dataKey="start" tickFormatter={chartDate} minTickGap={37} tickLine={false} axisLine={false} tick={{fontSize:11,fill:'var(--muted)'}}/>
              <YAxis tickFormatter={value => format(value,lang,true)} tickLine={false} axisLine={false} tick={{fontSize:11,fill:'var(--muted)'}}/>
              <Tooltip labelFormatter={value => chartDate(String(value))} formatter={value => [format(Number(value),lang),metricLabel(active,lang)]} contentStyle={{background:'var(--panel)',borderColor:'var(--line)',borderRadius:10}}/>
              <Bar dataKey="value" fill="#7958ed" radius={[4,4,0,0]} isAnimationActive={false}/>
              {baseline !== null && <ReferenceLine y={baseline} stroke="var(--muted)" strokeDasharray="5 4" ifOverflow="extendDomain"/>}
            </BarChart>}
          </ResponsiveContainer> : <div className="empty-chart"><Activity size={26}/><span>{t('Keine vollständig erfassten Werte für dieses Diagramm','No fully covered values for this chart')}</span></div>}
        </div>
        <div className="chart-note"><Coverage stat={data?.summary[active]} t={t}/>
          {!!data?.summary[active].sources.length && <span>{t('Quellen','Sources')}: {data.summary[active].sources.map(source => sourceLabel(source,lang)).join(', ')}</span>}
          {baseline !== null && hasSeries && <span className="baseline-key">{t('Vergleich Ø / Tag','Comparison avg / day')} · {format(baseline,lang)}</span>}
          {data && <span>{t('Vergleich','Comparison')} · {shortDate(data.query.compareStart!,lang)} – {shortDate(data.query.compareEnd!,lang)}
            {' · '}<Coverage stat={data.summary[active]} t={t} previous/></span>}</div>
      </section>
      <section className="panel distribution">
        <div className="panel-title"><div><h2>{t('Plattform-Mix','Platform mix')}</h2><p>{t('Anteil an erfassten Aufrufen','Share of recorded views')}</p></div><CircleHelp size={17} className="muted"><title>{t('Plattformen zählen Aufrufe unterschiedlich.','Platforms count views differently.')}</title></CircleHelp></div>
        {total > 0 ? <>
          <div className="donut">
            <ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={distribution} dataKey="value" nameKey="name" innerRadius="70%" outerRadius="97%"
              startAngle={90} endAngle={-270} paddingAngle={4} cornerRadius={5} isAnimationActive={false} stroke="none">
              {distribution.map(item => <Cell key={item.name} fill={colors[item.name]}/>)}</Pie></PieChart></ResponsiveContainer>
            <div className="donut-value"><strong>{format(total,lang,true)}</strong><span>{t('Aufrufe','Views')}</span></div>
          </div>
          <div className="legend">{distribution.map(item => <div key={item.name}><i style={{background:colors[item.name]}}/><span>{item.name}</span><b>{format(item.value!/total*100,lang)}%</b></div>)}</div>
        </> : <div className="empty-chart"><BarChart3 size={25}/><span>{t('Keine vollständige Verteilung verfügbar','No complete distribution available')}</span></div>}
      </section>
    </div>
    {data && <section className="panel accounts-overview comparison-panel">
      <div className="panel-title"><div><h2>{t('Tagesdurchschnitt im Vergleich','Compare daily averages')}</h2>
        <p>{t('Ein Tag zählt, wenn für jeden zu diesem Zeitpunkt bestehenden Account ein Wert vorliegt.',
          'A day counts when a value is recorded for every selected account that existed on that day.')}</p></div></div>
      <div className="table-scroll"><table><thead><tr><th>{t('Kennzahl','Metric')}</th>
        <th>{t('Ausgewählter Zeitraum','Selected period')}<small>{data.query.start} – {data.query.end}</small></th>
        <th>{t('Vergleichszeitraum','Comparison period')}<small>{data.query.compareStart} – {data.query.compareEnd}</small></th>
        <th>{t('Änderung pro Tag','Change per day')}</th></tr></thead>
        <tbody>{dailyMetrics.map(metric => {
          const stat = data.summary[metric];
          return <tr key={metric}><td><b>{metricLabel(metric,lang)}</b></td>
            {([stat.daily,stat.previousDaily] as const).map((average,index) => <td key={index}>
              <b>{average?.value != null ? format(average.value,lang) + ' ' + ((index ? stat.previousCurrency : stat.currency) || '') : '—'}</b>
              <small>{average?.expected ? `${average.days}/${average.expected} `+t('Tage erfasst','days covered')
                : ((index ? stat.previousCoverage : stat.coverage).beforeCreation ? t('Vor Accounterstellung','Before account creation') : t('Keine Daten','No data'))}</small>
            </td>)}
            <td>{stat.dailyDifference == null ? <small>{stat.comparisonLimitation
              ? t('Account-Bestand geändert','Account lineup changed') : t('Keine belastbare Änderung','No reliable change')}</small> : <>
              <b className={stat.dailyDifference >= 0 ? 'positive' : 'negative'}>{stat.dailyDifference > 0 ? '+' : ''}{format(stat.dailyDifference,lang)}</b>
              {stat.dailyChange !== null && <small>{stat.dailyChange > 0 ? '+' : ''}{format(stat.dailyChange,lang)}%</small>}</>}</td>
          </tr>;
        })}</tbody></table></div>
    </section>}
    <section className="panel accounts-overview">
      <div className="panel-title"><div><h2>{t('Plattformübersicht','Platform overview')}</h2><p>{t('Accounts und Kennzahlen im direkten Vergleich','Compare accounts and their metrics')}</p></div>
        <button className="text-btn" onClick={() => onNav('customers')}>{t('Alle Accounts','All accounts')}<ArrowRight size={15}/></button></div>
      <div className="table-scroll"><table><thead><tr><th>{t('Plattform','Platform')}</th><th>{t('Kunde','Customer')}</th>
        {(['views','likes','followers'] as const).map(metric => <th key={metric}><button className="sort-btn" onClick={() => setSort(metric)}>{metricLabel(metric,lang)}{sort === metric && <ChevronDown size={12}/>}</button></th>)}
        <th>{t('Aufrufe · Ø-Änderung','Views · Daily change')}</th></tr></thead><tbody>
        {rows.map(account => <tr key={account.id}><td><div className="inline"><PlatformIcon platform={account.platform}/><div><b>{account.platform}</b><small>{account.handle}</small></div></div></td>
          <td>{account.customer}</td><td>{amount(account.views,'views',lang)}</td><td>{amount(account.likes,'likes',lang)}</td>
          <td>{amount(account.followers,'followers',lang)}</td><td><Change stat={account.views} lang={lang} t={t} perDay/></td></tr>)}
        {rows.length === 0 && <tr><td colSpan={6} className="table-empty">{t('Keine Accounts in dieser Auswahl','No accounts in this selection')}</td></tr>}
      </tbody></table></div>
    </section>
    {data?.query.accountId && data.accounts[0]?.platform === 'YouTube'
      && <Audience accountId={data.query.accountId} query={data.query} lang={lang} t={t}/>}
    {edit && <Dialog title={t('Kennzahlen anpassen','Customize metrics')} onClose={() => setEdit(false)}>
      <div className="choice-grid">{(Object.keys(metrics) as Metric[]).map(metric => <label className="choice" key={metric}>
        <input type="checkbox" checked={selected.includes(metric)} onChange={event => {
          const next = event.target.checked ? [...selected,metric] : selected.filter(item => item !== metric);
          if (!next.length) return;
          setSelected(next);localStorage.setItem('tracker-kpis',JSON.stringify(next));
        }}/>{metricLabel(metric,lang)}</label>)}</div>
      <button className="button primary" onClick={() => setEdit(false)}><ArrowDownToLine size={16}/>{t('Fertig','Done')}</button>
    </Dialog>}
  </>;
}

function Audience({accountId,query,lang,t}:{accountId:string;query:Query;lang:Language;t:Translate}) {
  const {data} = useResource<Array<{age:string;gender:string;percentage:number}>>(
    '/accounts/'+accountId+'/audience?'+new URLSearchParams({start:query.start,end:query.end}),0);
  return <section className="panel section-panel history"><div className="panel-title"><div><h2>{t('Zielgruppe','Audience')}</h2>
    <p>{t('YouTube · erfasster Anteil nach Alter und Geschlecht','YouTube · recorded share by age and gender')}</p></div></div>
    {data?.length ? <div className="table-scroll"><table><thead><tr><th>{t('Alter','Age')}</th><th>{t('Geschlecht','Gender')}</th>
      <th>{t('Anteil','Share')}</th></tr></thead><tbody>{data.map(item => <tr key={item.age+'-'+item.gender}>
        <td>{item.age.replace(/^age/,'')}</td><td>{item.gender}</td><td>{format(item.percentage,lang)}%</td></tr>)}</tbody></table></div>
      : <p className="muted">{t('Keine Zielgruppendaten für diesen Account und Zeitraum verfügbar.','No audience data available for this account and range.')}</p>}
  </section>;
}
