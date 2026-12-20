# MangaLaunch Unofficial Extensions

Неофициальное расширение MangaLaunch: подписанный пакет **16 обычных источников** для MangaLaunch.

## Источники

- **PureManga** — `ru.puremanga` (SSO-вход Inuko, фильтры, чтение и похожие тайтлы)
- **AstraManga** — `ru.astramanga` (вход, фильтры, чтение, связанные и похожие тайтлы)
- **Com-X** — `ru.comx` (вход, проверка браузера, включение/исключение фильтров, чтение и «С этим читают»)
- **InkStory** — `ru.inkstory` (SSO-вход Inuko, фильтры, чтение и похожие тайтлы)
- **MangaLib** — `ru.mangalib`
- **ReManga** — `ru.remanga` (каталог, фильтры, чтение, рекомендации, WebView-вход и смена базового URL)
- **ReadManga** — `ru.readmanga`
- **MintManga** — `ru.mintmanga`
- **SeiManga** — `ru.seimanga`
- **SelfManga** — `ru.selfmanga`
- **Usagi** — `ru.usagi`
- **RuMIX** — `ru.rumix`
- **Senkuro** — `ru.senkuro`
- **MangaShi** — `ru.mangashi`
- **MangaLove** — `ru.mangalove`
- **TeleManga** — `ru.telemanga`

Технические extensionId, имена архивов, publisher KeyId и GitHub environment
сохраняют прежние значения с `official` для совместимости обновлений.
Отображаемое название пакета — Unofficial Extensions.


## Документация

- Source diagnostics · [English](docs/SOURCE_DIAGNOSTICS.md) · [Русский](docs/SOURCE_DIAGNOSTICS_RU.md) — `npm run diagnose -- --list`
- [Создание источника и расширения, примеры и публикация — русский](docs/AUTHORING_RU.md)
- [Creating sources and extensions, examples and publication — English](docs/AUTHORING_EN.md)

## Установка

Добавьте GitHub-репозиторий через настройки расширений MangaLaunch либо импортируйте
подписанный `.mlsource` локально. Независимо сверьте fingerprint публичного ключа
издателя и подтвердите разрешения пакета. Обычные и NSFW-пакеты устанавливаются
раздельно; обновления используют прежние ID и ключ издателя.

## Лицензия

Все права защищены. См. [LICENSE](LICENSE).
