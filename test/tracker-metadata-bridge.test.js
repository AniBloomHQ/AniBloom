import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveTrackerItem } from '../lib/nuvio-tracker.js';
import { resolveVerifiedEpisode } from '../lib/tracker-episode-mapping.js';
import { clearTrackerBridgeCache } from '../lib/tracker-metadata-bridge.js';

function fixture({ absolute = false, mal = 95101 } = {}) {
  clearTrackerBridgeCache();
  const mappings = { 'tmdb_show:9401:s1': { 'anilist:11': { '51-63': '1-13' }, 'anilist:12': { '1-24': '1-24' } },
    'tvdb_show:90:s4': { 'anilist:11': { '1-13': '1-13' } }, 'tvdb_show:90:s1': { 'anilist:12': { '1-24': '1-24' } },
    'anilist:11': { ['mal:'+mal]: { '1-13': '1-13' } } };
  const source = { meta: { id:'tmdb:9401', type:'series', imdb_id:'tt9401', videos: [
    { id: absolute?'tt9401:1:60':'tt9401:4:10', season:absolute?1:4, episode:absolute?60:10, name:'The Last Battle', released:'2026-12-04T00:00:00Z' },
    { id:'tt9401:1:1', season:1, episode:1, name:'The Beginning', released:'2021-01-01T00:00:00Z' },
  ] } };
  const independent = { meta: { id:'tt9401', imdb_id:'tt9401', type:'series', moviedb_id:9401, tvdb_id:90,
    videos:[{id:'tt9401:4:10',season:4,episode:10,name:'The Last Battle',released:'2026-12-04T16:30:00Z',tvdb_id:7010},
      {id:'tt9401:1:1',season:1,episode:1,name:'The Beginning',released:'2021-01-01T00:00:00Z',tvdb_id:7001}] } };
  const record = { mappings:{ mal, anilist:11, tmdb:9401, tvdb:90 }, episodeCount:13,
    episodes:{'10':{episode:'10',seasonNumber:4,episodeNumber:10,tvdbShowId:90,tvdbId:7010}} };
  let requests=0;
  const fetchImpl=async url=>{requests++;
    if(url.startsWith('https://tmdb.elfhosted.com/'))return Response.json(source);
    if(url.startsWith('https://v3-cinemeta.strem.io/'))return Response.json(independent);
    if(url.startsWith('https://cdn.jsdelivr.net/'))return Response.json(record);
    assert.fail('Unexpected provider');
  };
  const resolve=(media,extra={},links=mappings)=>resolveTrackerItem({media,type:'series',action:'watched',...extra},links,{fetchImpl,cache:new Map()});
  return {mappings,source,independent,record,resolve,requests:()=>requests};
}

test('missing TMDB seasons bridge through independently matched episode identity',async()=>{
  const f=fixture();
  assert.deepEqual(await f.resolve('tmdb:9401:4:10'),{id:11,episode:10});
});

test('absolute IMDb episodes bridge to a different verified seasonal coordinate',async()=>{
  const f=fixture({absolute:true});
  assert.deepEqual(await f.resolve('tt9401:1:60'),{id:11,episode:10});
});

test('same season/episode numbers do not override conflicting titles or dates',async()=>{
  let f=fixture(); f.source.meta.videos[0].name='A Different Episode';
  assert.equal(await f.resolve('tmdb:9401:4:10'),null);
  f=fixture(); f.source.meta.videos[0].released='2026-12-05T00:00:00Z';
  assert.equal(await f.resolve('tmdb:9401:4:10'),null);
  f=fixture(); f.source.meta.videos[0].name='Episode 10'; f.independent.meta.videos[0].name='Episode 10';
  assert.equal(await f.resolve('tmdb:9401:4:10'),null);
});

test('duplicate episode identities, wrong roots and malformed cross-provider IDs are rejected',async()=>{
  let f=fixture(); f.independent.meta.videos.push({...f.independent.meta.videos[0],id:'tt9401:3:1',season:3,episode:1});
  assert.equal(await f.resolve('tmdb:9401:4:10'),null);
  f=fixture(); f.independent.meta.moviedb_id=9402;
  assert.equal(await f.resolve('tmdb:9401:4:10'),null);
  f=fixture(); f.source.meta.videos[0].id='tt9999:4:10';
  assert.equal(await f.resolve('tmdb:9401:4:10'),null);
});

test('an ambiguous or incomplete declared TMDB range cannot be bypassed',async()=>{
  const f=fixture();
  const links={...f.mappings,'tmdb_show:9401:s4':{'anilist:11':{'1-13':'1-13'},'anilist:12':{'1-13':'1-13'}}};
  assert.equal(await f.resolve('tmdb:9401:4:10',{},links),null);
  assert.equal(f.requests(),0);
  assert.equal(await f.resolve('tmdb:9401:4:10',{}, {...f.mappings,'tmdb_show:9401:s4':{'anilist:12':{}}}),null);
});

test('a verified fallback cannot silently switch an already declared installment',async()=>{
  const f=fixture();
  assert.equal(await f.resolve('tmdb:9401:4:10',{}, {...f.mappings,'tmdb_show:9401:s4':{'anilist:12':{'1-8':'1-8'}}}),null);
});

test('MAL episodes use explicit provider coordinates rather than treating episode numbers as installment ordinals',async()=>{
  const f=fixture({mal:95102});
  assert.deepEqual(await f.resolve('mal:95102:4:10'),{id:11,episode:10});
  assert.equal(await f.resolve('mal:95102:1:10'),null);
});

test('MAL grouped-history aliases require the actual episode title outside the named installment',async()=>{
  const f=fixture({mal:95103});
  assert.equal(await f.resolve('mal:95103:1:1'),null);
  assert.deepEqual(await f.resolve('mal:95103:1:1',{title:'The Beginning'}),{id:12,episode:1});
  assert.equal(await f.resolve('mal:95103:1:1',{title:'Wrong Title'}),null);
});

test('MAL metadata identity and known episode count are checked before any fallback',async()=>{
  let f=fixture({mal:95104}); f.record.episodeCount=1;
  assert.equal(await f.resolve('mal:95104:4:10'),null);
  f=fixture({mal:95105}); f.record.mappings.anilist=999;
  assert.equal(await f.resolve('mal:95105:4:10'),null);
});

test('metadata outages are bounded and never turn into a guessed episode match',async()=>{
  clearTrackerBridgeCache(); let calls=0;
  const options={cache:new Map(),fetchImpl:async()=>{calls++;return new Response('',{status:503});}};
  for(let i=1;i<=3;i++)assert.equal(await resolveTrackerItem({media:'tmdb:9409:4:'+i,type:'series',action:'watched'}, {}, options),null);
  assert.equal(calls,1);
});

test('a seasonal gap in a single-installment absolute mapping requires exact identity and mapped anchors',async()=>{
  const links={'tmdb_show:85:s1':{'anilist:11':{'1-30':'1-30'}},'anilist:11':{'mal:95106':{'1-30':'1-30'}}};
  const anchor={title:'The First Battle',airDate:'2020-01-01',season:1,episode:1};
  const video={title:'A New Battle',airDate:'2020-02-01',season:2,episode:1};
  let data={mappings:{mal:95106,anilist:11,tmdb:85},episodeCount:30,episodes:{
    '1':{episode:'1',title:{en:anchor.title},airDate:anchor.airDate},
    '21':{episode:'21',title:{en:video.title},airDate:video.airDate}}};
  let clock=Date.now();
  const resolve=(mappings=links,source=video,offset=0)=>resolveVerifiedEpisode({tmdbId:85,videos:[anchor,video]},source,2,mappings,{
    fetchImpl:async()=>Response.json(data),now:()=>clock+=3600001,
    mapEpisode:row=>row.season===1?{id:11,episode:row.episode+offset}:null});
  assert.deepEqual(await resolve(),{id:11,episode:21});
  assert.equal(await resolve(links,{...video,title:'Another Battle'}),null);
  assert.equal(await resolve(links,video,1),null);
  assert.equal(await resolve({...links,'tmdb_show:85:s2':{'anilist:12':{}}}),null);
  assert.equal(await resolve({...links,'tmdb_show:85:s3':{'anilist:12':{'1-12':'1-12'}}}),null);
  data={...data,episodeCount:20};
  assert.equal(await resolve(),null);
});

test('malformed optional metadata rows cannot break an otherwise verified episode match',async()=>{
  const f=fixture();
  f.source.meta.videos.push(null);
  f.independent.meta.videos.push(null);
  assert.deepEqual(await f.resolve('tmdb:9401:4:10'),{id:11,episode:10});
});
