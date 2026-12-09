# UmbraStream

**English** · [Español](README.es.md)

[![CI](https://github.com/MitsuriKan255/UmbraStream/actions/workflows/ci.yml/badge.svg)](https://github.com/MitsuriKan255/UmbraStream/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/MitsuriKan255/UmbraStream?label=release)](https://github.com/MitsuriKan255/UmbraStream/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-c4a4fb.svg)](LICENSE)

![UmbraStream intro frame](docs/images/umbrastream-intro.png)

UmbraStream is a **self-hosted personal media server** for movies, TV shows, music and photos. It organises your folders into libraries, keeps playback progress for each account and plays from the browser or from a desktop app.

[Website](https://umbra-stream-0203.mitsuri-account.workers.dev/) · [Releases](https://github.com/MitsuriKan255/UmbraStream/releases) · [Changelog](RELEASES.md) · [Technical guide (Spanish)](docs/DESARROLLO.md)

## Install

Download the installer for your system from the [website](https://umbra-stream-0203.mitsuri-account.workers.dev/) or the [latest release](https://github.com/MitsuriKan255/UmbraStream/releases/latest). It installs two apps:

- **UmbraStream Server** runs the server. It lives in the macOS menu bar or next to the Windows clock.
- **UmbraStream Player** plays your library without a browser, on the same computer or another one.

| System | Installer | Requirements |
| --- | --- | --- |
| macOS | `UmbraStream-…-macOS.pkg` | Apple Silicon, macOS 13.5 or later. |
| Windows | `UmbraStream-…-Windows-Setup.exe` | Windows 11 x64 (Intel or AMD). Installs for your user, no administrator rights needed. |

1. Run the installer.
2. Open **UmbraStream Server** and create the administrator account in the setup wizard.
3. In **Administración → Bibliotecas**, add your media folders.
4. Open **UmbraStream Player**, or choose **Abrir en navegador** from the server icon.

The server listens on `http://127.0.0.1:4330` by default. If FFmpeg and FFprobe are missing, the first launch downloads a verified build.

> The apps are not signed with an Apple or Microsoft certificate yet, so macOS Gatekeeper and Windows SmartScreen show a warning. On macOS, the website shows the command to remove the quarantine flag.

## Features

- Libraries, search, per-account recommendations, favourites and resume.
- Direct play, remux and HLS transcoding with hardware acceleration (VideoToolbox on macOS, Quick Sync or AMF on Windows).
- Audio and subtitle selection, per-series preferences and playback diagnostics.
- Metadata and artwork from local files and external providers, with an artwork editor.
- Duplicate detection, episode review, folder moves that keep history, and activity import from a local Jellyfin server.
- User, session, scan job, transcode cache and backup management.
- Automatic, SHA-256-verified updates for both apps.

Your data stays on your computers: `~/Library/Application Support/NovaStream` on macOS and `%LOCALAPPDATA%\NovaStream` on Windows (the folder names are kept from the project's former name).

## Build from source

Requirements: Node.js 22.13 or later and FFmpeg/FFprobe in your `PATH`.

```bash
git clone https://github.com/MitsuriKan255/UmbraStream.git
cd UmbraStream
npm ci
cp .env.example .env
npm run db:generate && npm run db:migrate
npm run dev:api   # API on http://127.0.0.1:4328
npm run dev:web   # web UI with Vite
```

Run the checks with `npm run typecheck` and `npm test`. The server uses Node.js, Fastify, Prisma and SQLite; the UI uses React and Vite. The macOS apps are written in Swift and the Windows apps in C#. See the [development guide](docs/DESARROLLO.md), the [architecture](docs/ARQUITECTURA.md) and the [API reference](docs/API.md) (in Spanish).

## Support

UmbraStream is free. If it is useful to you, you can support its development with an optional donation on [Ko-fi](https://ko-fi.com/mitsurikan255).

## Contributing

Contributions are welcome. Read the [contributing guide](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md). To report a security issue, follow the [security policy](SECURITY.md) instead of opening a public issue.

## License

[MIT](LICENSE). Third-party components such as FFmpeg and mpv keep their own licenses; see [`apps/player/licenses`](apps/player/licenses).
