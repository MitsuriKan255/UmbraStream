# Security policy

## Supported versions

Only the [latest release](https://github.com/MitsuriKan255/UmbraStream/releases/latest) receives security fixes. The apps update themselves from **Buscar actualizaciones**.

## Reporting a vulnerability

Please do not open a public issue. Report it privately through [GitHub's private vulnerability reporting](https://github.com/MitsuriKan255/UmbraStream/security/advisories/new) and include:

- the affected version and system;
- the steps to reproduce it;
- the impact you expect.

You will get an answer as soon as possible. Once a fix is released, the advisory is published with credit to the reporter, unless you prefer to stay anonymous.

## Scope

UmbraStream is designed to run on your own computers and local network. Exposing the server directly to the internet is not recommended; if you do, use HTTPS through a reverse proxy and set `SECURE_COOKIES=true`.
