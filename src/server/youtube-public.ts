import { z } from 'zod';
import type { Content, PublicChannel, PublicSnapshot } from '../shared/model.ts';

type Read = <T>(resource:string,query:Record<string,string>)=>Promise<T>;
export const channelIdPattern = /^UC[A-Za-z0-9_-]{22}$/;
const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const stamp = z.iso.datetime({offset:true});
const hosts = new Set(['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com','youtu.be','www.youtu.be']);

export function youtubeLookup(term:string):{kind:'id'|'forHandle'|'forUsername'|'name'|'video'; value:string}|undefined {
  const input = term.trim();
  if (channelIdPattern.test(input)) return {kind:'id',value:input};
  if (/^@[^\s/@?#]+$/u.test(input)) return {kind:'forHandle',value:input};
  if (!input || input.startsWith('@')) return;
  const address = /^(?:(?:www\.|m\.|music\.)?youtube\.com|(?:www\.)?youtu\.be)\//i.test(input) ? 'https://'+input : input;
  if (!/^(?:[a-z][a-z\d+.-]*:)?\/\//i.test(address)) return {kind:'name',value:input};
  const url = URL.parse(address);
  if (!url || !['https:','http:'].includes(url.protocol) || !hosts.has(url.hostname) || url.username || url.password || url.port) return;
  let parts:string[];
  try { parts = url.pathname.split('/').filter(Boolean).map(part => decodeURIComponent(part)); }
  catch { return; }
  const [kind,value] = parts;
  if (kind === 'channel' && channelIdPattern.test(value ?? '')) return {kind:'id',value};
  if (kind && /^@[^\s/@?#]+$/u.test(kind)) return {kind:'forHandle',value:kind};
  if (kind === 'user' && value) return {kind:'forUsername',value};
  if (kind === 'c' && value) return {kind:'name',value};
  const video = url.hostname.endsWith('youtu.be') ? kind : kind === 'watch' ? url.searchParams.get('v')
    : ['shorts','live','embed'].includes(kind) ? value : undefined;
  if (video && videoIdPattern.test(video)) return {kind:'video',value:video};
}

type Snippet = {title?:string;publishedAt?:string;channelId?:string;thumbnails?:{default?:{url?:string}}};
type Channel = {id?:string;snippet?:Snippet;status?:{privacyStatus?:string};
  statistics?:{viewCount?:string;subscriberCount?:string;hiddenSubscriberCount?:boolean;videoCount?:string};
  contentDetails?:{relatedPlaylists?:{uploads?:string}}};
type Video = {id?:string;snippet?:Snippet;status?:{privacyStatus?:string};
  statistics?:{viewCount?:string;likeCount?:string;commentCount?:string}};

const publicPhoto = (value:string|undefined) => {
  const url = value && URL.parse(value);
  return url && url.protocol === 'https:' && ['yt3.ggpht.com','yt3.googleusercontent.com'].includes(url.hostname)
    && !url.port && !url.username && !url.password ? url.origin+url.pathname : undefined;
};

function profile(id:string|undefined,snippet:Snippet|undefined):PublicChannel|undefined {
  if (id && channelIdPattern.test(id) && snippet?.title) {
    return {id,label:snippet.title.slice(0,200),photo:publicPhoto(snippet.thumbnails?.default?.url)};
  }
}

export async function searchYouTubeChannels(read:Read,lookup:NonNullable<ReturnType<typeof youtubeLookup>>) {
  let {kind,value} = lookup;
  if (kind === 'name') {
    const body = await read<{items?:Array<{id?:{channelId?:string};snippet?:Snippet}>}>('search',{
      part:'snippet',type:'channel',q:value,maxResults:'10',fields:'items(id(channelId),snippet(title,thumbnails(default(url))))',
    });
    const matches = (body.items ?? []).flatMap(item => {
      const channel = profile(item.id?.channelId,item.snippet);
      return channel ? [channel] : [];
    });
    return [...new Map(matches.map(channel => [channel.id,channel])).values()];
  }
  if (kind === 'video') {
    const body = await read<{items?:Video[]}>('videos',{part:'snippet,status',id:value,fields:'items(id,snippet(channelId),status(privacyStatus))'});
    const match = body.items?.find(item => item.id === value && item.status?.privacyStatus === 'public')?.snippet?.channelId;
    if (!match || !channelIdPattern.test(match)) return [];
    kind = 'id';
    value = match;
  }
  const body = await read<{items?:Channel[]}>('channels',{part:'snippet,status',[kind]:value,fields:'items(id,snippet(title,thumbnails(default(url))),status(privacyStatus))'});
  return (body.items ?? []).flatMap(item => {
    const channel = profile(item.id,item.snippet);
    return channel && (!item.status?.privacyStatus || item.status.privacyStatus === 'public') && (kind !== 'id' || item.id === value) ? [channel] : [];
  });
}

function counter(value:unknown) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : null;
}

export async function readYouTubePublicChannel(read:Read,id:string) {
  const body = await read<{items?:Channel[]}>('channels',{
    part:'snippet,statistics,contentDetails,status',id,
    fields:'items(id,snippet(title,publishedAt,thumbnails(default(url))),statistics(viewCount,subscriberCount,hiddenSubscriberCount,videoCount),contentDetails(relatedPlaylists(uploads)),status(privacyStatus))',
  });
  const item = body.items?.find(item => item.id === id);
  const channel = profile(item?.id,item?.snippet);
  if (!channel || item?.status?.privacyStatus && item.status.privacyStatus !== 'public') return;
  const createdAt = stamp.safeParse(item?.snippet?.publishedAt).data;
  const counts:Omit<PublicSnapshot,'capturedAt'> = {
    views:counter(item?.statistics?.viewCount),
    subscribers:item?.statistics?.hiddenSubscriberCount ? null : counter(item?.statistics?.subscriberCount),
    videos:counter(item?.statistics?.videoCount),
  };
  return {...channel,createdAt,counts,hiddenSubscribers:item?.statistics?.hiddenSubscriberCount,
    uploads:item?.contentDetails?.relatedPlaylists?.uploads};
}

export async function readYouTubePublicUploads(read:Read,channelId:string,playlist:string|undefined) {
  if (!playlist) return [];
  const {items} = await read<{items?:Array<{contentDetails?:{videoId?:string}}>}>('playlistItems',{
    part:'contentDetails',playlistId:playlist,maxResults:'50',fields:'items(contentDetails(videoId))',
  });
  const ids = [...new Set((items ?? []).flatMap(item => {
    const id = item.contentDetails?.videoId;
    return id && videoIdPattern.test(id) ? [id] : [];
  }))].slice(0,50);
  if (!ids.length) return [];
  const body = await read<{items?:Video[]}>('videos',{
    part:'snippet,statistics,status',id:ids.join(','),
    fields:'items(id,snippet(title,publishedAt,channelId),statistics(viewCount,likeCount,commentCount),status(privacyStatus))',
  });
  return (body.items ?? []).flatMap(({id,snippet,statistics,status}):Array<Omit<Content,'id'|'accountId'>&{externalId:string}> => {
    if (!id || !ids.includes(id) || status?.privacyStatus !== 'public' || snippet?.channelId !== channelId
      || !snippet.title || !stamp.safeParse(snippet.publishedAt).success) return [];
    return [{externalId:id,title:snippet.title,kind:'Video',published:snippet.publishedAt!,
      url:'https://www.youtube.com/watch?v='+id,views:counter(statistics?.viewCount),likes:counter(statistics?.likeCount),
      comments:counter(statistics?.commentCount),shares:null}];
  });
}
