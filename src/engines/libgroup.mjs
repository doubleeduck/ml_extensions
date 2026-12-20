import {recent} from '../core/recent.mjs';
import {parseError, record, string} from '../core/data.mjs';
import {finiteNumber, requireArray, requireRecord, requireText, urlWithQuery} from '../core/http.mjs';
import {defaultLibGroupApiDomain, libGroupApiDomains} from './libgroup_config.mjs';
import {decodeChapterId, needsTitlePreview, parseAccess, parseCatalogManga, parseChapterEntries, parseDetails,
  parseFilters, searchParameters, supportsSite, unavailable} from './libgroup_parser.mjs';

const constantFields = ['genres','tags','types','scanlateStatus','status','format','ageRestriction','imageServers'];
// Request field names differ from response names: caution returns ageRestriction.
// Sending fields[]=ageRestriction makes the API reject the whole request (422).
const detailFields = ['background','eng_name','otherNames','summary','releaseDate','type_id','caution','views','close_view','rate_avg','rate',
  'genres','tags','teams','user','franchise','authors','publisher','userRating','moderated','metadata','metadata.count',
  'metadata.close_comments','manga_status_id','chap_count','status_id','artists','format'];
export default function createLibGroup(ctx) {
  const siteId = Number(ctx.parameters.siteId), origin = new URL(ctx.baseUrl).origin;
  if (![1,2,4].includes(siteId)) throw new Error('Invalid LibGroup site configuration');
  const constantsCache = new Map(), probeCache = new Map();
  let apiPreference;
  const dataList = value => requireArray(requireRecord(value).data,'LibGroup data');
  const dataMap = value => requireRecord(requireRecord(value).data,'LibGroup data');
  async function settings() {
    const config = {imageServer:'compress',titleLanguage:'eng',chapterMode:'ms_mixing',showAlternativeBranchSource:false,
      apiDomain:defaultLibGroupApiDomain,...record(await ctx.settings.get('source'))};
    const domain = typeof config.apiDomain === 'string' ? config.apiDomain.trim().replace(/\/+$/u,'') : '';
    config.apiDomain = libGroupApiDomains.includes(domain) ? domain : defaultLibGroupApiDomain;
    return config;
  }
  // Native requests do not need a browser CORS Origin. Some LibGroup edges
  // stall on it even though the same URL works with Referer and Site-Id alone.
  const headers = () => ({Accept:'application/json, text/plain, */*',Referer:`${origin}/`,'Site-Id':String(siteId)});
  async function json(path, query, config, allowNotFound = false) {
    const configured = config.apiDomain;
    const preferred = apiPreference?.configured === configured ? [apiPreference.active] : [];
    const domains = [...new Set([...preferred,configured,...libGroupApiDomains])];
    let last, onlyNotFound = true;
    for (const domain of domains) {
      try {
        const response = await ctx.http.request({method:'GET',url:urlWithQuery(`/api${path}`,domain,query),responseType:'json',timeoutMs:10000,headers:headers()});
        const body = requireRecord(response.body,'LibGroup response');
        if (allowNotFound && record(record(body.data).toast).message === 'Not Found') continue;
        apiPreference = {configured,active:domain};
        return body;
      } catch (error) {
        const body = record(error.body ?? error.response?.body), value = record(body.data ?? body);
        const access = parseAccess(value);
        if (access.type !== 'available') throw unavailable(access);
        const status = error.httpStatus ?? error.status ?? error.response?.status;
        if (!error.code && !status) throw error;
        onlyNotFound &&= status === 404;
        // Do not retry authentication, rate limits, cancellation or a parser
        // failure against every mirror. Host cancellation covers child IO.
        if (!['network','offline','timeout','not_found'].includes(error.code) && ![404,500,502,503,504].includes(status)) throw error;
        last = error;
      }
    }
    if (allowNotFound && onlyNotFound) return null;
    throw last ?? parseError('LibGroup API mirrors did not return a valid response.');
  }
  async function constants(config, refresh = false) {
    const key = config.apiDomain;
    if (refresh) constantsCache.delete(key);
    if (constantsCache.has(key)) return constantsCache.get(key);
    const value = dataMap(await json('/constants',{'fields[]':constantFields},config));
    // Config changes cannot accumulate unlimited caches in a long-lived worker.
    if (constantsCache.size >= 8) constantsCache.delete(constantsCache.keys().next().value);
    constantsCache.set(key,value); return value;
  }
  async function catalog(page, query, config) {
    return dataList(await json('/manga',{'site_id[]':[siteId],page:Math.max(1,page),...query},config)).map(item => parseCatalogManga(item,config));
  }
  async function bySlug(id, config) {
    const index = id.indexOf('--'), token = (index < 0 ? id : id.slice(index+2)).trim();
    const normalized = token.replace(/[_-]/gu,' ').replace(/\s+/gu,' ').trim();
    for (const term of [...new Set([token,normalized])].filter(Boolean)) {
      const items = dataList(await json('/manga',{'site_id[]':[siteId],q:term},config));
      const item = items.find(value => requireRecord(value).slug_url === id);
      if (item) return item;
    }
    throw Object.assign(new Error('LibGroup title could not be found'),{code:'title_not_found'});
  }
  async function availableServers(config) {
    const map = new Map();
    for (const server of dataList({data:(await constants(config)).imageServers})) {
      const item = requireRecord(server,'image server');
      if (supportsSite(item,siteId)) {
        map.set(item.id == null ? '' : String(item.id),requireText(item.url,'image server url'));
      }
    }
    return map;
  }
  async function readableImage(url) {
    try {
      const response = await ctx.http.request({method:'HEAD',url,responseType:'text',timeoutMs:6000,
        headers:{Accept:'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',Referer:`${origin}/`}});
      const rawSize = response.headers['content-length'];
      const size = rawSize == null || rawSize === '' ? NaN : Number(rawSize);
      const type = response.headers['content-type'];
      return response.status >= 200 && response.status < 300 &&
        (!type || type.toLowerCase().startsWith('image/')) && (!Number.isFinite(size) || size > 600);
    } catch (error) {
      if (['cancelled','auth_session_changed'].includes(error.code)) throw error;
      // The app can load public images even when JS cannot probe that CDN.
      if (error.code === 'permission_denied') return false;
      if (['network','offline','timeout','not_found','auth_required','challenge_required','access_denied'].includes(error.code) ||
        error.httpStatus || error.status) return false;
      throw error;
    }
  }
  async function pageServer(config, servers, path) {
    const order = config.imageServer === 'auto'
      ? ['compress','main','secondary']
      : [config.imageServer,'compress','main','secondary'];
    const candidates = [...new Set(order.map(id => servers.get(id)).filter(Boolean))];
    if (!candidates.length && servers.size) return servers.values().next().value;
    if (!candidates.length) throw parseError('LibGroup did not expose an image server for this site.');
    if (candidates.length === 1) return candidates[0];
    const key = JSON.stringify([candidates,path]);
    if (probeCache.has(key)) return probeCache.get(key);
    for (const server of candidates) {
      if (await readableImage(server+path)) {
        if (probeCache.size >= 128) probeCache.delete(probeCache.keys().next().value);
        probeCache.set(key,server);
        return server;
      }
    }
    // HEAD can be unavailable even where the app's GET succeeds.
    return candidates[0];
  }
  const related = recent(async key => {
    const {id,config}=JSON.parse(key), seen=new Set([id]);
    return dataList(await json(`/manga/${encodeURIComponent(id)}/similar`,{},config)).map(value => requireRecord(requireRecord(value).media))
      .filter(media => media.site == null || Number(media.site) === siteId).map(media => parseCatalogManga(media,config))
      .filter(item => !seen.has(item.id) && seen.add(item.id));
  });
  return {
    async getFilters({refresh = false} = {}) { const config = await settings(); return parseFilters(await constants(config,refresh),siteId); },
    async getPopular({page = 1} = {}) { return catalog(page,{sort_by:'views'},await settings()); },
    async getLatest({page = 1} = {}) {
      const config = await settings(), items = dataList(await json('/latest-updates',{page:Math.max(1,page)},config));
      return items.length ? items.map(item => parseCatalogManga(item,config)) : catalog(page,{sort_by:'last_chapter_at'},config);
    },
    async search(query) {
      return catalog(query.page,query.searchTerm.trim() || Object.keys(query.selectedFilters ?? {}).length ? searchParameters(query) : {sort_by:'views'},await settings());
    },
    async getDetails({mangaId}) {
      const config = await settings(), payload = await json(`/manga/${encodeURIComponent(mangaId)}`,{'fields[]':detailFields},config,true);
      const details = payload == null || record(payload.data).toast ? null : dataMap(payload);
      const preview = !details || needsTitlePreview(details,config) ? await bySlug(mangaId,config) : null;
      return parseDetails({preview,details,settings:config});
    },
    async getChapters({mangaId}) {
      const config = await settings();
      return dataList(await json(`/manga/${encodeURIComponent(mangaId)}/chapters`,{},config)).flatMap(value => parseChapterEntries(value,config)).reverse();
    },
    async getPages({mangaId,chapterId}) {
      const query = decodeChapterId(chapterId), config = await settings();
      const data = dataMap(await json(`/manga/${encodeURIComponent(mangaId)}/chapter`,query,config)), access = parseAccess(data);
      if (access.type !== 'available') throw unavailable(access);
      const items = requireArray(data.pages,'chapter.pages').map(raw => {
        const item = requireRecord(raw,'page'), url = requireText(item.url,'page.url');
        return {order:finiteNumber(item.slug),url,absolute:/^https?:\/\//u.test(url)};
      }).sort((left,right) => left.order-right.order);
      const relative = items.find(item => !item.absolute);
      const path = url => '/' + url.replace(/^\/+/u,'');
      const server = relative ? await pageServer(config,await availableServers(config),path(relative.url)) : null;
      return items.map(({url,absolute},index) => ({index,imageUrl:absolute ? url : server+path(url)}));
    },
    async getRecommendations({mangaId,page = 1}) {
      const config = await settings(), normalized = Math.max(1,page);
      const all = await related(JSON.stringify({id:mangaId,config}));
      return {page:normalized,hasNextPage:normalized*20 < all.length,items:all.slice((normalized-1)*20,normalized*20)};
    },
  };
}
