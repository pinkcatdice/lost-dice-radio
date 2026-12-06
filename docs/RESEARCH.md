# Основания технических решений

Проверено 5 декабря 2026. Версии получены из npm, исходники Kenku прочитаны из git. Ветка main у библиотек может описывать ещё не опубликованные требования, поэтому runtime выбирается по опубликованному пакету, а не по одному поисковому сниппету.

## Discord

- [Discord: Bringing DAVE to All Discord Platforms](https://discord.com/blog/bringing-dave-to-all-discord-platforms) объявляет обязательный DAVE для звонков с марта 2026.
- [Официальная спецификация Voice/DAVE](https://docs.discord.com/developers/topics/voice-connections) описывает voice gateway, DAVE и UDP. Схема шифрования не реализуется самодельно.
- [Опубликованный @discordjs/voice 0.19.2](https://github.com/discordjs/discord.js/blob/%40discordjs%2Fvoice%400.19.2/packages/voice/package.json): Node >=22.12.0, зависимость Davey. Текущая main README может требовать другую версию Node; проверенный релиз в проекте зафиксирован.
- Использованы discord.js 14.28.1, @discordjs/voice 0.19.2, @snazzah/davey 0.1.10, opusscript 0.1.1. Native N-API модуль Davey загружается на Windows x64; Opus проверен отдельно. Это не проверка успешного сетевого DAVE handshake.

## Electron и звук

- [API session, версия 45.6.1](https://github.com/electron/electron/blob/v45.6.1/docs/api/session.md): audio как WebFrameMain захватывает соответствующий webContents; строковый loopback захватывает системный звук. В проекте используется только первый вариант.
- [Исправление захвата другой вкладки и уничтоженных фреймов](https://releases.electronjs.org/pr/53665) включено в выбранный Electron 45.6.1.
- [WebContents](https://www.electronjs.org/docs/latest/api/web-contents) и [WebContentsView](https://www.electronjs.org/docs/latest/api/web-contents-view): нативный Chromium viewport, собственный скролл и история. HTML iframe для внешних сайтов не используется.
- [Рекомендации Electron по безопасности](https://www.electronjs.org/docs/latest/tutorial/security): изоляция контекстов, отключённый Node, sandbox, проверка IPC отправителя и ограничение навигации.

Тест на Windows подтвердил ненулевой PCM от локального WAV и синтетического WebAudio в изолированной вкладке, включая работу при отключённом нативном локальном выходе вкладки. Подтверждение захвата синтетики не означает подтверждения DRM, авторизации или конкретного сайта.

## Kenku FM

Исследован [owlbear-rodeo/kenku-fm](https://github.com/owlbear-rodeo/kenku-fm), версия package.json 1.5.5, commit `dd534f1b4681a2ad00b63a1aed2a8352769f42f2`.

Файлы, определяющие формат:

- [player/app/store.ts](https://github.com/owlbear-rodeo/kenku-fm/blob/dd534f1b4681a2ad00b63a1aed2a8352769f42f2/src/player/app/store.ts): Redux Persist, key `player`, version 1; сохраняются playlists и soundboards.
- [renderer/app/store.ts](https://github.com/owlbear-rodeo/kenku-fm/blob/dd534f1b4681a2ad00b63a1aed2a8352769f42f2/src/renderer/app/store.ts): key `root`, version 4; bookmarks и settings. Последний срез может содержать токен, поэтому не экспортируется.
- [playlistsSlice.ts](https://github.com/owlbear-rodeo/kenku-fm/blob/dd534f1b4681a2ad00b63a1aed2a8352769f42f2/src/player/features/playlists/playlistsSlice.ts): плейлисты `{byId, allIds}`, tracks как словарь; плейлист `{id,title,background,tracks:string[]}`, трек `{id,title,url}`.
- [bookmarksSlice.ts](https://github.com/owlbear-rodeo/kenku-fm/blob/dd534f1b4681a2ad00b63a1aed2a8352769f42f2/src/renderer/features/bookmarks/bookmarksSlice.ts): `{bookmarks:{byId,allIds}}`; закладка `{id,title,url,icon}`.
- [drop.ts](https://github.com/owlbear-rodeo/kenku-fm/blob/dd534f1b4681a2ad00b63a1aed2a8352769f42f2/src/renderer/common/drop.ts): Windows file URL, включая запись `file://C:/...`. Она принимается адаптером; стандартная `file:///C:/...` также допустима.
- [menu.ts](https://github.com/owlbear-rodeo/kenku-fm/blob/dd534f1b4681a2ad00b63a1aed2a8352769f42f2/src/menu.ts): отдельной команды экспорта библиотеки нет; встроенные DevTools скрыты в packaged-сборке.

В исследованном коде не найден отдельный официальный файловый формат экспорта плейлистов/закладок. Поэтому реализован явно обозначенный мост к реальному хранилищу, а не выдуманный «Kenku JSON». Обёртка с двумя ключами придумана для переноса **нами**, значения внутри соответствуют сериализации Kenku. JSON с произвольными полями вроде `{name,songs}` совместимым не объявляется.

Код Kenku использовался как спецификация структур и источник проверки подхода к аудио. Интерфейс, бизнес-логика, графика и реализация приложения написаны отдельно; исходники GPL Kenku в дистрибутив не включены.
