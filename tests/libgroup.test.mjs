import {readFile} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import createLibGroup from '../src/engines/libgroup.mjs';
import {sourceDefinitions} from '../src/definitions.mjs';
import {defaultLibGroupApiDomain, libGroupApiDomains} from '../src/engines/libgroup_config.mjs';
import {decodeChapterId, parseAccess, parseCatalogManga, parseChapterEntries, parseDetails, parseFilters, searchParameters, summary} from '../src/engines/libgroup_parser.mjs';

const config = {titleLanguage:'eng',chapterMode:'ms_mixing'};
test('MangaLib allows the current LibSocial cover host', () => {
  const source = sourceDefinitions().find(value => value.id === 'ru.mangalib');
  assert.ok(source.network.imageOrigins.includes('https://lib.social'));
  assert.equal(source.network.allowSubdomains,true);
});
test('MangaLib loads images with a website referer and without an Origin header', () => {
  const source = sourceDefinitions().find(value => value.id === 'ru.mangalib');
  assert.equal(source.media.sendOrigin,false);
  assert.equal(source.media.refererOrigin,'https://mangalib.me');
});
const item = {id:7965,slug:'chainsaw-man',slug_url:'7965--chainsaw-man',eng_name:'Chainsaw Man',rus_name:'Человек-бензопила',name:'Name',
  cover:{md:'https://cover.example/image.jpg'},status:{label:'Ongoing'},type:{label:'Manga'},caution:{label:'16+'},
  rating:{average:'9.2'},releaseDateString:'December 2018',genres:[{name:'Drama'},{name:'drama'}]};
function context(handler, settings = {}, siteId = 1) {
  return {sourceId:siteId === 1 ? 'ru.mangalib' : siteId === 2 ? 'ru.yaoilib' : 'ru.hentailib',
    parameters:{siteId:String(siteId)},baseUrl:siteId === 1 ? 'https://mangalib.me' : siteId === 2 ? 'https://v2.shlib.life' : 'https://hentailib.me',
    settings:{get:async () => settings},html:{extract:async () => {throw Error('LibGroup must not request HTML');}},
    http:{request:async request => ({status:200,headers:{},url:request.url,body:await handler(new URL(request.url),request)})}};
}
test('catalog and detail title selection preserve persistent IDs, title settings and rich descriptions', () => {
  const english = parseCatalogManga(item,config), russian = parseCatalogManga(item,{titleLanguage:'rus'});
  assert.equal(english.id,'7965--chainsaw-man'); assert.equal(english.title,'Chainsaw Man');
  assert.equal(russian.title,'Человек-бензопила'); assert.equal(english.rating,9.2);
  assert.deepEqual(english.tags,['Drama']); assert.equal(english.releaseYear,'2018');
  const details = parseDetails({preview:item,details:{...item,eng_name:'',summary:{type:'doc',content:[
    {type:'paragraph',content:[{type:'text',text:'First'},{type:'hardBreak'},{type:'text',text:'Second'}]},
    {type:'paragraph',content:[{type:'text',text:'Next'}]}]},authors:[{name:'Fujimoto'}],tags:[{name:'Drama'},{name:'Action'}]},settings:config});
  assert.equal(details.title,'Chainsaw Man'); assert.equal(details.author,'Fujimoto');
  assert.equal(details.description,'First\nSecond\nNext'); assert.deepEqual(details.tags,['Drama','Action']);
  assert.equal(summary([' one ',' two ']),'one \n two');
});
test('chapter IDs, fractional numbers and both legacy chapter modes remain unchanged', () => {
  const raw = {volume:'2',number:'10.5',name:'Bonus',branches:[{branch_id:4666,created_at:'2025-01-01T00:00:00Z',teams:[{name:'Team'}]},
    {id:2,user:{username:'User'}}]};
  const primary = parseChapterEntries(raw,config);
  assert.equal(primary[0].id,'2|10.5'); assert.equal(primary[0].number,10.5);
  assert.equal(primary[0].title,'Vol. 2 Ch. 10.5 - Bonus');
  const combined = parseChapterEntries(raw,{...config,chapterMode:'ms_combining',showAlternativeBranchSource:true});
  assert.deepEqual(combined.map(item => item.id),['2|10.5|4666','2|10.5|2']);
  assert.equal(combined[0].title,'Vol. 2 Ch. 10.5 - Bonus - Team');
  assert.equal(combined[1].title,'Vol. 2 Ch. 10.5 - Bonus - User');
  assert.deepEqual(decodeChapterId('2|10.5|4666'),{volume:'2',number:'10.5',branch_id:'4666'});
  assert.throws(() => decodeChapterId('invalid'),error => error.code === 'parse_error');
});
test('paid and temporary chapter restrictions retain typed access/price/expiry data', () => {
  const temporary = parseAccess({restricted_view:{is_open:false,price:18,expired_at:'2026-07-08T06:17:00.000000Z'}});
  assert.equal(temporary.type,'temporarilyUnavailable'); assert.equal(temporary.priceLabel,'18');
  assert.equal(temporary.availableAt,'2026-07-08T06:17:00.000Z');
  assert.equal(parseAccess({restricted_view:{is_open:false,price:2.5}}).type,'paid');
});
test('search parameters preserve multi/tri-state filters, list exclusions and sort direction', () => {
  const query = searchParameters({searchTerm:' test ',selectedFilters:{types:['1'],format:['include:2'],genres:['exclude:3'],
    tags:['include:4','exclude:5'],bookmarks:['exclude:1'],sort:['rate_avg','asc'],require_chapters:['true']}});
  assert.deepEqual(query,{q:'test','types[]':['1'],'format[]':['2'],'genres_exclude[]':['3'],'tags[]':['4'],'tags_exclude[]':['5'],
    'bookmarks_exclude[]':['1'],sort_by:'rate_avg',sort_type:'asc',chap_count_min:'1'});
});
test('constants only expose options for this site and keep original filter keys', () => {
  const filters = parseFilters({types:[{id:1,label:'Manga',site_ids:[1]},{id:2,label:'Other',site_ids:[4]}],
    genres:[{id:3,name:'Drama',site_ids:[1,4]}]},1);
  assert.deepEqual(filters.map(item => item.key),['sort','types','genres','bookmarks','require_chapters']);
  assert.deepEqual(filters.find(item => item.key === 'types').options.map(item => item.value),['1']);
});
test('site instances keep separate settings and send their Site-Id and Referer without Origin', async () => {
  for (const site of [1,2,4]) {
    const source = createLibGroup(context((url,request) => {
      assert.equal(request.headers['Site-Id'],String(site));
      assert.equal(url.searchParams.get('site_id[]'),String(site));
      assert.equal(request.headers.Origin,undefined);
      assert.equal(request.headers.Referer,(site === 1 ? 'https://mangalib.me' : site === 2 ? 'https://v2.shlib.life' : 'https://hentailib.me')+'/');
      assert.equal(request.headers.Cookie,undefined); assert.equal(request.headers.Authorization,undefined);
      return {data:[item]};
    },{titleLanguage:site === 1 ? 'eng' : 'rus'},site));
    assert.equal((await source.getPopular())[0].title,site === 1 ? 'Chainsaw Man' : 'Человек-бензопила');
  }
});
test('mirror failover retries transport failure but never auth/rate-limit/cancellation', async () => {
  const hosts = [];
  const source = createLibGroup(context(url => {
    hosts.push(url.host);
    if (hosts.length === 1) throw Object.assign(new Error('offline'),{code:'network'});
    return {data:[item]};
  }));
  await source.getPopular(); assert.deepEqual(hosts,['api.mangalib.me','hapi.hentaicdn.org']);
  for (const code of ['auth_required','cancelled','rate_limited','parse_error']) {
    let calls = 0;
    const failed = createLibGroup(context(() => { calls++; throw Object.assign(new Error(code),{code}); }));
    await assert.rejects(failed.getPopular(),error => error.code === code);
    assert.equal(calls,1);
  }
});

test('runtime mirrors, settings and signed grants use the same API list', () => {
  const source = sourceDefinitions().find(value => value.id === 'ru.mangalib');
  const setting = source.settings.fields.find(value => value.key === 'apiDomain');
  assert.equal(defaultLibGroupApiDomain,'https://api.mangalib.me');
  assert.deepEqual([...libGroupApiDomains],['https://api.mangalib.me','https://hapi.hentaicdn.org']);
  assert.equal(setting.default,defaultLibGroupApiDomain);
  assert.deepEqual(setting.options.map(value => value.value),[...libGroupApiDomains]);
  for (const domain of libGroupApiDomains) assert.ok(source.network.origins.includes(domain),domain);
  assert.deepEqual(source.network.origins,['https://mangalib.me',...libGroupApiDomains]);
  for (const retired of ['https://api2.mangalib.me','https://api.cdnlibs.org','https://api.imglib.info'])
    assert.ok(!source.auth.cookieOrigins.includes(retired),retired);
});

test('retired or invalid saved API settings are replaced before any HTTP request', async () => {
  for (const apiDomain of ['https://api2.mangalib.me','https://api.cdnlibs.org','https://api.imglib.info','https://unknown.example',null,5,'']) {
    const source = createLibGroup(context(url => {
      assert.equal(url.origin,defaultLibGroupApiDomain);
      return {data:[item]};
    },{apiDomain}));
    assert.equal((await source.getPopular()).length,1);
  }
});

test('a selected working API fails over once and reuses its replacement until settings change', async () => {
  const hosts = [];
  const saved = {apiDomain:' https://hapi.hentaicdn.org/ '};
  let secondaryAvailable = false;
  const source = createLibGroup(context((url,request) => {
    hosts.push(url.host);
    assert.equal(request.timeoutMs,10000);
    if (url.host === 'hapi.hentaicdn.org' && !secondaryAvailable) throw Object.assign(Error('Bad gateway'),{code:'http_error',httpStatus:502});
    return {data:[item]};
  },saved));
  await source.getPopular();
  await source.getLatest();
  assert.deepEqual(hosts,['hapi.hentaicdn.org','api.mangalib.me','api.mangalib.me']);
  // Switching the configured API resets the remembered preference.
  saved.apiDomain = 'https://api.mangalib.me';
  await source.getPopular();
  saved.apiDomain = 'https://hapi.hentaicdn.org'; secondaryAvailable = true;
  await source.getPopular();
  assert.equal(hosts.at(-1),'hapi.hentaicdn.org');
});

test('a remembered mirror can fail over again without affecting other source instances', async () => {
  const hosts = [];
  let primaryAvailable = false;
  const source = createLibGroup(context(url => {
    hosts.push(url.host);
    if (url.host === 'api.mangalib.me' ? !primaryAvailable : primaryAvailable)
      throw Object.assign(Error('Unavailable'),{code:'timeout'});
    return {data:[item]};
  }));
  await source.getPopular();
  primaryAvailable = true;
  await source.getPopular();
  assert.deepEqual(hosts,['api.mangalib.me','hapi.hentaicdn.org','hapi.hentaicdn.org','api.mangalib.me']);
  const independent = createLibGroup(context(url => {assert.equal(url.host,'api.mangalib.me');return {data:[]};}));
  await independent.getPopular();
});
test('restricted chapter error from HTTP 403 is not hidden by mirror retries', async () => {
  let calls = 0;
  const source = createLibGroup(context(() => { calls++; throw {code:'access_denied',status:403,
    body:{data:{restricted_view:{is_open:false,price:18,expired_at:'2026-07-08T06:17:00Z'}}}}; }));
  await assert.rejects(source.getPages({mangaId:'demo',chapterId:'2|42'}),error =>
    error.code === 'chapter_unavailable' && error.access.type === 'temporarilyUnavailable' && error.access.priceLabel === '18');
  assert.equal(calls,1);
});
test('chapter list reverses endpoint order without merging chapter identities', async () => {
  const source = createLibGroup(context(() => ({data:[{volume:1,number:1},{volume:1,number:2}]})));
  assert.deepEqual((await source.getChapters({mangaId:'demo'})).map(item => item.id),['1|2','1|1']);
});
test('auto selects the image server once for a chapter and reuses a successful probe', async () => {
  let probes = 0, constants = 0;
  const ctx = context((url,request) => {
    if (request.method === 'HEAD') {
      probes++;
      assert.equal(request.headers.Origin,undefined);
      assert.equal(request.headers.Referer,'https://mangalib.me/');
      return '';
    }
    if (url.pathname.endsWith('/constants')) {
      constants++;
      return {data:{imageServers:[{id:'compress',url:'https://img.example',site_ids:[1]},
        {id:'main',url:'https://backup.example',site_ids:[1]}]}};
    }
    return {data:{pages:Array.from({length:40},(_,index) => ({slug:String(index+1),url:`/same-bucket/${40-index}.png`}))}};
  },{imageServer:'auto'});
  const source = createLibGroup(ctx);
  const pages = await source.getPages({mangaId:'demo',chapterId:'1|1'});
  assert.equal(pages.length,40); assert.equal(probes,1); assert.equal(constants,1);
  assert.equal(pages[0].imageUrl,'https://img.example/same-bucket/40.png');
  assert.deepEqual(pages.map(item => item.index),Array.from({length:40},(_,index) => index));
  await source.getPages({mangaId:'demo',chapterId:'1|1'});
  assert.equal(probes,1); assert.equal(constants,1);
});
test('MangaLib falls back from the selected CDN on a real HTTP 404', async () => {
  const probed = [];
  const source = createLibGroup(context((url,request) => {
    if (request.method === 'HEAD') {
      probed.push(url.href);
      if (url.hostname === 'img3.cdnrulib.link') {
        throw Object.assign(Error('Missing image'),{code:'not_found',httpStatus:404});
      }
      return '';
    }
    if (url.pathname.endsWith('/constants')) return {data:{imageServers:[
      {id:'secondary',url:'https://img3.cdnrulib.link',site_ids:[1]},
      {id:'compress',url:'https://img3.cdnlibs.org',site_ids:[1]},
    ]}};
    return {data:{pages:[
      {slug:2,url:'//manga/example/2.jpg'},{slug:1,url:'//manga/example/1.jpg'},
      {slug:3,url:'https://img3.cdnlibs.org/manga/example/3.jpg'},
    ]}};
  },{imageServer:'secondary'}));
  const pages = await source.getPages({mangaId:'demo',chapterId:'1|77'});
  assert.deepEqual(probed,['https://img3.cdnrulib.link/manga/example/1.jpg','https://img3.cdnlibs.org/manga/example/1.jpg']);
  assert.deepEqual(pages,[1,2,3].map((page,index) => ({index,imageUrl:`https://img3.cdnlibs.org/manga/example/${page}.jpg`})));
});
test('details use API genres, tags, format and age without requesting HTML', async () => {
  let calls=0;
  const source = createLibGroup(context((url,request) => {
    calls++; assert.equal(request.responseType,'json');
    assert.ok(url.searchParams.getAll('fields[]').includes('caution'));
    assert.ok(!url.searchParams.getAll('fields[]').includes('ageRestriction'));
    return {data:{...item,summary:'Summary',tags:[{name:'Office workers'},{name:'drama'}],
      format:[{name:'В цвете'}],ageRestriction:{label:'18+'}}};
  }));
  const details = await source.getDetails({mangaId:item.slug_url});
  assert.equal(details.id,item.slug_url); assert.equal(details.description,'Summary');
  assert.deepEqual(details.tags,['Drama','Office workers','В цвете']);
  assert.equal(details.ageRating,'18+'); assert.equal(calls,1);
});
test('similar titles stay within current site and retain recommendation order', async () => {
  const source = createLibGroup(context(() => ({data:[{media:item},{media:{...item,slug_url:'other-site',site:4}},
    {media:{...item,slug_url:'recommended',site:1}},{media:{...item,slug_url:'recommended',site:1}}]})));
  const result = await source.getRecommendations({mangaId:item.slug_url});
  assert.deepEqual(result.items.map(item => item.id),['recommended']); assert.equal(result.hasNextPage,false);
});

test('recommendation pages reuse their shared API result', async () => {
  let calls=0;
  const source=createLibGroup(context(() => {calls++;return {data:Array.from({length:50},(_,i)=>({media:{...item,slug_url:'r'+i,site:1}}))};}));
  const first=await source.getRecommendations({mangaId:item.slug_url,page:1});
  const next=await source.getRecommendations({mangaId:item.slug_url,page:2});
  assert.equal(calls,1); assert.ok(first.items.length); assert.ok(next.items.length);
  assert.notEqual(first.items[0].id,next.items[0].id);
});

test('real Haikyu API shape exposes six genres and four tags with no HTML fallback', async () => {
  const row=JSON.parse(await readFile(new URL('./fixtures/libgroup-haikyu-api.json',import.meta.url),'utf8'));
  let requests=0;const source=createLibGroup(context(()=>{requests++;return {data:row};}));
  const details=await source.getDetails({mangaId:row.slug_url});
  assert.equal(details.id,'772--haikyu');assert.equal(details.ageRating,'16+');
  assert.deepEqual(details.tags,['Драма','Комедия','Повседневность','Сёнэн','Спорт','Школа','Дружба','Япония','ГГ мужчина','Спортивное тело']);
  assert.equal(requests,1);
});

test('malformed similar payloads do not poison the recommendation cache', async () => {
  let calls=0; const source=createLibGroup(context(()=>++calls===1 ? {data:[{}]} : {data:[]}));
  await assert.rejects(source.getRecommendations({mangaId:'self'}),error=>error.code==='parse_error');
  assert.deepEqual((await source.getRecommendations({mangaId:'self'})).items,[]);assert.equal(calls,2);
});

test('details field contract accepts the request for all LibGroup site IDs', async () => {
  const {fields}=JSON.parse(await readFile(new URL('./fixtures/libgroup-detail-fields.json',import.meta.url),'utf8'));
  const allowed=new Set(fields);
  for(const siteId of [1,2,4]) {
    let calls=0;
    const source=createLibGroup(context((url,request)=>{
      calls++;
      const requested=url.searchParams.getAll('fields[]');
      const invalid=requested.findIndex(field=>!allowed.has(field));
      // The API validates request field names independently of response keys.
      if(invalid!==-1) throw Object.assign(Error('Invalid detail field'),{code:'http_error',httpStatus:422,
        body:{data:{['fields.'+invalid]:['Выбранное значение ошибочно.']}}});
      assert.ok(requested.includes('caution'));
      assert.equal(request.headers['Site-Id'],String(siteId));
      return {data:{...item,ageRestriction:{label:'18+'},tags:[{name:'API tag'}],format:[{name:'В цвете'}]}};
    },{},siteId));
    const details=await source.getDetails({mangaId:item.slug_url});
    assert.equal(details.id,item.slug_url);assert.equal(details.ageRating,'18+');
    assert.deepEqual(details.tags,['Drama','API tag','В цвете']);assert.equal(calls,1);
  }
});

test('LibGroup can return native image URLs when HEAD requires an explicit grant', async () => {
  const ctx = context((url,request) => {
    if (request.method === 'HEAD') throw Object.assign(Error('probe denied'),{code:'permission_denied'});
    if (url.pathname.endsWith('/constants')) return {data:{imageServers:[
      {id:'compress',url:'https://new.example.org',site_ids:[1]},
      {id:'main',url:'https://alt.example.org',site_ids:[1]}]}};
    return {data:{pages:[{slug:'1',url:'/chapter/page.jpg'}]}};
  },{imageServer:'auto'});
  const pages = await createLibGroup(ctx).getPages({mangaId:'demo',chapterId:'1|1'});
  assert.equal(pages[0].imageUrl,'https://new.example.org/chapter/page.jpg');
});
