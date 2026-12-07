import PDFDocument from 'pdfkit';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { analyze } from './analysis.ts';
import { metricLabel, sourceLabel, type Customer, type ReportOptions } from '../shared/model.ts';

const chartColors = ['#7657e8','#39b9aa','#f1a250','#ee76ac','#4f7cef','#9a7ba6'];

export async function makePdf(db: DatabaseSync, options: ReportOptions): Promise<Buffer> {
  const analysis = analyze(db, options);
  const customer = options.customerId ? db.prepare("SELECT * FROM customers WHERE workspace='local' AND id=?").get(options.customerId) as unknown as Customer | undefined : undefined;
  const de = options.language === 'de';
  const t = (german: string, english: string) => de ? german : english;
  const number = new Intl.NumberFormat(de ? 'de-DE' : 'en-US', { maximumFractionDigits: 2 });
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
    .text([customer?.name,options.platform,options.start + '  -  ' + options.end].filter(Boolean).join('   |   '));
  doc.text(t('Vergleich','Comparison') + ': ' + analysis.query.compareStart + '  -  ' + analysis.query.compareEnd);
  doc.text(t('Erstellt','Generated') + ': ' + new Date().toISOString());
  doc.moveDown();
  for (const metric of options.metrics) {
    const stat = analysis.summary[metric];
    if (doc.y > doc.page.height - 105) doc.addPage();
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#25243e').text(metricLabel(metric,options.language) + ':  '
      + (stat.value === null ? t('Nicht verfügbar','Unavailable') : number.format(stat.value) + (stat.currency ? ' ' + stat.currency : metric === 'engagement' ? '%' : '')));
    const { observed, expected, missing, pending, restricted, unavailable } = stat.coverage;
    const label = t('Abdeckung','Coverage');
    const changes = stat.difference === null ? '' : '   |   ' + t('Änderung','Change') + ': ' + number.format(stat.difference)
      + (stat.change === null ? '' : ' (' + number.format(stat.change) + '%)');
    doc.font('Helvetica').fontSize(9).fillColor('#535370').text(label + ': ' + observed + '/' + expected + changes);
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
    const max = Math.max(1,...values.map(value => value ?? 0));
    const step = width / Math.max(1,values.length);
    doc.moveTo(45,top+height).lineTo(45+width,top+height).strokeColor('#cdd0dc').stroke();
    let previous: [number,number] | undefined;
    values.forEach((value,index) => {
      if (value === null) { previous = undefined; return; }
      const x = 45 + step * (index+0.5);
      const h = value/max*height;
      if (options.chart === 'bar') doc.rect(x-step*0.36,top+height-h,step*0.72,Math.max(h,0.6)).fill(options.color);
      else {
        const y = top+height-h;
        if (previous) doc.moveTo(...previous).lineTo(x,y).lineWidth(1.7).strokeColor(options.color).stroke();
        doc.circle(x,y,Math.min(2,step/3)).fill(options.color);
        previous = [x,y];
      }
    });
  }
  doc.font('Helvetica').fontSize(8).fillColor('#55546f').text(
    t('Lücken bleiben leer. Plattformen können Aufrufe unterschiedlich zählen.','Gaps are left blank. Platforms may count views differently.'),
    45,top+height+14,{width});
  doc.end();
  return buffer;
}

export async function archiveReport(db: DatabaseSync, options: ReportOptions, delivery = 'archived', reportId: string = randomUUID()) {
  const existing = db.prepare("SELECT id FROM reports WHERE workspace='local' AND id=?").get(reportId);
  if (!existing) db.prepare("INSERT INTO reports VALUES (?,'local',?,?,?,?,?,?)")
    .run(reportId, options.title, options.start, options.end, new Date().toISOString(), delivery, await makePdf(db, options));
  return reportId;
}
