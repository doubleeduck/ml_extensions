import {parseError,string} from './data.mjs';
import {requireArray,requireText} from './http.mjs';

export function segment(raw) {
  const value = requireText(raw,'URL segment');
  if (value === '.' || value === '..' || /[\\/?#]/u.test(value)) throw parseError('Invalid URL segment.');
  return encodeURIComponent(value);
}

export function mediaUrl(raw,base) {
  if (!string(raw)) return null;
  const url = new URL(raw,base);
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  url.hash = '';
  return url.href;
}

export function readerPages(input,base) {
  const pages = requireArray(input,'pages');
  if (!pages.length) throw parseError('Chapter has no readable pages.');
  return pages.map((path,index) => ({index,imageUrl:requireText(mediaUrl(path,base),'page URL')}));
}

export function related(load) {
  return async ({mangaId,page = 1}) => {
    const items = page === 1 ? await load(segment(mangaId)) : [];
    return {items:items.filter(item => item.id !== mangaId),page,hasNextPage:false};
  };
}

export function chapterTitle(volume,number,rawTitle) {
  const name = string(rawTitle), label = `Глава ${number}`;
  return (volume == null ? '' : `Том ${volume}. `) + label + (name && name !== label ? ` — ${name}` : '');
}
