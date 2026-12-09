import PDFDocument from 'pdfkit';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { DatabaseSync } from 'node:sqlite';
import { accountList, analyze } from './analysis.ts';
import { dailyBaseline, metricLabel, metrics, sourceLabel, type Analysis, type Chart, type Customer, type Metric, type PublicMonitoringRow,
  type PublicSnapshot, type Query, type ReportOptions, type Summary } from '../shared/model.ts';
import { metricTrend } from '../shared/periods.ts';
import { transaction } from './store.ts';
import { publicReportVideos, storePublicReport } from './public-monitoring.ts';

const ink = '#18243b';
const muted = '#4c5d76';
const pale = '#f2f5fa';
const line = '#e0e6f0';
const chartColors = ['#7155db','#239b90','#e7923e','#d95684','#4a78dd','#86699f','#3683a0','#8c784a','#d26b55'];
const resolveFont = createRequire(import.meta.url).resolve;
const regularFont = resolveFont('@fontsource/inter/files/inter-latin-400-normal.woff');
const boldFont = resolveFont('@fontsource/inter/files/inter-latin-700-normal.woff');
type Doc = InstanceType<typeof PDFDocument>;
type Translate = (de:string,en:string)=>string;
type NumberFormats = {number:Intl.NumberFormat;compact:Intl.NumberFormat};

function text(doc:Doc, content:string, x:number, y:number, width:number, options: {
  size?:number; color?:string; bold?:boolean; height?:number; align?:'left'|'right'|'center';
} = {}) {
  doc.font(options.bold ? 'Inter bold' : 'Inter').fontSize(options.size ?? 10).fillColor(options.color ?? ink)
    .text(content,x,y,{width,height:options.height ?? 14,align:options.align,ellipsis:true});
}

function scopeName(db:DatabaseSync, scope:Partial<Query>, t:Translate) {
  if (scope.customerGroup) return [scope.customerGroup,scope.platform].filter(Boolean).join(' / ');
  if (scope.accountId) {
    const [account] = accountList(db,scope);
    return account ? [account.customer,account.platform,account.handle].join(' / ') : t('Kein Account in der Auswahl','No account in selection');
  }
  const customer = scope.customerId ? db.prepare("SELECT name FROM customers WHERE workspace='local' AND id=?").get(scope.customerId) : undefined;
  if (scope.customerId && !customer) return t('Kein Kunde in der Auswahl','No customer in selection');
  return [customer?.name,scope.platform].filter(Boolean).join(' / ') || t('Alle Kunden','All customers');
}

function metricValue(value:number | null, metric:Metric, currency:string, number:Intl.NumberFormat) {
  return value == null ? '—' : number.format(value) + (currency ? ' '+currency : metric === 'engagement' ? '%' : '');
}

function delta(value:number | null, number:Intl.NumberFormat, suffix:string = '') {
  return value == null ? '—' : (value > 0 ? '+' : '') + number.format(value) + suffix;
}

function reportFooter(doc:Doc, page:number, generated:string, t:Translate) {
  const y = doc.page.height-54;
  doc.moveTo(42,y).lineTo(doc.page.width-42,y).lineWidth(0.7).strokeColor(line).stroke();
  text(doc,'Social Media Tracker  /  '+t('Erstellt','Generated')+' '+generated,42,y+10,420,{size:8,color:muted});
  text(doc,String(page).padStart(2,'0'),doc.page.width-83,y+10,40,{size:9,color:muted,align:'right'});
}

type ReportChart = { kind:Chart; metric:Metric };

function selectedCharts(analysis:Analysis, options:ReportOptions):ReportChart[] {
  if (options.metricCharts || options.overviewChart !== undefined) {
    const plan:ReportChart[] = options.overviewChart ? [{kind:'donut',metric:'views'}] : [];
    for (const metric of new Set(options.metrics)) {
      const kind = options.metricCharts?.[metric];
      if (kind) plan.push({kind,metric});
    }
    return plan;
  }
  const metric = options.chart === 'donut' ? 'views'
    : options.metrics.find(key => metricTrend(analysis,key).points.some(point => point.value != null)) ?? options.metrics[0];
  return [{kind:options.chart,metric}];
}

function chart(doc:Doc, analysis:Analysis, options:ReportOptions, selection:ReportChart, t:Translate, formats:NumberFormats, x:number,y:number,width:number) {
  const {kind,metric} = selection;
  const {interval,points} = metricTrend(analysis,metric);
  const flow = metrics[metric][2] === 'flow';
  const title = kind === 'donut' ? t('Aufrufe je Plattform','Views by platform') : metricLabel(metric,options.language);
  const aggregation = interval === 'year' ? flow ? t('Ø erfasste Tage je Jahresabschnitt','Average of covered days per year interval') : t('Werte je Jahresabschnitt','Values by year interval')
    : interval === 'month' ? flow ? t('Ø erfasste Tage je Monat','Average of covered days per month') : t('Monatswerte','Monthly values')
    : t('Tageswerte','Daily values');
  const caption = kind === 'donut' ? t('Anteile im ausgewählten Zeitraum','Shares for the selected period')
    : (kind === 'bar' ? t('Balkendiagramm','Bar chart') : t('Liniendiagramm','Line chart')) + '  ·  '+aggregation;
  text(doc,title,x,y,width,{size:17,bold:true,height:23});
  text(doc,caption,x,y+25,width-165,{size:9,color:muted});
  const top = y+51;

  if (kind === 'donut') {
    const available = analysis.byPlatform.filter(item => item.complete && item.value !== null);
    const total = available.reduce((sum,item) => sum + item.value!,0);
    if (!total || available.length !== analysis.byPlatform.length) {
      text(doc,t('Keine vollständigen Anteile im Zeitraum verfügbar','No complete shares available for this period'),x,top+30,width,{color:muted});
      return;
    }
    const cx = x+105, cy = top+62, radius = 58;
    let angle = -Math.PI/2;
    available.forEach((item,index) => {
      const color = chartColors[index];
      const span = item.value!/total*Math.PI*2;
      if (span > 0) {
        const points = Math.max(2,Math.ceil(span*20));
        doc.moveTo(cx,cy);
        for (let step=0; step<=points; step++) {
          const arc = angle+span*step/points;
          doc.lineTo(cx+radius*Math.cos(arc),cy+radius*Math.sin(arc));
        }
        doc.closePath().fill(color);
      }
      angle += span;
      const row = top+index*14;
      doc.circle(x+210,row+4,3).fill(color);
      text(doc,item.name,x+221,row,145,{size:8});
      text(doc,formats.number.format(item.value!/total*100)+'%',x+366,row,width-366,{size:8,align:'right',bold:true});
    });
    doc.circle(cx,cy,34).fill('#ffffff');
    text(doc,formats.compact.format(total),cx-31,cy-7,62,{size:12,bold:true,align:'center'});
    return;
  }
  if (!points.some(point => point.value != null)) {
    text(doc,t('Keine vollständig erfassten Werte für dieses Diagramm','No fully covered values for this chart'),x,top+30,width,{color:muted});
    return;
  }

  const height = 115, left = x+48, right = x+width-9;
  const baseline = dailyBaseline(analysis.summary[metric]);
  const peak = Math.max(1,baseline ?? 0,...points.map(point => point.value ?? 0));
  const step = (right-left)/points.length;
  const position = (index:number) => left + step*(index+0.5);
  for (const fraction of [0,0.5,1]) {
    const tickY = top+height*(1-fraction);
    doc.moveTo(left,tickY).lineTo(right,tickY).lineWidth(0.6).strokeColor(line).stroke();
    text(doc,formats.compact.format(peak*fraction),x,tickY-5,41,{size:8,color:muted,align:'right'});
  }
  if (baseline !== null) {
    const level = top+height*(1-baseline/peak);
    doc.moveTo(left,level).lineTo(right,level).lineWidth(1).dash(4,{space:3}).strokeColor('#677998').stroke().undash();
    text(doc,t('Vergleich Ø / Tag','Comparison avg / day'),x+width-165,y+25,165,{size:8,color:muted,align:'right'});
  }
  let previous: [number,number] | undefined;
  points.forEach(({value},index) => {
    if (value === null) { previous = undefined; return; }
    const px = position(index), h = value/peak*height;
    if (kind === 'bar') {
      const bar = Math.min(step*0.68,42);
      doc.rect(px-bar/2,top+height-h,bar,Math.max(h,0.7)).fill(options.color);
    } else {
      const py = top+height-h;
      if (previous) doc.moveTo(...previous).lineTo(px,py).lineWidth(2).strokeColor(options.color).stroke();
      doc.circle(px,py,Math.min(3,step/3)).fill(options.color);
      previous = [px,py];
    }
  });
  const locale = options.language === 'de' ? 'de-DE' : 'en-US';
  const date = new Intl.DateTimeFormat(locale,interval === 'month' ? {month:'short',year:'2-digit',timeZone:'UTC'}
    : {day:'numeric',month:'short',timeZone:'UTC'});
  const marks = new Set(Array.from({length:Math.min(5,points.length)},(_,i) =>
    Math.round(i*(points.length-1)/Math.max(1,Math.min(5,points.length)-1))));
  for (const index of marks) {
    const point = points[index];
    const startYear = point.start.slice(0,4), endYear = point.end.slice(0,4);
    const label = interval === 'year' ? (startYear === endYear ? startYear : startYear+'–'+endYear) : date.format(new Date(point.start));
    text(doc,label,Math.max(x,Math.min(position(index)-31,right-55)),top+height+7,62,{size:8,color:muted,align:'center'});
  }
}

function coverageText(coverage:Summary['coverage'],t:Translate,detail=false) {
  if (!coverage.expected) return coverage.beforeCreation ? t('Vor Accounterstellung','Before account creation') : t('Keine Daten','No data');
  const ratio = coverage.observed+'/'+coverage.expected;
  return detail ? t('Abdeckung','Coverage')+' '+ratio : ratio+' '+t('erfasst','covered');
}

function gapText({expected,missing,pending,restricted,unavailable,beforeCreation,zeroDays,notReturned,totalVerified}:Summary['coverage'], t:Translate) {
  const gaps: Array<[number,string]> = [[missing,t('fehlend','missing')],[pending,t('ausstehend','pending')],
    [restricted,t('eingeschränkt','restricted')],[unavailable,t('nicht verfügbar','unavailable')],
    [notReturned,t('ohne Tageswert','with no daily value')],
    [expected ? beforeCreation : 0,t('vor Erstellung','before creation')],[zeroDays,t('mit Wert 0','with recorded zero')]];
  const details = gaps.filter(([count]) => count).map(([count,label]) => count+' '+label);
  if (totalVerified) details.unshift(t('Summe bestätigt','Total verified'));
  return details.join('  ·  ');
}

function drawPublicMonitoring(doc:Doc,rows:PublicMonitoringRow[],t:Translate,number:Intl.NumberFormat,x:number,y:number,width:number) {
  text(doc,t('Öffentliches YouTube-Monitoring','Public YouTube monitoring'),x,y,width,{size:17,bold:true,height:23});
  text(doc,t('YouTube Data API · kumulierte Kanalstände · Abonnentenzahl ggf. gerundet.',
    'YouTube Data API · cumulative channel snapshots · subscriber counts may be rounded.'),x,y+26,width,{size:8,color:muted});
  const columns = [x+9,x+143,x+269,x+393];
  [t('YouTube-Kanal','YouTube channel'),t('Letzter Abruf','Latest snapshot'),t('Stand im Zeitraum','In-period snapshot'),
    t('Vergleich','Comparison')].forEach((label,index) => text(doc,label,columns[index],y+46,116,{size:9,bold:true}));
  rows.forEach((row,index) => {
    const top = y+62+index*66;
    if (index%2 === 0) doc.rect(x,top,width,65).fill(pale);
    text(doc,row.label,columns[0],top+7,124,{size:10,bold:true});
    doc.link(columns[0],top+7,124,12,'https://www.youtube.com/channel/'+row.channelId);
    text(doc,row.customer,columns[0],top+23,124,{size:8,color:muted});
    if (row.publishedVideos) text(doc,number.format(row.publishedVideos)+' '+t('Videos im Zeitraum','videos in period'),columns[0],top+35,124,{size:8});
    const sample = (value:PublicSnapshot|null,left:number) => {
      if (!value) {
        text(doc,t('Kein Messpunkt','No snapshot'),left,top+7,116,{size:8,color:muted});
        return;
      }
      text(doc,new Date(value.capturedAt).toISOString().slice(0,16).replace('T',' ')+' UTC',left,top+7,116,{size:8,color:muted});
      const count = (value:number|null) => value === null ? '—' : number.format(value);
      text(doc,t('Aufrufe','Views')+' · '+count(value.views),left,top+20,116,{size:9,bold:true});
      text(doc,t('Abonnenten','Subscribers')+' · '+count(value.subscribers),left,top+34,116,{size:8});
      text(doc,t('Öffentliche Videos','Public videos')+' · '+count(value.videos),left,top+47,116,{size:8});
    };
    sample(row.latest,columns[1]);
    sample(row.current,columns[2]);
    sample(row.previous,columns[3]);
  });
  text(doc,t('Historische Messpunkte beginnen mit dem ersten Abruf. Aktualisiere oder lösche öffentliche Daten in Kopien binnen 30 Tagen ab Abruf.',
    'Historical snapshots begin with the first sync. Refresh or delete public data in exported copies within 30 days of collection.'),
    x,y+69+rows.length*66,width,{size:8,color:muted,height:25});
}

export async function makePdf(db: DatabaseSync, options: ReportOptions, analysis = analyze(db,options)): Promise<Buffer> {
  const t:Translate = (de,en) => options.language === 'de' ? de : en;
  const locale = options.language === 'de' ? 'de-DE' : 'en-US';
  const formats = {number:new Intl.NumberFormat(locale,{maximumFractionDigits:2}),
    compact:new Intl.NumberFormat(locale,{notation:'compact',maximumFractionDigits:1})};
  const {number} = formats;
  const now = new Date();
  const generated = now.toISOString().slice(0,10);
  const primaryName = scopeName(db,options,t);
  const compareName = options.compareCustomerId || options.comparePlatform || options.compareAccountId
    ? scopeName(db,{customerId:options.compareCustomerId,platform:options.comparePlatform,accountId:options.compareAccountId},t) : primaryName;
  const customerId = options.customerId || (options.accountId ? analysis.accounts[0]?.customerId : undefined);
  const customer = customerId ? db.prepare("SELECT logo FROM customers WHERE workspace='local' AND id=?").get(customerId) as Pick<Customer,'logo'> | undefined : undefined;
  const doc = new PDFDocument({size:'A4',margin:0,info:{Title:options.title,Creator:'Social Media Tracker'}});
  doc.registerFont('Inter',regularFont).registerFont('Inter bold',boldFont);
  const pieces:Buffer[] = [];
  const buffer = new Promise<Buffer>((resolve,reject) => {
    doc.on('data',chunk => pieces.push(chunk));
    doc.on('end',() => resolve(Buffer.concat(pieces)));
    doc.on('error',reject);
  });
  const x = 42, width = doc.page.width-2*x;
  const compact = options.layout === 'compact', headerHeight = compact ? 177 : 190;
  doc.rect(0,0,doc.page.width,headerHeight).fill(ink);
  doc.rect(0,0,doc.page.width,6).fill(options.color);
  text(doc,t('SOCIAL-MEDIA-BERICHT','SOCIAL MEDIA REPORT'),x,25,400,{size:10,bold:true,color:'#b5c5df'});
  text(doc,options.title,x,46,customer?.logo ? width-85 : width,{size:28,bold:true,color:'#ffffff',height:69});
  if (customer?.logo) {
    doc.roundedRect(doc.page.width-103,24,61,51,8).fill('#ffffff');
    try { doc.image(Buffer.from(customer.logo.split(',')[1],'base64'),doc.page.width-97,29,{fit:[49,41],align:'center',valign:'center'}); }
    catch { /* Older customer images may not be readable by the renderer. */ }
  }
  const sectionWidth = width/2-12;
  text(doc,t('AUSGEWÄHLTER ZEITRAUM','SELECTED PERIOD'),x,118,sectionWidth,{size:8,color:'#aebdd6',bold:true});
  text(doc,primaryName,x,131,sectionWidth,{size:10,color:'#ffffff',bold:true});
  text(doc,options.start+'  –  '+options.end,x,148,sectionWidth,{size:10,color:'#dbe3f1'});
  const compareX = x+width/2+12;
  text(doc,t('VERGLEICHSZEITRAUM','COMPARISON PERIOD'),compareX,118,sectionWidth,{size:8,color:'#aebdd6',bold:true});
  text(doc,compareName,compareX,131,sectionWidth,{size:10,color:'#ffffff',bold:true});
  text(doc,analysis.query.compareStart+'  –  '+analysis.query.compareEnd,compareX,148,sectionWidth,{size:10,color:'#dbe3f1'});
  const showAnalytics = !!analysis.accounts.length || !analysis.publicMonitoring.length;
  const coverPublic = showAnalytics ? 0 : 7;
  if (coverPublic) drawPublicMonitoring(doc,analysis.publicMonitoring.slice(0,coverPublic),t,number,x,headerHeight+19,width);
  if (showAnalytics) text(doc,t('Kennzahlen auf einen Blick','Key metrics at a glance'),x,headerHeight+21,width,{size:17,bold:true,height:23});
  const cards = showAnalytics ? options.metrics.slice(0,compact ? 4 : 6) : [];
  const spacing = 12, cardWidth = (width-spacing)/2, cardHeight = compact ? 73 : 83;
  const cardsY = headerHeight+54;
  cards.forEach((metric,index) => {
    const stat = analysis.summary[metric], left = x+(index%2)*(cardWidth+spacing), top = cardsY+Math.floor(index/2)*(cardHeight+spacing);
    doc.roundedRect(left,top,cardWidth,cardHeight,8).fill(pale);
    doc.rect(left+12,top+13,4,11).fill(options.color);
    const change = stat.daily ? stat.dailyChange : stat.change;
    const badgeWidth = change == null ? 0 : 79;
    text(doc,metricLabel(metric,options.language),left+22,top+12,cardWidth-34-badgeWidth,{size:10,bold:true,color:muted});
    if (change != null) {
      const badge = left+cardWidth-badgeWidth;
      doc.roundedRect(badge,top+10,badgeWidth-11,18,5).fill(change < 0 ? '#fbe6eb' : '#dcf1e8');
      text(doc,(stat.daily ? 'Ø ' : '')+delta(change,number,'%'),badge+2,top+14,badgeWidth-15,
        {size:8,bold:true,align:'center',color:change < 0 ? '#a92c4c' : '#11724f'});
    }
    text(doc,metricValue(stat.value,metric,stat.currency,number),left+12,top+27,cardWidth-24,{size:20,bold:true,height:24});
    const average = stat.daily?.value != null
      ? 'Ø '+metricValue(stat.daily.value,metric,stat.currency,number)+t(' / Tag',' / day') : '';
    const coverage = coverageText(stat.coverage,t);
    text(doc,[average,coverage].filter(Boolean).join('  ·  '),left+12,top+56,cardWidth-24,{size:8,color:muted});
    if (stat.coverage.totalVerified && !compact) text(doc,t('Summe durch YouTube bestätigt','Total verified by YouTube'),
      left+12,top+68,cardWidth-24,{size:8,color:muted});
  });
  const chartY = cardsY + Math.ceil(cards.length/2)*(cardHeight+spacing)+12;
  const [firstChart,...moreCharts] = showAnalytics ? selectedCharts(analysis,options) : [];
  if (firstChart) {
    chart(doc,analysis,options,firstChart,t,formats,x,chartY,width);
    text(doc,t('Lücken bleiben im Diagramm leer. Plattformen können Metriken unterschiedlich zählen.',
      'Chart gaps are left blank. Platforms may count metrics differently.'),x,752,width,{size:8,color:muted});
  }
  reportFooter(doc,1,generated,t);

  let page = 2;
  for (let start=0; start<moreCharts.length; start+=3) {
    doc.addPage();
    doc.rect(0,0,doc.page.width,6).fill(options.color);
    moreCharts.slice(start,start+3).forEach((item,index) => chart(doc,analysis,options,item,t,formats,x,42+index*236,width));
    reportFooter(doc,page++,generated,t);
  }
  const entries = showAnalytics ? options.metrics : [];
  const perPage = compact ? 10 : 9;
  for (let start=0; start<entries.length; start+=perPage) {
    doc.addPage();
    doc.rect(0,0,doc.page.width,6).fill(options.color);
    text(doc,t('Vergleich im Detail','Comparison details'),x,39,width,{size:24,bold:true,height:33});
    text(doc,t('Änderungen erfordern vollständige, vergleichbare Zeiträume.',
      'Changes require complete, comparable periods.'),x,78,width,{size:9,color:muted,height:25});
    const columns = [x+9,x+145,x+274,x+408];
    doc.roundedRect(x,109,width,30,6).fill(ink);
    [t('Kennzahl','Metric'),t('Zeitraum','Selected period'),t('Vergleich','Comparison'),t('Änderung','Change')].forEach((label,index) =>
      text(doc,label,columns[index],119,index === 3 ? 92 : 120,{size:8,bold:true,color:'#ffffff'}));
    entries.slice(start,start+perPage).forEach((metric,index) => {
      const stat = analysis.summary[metric], stride = compact ? 64 : 70, top = 140 + index*stride;
      if (index%2 === 0) doc.rect(x,top,width,stride).fill(pale);
      const showDaily = stat.daily !== null;
      const describe = (daily:Summary['daily'], currency:string) => daily && 'Ø '
        + metricValue(daily.value,metric,currency,number)+t(' / Tag',' / day')+'  ·  '+daily.days+'/'+daily.expected+' '+t('Tage','days');
      text(doc,metricLabel(metric,options.language),columns[0],top+7,129,{size:9,bold:true,height:24});
      const sources = stat.sources.map(source => sourceLabel(source,options.language)).join(', ');
      if (sources) text(doc,sources,columns[0],top+31,125,{size:7,color:muted});
      text(doc,metricValue(stat.value,metric,stat.currency,number),columns[1],top+7,121,{size:11,bold:true});
      text(doc,metricValue(stat.previous,metric,stat.previousCurrency,number),columns[2],top+7,123,{size:11,bold:true});
      text(doc,coverageText(stat.coverage,t,true),columns[1],top+23,121,{size:8,color:muted});
      text(doc,coverageText(stat.previousCoverage,t,true),columns[2],top+23,123,{size:8,color:muted});
      if (showDaily) {
        text(doc,describe(stat.daily,stat.currency) ?? '',columns[1],top+36,123,{size:7.5,color:muted});
        text(doc,describe(stat.previousDaily,stat.previousCurrency) ?? '',columns[2],top+36,125,{size:7.5,color:muted});
      }
      const difference = showDaily ? stat.dailyDifference : stat.difference;
      const change = showDaily ? stat.dailyChange : stat.change;
      text(doc,delta(difference,number,difference != null && showDaily ? t(' / Tag',' / day') : ''),columns[3],top+7,90,
        {size:10,bold:true,color:difference == null ? muted : difference < 0 ? '#a92c4c' : '#11724f'});
      if (change != null) text(doc,delta(change,number,'%'),columns[3],top+23,90,{size:8,color:muted});
      if (stat.comparisonLimitation) text(doc,t('Account-Bestand geändert','Account lineup changed'),columns[3],top+23,90,{size:8,color:muted,height:25});
      const gaps = gapText(stat.coverage,t);
      const previousGaps = gapText(stat.previousCoverage,t);
      const limitation = stat.limitation === 'mixedCurrency' ? t('Mehrere Währungen','Multiple currencies')
        : stat.limitation === 'nonAdditive' ? t('Keine Gesamtsumme','No combined total') : '';
      if (gaps || limitation) text(doc,[gaps,limitation].filter(Boolean).join('  ·  '),columns[1],top+44,123,{size:7,color:muted,height:stride-44});
      if (previousGaps) text(doc,previousGaps,columns[2],top+44,124,{size:7,color:muted,height:stride-44});
    });
    reportFooter(doc,page++,generated,t);
  }
  if (showAnalytics && options.customerGroup) {
    for (const customer of groupCustomers(db,options.customerGroup)) {
      const individual = analyze(db,{...options,customerGroup:undefined,customerId:customer.id});
      if (!individual.accounts.length && individual.publicMonitoring.length) continue;
      doc.addPage();
      doc.rect(0,0,doc.page.width,6).fill(options.color);
      text(doc,t('Kundenauswertung','Customer breakdown')+'  /  '+customer.name,x,40,width,
        {size:22,bold:true,height:56});
      text(doc,options.start+'  –  '+options.end,x,101,width,{color:muted});
      options.metrics.forEach((metric,index) => {
        const stat = individual.summary[metric], y = 132+index*46;
        if (index%2 === 0) doc.rect(x,y,width,45).fill(pale);
        text(doc,metricLabel(metric,options.language),x+10,y+9,230,{size:11,bold:true});
        text(doc,metricValue(stat.value,metric,stat.currency,number),x+245,y+9,132,{size:11,bold:true});
        text(doc,coverageText(stat.coverage,t,true),x+383,y+9,126,{size:9,color:muted});
        const gaps = gapText(stat.coverage,t);
        if (gaps) text(doc,gaps,x+383,y+22,126,{size:7,color:muted,height:21});
        if (stat.daily?.value != null) text(doc,'Ø '+metricValue(stat.daily.value,metric,stat.currency,number)
          +t(' / Tag',' / day'),x+245,y+25,132,{size:9,color:muted});
      });
      reportFooter(doc,page++,generated,t);
    }
  }
  for (let start=coverPublic; start<analysis.publicMonitoring.length; start+=10) {
    doc.addPage();
    doc.rect(0,0,doc.page.width,6).fill(options.color);
    drawPublicMonitoring(doc,analysis.publicMonitoring.slice(start,start+10),t,number,x,40,width);
    reportFooter(doc,page++,generated,t);
  }
  const names = new Map(analysis.publicMonitoring.map(row => [row.accountId,row.label]));
  let videoRows = 0;
  for (const video of publicReportVideos(db,analysis.publicMonitoring,options)) {
    const row = videoRows % 15;
    if (!row) {
      if (videoRows) reportFooter(doc,page++,generated,t);
      doc.addPage();
      doc.rect(0,0,doc.page.width,6).fill(options.color);
      text(doc,t('Im Zeitraum veröffentlichte Videos','Videos published in the selected period'),x,37,width,{size:18,bold:true,height:24});
      text(doc,t('Kumulierte öffentliche Videozähler zum jeweiligen Abruf · Veröffentlichung und Erfassung in UTC.',
        'Cumulative public video counters at collection time · publication and collection in UTC.'),x,65,width,{size:8,color:muted});
      [t('Video','Video'),t('Aufrufe','Views'),t('Likes','Likes'),t('Kommentare','Comments')].forEach((label,index) =>
        text(doc,label,x+[9,285,361,431][index],91,73,{size:8,bold:true}));
    }
    const y = 110+row*42;
    if (row%2 === 0) doc.rect(x,y,width,41).fill(pale);
    text(doc,video.title,x+9,y+6,265,{size:9,bold:true});
    doc.link(x+9,y+6,265,14,video.url);
    text(doc,(names.get(video.accountId) ?? '')+' · '+video.published.slice(0,10),x+9,y+21,265,{size:7,color:muted});
    [video.views,video.likes,video.comments].forEach((value,index) =>
      text(doc,value === null ? '—' : number.format(value),x+[285,361,431][index],y+6,71,{size:9}));
    text(doc,t('Abruf','Collected')+' · '+new Date(video.capturedAt).toISOString().slice(0,16).replace('T',' '),
      x+285,y+21,216,{size:7,color:muted});
    videoRows++;
  }
  if (videoRows) reportFooter(doc,page,generated,t);
  doc.end();
  return buffer;
}

export function groupCustomers(db:DatabaseSync, group:string) {
  return db.prepare(`SELECT id,name FROM customers WHERE workspace='local' AND "group"=? ORDER BY name,id`)
    .all(group) as Array<{id:string;name:string}>;
}

function recipientsInScope(db:DatabaseSync, options:ReportOptions) {
  if (options.customerGroup) return groupCustomers(db,options.customerGroup).map(customer => customer.id);
  if (options.customerId) return [options.customerId];
  return options.accountId ? accountList(db,options).map(account => account.customerId) : [];
}

function insertReport(db:DatabaseSync, options:ReportOptions, pdf:Buffer, delivery:string, reportId:string, customerIds:string[]) {
  db.prepare(`INSERT INTO reports (id,workspace,title,start,end,created,delivery,pdf,customerIds)
    VALUES (?,'local',?,?,?,?,?,?,?)`).run(reportId,options.title,options.start,options.end,new Date().toISOString(),
    delivery,pdf,JSON.stringify(customerIds));
}

export async function archiveReport(db: DatabaseSync, options: ReportOptions, delivery = 'archived', reportId: string = randomUUID(), includePublic = true) {
  const existing = db.prepare("SELECT id FROM reports WHERE workspace='local' AND id=?").get(reportId);
  if (!existing) {
    const customerIds = recipientsInScope(db,options);
    const analysis = analyze(db,options);
    if (!includePublic) analysis.publicMonitoring = [];
    const pdf = await makePdf(db,options,analysis);
    transaction(db,() => {
      insertReport(db,options,pdf,analysis.publicMonitoring.length ? 'archived' : delivery,reportId,customerIds);
      storePublicReport(db,reportId,analysis.publicMonitoring);
    });
  }
  return reportId;
}

export async function archiveSeparateReports(db:DatabaseSync, options:ReportOptions, customers:Array<{id:string;name:string}>) {
  const files: Array<{id:string;options:ReportOptions;pdf:Buffer;customerId:string;publicMonitoring:PublicMonitoringRow[]}> = [];
  for (const customer of customers) {
    const suffix = ' – '+customer.name;
    const individual = {...options,customerGroup:undefined,customerId:customer.id,
      title:options.title.slice(0,Math.max(1,120-suffix.length))+suffix.slice(0,119)};
    const analysis = analyze(db,individual);
    files.push({id:randomUUID(),options:individual,pdf:await makePdf(db,individual,analysis),customerId:customer.id,
      publicMonitoring:analysis.publicMonitoring});
  }
  transaction(db,() => {
    for (const file of files) {
      insertReport(db,file.options,file.pdf,'archived',file.id,[file.customerId]);
      storePublicReport(db,file.id,file.publicMonitoring);
    }
  });
  return files.map(file => file.id);
}
