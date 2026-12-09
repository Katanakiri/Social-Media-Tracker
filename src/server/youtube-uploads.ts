import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { Content, HistoryProgress } from '../shared/model.ts';
import { removePublicReportsForAccount } from './public-monitoring.ts';
import { transaction } from './store.ts';
import type { Read } from './youtube-public.ts';

const pageSize = 50; // YouTube's per-request maximum for playlist pages and video ID batches.
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const commonParts = 'snippet,statistics,status,contentDetails,liveStreamingDetails,localizations,paidProductPlacementDetails,player,recordingDetails,topicDetails';
const ownerParts = ['fileDetails','processingDetails','suggestions','brandPartner'];
const timestamp = z.iso.datetime({offset:true}).transform(value => new Date(value).toISOString());

type Video = Record<string,unknown> & {id:string;snippet?:{title?:string;channelId?:string;publishedAt?:string};
  status?:{privacyStatus?:string};statistics?:Record<string,unknown>};
type Scan = {playlist:string;cursor:string|null;generation:string;pages:number;entries:number;videos:number};
const readScan = (db:DatabaseSync,id:string) => db.prepare('SELECT * FROM youtube_upload_scans WHERE accountId=?').get(id) as Scan|undefined;

export function uploadCheckpoint(db:DatabaseSync,id:string) {
  const scan = readScan(db,id);
  if (scan) return {pages:scan.pages,entries:scan.entries,videos:scan.videos,paused:true};
}

function videoNumber(value:unknown) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

function toContent(video:Video,channelId:string,monitoring:boolean):Omit<Content,'id'|'accountId'>|undefined {
  const {id,snippet,statistics,status} = video;
  if (!snippet?.title || snippet.channelId && snippet.channelId !== channelId
    || monitoring && (status?.privacyStatus !== 'public' || snippet.channelId !== channelId)) return;
  const published = timestamp.safeParse(snippet.publishedAt).data;
  if (!published) return;
  return {title:snippet.title,published,kind:'Video',url:'https://www.youtube.com/watch?v='+id,
    views:videoNumber(statistics?.viewCount),likes:videoNumber(statistics?.likeCount),comments:videoNumber(statistics?.commentCount),shares:null};
}

export async function scanYouTubeUploads(db:DatabaseSync,read:Read,{accountId,channelId,playlist,monitoring,progress,optionalPartsDenied}:{
  accountId:string;channelId:string;playlist:string;monitoring:boolean;progress:HistoryProgress;
  optionalPartsDenied:(error:unknown)=>boolean;
}) {
  let scan = readScan(db,accountId);
  if (!scan || scan.playlist !== playlist) {
    scan = {playlist,cursor:null,generation:randomUUID(),pages:0,entries:0,videos:0};
    db.prepare('INSERT OR REPLACE INTO youtube_upload_scans VALUES (?,?,?,?,?,0,0,0)')
      .run(accountId,playlist,null,scan.generation,Date.now());
  }
  const upsert = db.prepare('INSERT INTO contents VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET '
    +'title=excluded.title,published=excluded.published,url=excluded.url,views=excluded.views,likes=excluded.likes,comments=excluded.comments');
  const details = db.prepare('INSERT INTO youtube_video_details VALUES (?,?,?,?) ON CONFLICT(contentId) DO UPDATE SET '
    +'generation=excluded.generation,capturedAt=excluded.capturedAt,details=excluded.details');
  const sample = db.prepare('INSERT INTO content_samples VALUES (?,?,?,?,?,?) ON CONFLICT(contentId,day) DO UPDATE SET '
    +'views=excluded.views,likes=excluded.likes,comments=excluded.comments,shares=excluded.shares');
  const remove = db.prepare('DELETE FROM contents WHERE id=? AND accountId=?');
  const saved = db.prepare('SELECT 1 FROM youtube_video_details WHERE contentId=? AND generation=?');
  const checkpoint = db.prepare('UPDATE youtube_upload_scans SET cursor=?,pages=?,entries=?,videos=? WHERE accountId=? AND generation=?');
  const update = () => { progress.uploads = {pages:scan!.pages,entries:scan!.entries,videos:scan!.videos}; };
  update();
  let accessibleParts = monitoring ? [] : ownerParts;
  const checked = new Set([scan.cursor]);
  do {
    const page = await read<{nextPageToken?:string;items?:Array<{contentDetails?:{videoId?:string}}>}>('playlistItems',{
      playlistId:playlist,part:'contentDetails',maxResults:String(pageSize),fields:'nextPageToken,items(contentDetails(videoId))',
      ...(scan.cursor ? {pageToken:scan.cursor} : {}),
    });
    const next = page.nextPageToken ?? null;
    if (next && checked.has(next)) throw new Error('YouTube returned a repeated upload page token');
    checked.add(next);
    const ids = [...new Set((page.items ?? []).flatMap(item => {
      const id = item.contentDetails?.videoId;
      return id && videoIdPattern.test(id) ? [id] : [];
    }))];
    const remaining = ids.map(id => ({id,key:createHash('sha256').update(accountId+'|'+id).digest('hex')}))
      .filter(({key}) => !saved.get(key,scan!.generation));
    const pageVideos = new Map<string,Video>();
    const fetchBatch = (id:string,part:string) => read<{items?:Video[]}>('videos',{id,part});
    for (let offset=0; offset<remaining.length; offset+=pageSize) {
      const id = remaining.slice(offset,offset+pageSize).map(item => item.id).join(',');
      let videos:Awaited<ReturnType<typeof fetchBatch>>;
      try {
        videos = await fetchBatch(id,[commonParts,...accessibleParts].join(','));
      } catch (error) {
        if (!accessibleParts.length || !optionalPartsDenied(error)) throw error;
        videos = await fetchBatch(id,commonParts);
        const byId = new Map((videos.items ?? []).map(video => [video.id,video]));
        const granted = [];
        for (const part of accessibleParts) {
          try {
            const response = await fetchBatch(id,part);
            granted.push(part);
            for (const extra of response.items ?? []) {
              const video = byId.get(extra.id);
              if (video && extra[part] !== undefined) video[part] = extra[part];
            }
          } catch (extraError) {
            if (!optionalPartsDenied(extraError)) throw extraError;
          }
        }
        accessibleParts = granted;
      }
      for (const video of videos.items ?? []) pageVideos.set(video.id,video);
    }
    const now = new Date();
    const day = now.toISOString().slice(0,10);
    transaction(db,() => {
      let deleted = 0;
      for (const {id,key} of remaining) {
        const video = pageVideos.get(id);
        const item = video && toContent(video,channelId,monitoring);
        if (!item) {
          if (monitoring) deleted += Number(remove.run(key,accountId).changes);
          continue;
        }
        upsert.run(key,accountId,item.title,item.kind,item.published,item.url,item.views,item.likes,item.comments,item.shares);
        details.run(key,scan!.generation,now.getTime(),JSON.stringify(video));
        if (!monitoring) sample.run(key,day,item.views,item.likes,item.comments,item.shares);
        scan!.videos++;
      }
      scan!.cursor = next;
      scan!.pages++;
      scan!.entries += ids.length;
      if (next) checkpoint.run(next,scan!.pages,scan!.entries,scan!.videos,accountId,scan!.generation);
      else {
        if (monitoring) deleted += Number(db.prepare('DELETE FROM contents WHERE accountId=? AND NOT EXISTS '
          +'(SELECT 1 FROM youtube_video_details WHERE contentId=contents.id AND generation=?)').run(accountId,scan!.generation).changes);
        db.prepare('DELETE FROM youtube_upload_scans WHERE accountId=?').run(accountId);
      }
      if (deleted) removePublicReportsForAccount(db,accountId);
    });
    update();
  } while (scan.cursor);
  return scan.videos;
}
