import ExcelJS from 'exceljs';
import { parse } from 'csv-parse/sync';
import { observationFields as headers, type ImportMapping, type Observation, type ObservationField } from '../shared/model.ts';
import { row } from './validation.ts';

type Table = { columns: string[]; rows: Array<{ line: number; cells: unknown[] }> };
type Format = 'csv' | 'xlsx';

function csvTable(file: Uint8Array, inspect: boolean): Table {
  const content = Buffer.from(file).toString('utf8');
  const options = { bom: true, trim: true, skip_empty_lines: true, max_record_size: 10000 };
  // Select using the parsed header, so a semicolon inside a quoted label is safe.
  const delimiters = [',', ';', '\t'].flatMap(delimiter => {
    try {
      const [header] = parse(content, { ...options, delimiter, to: 1 }) as string[][];
      return [{delimiter,columnCount:header?.length ?? 0}];
    } catch { return []; }
  });
  if (!delimiters.length) throw new Error('Invalid header');
  const {delimiter} = delimiters.sort((a,b) => b.columnCount - a.columnCount)[0];
  const records = parse(content, {...options,delimiter,relax_column_count:true,info:true,to:inspect ? 1 : 20002}) as unknown as
    Array<{record: string[]; info: {lines: number}}>;
  const [header, ...body] = records;
  return {columns:header?.record ?? [],rows:body.map(({record,info}) => ({line:info.lines,cells:record}))};
}

async function xlsxTable(file: Uint8Array, inspect: boolean): Promise<Table> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(new Uint8Array(file).buffer);
  const sheet = book.worksheets[0];
  if (!sheet || sheet.rowCount > 20001 || sheet.columnCount > 128) throw new Error('Unsupported or oversized spreadsheet');
  const columns = Array.from({length:sheet.columnCount},(_,index) => sheet.getRow(1).getCell(index+1).text.trim());
  const rows: Table['rows'] = [];
  if (!inspect) {
    for (let line = 2; line <= sheet.rowCount; line++) {
      const current = sheet.getRow(line);
      if (current.hasValues) rows.push({line,cells:Array.from({length:columns.length},(_,index) => current.getCell(index+1).value)});
    }
  }
  return {columns,rows};
}

async function table(file: Uint8Array, format: Format, inspect = false) {
  const result = format === 'csv' ? csvTable(file,inspect) : await xlsxTable(file,inspect);
  if (!result.columns.length || result.columns.length > 128 || result.rows.length > 20000)
    throw new Error('Unsupported table size');
  return result;
}

export async function inspectImport(file: Uint8Array, format: Format) {
  const {columns} = await table(file,format,true);
  return columns.map(column => column.trim().slice(0,200));
}

function importDate(input: unknown) {
  if (input instanceof Date && Number.isFinite(input.getTime())) return input.toISOString().slice(0,10);
  if (typeof input !== 'string') return input;
  const local = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(input.trim());
  return local ? local[3] + '-' + local[2].padStart(2,'0') + '-' + local[1].padStart(2,'0') : input.trim();
}

function importValue(input: unknown) {
  if (input === null || input === undefined || typeof input === 'string' && !input.trim()) return null;
  if (typeof input === 'number') return input;
  // Ambiguous thousands separators are deliberately unsupported.
  return typeof input === 'string' && /^\d+(?:[.,]\d+)?(?:e[+-]?\d+)?$/i.test(input.trim())
    ? Number(input.trim().replace(',','.')) : NaN;
}

export async function readImport(file: Uint8Array, format: Format, accountId: string, mapping?: ImportMapping) {
  const {columns,rows} = await table(file,format);
  const resolved: ImportMapping = mapping ?? {
    mode:'long', columns:Object.fromEntries(headers.map(field => [field,columns.findIndex(column => column.trim() === field)]).filter(([,index]) => Number(index) >= 0)),
  };
  const used = resolved.mode === 'long' ? Object.values(resolved.columns) : [resolved.day,...Object.values(resolved.columns)];
  if (used.some(index => index < 0 || index >= columns.length) || new Set(used).size !== used.length
    || resolved.mode === 'long' && (resolved.columns.day === undefined || resolved.columns.metric === undefined
      || resolved.columns.value === undefined && resolved.columns.status === undefined)
    || resolved.mode === 'wide' && !Object.keys(resolved.columns).length)
    throw new Error('Choose unique columns for the required fields');
  const items: Observation[] = [];
  const errors: Array<{ row: number; message: string }> = [];

  function add(line: number, input: { day: unknown; metric: unknown; value: unknown; status?: unknown; currency?: unknown }) {
    const value = importValue(input.value);
    const result = row.safeParse({accountId,day:importDate(input.day),metric:input.metric,value,
      status:input.status || (value === null ? 'missing' : 'observed'),
      currency:typeof input.currency === 'string' ? input.currency.trim().toUpperCase() : input.currency ?? ''});
    if (result.success) items.push({ ...result.data, source: 'import' });
    else errors.push({row:line,message:result.error.issues.map(issue => [issue.path.join('.'),issue.message].filter(Boolean).join(' ')).join(', ')});
  }

  for (const {line,cells} of rows) {
    if (cells.length > columns.length) { errors.push({row:line,message:'Too many cells for the header'}); continue; }
    if (resolved.mode === 'long') {
      const cell = (field: ObservationField) => cells[resolved.columns[field] ?? -1];
      add(line,{day:cell('day'),metric:cell('metric'),value:cell('value'),status:cell('status'),currency:cell('currency')});
      continue;
    }
    for (const [metric,index] of Object.entries(resolved.columns)) {
      if (importValue(cells[index]) === null) continue;
      add(line,{day:cells[resolved.day],metric,value:cells[index],currency:metric === 'revenue' ? resolved.currency : ''});
    }
  }
  return {items,errors,count:items.length};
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
