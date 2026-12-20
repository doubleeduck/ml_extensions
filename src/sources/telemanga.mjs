import {chapter,filter,isoDate,manga,parseError,records,string} from '../core/data.mjs';
import {finiteNumber,requireArray,requireRecord,requireText,urlWithQuery} from '../core/http.mjs';
import {chapterTitle,mediaUrl,readerPages,related,segment} from '../core/reader_api.mjs';

const cdn = 'https://cdn.telemanga.me/';
const sorts = [['popularity','По популярности'],['lastUpdated','По обновлению'],['totalRating','По количеству оценок'],
  ['totalChapters','По количеству глав'],['publishedAt','По новизне'],['rating','По рейтингу'],['title','По названию']];
const groups = [
  ['type','Тип',['Манга','Манхва','Маньхуа','Комикс']],
  ['status','Статус',['Онгоинг','Завершён','Хиатус','Отменён']],
  ['genre','Жанр',['Детектив','Драма','Исекай','Исторический','Комедия','Криминал','Махо-сёдзё','Медицина','Меха',
    'Научная фантастика','Повседневность','Приключения','Психология','Романтика','Спорт','Супергерои','Трагедия',
    'Триллер','Ужасы','Уся','Фэнтези','Экшен']],
  ['theme','Тема',['Боевые искусства','Вампиры','Видеоигры','Виртуальная реальность','Военный','Выживание','Гарем',
    'Гяру','Девушки-монстры','Демоны','Животные','Злодейка','Инопланетяне','Кроссдрессинг','Кулинария','Магия','Мафия',
    'Монстры','Музыка','Ниндзя','Обмен полами','Офисные работники','Полиция','Постапокалипсис','Призраки',
    'Путешествия во времени','Реверс-гарем','Реинкарнация','Самураи','Сверхъестественное','Традиционные игры','Хулиганы','Школа']],
  ['format','Формат',['Адаптация','Антология','Ваншот','Веб-комикс','Длинная полоса','Додзинси','Ёнкома',
    'Официальная раскраска','Полная раскраска','Премия','Самиздат','Фан-раскраска']],
  ['limitation','Возраст',['Для всех','18+']],
];
const names = rows => records(rows).map(row => string(row.name)).filter(Boolean);
function title(row) {
  requireRecord(row,'TeleManga title');
  return manga({id:requireText(row.id),title:requireText(string(row.titleRu) ?? row.titleEn),
    secondaryTitle:string(row.titleEn),coverUrl:mediaUrl(row.cover,cdn),description:string(row.description),
    author:names(row.authors).join(', ') || null,artist:names(row.artists).join(', ') || null,
    tags:names(row.tags),type:string(row.type),status:string(row.status),
    rating:finiteNumber(row.rating,null),releaseYear:row.year ? String(row.year) : null});
}

const validNumber = /^\d+(?:\.\d+)?$/u;
function parseChapter(row) {
  const number = requireText(row.numeration), volume = row.volume == null ? null : requireText(row.volume);
  if (!validNumber.test(number) || volume != null && !validNumber.test(volume)) throw parseError('Invalid TeleManga chapter.');
  return chapter({id:volume == null ? number : `${volume}:${number}`,title:chapterTitle(volume,number,row.title),
    number:Number(number),uploadedAt:isoDate(row.createdAt)});
}

export default function createTeleManga(ctx) {
  async function api(path,query,body) {
    const response = await ctx.http.request({method:body ? 'POST' : 'GET',url:urlWithQuery('/api/manga'+path,ctx.baseUrl,query),
      responseType:'json',userAgentProfile:'browser',headers:{Accept:'application/json',Referer:ctx.baseUrl+'/'},...(body ? {body} : {})});
    return response.body;
  }
  async function catalog({page = 1,searchTerm,selectedFilters:s = {}} = {},sort) {
    const sortBy = sort ?? (sorts.some(([key]) => key === s.sort?.[0]) ? s.sort[0] : 'popularity');
    const filters = {title:string(searchTerm) ?? ''};
    for (const [key] of groups) if (string(s[key]?.[0])) filters[key] = s[key][0];
    if (/^\d{4}$/u.test(s.year?.[0])) filters.year = Number(s.year[0]);
    const body = {filters,sortBy,sortOrder:s.sort?.[1]?.toLowerCase() === 'asc' ? 'ASC' : 'DESC'};
    return requireArray(await api('/filter',{limit:20,offset:(page-1)*20},body),'catalog').map(title);
  }
  return {
    async getFilters() {
      return [filter('sort','sort','Сортировка',sorts),
        ...groups.map(([key,label,values]) => filter('singleSelect',key,label,values.map(v => [v,v]))),
        filter('text','year','Год выпуска')];
    },
    getPopular:query => catalog(query,'popularity'),
    getLatest:query => catalog(query,'lastUpdated'),
    search:query => catalog(query),
    async getDetails({mangaId}) {return title(await api('/'+segment(mangaId)));},
    getRecommendations:related(async id => requireArray(await api(`/${id}/similar/cards`),'similar titles').map(title)),
    async getChapters({mangaId}) {
      const result = new Map(), limit = 100;
      for (let offset = 0; offset < 10000; offset += limit) {
        const rows = requireArray(await api(`/${segment(mangaId)}/chapters`,{sortOrder:'DESC',offset,limit}),'chapters');
        const size = result.size;
        for (const item of rows.map(parseChapter)) result.set(item.id,item);
        if (rows.length < limit) return [...result.values()];
        if (result.size === size) throw parseError('TeleManga repeated a chapter page.');
      }
      throw parseError('TeleManga chapter pagination limit reached.');
    },
    async getPages({mangaId,chapterId}) {
      const parts = requireText(chapterId).split(':');
      if (parts.length > 2 || !parts.every(part => validNumber.test(part))) throw parseError('Invalid TeleManga chapter ID.');
      const number = parts.pop();
      const data = await api(`/${segment(mangaId)}/reader/${number}`,{volume:parts[0]});
      return readerPages(requireRecord(data).pages,cdn);
    },
  };
}
