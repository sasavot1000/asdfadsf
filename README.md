# Chess.com Local Analysis

Chrome MV3-расширение: читает фигуры непосредственно из DOM доски Chess.com и анализирует их локальным Stockfish 19 Lite (WASM). Content script отправляет FEN в background service worker, тот поднимает Offscreen Document, где запущен Stockfish Web Worker. Результат возвращается через background в исходную вкладку.

## Установка

1. Скачайте и распакуйте ZIP релиза (внутри должны оставаться `engine/` и все файлы расширения).
2. Откройте `chrome://extensions` и включите **Режим разработчика**.
3. Нажмите **Загрузить распакованное расширение** и выберите папку, содержащую `manifest.json`.
4. Откройте/обновите Chess.com. `Alt + Shift + S` скрывает и показывает панель.

## Возможности и ограничения

- Работает на game, play, analysis и puzzle страницах Chess.com. Позиция читается через DOM + `MutationObserver`; нет API Chess.com, OCR или запросов к chess.com.
- Stockfish WASM и нейросеть находятся локально в `engine/`. После установки анализ работает офлайн.
- Настройки: depth, 1–3 линии, evaluation, горячая клавиша; поворот доски поддержан.
- Рокировка и en passant не доступны надёжно в визуальном DOM. В FEN они обозначаются `- -`; в позициях, где эти права важны, анализ может отличаться.
- При нестандартной разметке/3D позиции могут не распознаться. При неясной стороне хода можно выбрать White/Black to move вручную.
- Анализ — учебная подсказка, не гарантия результата. Соблюдайте правила Chess.com; не используйте движок в партиях, где это запрещено.

## Файлы

```text
manifest.json         MV3, permissions и content script
background.js         service worker: создаёт offscreen, маршрутизирует сообщения
content.js            DOM-парсер, панель, рисование и отправка/получение сообщений
offscreen.html        extension page для фоновой работы
offscreen.js          Stockfish Worker, обработка UCI и запросов
engine/               локальный Stockfish.js/WASM и лицензия
```

Stockfish.js 19 Lite Single распространяется под GNU GPL v3. Лицензия включена как `engine/LICENSE.stockfish`; upstream: https://github.com/nmrugg/stockfish.js.
