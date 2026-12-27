<img src="assets/icon.png" width="76" alt="RTX Video Player">

# RTX Video Player

[English](README.md) · **Русский** · [0.11.0](CHANGELOG.md) · [Boosty](https://boosty.to/shalfey_predskazatel) · [Другие проекты](https://github.com/Shalfey-Predskazatel?tab=repositories) · [Threads](https://www.threads.com/@shalfey_predskazatel)

Открывайте файлы и поддерживаемые ссылки через встроенный плеер. Смотрите оригинал или включайте обработку RTX.

**Windows 10 / 11 x64** &nbsp; [Установщик EXE](https://github.com/Shalfey-Predskazatel/RTX-Video-Player/releases/download/v0.11.0/RTX-Video-Player-0.11.0-Setup-win-x64.exe) · [Portable ZIP](https://github.com/Shalfey-Predskazatel/RTX-Video-Player/releases/download/v0.11.0/RTX-Video-Player-0.11.0-Portable-win-x64.zip) · [SHA-256](SHA256SUMS.txt)

Для аниме попробуйте автоматический пропуск повторов, среднее качество и цель 60 FPS. На дисплее 180 Гц можно выбрать 90 FPS, если хватает производительности видеокарты.

![RTX Video Player](assets/player.webp)

Откройте файл через **Ctrl + O**, перетащите его в окно или вставьте ссылку через **Ctrl + L**. Выберите озвучку, субтитры, скорость и масштаб. Для локального видео можно заранее подготовить буфер. У сетевого видео выбор качества, серий и дорожек зависит от источника.

Кнопка **EN** на верхней панели переключает интерфейс на английский. Нажмите **RU**, чтобы вернуться к русскому. Плеер запомнит выбор.

## Обновления

Нажмите стрелку вверх на верхней панели, чтобы проверить обновления. При запуске программа сама проверяет GitHub и отмечает новую стабильную версию точкой. Нажмите «Обновить», чтобы скачать и проверить установщик. Оставьте панель открытой для автоматического перезапуска или закройте её, чтобы отложить установку. Перед перезапуском поставьте видео на паузу и остановите предобработку. Настройки сохранятся. В портативной версии оставьте файл RTX-Portable.json в папке программы.

## Установка

Запустите установщик или распакуйте весь ZIP в папку с правом записи и откройте **RTX Video Player.exe**. Библиотеки приложения включены. Для эффектов RTX нужен совместимый графический процессор NVIDIA и драйвер. Для вывода HDR включите HDR в Windows на совместимом экране.

| Светлая тема | Установщик |
|---|---|
| ![Светлая тема](assets/player-light.webp) | ![Установщик](assets/setup-player.webp) |

## Сборка из исходного кода

Откройте PowerShell 7 в окружении Visual Studio C++ x64 с Rust MSVC и Node.js 24. Для создания дистрибутива передайте в параметре `-RuntimeRoot` путь к распакованной портативной версии этого приложения.

```powershell
Set-Location Source/Rust
./Build-Release.ps1
```

Нативные модули из [Source/Native](Source/Native/) требуют соответствующих SDK NVIDIA. Подробности в [описании сторонних компонентов](THIRD-PARTY.md). · [MIT](LICENSE)

[Shalfey-Predskazatel](https://boosty.to/shalfey_predskazatel)
