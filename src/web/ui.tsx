import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, Facebook, Instagram, Linkedin, Music2, Twitch, Youtube, AtSign, Globe2, X as XIcon } from 'lucide-react';
import { isPartialValue, type Language, type Metric, type Platform, type Summary } from '../shared/model.ts';

export type Translate = (de: string, en: string) => string;
export const colors: Record<Platform,string> = {YouTube:'#fa627b',Instagram:'#a477ed',TikTok:'#31baa9',Facebook:'#668cf0',
  LinkedIn:'#537ded',X:'#87849b',Threads:'#a584df',Twitch:'#9664ef',Other:'#e29b5f'};
const icons = {YouTube:Youtube,Instagram,TikTok:Music2,Facebook,LinkedIn:Linkedin,X:XIcon,Threads:AtSign,Twitch,Other:Globe2};
export const isSafeUrl = (value:string) => /^https?:\/\//i.test(value);
export const format = (n: number | null | undefined, lang: Language, compact = false) => n == null ? '—'
  : new Intl.NumberFormat(lang === 'de' ? 'de-DE' : 'en-US',{notation:compact ? 'compact' : 'standard',maximumFractionDigits:compact ? 1 : 2}).format(n);
export const shortDate = (value: string, lang: Language) =>
  new Intl.DateTimeFormat(lang === 'de' ? 'de-DE' : 'en-US',{month:'short',day:'numeric',timeZone:'UTC'}).format(new Date(value));

export function amount(stat: Summary | undefined, metric: Metric, lang: Language, compact = false) {
  if (stat?.value == null) return '—';
  const qualifier = isPartialValue(stat.value,stat.coverage) ? (lang === 'de' ? 'Teilwert ' : 'Partial ') : '';
  return qualifier + format(stat.value,lang,compact) + (stat.currency ? ' ' + stat.currency : metric === 'engagement' ? '%' : '');
}

export function PlatformIcon({platform}:{platform:Platform}) {
  const Icon = icons[platform];
  return <span className="platform-icon" style={{color:colors[platform],background:colors[platform]+'1d'}}><Icon size={16}/></span>;
}

export function Change({stat,lang,t,perDay=false}:{stat?:Summary;lang:Language;t:Translate;perDay?:boolean}) {
  const difference = perDay ? stat?.dailyDifference : stat?.difference;
  const change = perDay ? stat?.dailyChange : stat?.change;
  const prefix = perDay ? 'Ø ' : '';
  if (stat?.comparisonLimitation) return <span className="missing-text">{t('Account-Bestand geändert','Account lineup changed')}</span>;
  if (change == null) {
    return difference == null ? <span className="missing-text">{t('Kein Vergleich','No comparison')}</span>
      : <span className="change neutral">{prefix}{difference > 0 ? '+' : ''}{format(difference,lang)}</span>;
  }
  const up = change >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  const label = perDay ? t('Änderung pro Tag','Change per day') : t('Absolute Änderung','Absolute change');
  return <span className={'change ' + (up ? 'up' : 'down')} title={label+' · '+format(difference,lang)}>
    <Icon size={13}/>{prefix}{up ? '+' : ''}{format(change,lang)}%</span>;
}

export function Coverage({stat,t,previous=false}:{stat?:Summary;t:Translate;previous?:boolean}) {
  const coverage = previous ? stat?.previousCoverage : stat?.coverage;
  if (!coverage?.expected) return <span className="coverage missing-text">{coverage?.beforeCreation
    ? t('Vor Accounterstellung','Before account creation') : t('Keine Daten','No data')}</span>;
  const complete = coverage.expected === coverage.observed;
  const gaps: Array<[number,string]> = [[coverage.missing,t('fehlend','missing')],[coverage.pending,t('ausstehend','pending')],
    [coverage.restricted,t('eingeschränkt','restricted')],[coverage.unavailable,t('nicht verfügbar','unavailable')],
    [coverage.notReturned,t('ohne Tageswert','with no daily value')],
    [coverage.beforeCreation,t('vor Accounterstellung','before account creation')],[coverage.zeroDays,t('mit Wert 0','with recorded zero')]];
  const limitation = !previous && stat?.limitation === 'mixedCurrency' ? t('mehrere Währungen','multiple currencies')
    : !previous && stat?.limitation === 'nonAdditive' ? t('keine Gesamtsumme','no combined total') : '';
  const verified = coverage.totalVerified ? t('Summe durch YouTube bestätigt','Total verified by YouTube') : '';
  const detail = [verified,...gaps.filter(([count]) => count).map(([count,label]) => count+' '+label),limitation].filter(Boolean).join(' · ');
  return <span className={'coverage '+(complete ? '' : 'partial')} title={detail || t('Vollständige Datenabdeckung','Complete data coverage')}>
    <i/>{coverage.observed}/{coverage.expected} {t('erfasst','covered')}{detail && ' · '+detail}</span>;
}

export function Dialog({title,onClose,children}:{title:string;onClose:()=>void;children:ReactNode}) {
  useEffect(() => {
    const listener = (event:KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown',listener);
    return () => document.removeEventListener('keydown',listener);
  },[onClose]);
  return <div className="overlay" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="dialog" role="dialog" aria-modal="true" aria-label={title}>
      <div className="panel-title"><h2>{title}</h2><button className="icon-btn" type="button" onClick={onClose} aria-label="Close"><XIcon size={18}/></button></div>
      {children}
    </section>
  </div>;
}

export async function api<T>(path:string,method='GET',body?:unknown):Promise<T> {
  const response = await fetch('/api' + path,{method,headers:body === undefined ? undefined : {'Content-Type':'application/json'},
    body:body === undefined ? undefined : JSON.stringify(body)});
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || 'HTTP ' + response.status);
  }
  return response.json();
}

export async function fileData(file:File,max = 4_000_000) {
  if (file.size > max) throw new Error('File is too large');
  return new Promise<string>((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export function useResource<T>(url: string, version: number, enabled = true):{data?:T; loading:boolean; error?:string} {
  const [state,setState] = useState<{url:string;data?:T; loading:boolean; error?:string}>({url,loading:true});
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    setState(previous => ({url,data:previous.url === url ? previous.data : undefined,loading:true}));
    void api<T>(url).then(data => { if (current) setState({url,data,loading:false}); })
      .catch(error => { if (current) setState({url,error:error.message,loading:false}); });
    return () => { current = false; };
  },[url,version,enabled]);
  return state.url === url ? state : {loading:enabled};
}

export const form = (event:FormEvent<HTMLFormElement>) => { event.preventDefault(); return new FormData(event.currentTarget); };
export const field = (fields:FormData,name:string) => String(fields.get(name) ?? '').trim();
export const optionalNumber = (fields:FormData,name:string) => field(fields,name) === '' ? null : Number(field(fields,name));
