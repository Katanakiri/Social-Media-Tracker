export const platforms = ['YouTube', 'Instagram', 'TikTok', 'Facebook', 'LinkedIn', 'X', 'Twitch', 'Threads', 'Other'] as const;
export type Platform = typeof platforms[number];
export type Language = 'de' | 'en';
export const metrics = {
  views: ['Aufrufe', 'Views', 'flow'],
  clicks: ['Klicks', 'Clicks', 'flow'],
  likes: ['Likes', 'Likes', 'flow'],
  comments: ['Kommentare', 'Comments', 'flow'],
  shares: ['Geteilt', 'Shares', 'flow'],
  followers: ['Follower', 'Followers', 'stock'],
  subscribersGained: ['Neue Abos / Follows', 'New subscribers / followers', 'flow'],
  impressions: ['Impressionen', 'Impressions', 'flow'],
  reach: ['Reichweite', 'Reach', 'stock'],
  watchMinutes: ['Wiedergabezeit (Min.)', 'Watch time (min)', 'flow'],
  retention: ['Zuschauerbindung (%)', 'Audience retention (%)', 'stock'],
  revenue: ['Geschätzte Erlöse', 'Estimated revenue', 'flow'],
  engagement: ['Engagement-Rate', 'Engagement rate', 'derived'],
} as const;
export type Metric = keyof typeof metrics;
export type Chart = 'area' | 'bar' | 'donut';
export const defaults: Metric[] = ['views', 'likes', 'comments', 'shares'];
export const statuses = ['observed', 'missing', 'pending', 'restricted', 'unavailable', 'notReturned'] as const;
export type Status = typeof statuses[number];
export type Source = 'api' | 'import' | 'manual' | 'demo';
export interface Customer { id: string; name: string; group: string; logo: string | null; color: string; demo: number; email: string }
export interface Account {
  id: string; customerId: string; platform: Platform; handle: string; demo: number;
  lastSync: string | null; connectionStatus: string | null; connectionError: string | null;
  nextSync?: string | null; quota: string | null; connectionLabel?: string | null;
  externalId?: string | null; connectionImage?: string | null;
  createdAt?: string | null;
  monitoring?: number;
}
export interface PublicChannel {
  id:string; label:string; photo?:string;
}
export interface PublicSnapshot {
  capturedAt:number; views:number|null; subscribers:number|null; videos:number|null;
}
export interface PublicMonitoringRow {
  accountId:string; channelId:string; label:string; customer:string; lastSync:string|null;
  current:PublicSnapshot|null; previous:PublicSnapshot|null; latest:PublicSnapshot|null;
  publishedVideos:number; oldestVideoAt:number|null;
}
export interface Observation {
  accountId: string; day: string; metric: Exclude<Metric, 'engagement'>; value: number | null;
  status: Status; currency: string; source: Source;
}
export const observationFields = ['day','metric','value','status','currency'] as const;
export type ObservationField = typeof observationFields[number];
export type ImportMapping = { mode: 'long'; columns: Partial<Record<ObservationField, number>> }
  | { mode: 'wide'; day: number; columns: Partial<Record<Observation['metric'], number>>; currency?: string };
export interface Content {
  id: string; accountId: string; title: string; kind: string; published: string;
  url: string; views: number | null; likes: number | null; comments: number | null; shares: number | null;
}
export interface Query {
  start: string; end: string; compareStart?: string; compareEnd?: string;
  compareMode?: CompareMode;
  customerId?: string; customerGroup?: string; platform?: Platform; accountId?: string;
  compareCustomerId?: string; comparePlatform?: Platform; compareAccountId?: string;
}
export const compareModes = ['previous','month','year','custom'] as const;
export type CompareMode = typeof compareModes[number];
export interface DailyAverage { value: number | null; days: number; expected: number }
export interface HistoryProgress {
  id: string; status: 'queued'|'running'|'done'; completed:number; total:number; failed:number;
  current?:{account:string;start:string;end:string};
  metadataUpdated?:boolean;
  uploads?:{pages:number;entries:number;videos:number;paused?:boolean;retryAt?:number};
}
export interface Summary {
  value: number | null; previous: number | null; difference: number | null; change: number | null; currency: string;
  previousCurrency: string; previousCoverage: Summary['coverage'];
  daily: DailyAverage | null; previousDaily: DailyAverage | null;
  dailyDifference: number | null; dailyChange: number | null;
  limitation?: 'mixedCurrency' | 'nonAdditive';
  comparisonLimitation?: 'accountLifetime';
  coverage: { observed: number; expected: number; missing: number; pending: number; restricted: number; unavailable: number;
    beforeCreation:number; zeroDays:number; notReturned:number; totalVerified?:boolean };
  sources: Source[];
}
export interface MonthSummary {
  start: string; end: string;
  metrics: Record<Metric, {value:number | null; daily:DailyAverage | null; currency:string; complete:boolean}>;
}
export interface Analysis {
  query: Query; summary: Record<Metric, Summary>; series: Array<{ day: string } & Partial<Record<Metric, number | null>>>;
  accounts: Array<Account & { customer: string; views: Summary; likes: Summary; followers: Summary }>;
  byPlatform: Array<{ name: Platform; value: number | null; complete: boolean }>;
  months: MonthSummary[];
  yearRanges?: MonthSummary[];
  publicMonitoring:PublicMonitoringRow[];
}
export const catchupModes = ['archive', 'latest', 'all', 'review', 'skip'] as const;
export type Catchup = typeof catchupModes[number];
export type MetricCharts = Partial<Record<Metric,Exclude<Chart,'donut'>>>;
export interface ReportOptions extends Query {
  title: string; metrics: Metric[]; chart: Chart; metricCharts?: MetricCharts; overviewChart?: boolean;
  color: string; language: Language; layout: 'standard' | 'compact';
}
export interface ReportTemplate extends ReportOptions { id: string }
export interface Report { id: string; title: string; start: string; end: string; created: string; delivery: string; customerIds?: string[];
  publicExpiresAt?:number|null }
export const incompleteTotal = (coverage:Summary['coverage']) => coverage.observed < coverage.expected && !coverage.totalVerified;
export const isPartialValue = (value:number|null|undefined, coverage:Summary['coverage']|undefined) =>
  value != null && !!coverage && incompleteTotal(coverage);
export const reportTitle = (language:Language) => language === 'de' ? 'Social-Media-Bericht' : 'Social Media Report';
export const dayOffset = (day: string, offset: number) => new Date(Date.parse(day + 'T00:00:00Z') + offset * 86400000).toISOString().slice(0, 10);
export const today = () => new Date().toISOString().slice(0, 10);
export const dashboardRange = (): Query => ({ start: dayOffset(today(), -30), end: dayOffset(today(), -1) });
export const metricLabel = (metric: Metric, language: Language) => metrics[metric][language === 'de' ? 0 : 1];
export function dailyBaseline(stat:Summary) {
  const previous = stat.previousDaily;
  return !stat.comparisonLimitation && previous && previous.days === previous.expected && stat.currency === stat.previousCurrency ? previous.value : null;
}
export const sourceLabel = (source: Source, language: Language) => ({
  api:'API', demo:'Demo', import:'Import', manual:language === 'de' ? 'Manuell' : 'Manual',
})[source];
