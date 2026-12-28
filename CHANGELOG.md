# RTX Video Player 0.11.2

## English

- Press I during RTX playback and select FPS in the frame breakdown. The graph shows the last 10 seconds of output excluding held frames. Each bar shows the lowest sampled rate in half a second. Individual frames may still look alike.
- Hover over the timeline to preview a timestamp. Use Ctrl + Left or Right to seek one minute, Shift for one second or the arrow keys alone for ten seconds. Rapid seeks now keep the most recent target.
- Setup checks free space when you change the destination folder and shows how much more space is needed.

## Русский

- Во время просмотра с RTX нажмите I и выберите FPS в статистике кадров. График показывает вывод за последние 10 секунд без повторных показов готового кадра. Каждый столбик показывает минимальное измеренное значение за полсекунды. Разные кадры могут выглядеть одинаково.
- Наведите курсор на шкалу, чтобы узнать время. Ctrl и стрелки влево или вправо перематывают на минуту, Shift со стрелками на секунду, а стрелки без модификаторов на десять секунд. При быстрой перемотке плеер запоминает последнюю выбранную позицию.
- При смене папки установщик проверяет свободное место и показывает, сколько ещё нужно освободить.

# RTX Video Player 0.11.1

## English

- Click the frame breakdown to switch between percentages and FPS for source, generated and held frames. These are presentation counts, not a measure of unique drawings.
- Shift + Left or Right seeks one second. The arrow keys alone still seek ten seconds. Fixed keyboard shortcuts immediately after opening a video and volume changes during fast dragging.
- Updated the glass panels, controls and installer. Refined the handling of single-frame compression noise after fast motion.

## Русский

- Нажмите на строку состава кадров, чтобы переключаться между процентами и FPS. Счётчики показывают исходные, сгенерированные и удержанные кадры. Число показов может отличаться от числа уникальных рисунков.
- Shift и стрелки влево или вправо перематывают видео на одну секунду. Без Shift шаг остаётся десять секунд. Исправлена обработка горячих клавиш при открытии видео и громкости при быстром перемещении ползунка.
- Обновлены стеклянные панели, кнопки и установщик. Уточнено распознавание кратковременного шума сжатия после быстрого движения.

# RTX Video Player 0.11.0

## English

- Frame generation now accounts for the time between distinct drawings. At 12 drawings per second and a 60 FPS target, it can generate four intermediate frames per moving interval.
- Fast zooms are checked for matching detail before interpolation is stopped. Still images and hard cuts may intentionally repeat.
- Live playback and pre-processing now use the same motion analysis. Seeking while paused refreshes the selected frame directly.

For animation, start with automatic duplicate detection, medium quality and a 60 FPS target. On a 180 Hz display, try 90 FPS if the GPU can sustain it. Output FPS includes held frames. Results depend on the scene and GPU.

## Русский

- Генерация учитывает интервал между разными рисунками. При 12 рисунках в секунду и цели 60 FPS программа может добавить четыре промежуточных кадра на каждый переход в движении.
- При резком приближении или отдалении камеры программа сверяет детали изображения, прежде чем отключить интерполяцию. На стоп-кадрах и монтажных склейках повторы сохраняются.
- Плеер и предварительная обработка теперь одинаково определяют смену рисунков. При перемотке на паузе плеер сразу показывает выбранный кадр.

Для аниме попробуйте автоматический пропуск повторов, среднее качество и цель 60 FPS. На дисплее 180 Гц можно выбрать 90 FPS, если хватает производительности видеокарты. Счётчик FPS включает повторные показы. Результат зависит от сцены и видеокарты.

---

# RTX Video Player 0.10.0

## English

Play local videos or supported links in one window. Use the original video or turn on RTX effects. Select tracks, adjust playback speed and zoom, or pre-process a local video for buffered playback.

Use **EN** in the top bar to switch to English. The language can be changed during playback.

The up arrow checks for stable releases and installs verified updates. Both Setup and Portable keep your settings. GitHub and Threads icons open other projects and the Threads profile.

Choose **Setup** to install or extract the entire **Portable** ZIP. RTX effects require a compatible NVIDIA GPU and driver on Windows 10 or 11 x64.

## Русский

Первый отдельный выпуск плеера для Windows 10 и 11 x64.

- Открывайте локальные файлы и поддерживаемые ссылки прямо в плеере.
- Переключайтесь между оригиналом и обработкой RTX. Для локальных файлов доступна предварительная обработка с буферизацией.
- Выбирайте звуковые дорожки и субтитры, меняйте скорость, масштаб и заполнение экрана.
- Смотрите статистику воспроизведения и список сочетаний клавиш.
- Переключайте язык кнопкой EN/RU во время просмотра. Плеер запоминает выбор.
- Проверяйте и устанавливайте обновления по кнопке со стрелкой вверх. Настройки и портативный режим сохраняются.
- Открывайте другие проекты на GitHub и профиль Threads с верхней панели.

Выберите **Setup** для установки или **Portable** для распаковки. Для эффектов RTX нужны совместимая видеокарта NVIDIA и драйвер. Набор сетевых функций зависит от источника.

[Поддержать автора](https://boosty.to/shalfey_predskazatel) · [GitHub](https://github.com/Shalfey-Predskazatel?tab=repositories) · [Threads](https://www.threads.com/@shalfey_predskazatel)
