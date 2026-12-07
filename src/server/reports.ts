import PDFDocument from 'pdfkit';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { accountList, analyze } from './analysis.ts';
import { metricLabel, sourceLabel, type Customer, type Query, type ReportOptions } from '../shared/model.ts';

const chartColors = ['#7657e8','#39b9aa','#f1a250','#ee76ac','#4f7cef','#9a7ba6'];

export async function makePdf(db: DatabaseSync, options: ReportOptions): Promise<Buffer> {
  const analysis = analyze(db, options);
  const customer = options.customerId ? db.prepare("SELECT * FROM customers WHERE workspace='local' AND id=?").get(options.customerId) as unknown as Customer | undefined : undefined;
  const de = options.language === 'de';
  const t = (german: string, english: string) => de ? german : english;
  const number = new Intl.NumberFormat(de ? 'de-DE' : 'en-US', { maximumFractionDigits: 2 });
  const date = new Intl.DateTimeFormat(de ? 'de-DE' : 'en-US', { timeZone:'UTC', month:'short', day:'numeric' });
  const scopeName = (scope: Partial<Query>) => {
    const accounts = scope.accountId ? accountList(db,scope) : [];
    if (accounts.length) {
      const {customer,platform,handle} = accounts[0];
      return [customer,platform,handle].join(' / ');
    }
    if (scope.accountId) return t('Kein Account in der Auswahl','No account in selection');
    const client = scope.customerId ? db.prepare("SELECT name FROM customers WHERE workspace='local' AND id=?").get(scope.customerId) : undefined;
    if (scope.customerId && !client) return t('Kein Kunde in der Auswahl','No customer in selection');
    return [client?.name,scope.platform].filter(Boolean).join(' / ') || t('Alle Kunden','All customers');
  };
  const primaryName = scopeName(options);
  const compareName = options.compareCustomerId || options.comparePlatform || options.compareAccountId
    ? scopeName({customerId:options.compareCustomerId,platform:options.comparePlatform,accountId:options.compareAccountId}) : primaryName;
  const doc = new PDFDocument({ size: 'A4', margin: 45, info: { Title: options.title, Creator: 'Social Media Tracker' } });
  const pieces: Buffer[] = [];
  const buffer = new Promise<Buffer>((resolve,reject) => {
    doc.on('data', chunk => pieces.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(pieces)));
    doc.on('error', reject);
  });
  const width = doc.page.width - 90;
  doc.rect(0,0,doc.page.width,9).fill(options.color);
  if (customer?.logo) {
    try { doc.image(Buffer.from(customer.logo.split(',')[1],'base64'), doc.page.width - 100, 34, {fit:[55,40]}); }
    catch { /* Older imports may contain an image unsupported by PDFKit. */ }
  }
  doc.font('Helvetica-Bold').fillColor(options.color).fontSize(10).text('SOCIAL MEDIA TRACKER');
  doc.moveDown().fontSize(25).fillColor('#202039').text(options.title,{width:width-60});
  doc.moveDown(0.35).font('Helvetica').fontSize(10).fillColor('#55546f')
    .text(primaryName + '   |   ' + options.start + '  -  ' + options.end);
  doc.text(t('Vergleich','Comparison') + ': ' + compareName + '   |   ' + analysis.query.compareStart + '  -  ' + analysis.query.compareEnd);
  doc.text(t('Erstellt','Generated') + ': ' + new Date().toISOString());
  doc.moveDown();
  for (const metric of options.metrics) {
    const stat = analysis.summary[metric];
    if (doc.y > doc.page.height - 105) doc.addPage();
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#25243e').text(metricLabel(metric,options.language) + ':  '
      + (stat.value === null ? t('Nicht verfügbar','Unavailable') : number.format(stat.value) + (stat.currency ? ' ' + stat.currency : metric === 'engagement' ? '%' : '')));
    const { observed, expected, missing, pending, restricted, unavailable } = stat.coverage;
    const label = t('Abdeckung','Coverage');
    const changes = stat.difference === null ? '   |   ' + t('Keine belastbare Änderung','No reliable change') : '   |   ' + t('Änderung','Change') + ': ' + number.format(stat.difference)
      + (stat.change === null ? '' : ' (' + number.format(stat.change) + '%)');
    const previous = stat.previous === null ? t('Nicht verfügbar','Unavailable') : number.format(stat.previous)
      + (stat.previousCurrency ? ' ' + stat.previousCurrency : metric === 'engagement' ? '%' : '');
    doc.font('Helvetica').fontSize(9).fillColor('#535370').text(label + ': ' + observed + '/' + expected);
    doc.text(t('Vergleichswert','Comparison value') + ': ' + previous + ' (' + label + ' '
      + stat.previousCoverage.observed + '/' + stat.previousCoverage.expected + ')' + changes);
    const gaps = [[missing,t('fehlend','missing')],[pending,t('ausstehend','pending')],
      [restricted,t('eingeschränkt','restricted')],[unavailable,t('nicht verfügbar','unavailable')]].filter(([value]) => !!value);
    if (gaps.length) doc.text(gaps.map(([value, name]) => value + ' ' + name).join('   |   '));
    if (stat.limitation) doc.text(stat.limitation === 'mixedCurrency' ? t('Mehrere Währungen','Multiple currencies') : t('Keine Gesamtsumme','No combined total'));
    if (stat.sources.length) doc.text(t('Quellen','Sources') + ': ' + stat.sources.map(source => sourceLabel(source,options.language)).join(', '));
    doc.moveDown(options.layout === 'compact' ? 0.3 : 0.8);
  }
  if (doc.y > doc.page.height - 235) doc.addPage();
  const key = options.chart === 'donut' ? 'views' : options.metrics[0];
  doc.font('Helvetica-Bold').fontSize(11).fillColor('#25243e').text(metricLabel(key, options.language));
  const top = doc.y + 12;
  const height = 125;
  if (options.chart === 'donut') {
    const available = analysis.byPlatform.filter(item => item.complete && item.value !== null);
    const total = available.reduce((sum,item) => sum + item.value!,0);
    if (total && available.length === analysis.byPlatform.length) {
      let angle = -Math.PI / 2;
      available.forEach((item,index) => {
        const color = chartColors[index % chartColors.length];
        const span = item.value! / total * Math.PI * 2;
        if (span > 0) {
          const points = Math.max(2,Math.ceil(span * 20));
          doc.moveTo(110,top+58);
          for (let step=0; step<=points; step++) {
            const arc = angle + span * step / points;
            doc.lineTo(110+54*Math.cos(arc),top+58+54*Math.sin(arc));
          }
          doc.closePath().fill(color);
        }
        angle += span;
        doc.circle(190, top+8+index*14, 3).fill(color);
        doc.font('Helvetica').fontSize(9).fillColor('#25243e').text(item.name + '   ' + number.format(item.value!), 202, top+3+index*14);
      });
      doc.circle(110,top+58,30).fill('#ffffff');
    } else doc.font('Helvetica').fontSize(9).text(t('Keine vollständigen Anteile verfügbar','Complete shares unavailable'));
  } else {
    const values = analysis.series.map(point => point[key] ?? null);
    if (!values.some(value => value !== null)) {
      doc.font('Helvetica').fontSize(9).text(t('Keine vollständigen Tageswerte im Zeitraum','No complete daily values in this range'));
    } else {
      const left = 95, right = 45+width;
      const max = Math.max(...values.map(value => value ?? 0));
      const step = (right-left) / values.length;
      const position = (index:number) => left + step * (index+0.5);
      for (const fraction of max > 0 ? [0,0.5,1] : [0]) {
        const y = top+height-fraction*height;
        doc.moveTo(left,y).lineTo(right,y).lineWidth(0.5).strokeColor('#cdd0dc').stroke();
        doc.font('Helvetica').fontSize(8).fillColor('#535370').text(number.format(max*fraction),45,y-4,{width:44,align:'right',lineBreak:false});
      }
      let previous: [number,number] | undefined;
      values.forEach((value,index) => {
        if (value === null) { previous = undefined; return; }
        const x = position(index);
        const h = max ? value/max*height : 0;
        if (options.chart === 'bar') {
          const bar = Math.min(step*0.72,35);
          doc.rect(x-bar/2,top+height-h,bar,Math.max(h,0.6)).fill(options.color);
        } else {
          const y = top+height-h;
          if (previous) doc.moveTo(...previous).lineTo(x,y).lineWidth(1.7).strokeColor(options.color).stroke();
          doc.circle(x,y,Math.min(2,step/3)).fill(options.color);
          previous = [x,y];
        }
      });
      for (const index of new Set([0,Math.floor(values.length/2),values.length-1])) {
        doc.font('Helvetica').fontSize(8).fillColor('#535370').text(date.format(new Date(analysis.series[index].day)),
          Math.max(left-16,Math.min(position(index)-35,right-70)),top+height+6,{width:70,align:'center',lineBreak:false});
      }
    }
  }
  doc.font('Helvetica').fontSize(8).fillColor('#55546f').text(
    t('Lücken bleiben leer. Plattformen können Aufrufe unterschiedlich zählen.','Gaps are left blank. Platforms may count views differently.'),
    45,top+height+24,{width});
  doc.end();
  return buffer;
}

export async function archiveReport(db: DatabaseSync, options: ReportOptions, delivery = 'archived', reportId: string = randomUUID()) {
  const existing = db.prepare("SELECT id FROM reports WHERE workspace='local' AND id=?").get(reportId);
  if (!existing) db.prepare("INSERT INTO reports VALUES (?,'local',?,?,?,?,?,?)")
    .run(reportId, options.title, options.start, options.end, new Date().toISOString(), delivery, await makePdf(db, options));
  return reportId;
}
