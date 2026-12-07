import ExcelJS from 'exceljs';
import { parse } from 'csv-parse/sync';
import type { Observation } from '../shared/model.ts';
import { row } from './validation.ts';

const headers = ['day','metric','value','status','currency'] as const;

export async function readImport(file: Uint8Array, extension: 'csv' | 'xlsx', accountId: string) {
  let records: Array<Record<string, unknown>>;
  if (extension === 'xlsx') {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(new Uint8Array(file).buffer);
    const sheet = book.worksheets[0];
    if (!sheet || sheet.rowCount > 20001 || sheet.columnCount > 128) throw new Error('Unsupported or oversized spreadsheet');
    const names = headers.filter(header => sheet.getRow(1).values?.toString().split(',').includes(header));
    if (!names.includes('day') || !names.includes('metric')) throw new Error('Expected day and metric columns');
    const columns = new Map<string, number>();
    sheet.getRow(1).eachCell((cell, index) => columns.set(cell.text.trim(), index));
    records = [];
    for (let index = 2; index <= sheet.rowCount; index++) {
      const line = sheet.getRow(index);
      if (!line.hasValues) continue;
      records.push(Object.fromEntries(names.map(header => [header, line.getCell(columns.get(header)!).value])));
    }
  } else {
    const content = Buffer.from(file).toString('utf8');
    const firstLine = content.split(/\r?\n/,1)[0];
    records = parse(content, { columns: true, bom: true, trim: true, skip_empty_lines: true,
      delimiter: firstLine.includes(';') ? ';' : ',', max_record_size: 10000 });
  }
  if (records.length > 20000) throw new Error('Maximum 20,000 rows per import');
  const items: Observation[] = [];
  const errors: Array<{ row: number; message: string }> = [];
  records.forEach((record, index) => {
    const value = record.value;
    const missing = value === '' || value === null || value === undefined;
    const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim()
      ? Number(value.replace(',','.')) : NaN;
    const result = row.safeParse({ accountId, day: record.day instanceof Date ? record.day.toISOString().slice(0,10) : record.day,
      metric: record.metric, value: missing ? null : number, status: record.status || (missing ? 'missing' : 'observed'),
      currency: record.currency || '' });
    if (result.success) items.push({ ...result.data, source: 'import' });
    else errors.push({ row: index + 2, message: result.error.issues.map(issue => [issue.path.join('.'),issue.message].filter(Boolean).join(' ')).join(', ') });
  });
  return { items, errors, count: items.length };
}

export async function exportRows(rows: Array<Record<string, unknown>>, extension: 'csv' | 'xlsx') {
  const columns = ['accountId', 'platform', 'handle', ...headers,'source'];
  if (extension === 'xlsx') {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Observations');
    sheet.addRow(columns);
    for (const row of rows) sheet.addRow(columns.map(key => row[key] ?? null));
    sheet.views = [{ state: 'frozen', ySplit: 1 }];
    return Buffer.from(await book.xlsx.writeBuffer());
  }
  const cell = (value: unknown) => {
    let literal = String(value ?? '');
    if (typeof value === 'string' && /^[\s]*[=+@-]|^[\t\r\n]/.test(value)) literal = "'" + literal;
    return '"' + literal.replaceAll('"','""') + '"';
  };
  return Buffer.from('\uFEFF' + [columns.join(','),...rows.map(row => columns.map(key => cell(row[key])).join(','))].join('\r\n'));
}
