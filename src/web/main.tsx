import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, Bell, Cable, ChartNoAxesCombined, ChevronRight, CircleHelp, Database, FileText, LayoutDashboard, Menu, Moon, Plus, Search, Settings, Sun, Users, Video, Workflow, X } from 'lucide-react';
import { dashboardRange, type Analysis, type HistoryProgress, type Language, type Query } from '../shared/model.ts';
import { Dashboard, FilterBar } from './dashboard.tsx';
import { ConnectionsPage, ContentPage, CustomerForm, CustomersPage, DataPage, type Operate, type State } from './accounts.tsx';
import { OperationsPage, ReportsPage, SettingsPage } from './operations.tsx';
import { api, Dialog, useResource } from './ui.tsx';
import { fetchHistory, HistoryState } from './history.tsx';
import './style.css';

const pages = [
  {id:'dashboard',icon:LayoutDashboard,de:'Dashboard',en:'Dashboard',description:['Die wichtigsten Kennzahlen deiner Social-Media-Accounts auf einen Blick.','See how your social media accounts are performing at a glance.']},
  {id:'customers',icon:Users,de:'Kunden & Accounts',en:'Customers & accounts',description:['Kundenprofile, Logos und zugehörige Plattform-Accounts verwalten.','Manage customer profiles, logos, and platform accounts.']},
  {id:'contents',icon:Video,de:'Inhalte',en:'Content',description:['Beiträge, Videos, Reels und Shorts auswerten.','Review posts, videos, reels, and shorts.']},
  {id:'reports',icon:FileText,de:'Berichte',en:'Reports',description:['Individuelle Berichte erstellen und als PDF archivieren.','Design custom reports and archive them as PDF.']},
  {id:'connections',icon:Cable,de:'Verbindungen',en:'Connections',description:['Plattform-Apps einrichten und Accounts offiziell verbinden.','Configure platform apps and authorize accounts.']},
  {id:'data',icon:Database,de:'Datenverwaltung',en:'Data management',description:['Daten importieren, ergänzen und exportieren.','Import, supplement, and export your data.']},
  {id:'automations',icon:Workflow,de:'Automatisierungen',en:'Automations',description:['Zeitpläne, Nachholregeln und Benachrichtigungen verwalten.','Manage schedules, catch-up rules, and notifications.']},
  {id:'settings',icon:Settings,de:'Einstellungen',en:'Settings',description:['Darstellung und lokale Datensicherung konfigurieren.','Configure appearance and local backups.']},
] as const;
const pageFromHash = () => pages.find(page => page.id === location.hash.slice(1))?.id ?? 'dashboard';
const emptyState:State = {customers:[],accounts:[],supported:[],connectors:{},schedulerPaused:false,smtp:false};

function App() {
  const [page,setPage] = useState(pageFromHash);
  const [language,setLanguage] = useState<Language>(() => localStorage.getItem('tracker-language') === 'en' ? 'en' : 'de');
  const [dark,setDark] = useState(() => localStorage.getItem('tracker-dark') === 'true');
  const [query,setQuery] = useState<Query>(dashboardRange);
  const [search,setSearch] = useState('');
  const [add,setAdd] = useState(false);
  const [menu,setMenu] = useState(false);
  const [version,setVersion] = useState(0);
  const [historyProgress,setHistoryProgress] = useState<HistoryProgress>();
  const [toast,setToast] = useState<{text:string;error?:boolean}>(() => {
    const value = new URLSearchParams(location.search).get('connection');
    return value ? {text:value === 'ok' ? 'Verbindung hergestellt' : value,error:value !== 'ok'} : {text:''};
  });
  const t = (de:string,en:string) => language === 'de' ? de : en;
  const {data:state=emptyState,error:stateError} = useResource<State>('/state',version);
  const params = new URLSearchParams(Object.entries(query).filter((entry): entry is [string,string] => !!entry[1]));
  const filterable = page === 'dashboard' || page === 'contents';
  const analysis = useResource<Analysis>('/analysis?'+params,version,filterable);
  const current = pages.find(item => item.id === page)!;
  const searching = filterable || page === 'customers';
  const example = state.customers.some(customer => customer.demo);

  useEffect(() => {
    const onHash = () => {setPage(pageFromHash());setSearch('');setMenu(false);};
    window.addEventListener('hashchange',onHash);
    if (new URLSearchParams(location.search).has('connection')) history.replaceState(null,'',location.pathname+location.hash);
    return () => window.removeEventListener('hashchange',onHash);
  },[]);
  useEffect(() => {document.documentElement.lang = language;localStorage.setItem('tracker-language',language);},[language]);
  useEffect(() => {document.documentElement.dataset.theme = dark ? 'dark' : 'light';localStorage.setItem('tracker-dark',String(dark));},[dark]);
  useEffect(() => {
    setHistoryProgress(undefined);
    if (!filterable) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void fetchHistory(query,undefined,setHistoryProgress,controller.signal).then(result => {
        if ((result?.metadataUpdated || result?.total) && !controller.signal.aborted) setVersion(value => value+1);
      }).catch(() => {
        if (!controller.signal.aborted) setHistoryProgress({id:'',status:'done',total:0,completed:0,failed:1});
      });
    },250);
    return () => {clearTimeout(timer);controller.abort();};
  },[filterable,query]);
  useEffect(() => {
    if (!toast.text) return;
    const timeout = setTimeout(() => setToast({text:''}),toast.error ? 11000 : 4500);
    return () => clearTimeout(timeout);
  },[toast]);

  const operate:Operate = async (run,success) => {
    try {
      await run();
      if (success) setToast({text:success});
      return true;
    } catch (error) {
      setToast({text:error instanceof Error ? error.message : t('Aktion fehlgeschlagen','Action failed'),error:true});
      return false;
    } finally { setVersion(value => value+1); }
  };
  const nav = (id:string) => {if (id === page) setMenu(false); else location.hash = id;};
  const common = {state,lang:language,t,operate,query,version,search};
  function renderPage() {
    switch (page) {
      case 'customers': return <CustomersPage state={state} t={t} search={search} operate={operate} onDeleted={(id,accountIds) => {
        setQuery(previous => ({
          ...previous,customerId:previous.customerId === id ? undefined : previous.customerId,
          compareCustomerId:previous.compareCustomerId === id ? undefined : previous.compareCustomerId,
          accountId:accountIds.includes(previous.accountId ?? '') ? undefined : previous.accountId,
          compareAccountId:accountIds.includes(previous.compareAccountId ?? '') ? undefined : previous.compareAccountId,
        }));
      }}/>;
      case 'contents': return <ContentPage {...common} analysis={analysis.data} key={JSON.stringify([query,search])}/>;
      case 'reports': return <ReportsPage {...common}/>;
      case 'connections': return <ConnectionsPage {...common}/>;
      case 'data': return <DataPage {...common}/>;
      case 'automations': return <OperationsPage {...common}/>;
      case 'settings': return <SettingsPage state={state} t={t} lang={language} setLang={setLanguage} dark={dark} setDark={setDark} operate={operate}/>;
      default: return <Dashboard data={analysis.data} lang={language} t={t} onNav={nav} search={search} version={version}/>;
    }
  }

  return <div className="app-shell">
    {menu && <button className="veil" aria-label={t('Navigation schließen','Close navigation')} onClick={() => setMenu(false)}/>}
    <aside className={'sidebar '+(menu ? 'is-open' : '')}>
      <a className="brand" href="#dashboard"><span className="logo-mark"><ChartNoAxesCombined size={25} strokeWidth={2.25}/></span>
        <span><b>Social Tracker</b><small>Analytics Workspace</small></span></a>
      <div className="sidebar-body">
        <p className="nav-label">{t('Arbeitsbereich','Workspace')}</p>
        <nav aria-label={t('Arbeitsbereich','Workspace')}>{pages.slice(0,4).map(item => <a key={item.id} href={'#'+item.id} aria-current={page === item.id ? 'page' : undefined}>
          <item.icon size={18}/>{item[language]}{page === item.id && <span className="nav-marker"/>}</a>)}</nav>
        <p className="nav-label">{t('Verwaltung','Management')}</p>
        <nav aria-label={t('Verwaltung','Management')}>{pages.slice(4).map(item => <a key={item.id} href={'#'+item.id} aria-current={page === item.id ? 'page' : undefined}>
          <item.icon size={18}/>{item[language]}{page === item.id && <span className="nav-marker"/>}</a>)}</nav>
      </div>
      <div className="sidebar-foot">
        <div className="local-status"><span className="system-dot"/><span>{t('Lokaler Arbeitsbereich','Local workspace')}</span></div>
        <button className="operator" onClick={() => nav('settings')}><span className="operator-avatar">ST</span><span><b>{t('Betreiber','Operator')}</b><small>{t('Einzelplatz','Single user')}</small></span><ChevronRight size={16}/></button>
      </div>
    </aside>
    <div className="app-body">
      <header className="topbar">
        <button className="icon-btn menu-toggle" aria-label={t('Navigation öffnen','Open navigation')} onClick={() => setMenu(true)}><Menu size={21}/></button>
        <div className="breadcrumb"><span>{t('Arbeitsbereich','Workspace')}</span><ChevronRight size={13}/><b>{current[language]}</b></div>
        <div className="top-actions">
          {searching && <label className="search"><Search size={16}/><input aria-label={t('Suchen','Search')} placeholder={t('Suchen …','Search…')}
            value={search} onChange={event => setSearch(event.target.value)} />{search && <button className="search-clear" onClick={() => setSearch('')} title={t('Suche zurücksetzen','Clear search')}><X size={14}/></button>}</label>}
          <button className="icon-btn language" onClick={() => setLanguage(language === 'de' ? 'en' : 'de')} aria-label={t('Sprache ändern','Switch language')}>{language.toUpperCase()}</button>
          <button className="icon-btn" onClick={() => setDark(!dark)} aria-label={dark ? t('Hellmodus','Light mode') : t('Dunkelmodus','Dark mode')}>{dark ? <Sun size={18}/> : <Moon size={18}/>}</button>
          <button className="icon-btn notification-icon" onClick={() => nav('automations')} aria-label={t('Benachrichtigungen','Notifications')}><Bell size={18}/></button>
        </div>
      </header>
      <main>
        <div className="page-heading"><div><div className="heading-line"><h1>{current[language]}</h1>{example && <span className="badge demo-badge" title={t('Die Ansicht kann Beispielwerte enthalten','This view can include sample values')}>Demo</span>}</div>
          <p>{current.description[language === 'de' ? 0 : 1]}</p></div>
          {(page === 'dashboard' || page === 'customers') && <button className="button primary new-client" onClick={() => setAdd(true)}><Plus size={18}/>{t('Neuer Kunde','New customer')}</button>}
        </div>
        {stateError && <div className="banner error-text" role="alert">{t('Verbindung zur lokalen Datenbank fehlgeschlagen','Could not connect to the local database')} · {stateError}</div>}
        {filterable && <FilterBar query={query} setQuery={setQuery} customers={state.customers} accounts={state.accounts} lang={language} t={t}/>}
        {filterable && <HistoryState state={historyProgress} t={t}/>}
        {page === 'dashboard' && analysis.error && <div className="banner error-text" role="alert">{analysis.error}</div>}
        {page === 'dashboard' && !state.customers.length && !stateError && <section className="banner welcome"><div className="inline"><Activity size={20}/><div>
          <b>{t('Erste Daten hinzufügen','Add your first data')}</b><small>{t('Lege einen Kunden an oder sieh dir das Dashboard mit Beispieldaten an.','Create a customer or explore the dashboard using sample data.')}</small></div></div>
          <button className="button secondary" onClick={() => void operate(() => api('/demo','POST',{}),t('Demo geladen','Demo loaded'))}>{t('Demo laden','Load demo')}</button></section>}
        {renderPage()}
        <footer><span><CircleHelp size={13}/> {t('Lokale Analyse und Speicherung','Local analytics and storage')}</span><span>Social Tracker</span></footer>
      </main>
    </div>
    {add && <Dialog title={t('Neuer Kunde','New customer')} onClose={() => setAdd(false)}><CustomerForm
      groups={[...new Set(state.customers.map(customer => customer.group).filter(Boolean))]}
      t={t} operate={operate} close={() => {setAdd(false);nav('customers');}}/></Dialog>}
    {toast.text && <div className={'toast '+(toast.error ? 'failed' : '')} role={toast.error ? 'alert' : 'status'}>{toast.text}<button className="icon-btn" title={t('Schließen','Close')} onClick={() => setToast({text:''})}><X size={15}/></button></div>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<App/>);
