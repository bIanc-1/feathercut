# Third-party notices

FeatherCut bundles the following third-party programs as separate executables.
They are started as child processes and are not linked into the FeatherCut
executable.

## FFmpeg and ffprobe

- **Program:** FFmpeg 9.0.2, Windows 64-bit "essentials" build by Gyan Doshi
  (`ffmpeg 9.0.2-essentials_build-www.gyan.dev`)
- **Files distributed with FeatherCut:** `ffmpeg.exe`, `ffprobe.exe`
- **License:** GNU General Public License, version 3 (GPL-3.0), because this
  build is configured with `--enable-gpl --enable-version3` and includes
  GPL-licensed components such as x264 and x265. The full license text is in
  [`licenses/GPL-3.0.txt`](licenses/GPL-3.0.txt).
- **Corresponding source:**
  - FFmpeg 9.0.2 source: <https://ffmpeg.org/releases/ffmpeg-9.0.2.tar.xz>
  - FFmpeg Git tag: <https://github.com/FFmpeg/FFmpeg/tree/n9.0.2>
    (release commit `946fcce07b`)
  - Windows build release used here: <https://github.com/GyanD/codexffmpeg/releases/tag/9.0.2>
  - Build configuration: run `ffmpeg -version`
- **x264:** <https://code.videolan.org/videolan/x264> (GPL-2.0-or-later)
- **x265:** <https://bitbucket.org/multicoreware/x265_git> (GPL-2.0-or-later)

The FFmpeg and ffprobe binaries are redistributed unmodified. The build can be
downloaded and verified with [`scripts/fetch-ffmpeg.ps1`](scripts/fetch-ffmpeg.ps1).

FFmpeg is a trademark of Fabrice Bellard, originator of the FFmpeg project.
