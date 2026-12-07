import { z } from 'zod';
import { compareModes, metrics, platforms, reportTitle, statuses } from '../shared/model.ts';

export const id = z.uuid();
export const name = z.string().trim().min(1).max(120);
export const color = z.string().regex(/^#[0-9a-f]{6}$/i);
export const day = z.iso.date();
export const platform = z.enum(platforms);
export const metric = z.enum(Object.keys(metrics) as [keyof typeof metrics, ...(keyof typeof metrics)[]]);
export const scope = z.object({
  start: day, end: day, compareStart: day.optional(), compareEnd: day.optional(),
  compareMode: z.enum(compareModes).optional(),
  customerId: id.optional(), customerGroup:z.string().trim().min(1).max(80).optional(),
  accountId: id.optional(), platform: platform.optional(),
  compareCustomerId: id.optional(), compareAccountId: id.optional(), comparePlatform: platform.optional(),
});
export function checkRange(query: z.infer<typeof scope>) {
  if (query.compareMode === 'custom' && (!query.compareStart || !query.compareEnd)) return false;
  const windows = [[query.start, query.end], [query.compareStart, query.compareEnd]];
  return windows.every(([start, end]) => !start && !end || !!start && !!end
    && start <= end && Date.parse(end) - Date.parse(start) <= 366 * 86400000);
}
export const reportOptions = scope.extend({
  title: name.optional(), metrics: z.array(metric).min(1).max(Object.keys(metrics).length), chart: z.enum(['area','bar','donut']).default('area'),
  metricCharts:z.partialRecord(metric,z.enum(['area','bar'])).optional(),overviewChart:z.boolean().optional(),
  color, language: z.enum(['de','en']), layout: z.enum(['standard','compact']),
}).refine(checkRange, 'Invalid date range')
  .refine(value => !value.customerGroup || !value.customerId && !value.accountId, 'Choose a customer group or a single customer or account')
  .refine(value => Object.keys(value.metricCharts ?? {}).every(key => value.metrics.includes(key as typeof value.metrics[number])),
    'Chart metrics must be selected for the report')
  .transform(value => ({...value,title:value.title ?? reportTitle(value.language)}));
export const row = z.object({
  accountId: id, day, metric: metric.exclude(['engagement']), value: z.number().finite().nonnegative().nullable(),
  currency: z.string().regex(/^([A-Z]{3})?$/).default(''), status: z.enum(statuses),
}).refine(row => (row.status === 'observed') === (row.value !== null), 'Status and value disagree')
  .refine(row => row.metric === 'revenue' ? !!row.currency : !row.currency, 'Currency is required for revenue only');
export const logo = z.string().max(350000).regex(/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/)
  .refine(value => {
    const bytes = Buffer.from(value.split(',')[1], 'base64');
    return value.startsWith('data:image/png') ? bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))
      : bytes.subarray(0,3).equals(Buffer.from('ffd8ff','hex'));
  });
export const httpUrl = z.url({ protocol: /^https?$/ });
