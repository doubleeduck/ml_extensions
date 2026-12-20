import test from 'node:test';
import assert from 'node:assert/strict';
import createSource from '../src/index.mjs';
import {sourceDefinitions} from '../src/definitions.mjs';

function fixture(id,handler) {
  const definition = sourceDefinitions().find(source => source.id === 'ru.'+id);
  assert.equal(definition.auth.profileId,'host.session.v1');
  assert.deepEqual(definition.auth.rules.tokenStorageKeys,['token']);
  assert.deepEqual(definition.network.authOrigins,[definition.baseUrl]);
  assert.deepEqual(definition.auth.sessionExport.values,[]);
  const calls = [];
  const source = createSource({sourceId:definition.id,baseUrl:definition.baseUrl,http:{
    request:async request => {
      const url = new URL(request.url);
      assert.equal(url.origin,definition.baseUrl);
      calls.push(request);
      return {body:await handler(url.pathname,url.searchParams,request)};
    },
  }});
  return {source,calls};
}

const script = '<script type="module" src="/assets/index-xyz.js"></script>';
const config = value => `const site="public",header="${value.repeat(64)}",headers={"X-API-Key":header};`;
function love(handler) {
  return fixture('mangalove',(path,params,request) => {
    if (path === '/') return script;
    if (path === '/assets/index-xyz.js') return config('a');
    return handler(path,params,request);
  });
}

test('MangaLove shares client configuration, caches tags and applies inclusion/exclusion filters',async () => {
  const {source,calls} = love((path,params,request) => {
    if (path === '/mangadex-api/manga/tag') return {data:[{id:'one',attributes:{name:{en:'Drama'}}}]};
    assert.equal(request.headers['X-API-Key'],'a'.repeat(64));
    if (path.endsWith('/similar')) return {similar:[{id:'me',title:'Own'},{id:'other',title:'Other'}]};
    assert.equal(path,'/api/v1/manga/catalog');
    return {manga:[{id:'me',title_ru:'Тайтл',cover_url:'/cover.jpg'}]};
  });
  const [values,latest,results,related] = await Promise.all([
    source.getPopular(),source.getLatest(),source.search({searchTerm:'Тайтл',page:2,
      selectedFilters:{tags:['include:one','exclude:two'],status:['completed'],original_language:['ja'],translation:['ru']}}),
    source.getRecommendations({mangaId:'me'}),
  ]);
  assert.equal(values[0].coverUrl,'https://mangalove.ru/cover.jpg');
  assert.equal(latest.length,1);assert.equal(results[0].title,'Тайтл');
  assert.deepEqual(related.items.map(item => item.id),['other']);
  assert.equal((await source.getRecommendations({mangaId:'me',page:2})).items.length,0);
  assert.equal(calls.length,6);
  const queries = calls.slice(2,5).map(call => new URL(call.url).searchParams);
  assert.deepEqual(queries.map(q => q.get('sort')),['followedCount','siteLatest','relevance']);
  assert.deepEqual(Object.fromEntries(queries[2]),{lang:'ru',page:'2',per_page:'20',q:'Тайтл',sort:'relevance',
    included_tags:'one',excluded_tags:'two',status:'completed',original_language:'ja',translation:'ru',min_chapters:'1'});
  const [a,b] = await Promise.all([source.getFilters(),source.getFilters()]);
  assert.equal(a,b);assert.equal(a.find(f=>f.key==='tags').options[0].label,'Drama');
  await source.getFilters({refresh:true});assert.equal(calls.length,8);
});

test('MangaLove rotates the public client configuration once on 401 and never evaluates scripts',async () => {
  let round = 0;
  const {source} = fixture('mangalove',(path,params,request) => {
    if (path === '/') return script;
    if (path.startsWith('/assets/')) return 'throw Error();'+config(++round === 1 ? 'a' : 'b');
    if (request.headers['X-API-Key'] !== 'b'.repeat(64)) throw Object.assign(Error(),{httpStatus:401,body:{error:'Invalid or missing API key'}});
    return {id:'m',title:'M',rating_avg:9.5};
  });
  assert.equal((await source.getDetails({mangaId:'m'})).rating,9.5);assert.equal(round,2);
  const broken = fixture('mangalove',()=>'<script src="https://elsewhere.example/index-x.js"></script>');
  await assert.rejects(broken.source.getPopular(),{code:'parse_error'});assert.equal(broken.calls.length,1);
});

test('MangaLove paginates long chapters, preserves page order and validates IDs',async () => {
  const {source,calls} = love((path,params) => {
    if (path.endsWith('/pages')) return {pages:['/1.jpg','https://new.example.org/2.jpg','/1.jpg']};
    const page = Number(params.get('page'));
    return {page,total:5,chapters:[1,2,3,4,5].slice((page-1)*2,page*2).map(n=>({id:'c'+n,chapter_num:String(n),volume:1,title:'Глава '+n}))};
  });
  const chapters = await source.getChapters({mangaId:'m'});
  assert.deepEqual(chapters.map(c=>c.id),['c5','c4','c3','c2','c1']);
  assert.equal(chapters[0].title,'Том 1. Глава 5');
  const pages = await source.getPages({mangaId:'m',chapterId:'c1'});
  assert.equal(pages.length,3);assert.equal(pages[1].imageUrl,'https://new.example.org/2.jpg');
  await assert.rejects(source.getPages({mangaId:'m',chapterId:'../wrong'}),{code:'parse_error'});
  assert.equal(calls.length,6);
});

test('TeleManga combines text, sort and filters with offset and maps related titles and metadata',async () => {
  const row = {id:'slug',titleRu:'Название',cover:'/cover.jpg',authors:[{name:'Автор'}],tags:[{name:'Драма'}],year:2024};
  const {source,calls} = fixture('telemanga',path => path.endsWith('/filter') ? [row] :
    path.endsWith('/similar/cards') ? [row,{id:'related',titleRu:'Другое'}] : row);
  assert.ok((await source.getFilters()).some(f=>f.key==='genre'));
  const [item] = await source.search({page:3,searchTerm:'Название',selectedFilters:{genre:['Драма'],theme:['Монстры'],format:['Веб-комикс'],limitation:['Для всех'],sort:['rating','asc'],year:['2024']}});
  assert.equal(item.coverUrl,'https://cdn.telemanga.me/cover.jpg');
  assert.equal(calls[0].method,'POST');assert.equal(new URL(calls[0].url).searchParams.get('offset'),'40');
  assert.deepEqual(calls[0].body,{filters:{title:'Название',genre:'Драма',theme:'Монстры',format:'Веб-комикс',limitation:'Для всех',year:2024},sortBy:'rating',sortOrder:'ASC'});
  await source.getPopular();await source.getLatest();
  assert.deepEqual(calls.slice(1).map(call=>call.body.sortBy),['popularity','lastUpdated']);
  assert.equal((await source.getDetails({mangaId:'slug'})).author,'Автор');
  assert.deepEqual((await source.getRecommendations({mangaId:'slug'})).items.map(item=>item.id),['related']);
});

test('TeleManga keeps fractional numbers distinct across volumes and stops on a repeated window',async () => {
  const rows = Array.from({length:100},(_,i)=>({numeration:100.5-i,volume:2}));
  const {source,calls} = fixture('telemanga',(path,params) => {
    if (path.endsWith('/chapters')) return params.get('offset') === '0' ? rows : [{numeration:1.5,volume:1},{numeration:1}];
    assert.equal(path,'/api/manga/slug/reader/1.5');assert.equal(params.get('volume'),'1');
    return {pages:['/1.jpg','https://images.example.org/2.jpg']};
  });
  const chapters = await source.getChapters({mangaId:'slug'});
  assert.deepEqual(chapters.slice(-3).map(c=>c.id),['2:1.5','1:1.5','1']);
  const pages = await source.getPages({mangaId:'slug',chapterId:'1:1.5'});
  assert.equal(pages[0].imageUrl,'https://cdn.telemanga.me/1.jpg');
  await assert.rejects(source.getPages({mangaId:'slug',chapterId:'1:../2'}),{code:'parse_error'});
  assert.equal(calls.length,3);
  const repeated = fixture('telemanga',()=>rows);
  await assert.rejects(repeated.source.getChapters({mangaId:'slug'}),{code:'parse_error'});
  assert.equal(repeated.calls.length,2);
});
