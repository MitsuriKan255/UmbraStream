# UmbraStream release notes

English notes for each version. They are published as the description of each release in MitsuriKan255/UmbraStream (UmbraStream-Downloads for 0.6.0 and 0.6.1, and NovaStream-Downloads before that, when UmbraStream was called NovaStream).

## 0.6.2

- **UmbraStream is now open source** under the MIT License. The source code, releases and issues now live in [MitsuriKan255/UmbraStream](https://github.com/MitsuriKan255/UmbraStream).
- **Updates:** UmbraStream Server and UmbraStream Player now look for new versions in the project repository. Older installations update to this version from the previous download repositories and then switch to the new one automatically.
- Links to releases and license information in the apps now point to the project repository.

## 0.6.1

- **UmbraStream Server (Mac):** the menu bar icon is now the UmbraStream eclipse instead of the NovaStream logo.

## 0.6.0

- **NovaStream is now UmbraStream.** The apps (UmbraStream Server and UmbraStream Player), the icon, the intro and the installers have the new name. Downloads now live in UmbraStream-Downloads.
- New light purple theme in the web app, the Player and the installers, replacing the green one.
- Updating keeps your accounts, libraries, progress, saved servers and sessions. On Mac, apps installed as NovaStream rename themselves to UmbraStream the first time you open them; on Windows, the Start menu and desktop shortcuts are renamed.

## 0.5.4

- **NovaStream Server also updates NovaStream Player** when it's installed on the same computer, to the same version. If the Player was open on a Mac, it closes and opens again; on Windows, the new version is used the next time you open it. The Player keeps its own updater for computers that only have the Player. This works when updating from 0.5.4 onwards.
- **NovaStream Player (Mac):** you can move the window by dragging the header, like any title bar, and double-clicking it zooms the window. The server name no longer overlaps the logo.
- **NovaStream Player (Windows):** the title bar is dark, like the app, and the grey menu bar is gone. Its options are in the window menu (right-click the title bar or press Alt+Space) and the shortcuts are the same. "Cambiar servidor" (Change server) is also in your account menu.
- Home page rows scroll sideways by dragging with the mouse, like in Jellyfin, as well as with the trackpad. The arrows now show just the icon.

## 0.5.3

- **Native player in NovaStream Player (Mac and Windows).** Videos open inside the app with mpv, with no conversion on the server: it plays the original file with all its audio and subtitle tracks (including ASS and PGS). Decoding uses the graphics card: VideoToolbox on Mac and d3d11va on Windows.
- It has its own controls: progress bar, pause, skip back and forward 10 s, volume, audio and subtitle tracks, next episode and full screen. Shortcuts: Space, ← →, ↑ ↓, F and Esc.
- Progress is saved on the server as always, so resume and "Continue watching" keep working. If mpv can't open a file, the web player plays it from the same point.
- **Cambiar servidor** (Change server) in your account menu (in NovaStream Player), without signing out. You'll see the servers you've used, with their names, and can go back to any of them without signing in again.
- Home page rows no longer show scroll bars, and posters stay whole when you hover over them.
- mpv and FFmpeg are included under the LGPL; their licenses are in the app (on Windows, Ayuda → Licencias de terceros).

## 0.5.2

- **NovaStream Server (Mac):** **Actualizar y reiniciar** (Update and restart) no longer freezes the app. The download finished, but the app never closed to install the new version.
- Updates left unfinished are removed automatically after an hour.
- **Windows:** if the antivirus or the search indexer still has a file open while updating, the installer waits and retries instead of going back to the previous version.
- If you have 0.5.0 or 0.5.1 on a Mac, install this version once with the `.pkg` installer. From then on, updates install by themselves. Windows was not affected.

## 0.5.1

- **NovaStream Player (Mac):** downloading a backup or opening an image no longer sends you back to the connection screen.
- The first time you open a large library, all the posters show up; before, some kept the generic icon until you reloaded.
- **Local network access** only shows your home network address (and Tailscale), with a label, and no longer lists VPN addresses.
- A new library without a name takes the name of its type, for example "Series".
- Automatic backups start once the administrator account exists. In Backups, the "Elegir" (Choose) button sits next to the folder field.
- The Windows installer is more robust when checking whether NovaStream is open.
- NovaStream Server for Mac is built for Apple Silicon only.

## 0.5.0

- **Installers.** There is now one installer per system: `NovaStream-0.5.0-macOS.pkg` for Mac and `NovaStream-0.5.0-Windows-Setup.exe` for Windows. Each one installs two apps: **NovaStream Server** and **NovaStream Player**. On Mac they go to Applications. On Windows they install for your user, without administrator rights, with Start menu shortcuts and uninstall from Settings.
- **NovaStream Player** for Mac and Windows. It's the app to watch your library without a browser, on the same computer or another one. Type the server address, sign in, and the app remembers both. It has full screen, server switching and its own updates.
- On the server's computer, **Abrir como app** (Open as app) opens NovaStream Player already connected when it's installed.
- The server app is now called **NovaStream Server**. On Mac, the installer moves the old "NovaStream.app" to the Trash. Your accounts, libraries and progress are kept.
- On Mac, NovaStream only runs on Apple Silicon.

## 0.4.1

- **Automatic update notifications.** NovaStream checks for a new version one minute after it starts and then once a day. If there is one, it lets you know once, with a notification on macOS or a balloon next to the clock on Windows, and the menu shows "Instalar NovaStream…" (Install NovaStream…). Click it to read what's new and install with **Actualizar y reiniciar** (Update and restart).
- From 0.4.0, click **Buscar actualizaciones** (Check for updates) one last time to install this version. From then on it will tell you by itself.

## 0.4.0

- **Intel Macs: 0.3.9 is their last version.** From 0.4.0, the macOS edition only runs on Apple Silicon Macs. If you use an Intel Mac, don't click **Actualizar y reiniciar** (Update and restart): NovaStream restores 0.3.9 automatically, but it would download the new version for nothing. Windows 11 still runs on Intel and AMD PCs.
- **Local network access**, on by default. Other devices on your network or on Tailscale can connect. The addresses and the switch are in **Administración → General**. Connections from the internet are always rejected, and the administrator account can only be created on the server itself.
- **Automatic backups**: one backup a day, the latest 7 are kept, and you can also save them to another folder such as iCloud Drive or an external drive. Set it up in **Administración → Copias de seguridad** (Backups).
- Updated the web file server to fix two security issues.
- The macOS edition is about 60 MB smaller.

## 0.3.9

- **Buscar actualizaciones** (Check for updates) now looks for public releases in NovaStream-Downloads on macOS and Windows. From 0.3.8 or earlier, install this version once manually.
- Packages no longer include `.map` debugging files, so they are smaller.
