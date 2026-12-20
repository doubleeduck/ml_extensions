import {chapter,filter,isoDate,manga,parseError,record,string} from '../core/data.mjs';
import {finiteNumber,requireArray,requireRecord,requireText,urlWithQuery} from '../core/http.mjs';
import {chapterTitle,mediaUrl,readerPages,related,segment} from '../core/reader_api.mjs';

const sorts = [['followedCount','По популярности'],['rating','По рейтингу'],['siteLatest','По обновлению'],['relevance','По релевантности']];
const types = {ja:'Манга',ko:'Манхва',zh:'Маньхуа',en:'Комикс',art:'Артбук'};
const options = [
  ['original_language','Тип',Object.entries(types)],
  ['translation','Язык перевода',[['ru','Русский'],['en','Английский']]],
  ['status','Статус',[['ongoing','Онгоинг'],['completed','Завершён'],['hiatus','Приостановлен'],['cancelled','Отменён']]],
  ['age_rating','Возраст',[0,6,12,16,18].map(age => [String(age),age+'+'])],
];
const genres = ['Shounen','Shoujo','Seinen','Josei','Ecchi'];
function filters(tags) {
  return [{...filter('sort','sort','Сортировка',sorts),supportsDirection:false},
    ...options.map(([key,label,values]) => filter('multiSelect',key,label,values)),
    filter('triStateMultiSelect','genres','Аудитория',genres.map(name => [name,name])),
    ...(tags.length ? [filter('triStateMultiSelect','tags','Жанры и теги',tags)] : []),
    filter('singleSelect','licensed','Доступность',[['exclude','Можно читать'],['only','Только лицензированные']]),
    filter('text','year','Год выпуска'),filter('text','min_chapters','Минимум глав')];
}

function catalogQuery({searchTerm,page = 1,selectedFilters:s = {}} = {},sort) {
  const q = string(searchTerm);
  const query = {lang:'ru',page,per_page:20,q,sort:sort ?? (sorts.some(([key]) => key === s.sort?.[0])
    ? s.sort[0] : q ? 'relevance' : 'followedCount')};
  for (const [key] of options) if (s[key]?.length) query[key] = s[key].join(',');
  for (const key of ['genres','tags']) {
    const included = [], excluded = [];
    for (const value of s[key] ?? []) {
      (value.startsWith('exclude:') ? excluded : included).push(value.replace(/^(?:include|exclude):/u,''));
    }
    if (included.length) query['included_'+key] = included.join(',');
    if (excluded.length) query['excluded_'+key] = excluded.join(',');
  }
  if (/^\d{4}$/u.test(s.year?.[0])) query.year = s.year[0];
  if (s.licensed?.[0]) query.licensed = s.licensed[0];
  query.min_chapters = /^\d{1,5}$/u.test(s.min_chapters?.[0]) ? s.min_chapters[0] : 1;
  return query;
}

// Read only the public web client's configuration. Never evaluate remote code.
async function clientConfig(text) {
  const path = (await text('/')).match(/<script\b[^>]*\bsrc=["'](\/assets\/index-[\w.-]+\.js)["']/iu)?.[1];
  if (!path) throw parseError('MangaLove client entry was not found.');
  const script = await text(path);
  const name = script.match(/["']X-API-Key["']\s*:\s*([\w$]+)/iu)?.[1];
  if (name) {
    for (const match of script.matchAll(/(?:^|[,\s;])([\w$]+)\s*=\s*["']([a-f0-9]{64})["']/giu)) {
      if (match[1] === name) return match[2];
    }
  }
  throw parseError('MangaLove public client configuration changed.');
}

function parseChapter(row) {
  const number = requireText(row.chapter_num,'chapter number');
  return chapter({id:requireText(row.id),number:finiteNumber(number,-1),
    title:chapterTitle(row.volume,number,row.title),uploadedAt:isoDate(row.published_at)});
}

export default function createMangaLove(ctx) {
  const base = ctx.baseUrl;
  let config, filterList;
  async function request(url,headers = {},responseType = 'json') {
    const response = await ctx.http.request({method:'GET',url,responseType,userAgentProfile:'browser',
      headers:{Referer:base+'/',...headers}});
    return response.body;
  }
  const text = path => request(new URL(path,base).href,{},'text');
  async function api(path,query = {},retry = true) {
    const active = config ??= clientConfig(text).catch(error => {config = null; throw error;});
    const key = await active;
    try {
      return requireRecord(await request(urlWithQuery('/api/v1/manga/'+path,base,query),{'X-API-Key':key}),'MangaLove response');
    } catch (error) {
      if (!retry || error.httpStatus !== 401 || !/api key/iu.test(record(error.body).error ?? '')) throw error;
      if (active === config) config = null;
      return api(path,query,false);
    }
  }
  function title(row) {
    requireRecord(row,'MangaLove title');
    const tags = [...(row.genres ?? []),...(row.themes ?? [])].map(string).filter(Boolean);
    return manga({id:requireText(row.id),title:requireText(string(row.title_ru) ?? string(row.title) ?? row.title_en),
      secondaryTitle:string(row.title_en),coverUrl:mediaUrl(row.cover_url,base),description:string(row.description_ru) ?? string(row.description),
      author:string(row.author),artist:string(row.artist),status:string(row.status),type:types[row.original_language] ?? null,
      ageRating:row.age_rating != null ? String(row.age_rating)+'+' : null,rating:finiteNumber(row.rating_avg,null),
      releaseYear:row.year ? String(row.year) : null,tags:[...new Set(tags)]});
  }
  async function catalog(query,sort) {
    const data = await api('catalog',catalogQuery(query,sort));
    return requireArray(data.manga,'catalog').map(title);
  }
  async function loadFilters() {
    const response = await request(new URL('/mangadex-api/manga/tag',base).href);
    const tags = requireArray(response.data,'tags').flatMap(row => {
      const name = record(record(row.attributes).name);
      const label = string(name.ru) ?? string(name.en);
      return label ? [[requireText(row.id),label]] : [];
    });
    return filters(tags);
  }
  return {
    async getFilters({refresh = false} = {}) {
      if (refresh) filterList = null;
      return filterList ??= loadFilters().catch(error => {
        filterList = null;
        if (['network','timeout','not_found','access_denied','parse_error'].includes(error.code)) return filters([]);
        throw error;
      });
    },
    getPopular:query => catalog(query,'followedCount'),
    getLatest:query => catalog(query,'siteLatest'),
    search:query => catalog(query),
    async getDetails({mangaId}) {return title(await api(segment(mangaId),{lang:'ru'}));},
    getRecommendations:related(async id => requireArray((await api(id+'/similar',{lang:'ru',limit:12})).similar,'similar titles').map(title)),
    async getChapters({mangaId}) {
      const load = page => api(segment(mangaId)+'/chapters',{lang:'ru',page});
      const first = await load(1), rows = requireArray(first.chapters,'chapters');
      const total = finiteNumber(first.total,rows.length);
      const count = Math.ceil(total / Math.max(1,rows.length));
      if (count > 100 || !rows.length && total) throw parseError('Invalid MangaLove chapter count.');
      const result = new Map();
      function append(data,page) {
        if (Number(data.page) !== page) throw parseError('Unexpected MangaLove chapter page.');
        for (const item of requireArray(data.chapters,'chapters').map(parseChapter)) result.set(item.id,item);
      }
      append(first,1);
      // The first page carries the total. Keep fan-out below the host limit.
      for (let page = 2; page <= count; page += 3) {
        const batch = await Promise.all(Array.from({length:Math.min(3,count-page+1)},(_,i) => load(page+i)));
        batch.forEach((data,i) => append(data,page+i));
      }
      return [...result.values()].reverse();
    },
    async getPages({mangaId,chapterId}) {
      const data = await api(`${segment(mangaId)}/chapters/${segment(chapterId)}/pages`,{quality:'data'});
      return readerPages(data.pages,base);
    },
  };
}
