<img src="assets/icon.png" width="76" alt="RTX Video Player">

# RTX Video Player

**English** · [Русский](README.ru.md) · [0.11.2](CHANGELOG.md) · [Boosty](https://boosty.to/shalfey_predskazatel) · [More projects](https://github.com/Shalfey-Predskazatel?tab=repositories) · [Threads](https://www.threads.com/@shalfey_predskazatel)

Play local videos and supported links in one window. Watch the original video or enable RTX processing.

**Windows 10 / 11 x64** &nbsp; [Setup EXE](https://github.com/Shalfey-Predskazatel/RTX-Video-Player/releases/download/v0.11.2/RTX-Video-Player-0.11.2-Setup-win-x64.exe) · [Portable ZIP](https://github.com/Shalfey-Predskazatel/RTX-Video-Player/releases/download/v0.11.2/RTX-Video-Player-0.11.2-Portable-win-x64.zip) · [SHA-256](SHA256SUMS.txt)

For animation, start with automatic duplicate detection, medium quality and a 60 FPS target. On a 180 Hz display, try 90 FPS if the GPU can sustain it.

Press I during RTX playback and select FPS in the frame breakdown. The graph shows the last 10 seconds of output excluding held frames. Each bar shows the lowest sampled rate in half a second. Individual frames may still look alike.

Hover over the timeline to preview a timestamp. Use Ctrl + Left or Right to seek one minute, Shift for one second or the arrow keys alone for ten seconds. Rapid seeks now keep the most recent target.

![RTX Video Player](assets/player-en.webp)

Press **Ctrl + O** or drop a file into the window. Use **Ctrl + L** for supported links. Choose an audio track, subtitles, speed and zoom. Pre-process local files for buffered viewing. Quality options, episode lists and tracks vary by source.

Click **EN** in the top bar to switch to English. Click **RU** to return to Russian. The player remembers your choice.

## Updates

Use the up arrow in the top bar to check for updates. The app also checks GitHub at startup and marks new stable releases with a dot. Choose Update to download and verify the installer. Keep the update panel open for an automatic restart, or close it to install later. Pause playback and stop pre-processing before restarting. Your preferences stay in place. If you use the portable ZIP, keep RTX-Portable.json in the app folder.

## Installation

Run Setup or extract the entire ZIP to a writable folder and open **RTX Video Player.exe**. Application runtimes are included. RTX effects require a compatible NVIDIA GPU and driver. For HDR display output, enable HDR in Windows on a compatible display.

| Light theme | Setup |
|---|---|
| ![Light theme](assets/player-light-en.webp) | ![Setup](assets/setup-player-en.webp) |

## Build from source

Use PowerShell 7 in a Visual Studio C++ x64 developer environment with Rust MSVC and Node.js 24. To package the app, add `-RuntimeRoot` pointing to an extracted portable copy of this application.

```powershell
Set-Location Source/Rust
./Build-Release.ps1
```

The [native bridges](Source/Native/) require the corresponding NVIDIA SDKs. See [third-party notices](THIRD-PARTY.md). · [MIT](LICENSE)

[Shalfey-Predskazatel](https://boosty.to/shalfey_predskazatel)
