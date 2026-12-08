import { dayOffset, type Account, type Metric, type Observation, type Platform } from '../shared/model.ts';
import { type Period } from '../shared/periods.ts';
import { scheduledDay } from './schedule.ts';

export const youtubeReportingLagDays = 3;
export const youtubeDailyMetrics = {
  views:'views',likes:'likes',comments:'comments',shares:'shares',estimatedMinutesWatched:'watchMinutes',
  averageViewPercentage:'retention',subscribersGained:'subscribersGained',
} as const;
export const youtubeBatchDays = 366;
export const instagramBatchDays = 30;

// These YouTube metrics are non-negative additive counts in the basic channel reports.
export const youtubeTotalMetrics = {
  views:'views',likes:'likes',comments:'comments',shares:'shares',watchMinutes:'estimatedMinutesWatched',
  subscribersGained:'subscribersGained',
} as const;
export type YouTubeTotalMetric = keyof typeof youtubeTotalMetrics;
export const isYouTubeTotalMetric = (metric:Metric):metric is YouTubeTotalMetric => Object.hasOwn(youtubeTotalMetrics,metric);

export function creationDay(account:Pick<Account,'platform'|'createdAt'>) {
  if (!account.createdAt) return undefined;
  return account.platform === 'YouTube' ? scheduledDay(account.createdAt,'America/Los_Angeles') : account.createdAt.slice(0,10);
}

export function dailyHistory(platform:Platform, now = new Date()) {
  if (platform === 'YouTube') {
    const date = scheduledDay(now.toISOString(),'America/Los_Angeles');
    return {start:'2005-04-23',end:dayOffset(date,-1),pendingFrom:dayOffset(date,-youtubeReportingLagDays)};
  }
  if (platform === 'Instagram') {
    const date = now.toISOString().slice(0,10);
    return {start:dayOffset(date,-90),end:dayOffset(date,-1),pendingFrom:dayOffset(date,-1)};
  }
}

export function youtubeVerificationRange(account:Account,period:Period,bounds = dailyHistory('YouTube')!,created = creationDay(account)) {
  if (account.platform !== 'YouTube' || !account.externalId || !created || period.end >= bounds.pendingFrom) return;
  const start = created > period.start ? created : period.start;
  if (start >= bounds.start && start <= period.end) return {start,end:period.end};
}

export function providerMetrics(platform:Platform, monetary = true):Observation['metric'][] {
  if (platform === 'YouTube') return [...Object.values(youtubeDailyMetrics),...(monetary ? ['revenue' as const] : [])];
  return platform === 'Instagram' ? ['reach'] : [];
}

export function limitHistory(request:Period, bounds:Period):Period {
  return {start:request.start < bounds.start ? bounds.start : request.start,end:request.end > bounds.end ? bounds.end : request.end};
}

export function supportedHistoryMetric(platform:Platform, metric:Metric) {
  if (metric === 'engagement') return platform === 'YouTube';
  if (metric === 'followers') return platform === 'Instagram' || platform === 'Facebook' || platform === 'YouTube';
  return providerMetrics(platform).includes(metric);
}
