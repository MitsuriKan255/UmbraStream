# Contributing to UmbraStream

Thanks for your interest in UmbraStream. Bug reports, ideas and pull requests are welcome, in English or Spanish.

## Reporting bugs and ideas

- Search the [existing issues](https://github.com/MitsuriKan255/UmbraStream/issues) first.
- Open a new issue with the **Bug report** or **Feature request** template.
- For bugs, include your UmbraStream version (Player: **Acerca de**; Server: the menu icon), your system and the relevant lines from **Mostrar logs**. Remove any personal paths, addresses or tokens first.
- Security problems go through the [security policy](SECURITY.md), not public issues.

## Development setup

You need Node.js 22.13 or later and FFmpeg/FFprobe in your `PATH`.

```bash
npm ci
cp .env.example .env
npm run db:generate && npm run db:migrate
npm run dev:api
npm run dev:web
```

The native apps live in `apps/macos` and `apps/player` (Swift, macOS) and `apps/windows`, `apps/windows-player` and `apps/windows-setup` (C#, .NET). The [development guide](docs/DESARROLLO.md) explains how to build and package them.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Keep each pull request focused on one change.
3. Add or update tests when you change behaviour.
4. Run `npm run typecheck` and `npm test` before pushing; CI runs both.
5. Describe what changed and how you tested it.

Code, comments and UI text follow the language already used in each file. User-facing app text is currently in Spanish.

Never commit `.env` files, databases, media files or API keys. Tests must not call paid or external APIs.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
