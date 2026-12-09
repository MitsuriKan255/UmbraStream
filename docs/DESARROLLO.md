# Desarrollo de UmbraStream

Servidor multimedia personal autoalojado para películas, series, música y fotos. Incluye bibliotecas por carpetas, metadatos locales y externos, reproducción directa o HLS, progreso por cuenta y administración desde el navegador.

## Instalar y arrancar

Necesitas Node.js **22.13 o posterior**, npm y **FFmpeg y FFprobe**, con el codificador `libx264` disponible.

Si aún falta `.env`, ejecuta este comando desde la raíz del proyecto para crear la configuración inicial.

```sh
node --input-type=module -e 'import {readFileSync,writeFileSync} from "node:fs"; import {randomBytes} from "node:crypto"; writeFileSync(".env", readFileSync(".env.example","utf8").replace(/^SESSION_SECRET=$/m, "SESSION_SECRET="+randomBytes(32).toString("hex")), {flag:"wx",mode:0o600})'
```

Después, estos comandos instalan las dependencias, preparan SQLite y arrancan el servidor.

```sh
PRISMA_SKIP_POSTINSTALL_GENERATE=true npm ci --cache .npm-cache --no-audit --no-fund
npm run db:generate
npm run db:migrate
npm run build
npm start
```

Abre [UmbraStream en este equipo](http://127.0.0.1:4328) y crea tu administrador. Para indexar tu contenido entra en **Administración → Bibliotecas → Nueva biblioteca**, selecciona el tipo apropiado y añade la ruta absoluta de tu propia carpeta multimedia.

La biblioteca se escanea al crearla. **Explorar carpetas** lista ubicaciones del sistema del servidor y respeta las raíces configuradas en `MEDIA_ROOTS`. También puedes pegar rutas absolutas, una por línea. Comprueba el resultado en **Administración → Tareas**.

El editor de bibliotecas permite personalizar el intervalo y activar la vigilancia de cambios en sistemas de archivos compatibles. Las bibliotecas de vídeo permiten ordenar proveedores de información e imágenes, con configuración independiente para episodios de series. Los proveedores siguen sujetos a su disponibilidad en los ajustes generales. Desmarca **Consultar proveedores externos** para usar fuentes locales. Los NFO y la agrupación de coincidencias tienen sus propios ajustes. Para música, puedes elegir MusicBrainz, etiquetas de artistas y géneros y carátulas integradas.

UmbraStream agrupa copias coincidentes dentro de cada biblioteca y reúne las subcarpetas de películas, extras y tráileres de una serie en **Especiales**. Conserva los archivos y la actividad de las fichas agrupadas. Desde **Versiones disponibles** puedes reproducir cada archivo o separar una versión como administrador. En **Administración → Bibliotecas** el menú de cada tarjeta permite revisar duplicados. El escaneo automático se configura en **Administración → Catálogo**. Si una carpeta antes indexada aparece vacía, pierde conexión o cambia de volumen durante el escaneo, UmbraStream conserva sus registros y señala la incidencia en el panel.

El **Panel del servidor** reúne métricas del catálogo, sesiones vigentes, tareas, actividad y almacenamiento. En el menú del perfil, **Ajustes personales** permite cambiar la apariencia, el orden de Inicio, los idiomas, los subtítulos y los controles del reproductor. Las preferencias siguen a la cuenta. La última selección de pistas, si se activa, se guarda en el navegador que la reproduce.

Si vas a usar un proxy HTTPS, configura `PUBLIC_ORIGIN` con el origen visible para el navegador, activa `SECURE_COOKIES` y establece un `SETUP_TOKEN` antes del primer acceso remoto. La escucha directa es local por defecto.

## App de barra de menús en macOS

Abre `UmbraStream.app` desde Finder dentro de la carpeta del proyecto. La app usa Node.js y FFmpeg instalados en el Mac, arranca el servidor local y muestra el símbolo de UmbraStream en la barra de menús.

| Opción | Acción |
|---|---|
| **Abrir en navegador** | Abre la dirección local en una ventana con barra de navegación. |
| **Abrir como app** | Abre la misma dirección en una ventana independiente sin barra de navegación. |
| **Mostrar logs** | Abre el registro del servidor en una ventana nativa. |
| **Reiniciar servidor** | Reinicia el servidor gestionado por la app. |
| **Preferencias** | Permite elegir el ejecutable de Node.js y la app de Chromium. |
| **Salir de UmbraStream** | Cierra el servidor y sus tareas, y las ventanas de Chromium iniciadas con el perfil de UmbraStream. |

Si hay una instancia arrancada desde Terminal u otra app, ciérrala desde allí antes de transferir el control a `UmbraStream.app`. Inicia la app desde Finder para que macOS pueda atribuirle sus solicitudes de acceso. Autoriza los avisos de UmbraStream correspondientes a las carpetas que uses desde **Ajustes del Sistema → Privacidad y seguridad → Archivos y carpetas**.

Las dos opciones de apertura comparten un perfil persistente de Chromium en `data/macos/`. La sesión web se conserva al cerrar UmbraStream y caduca a los 14 días. El perfil dedicado evita el diálogo del Llavero de Chromium y tiene desactivado el guardado de contraseñas. La opción de navegador usa el navegador predeterminado cuando no hay un Chromium compatible.

Para reconstruir la app tras cambios de código, ejecuta `npm run build` y después `npm run build:mac`. El empaquetado requiere las herramientas de línea de comandos de Xcode. `npm run test:mac` verifica el arranque, el reinicio y el cierre de la app Chromium con un perfil y una base de datos temporales.

## Variables de entorno

| Variable | Valor inicial y uso |
|---|---|
| `HOST`, `PORT` | `127.0.0.1`, `4328`. Dirección y puerto de escucha. |
| `DATABASE_URL` | `file:./data/novastream.db`. Base local, relativa a la carpeta del proyecto. |
| `DATA_DIR` | `./data`. Datos internos y cachés. |
| `SESSION_SECRET` | Obligatorio. Secreto aleatorio de al menos 32 caracteres. Cambiarlo invalida las sesiones vigentes. |
| `SETUP_TOKEN` | Código del primer alta. La instalación desde otro equipo lo requiere. |
| `PUBLIC_ORIGIN` | Origen completo del navegador, sin ruta ni barra final. Útil detrás de un proxy HTTPS. |
| `SECURE_COOKIES` | `false` en HTTP local. Usa `true` si el navegador accede por HTTPS. |
| `MEDIA_ROOTS` | Lista opcional de raíces absolutas permitidas, separadas por comas. Las bibliotecas se registran en el panel. |
| `FFMPEG_PATH`, `FFPROBE_PATH` | `ffmpeg`, `ffprobe`. Ejecutables del sistema, o rutas absolutas. |
| `TMDB_TOKEN` | Token de lectura de TMDB. Opcional. |
| `FANART_PROJECT_KEY` | Clave de proyecto de Fanart.tv. Opcional. |
| `MUSICBRAINZ_CONTACT` | Correo o URL que identifica las peticiones a MusicBrainz. Opcional. |
| `SCAN_INTERVAL_MINUTES` | `60`. Con `0` solo se escanea a petición. |
| `TRANSCODE_CONCURRENCY` | `1`. Puede ajustarse a 1–4 procesos según el equipo. |
| `TRANSCODE_ACCELERATION` | `auto`. También admite `videotoolbox` y `software`. |
| `TRANSCODE_MAX_RESOLUTION` | `2160`. Límite de salida HLS. También admite `480`, `720`, `1080` y `1440`. |
| `TRANSCODE_MAX_BITRATE` | `30`. Límite de vídeo en Mb/s. |
| `TRANSCODE_CACHE_GB` | `15`. Tope de limpieza periódica de la caché HLS, en GiB. |

El panel puede sobrescribir el token de TMDB, el contacto de MusicBrainz y el intervalo de escaneo sin reiniciar. Si introduces un token en el panel, queda persistido en la base local y no se devuelve por la API. Mantén el archivo `.env` y las copias de la base con permisos restringidos.

## Copias de seguridad

En **Administración → Copias de seguridad** puedes crear y descargar una copia de la base de datos y de las imágenes elegidas a mano. Incluye cuentas, bibliotecas, progreso y los ajustes guardados en el panel. Las sesiones vigentes, los vídeos, la caché y las credenciales guardadas en `.env` quedan fuera. Guarda el archivo en una ubicación privada.

Para recuperar una copia, detén UmbraStream y descomprime el archivo en una carpeta privada nueva. Configura `DATABASE_URL=file:/ruta/nueva/novastream.db` y `DATA_DIR=/ruta/nueva` en `.env`. Después vuelve a abrir UmbraStream. Las raíces de las bibliotecas conservan las rutas que tenían al hacer la copia.

## Reproducción y metadatos

- Al abrir un episodio, elige las pistas de audio y subtítulos antes de empezar. Puedes recordar los idiomas por cuenta y dispositivo. La ficha y el selector muestran el códec, la altura y el rango dinámico del archivo.
- El menú de capítulos usa los marcadores del archivo. **Saltar intro** aparece si el vídeo incluye un capítulo de introducción. Al pasar el ratón por la barra de tiempo se genera una miniatura de esa posición.
- En **Administración → Configuración**, puedes limitar resolución y bitrate, permitir HEVC o AV1, decidir si se generan variantes adaptativas y comprobar VideoToolbox a 2160p. El reproductor ofrece los códecs de salida admitidos tanto por el servidor como por el navegador.
- En macOS, el modo automático intenta VideoToolbox y puede alternar a software si falla antes de publicar el manifiesto. El ajuste de forzar VideoToolbox desactiva este paso para H.264 y HEVC. AV1 usa un codificador de software cuando el FFmpeg instalado carece de uno para VideoToolbox.
- TMDB usa un token de lectura de tu cuenta. El escaneo reconoce IDs de TMDB, IMDb y TVDB en los NFO. **Identificar en TMDB** permite corregir una coincidencia desde la ficha de una película o serie. Para series, TVmaze puede completar metadatos e imágenes sin token en las bibliotecas con proveedores externos activados. Su ficha y los créditos identifican la fuente.
- Las imágenes locales se detectan por nombre junto al NFO. Se admiten archivos como `poster.jpg`, `fanart.jpg`, `clearlogo.png`, `thumb.jpg` y `banner.jpg`. En **Administración → Metadatos** puedes activar AniList sin clave personal y configurar una clave de proyecto o personal para Fanart.tv. Activa los proveedores externos en la biblioteca y ejecuta un escaneo incremental para actualizar fichas existentes.
- La prioridad de metadatos es TMDB, IMDb, AniList, TVmaze y NFO. Para imágenes se aplica TMDB, AniList, Fanart.tv, TVmaze y archivos de la carpeta. Se elige un proveedor por campo o por tipo de imagen. Puedes adelantar el contenido local para cada grupo por separado.
- **Descargar catálogo IMDb** importa los datos oficiales de uso personal en segundo plano. El índice local aporta títulos, años, géneros y puntuaciones sin clave, con coincidencias por identificador o por título exacto y año. Para episodios se requiere el identificador IMDb.
- **Editar imágenes** permite comparar fuentes por tipo e idioma, seleccionar archivos con nombres reconocidos de la carpeta o subir una imagen propia de hasta 8 MB. La selección se conserva en los datos de UmbraStream durante futuros escaneos y se puede restaurar a automática.
- En **Administración → Revisión de metadatos** puedes probar proveedores y actualizar el logotipo o los datos de un título sin escanear toda la biblioteca.
- En **Ajustes personales → Pantalla de inicio** puedes fijar hasta ocho filas por biblioteca, contenido, género, estado de visionado y resolución.
- **Ajustes personales → Apariencia** incluye **Azul oscuro · ElegantFin** como alternativa al negro OLED. El tema elegido se guarda por cuenta. La introducción de UmbraStream se muestra al abrir una sesión de pestaña y respeta la preferencia de movimiento reducido del sistema.

## Migración y revisión del catálogo

- **Administración → Importar desde Jellyfin** permite importar vistos, favoritos y reanudaciones desde una instancia local. Inicia sesión con el usuario de origen, selecciona la cuenta de destino y confirma las coincidencias. El importador conserva el progreso local más reciente. La contraseña y el token se usan durante la lectura de Jellyfin.
- Para cambiar la ruta de archivos indexados, abre **Administración → Bibliotecas → Reubicar carpeta** y pausa el escaneo durante el traslado desde Finder. Indica la raíz o la subcarpeta de origen y el destino absoluto. Para mover una subcarpeta, saca los archivos originales del directorio anterior y conserva los nombres y la estructura interna. La comprobación mantiene las fichas vinculadas y deja un escaneo de verificación en la cola.
- **Administración → Revisión de episodios** detecta huecos, números repetidos, episodios combinados y discrepancias con los nombres de archivo. Si la serie ya tiene un identificador compatible, se puede contrastar su temporada con TMDB o TVmaze para identificar episodios emitidos sin archivo local.

## Distribuciones limpias

La edición de macOS usa una app de barra de menús para Apple Silicon y la de Windows 11 x64 (Intel o AMD) un ejecutable autocontenido con bandeja del sistema. La edición de macOS solo funciona en Apple Silicon; su paquete de actualización conserva el nombre «macOS-universal» porque es el que buscan las versiones instaladas. Ambas incluyen Node.js y las dependencias del servidor. El primer uso crea una biblioteca y una cuenta desde cero en el perfil personal del sistema. FFmpeg y FFprobe se buscan en las rutas habituales o se descargan con una suma verificada.

En Windows, el modo automático intenta Intel Quick Sync y AMD AMF según el códec. Si la conversión mediante hardware no arranca, se usa la CPU. Se puede elegir un motor en **Administración → Reproducción** y ejecutar una prueba real a 2160p con los controladores del equipo.

### Publicar una versión

`scripts/release.mjs` hace todo el proceso en macOS. Necesita Xcode Command Line Tools y `gh` con sesión iniciada. El SDK de .NET se descarga y verifica en `.cache/release` solo para compilar el `.exe`.

```sh
npm run release -- bump 0.4.0
```

Cambia la versión en `package.json`, `package-lock.json`, el proyecto de Windows, el cliente de Jellyfin y las pruebas, y añade el apartado `## 0.4.0` a `CHANGELOG.md` (en español) y a `RELEASES.md` (en inglés). Escribe las novedades en los dos y haz commit. La descripción de cada release en UmbraStream-Downloads se publica en inglés con el texto de `RELEASES.md`.

```sh
npm run release
```

Compila, pasa las pruebas, descarga y verifica Node.js, los motores de Prisma y el SDK de .NET, y genera los tres ZIP y `SHA256SUMS.txt` en `../NovaInstaller/Releases/v<versión>`. Comprueba la firma, el identificador y la versión de cada paquete, que no contengan `.map` y que el servidor de macOS arranque. También actualiza `../NovaInstaller/MacOS` y `../NovaInstaller/Windows`. No publica nada.

```sh
npm run release -- --publish
```

Repite lo anterior. Si el árbol de git está limpio, sube `main` y la etiqueta `v<versión>` a MitsuriKan255/UmbraStream, crea allí la release con las novedades del CHANGELOG y comprueba que el actualizador la encuentra. Añade `--prerelease` para marcarla como preliminar o `--skip-tests` para saltar las pruebas. Con `--check` se compila y verifica todo en `.cache/release` sin tocar NovaInstaller ni publicar.

Hasta la 0.6.1 las releases se publicaban en repositorios de descargas aparte, y las apps instaladas los siguen consultando. Desde la 0.6.2 se publican en el repositorio del proyecto; `node scripts/bridge-release.mjs <versión> downloads` copia una versión a UmbraStream-Downloads para que las apps 0.6.0 y 0.6.1 se actualicen y pasen al repositorio nuevo. Las apps 0.5.4 y anteriores llegan por la 0.6.0 de NovaStream-Downloads.

### UmbraStream Player

`apps/player` es el Player de macOS (WebKit, solo Apple Silicon) y `apps/windows-player` el de Windows (WebView2). Comparten la pantalla de conexión `apps/player/connect.html`, recuerdan el servidor y la sesión, abren en la propia app los enlaces del servidor y se actualizan desde UmbraStream-Downloads con los paquetes `Player-macOS.zip` y `Player-Windows-x64.zip`. Los dos registran el enlace `novastream-player://connect?server=<url>`, que UmbraStream Server usa en «Abrir como app» cuando el Player está instalado. El de macOS se compila con `sh scripts/build-player.sh`.

### Instaladores

`scripts/build-pkg.sh` crea el instalador de macOS con UmbraStream Server y UmbraStream Player: solo Apple Silicon, siempre en Aplicaciones, cierra las apps antes de instalar y después las deja a nombre del usuario para que puedan actualizarse solas. `apps/windows-setup` es el instalador de Windows: lleva dentro los paquetes del servidor y del Player, instala en `%LOCALAPPDATA%\Programs\UmbraStream`, crea los accesos del menú Inicio y registra el desinstalador. `npm run release` genera y verifica los dos.

Los ZIP de cada versión (`macOS-universal`, `Windows-x64`, `Player-macOS` y `Player-Windows-x64`) son los paquetes de los actualizadores automáticos. Conservan sus nombres y su contenido para que las versiones ya instaladas sigan encontrando las nuevas.

### Preparar una distribución a mano

Son los mismos pasos que sigue `npm run release`.

1. Compila el proyecto con `npm run build`. Para el icono de Windows, ejecuta `node scripts/windows-icon.mjs` y publica `apps/windows/NovaStream.csproj` para `win-x64` en modo autocontenido.
2. Ejecuta `node scripts/portable-deps.mjs /ruta/temporal` para preparar los manifiestos del servidor en `deps-mac-arm64` y `deps-win-x64`. Instala las dependencias fijadas en cada directorio mediante `npm install --omit=dev --ignore-scripts --os=… --cpu=…`.
3. Coloca en su subdirectorio `download` los paquetes oficiales extraídos de Node.js v26.13.1, el SDK de .NET y los motores de Prisma correspondientes a `node_modules/.prisma/client`. Verifica los archivos descargados con las sumas de sus respectivos proveedores.
4. Ejecuta `node scripts/assemble-portable.mjs /ruta/temporal`. Copia la carpeta `windows/runtime` junto al ejecutable. Para firmar y compilar la app de macOS, ejecuta `NOVA_MAC_RUNTIME_DIR=/ruta/temporal/mac-runtime NOVA_MAC_APP_OUTPUT=/destino/UmbraStream.app npm run build:mac`.

### Publicar una actualización a mano

Incrementa la versión y añade las novedades al inicio de `CHANGELOG.md`. Tras verificar las compilaciones, sube el código a MitsuriKan255/UmbraStream y crea allí una etiqueta y una publicación nuevas. Adjunta los ZIP, sus sumas SHA-256 y las notas de cambios. El actualizador del servidor descubre archivos terminados en `macOS-universal.zip` y `Windows-x64.zip` cuyo nombre empieza por `UmbraStream-` y la versión de la etiqueta. Mantén las etiquetas y publicaciones anteriores disponibles.

## Desarrollo y pruebas

Una vez configurado `.env` y aplicadas las migraciones, arranca la API de desarrollo.

```sh
npm run dev:api
```

En otra terminal, arranca la interfaz de desarrollo.

```sh
npm run dev:web
```

Vite abre la interfaz en `http://127.0.0.1:5173`. El modo de desarrollo usa el puerto de API indicado en `.env`. Usa `PUBLIC_ORIGIN` vacío en desarrollo local o ajústalo al origen de Vite.

```sh
npm test
npm run build
npm run test:e2e
```

Playwright usa Chromium local si está disponible en la ruta habitual de macOS. También puedes indicar el ejecutable con `NOVA_CHROMIUM` o instalar una copia dentro del proyecto con `PLAYWRIGHT_BROWSERS_PATH="$PWD/data/playwright" npx playwright install chromium` y definir la misma variable al ejecutar las pruebas. El recorrido genera archivos audiovisuales de prueba. Para verificar la serie facilitada, ejecuta `npm run test:e2e:library`. `npm run test:e2e:hls` simula un navegador que requiere HLS para los MKV de esa misma carpeta. Las bases y artefactos de prueba son independientes de la instalación normal.

## Docker Compose

El contenedor incluye FFmpeg. Define `SESSION_SECRET` y `SETUP_TOKEN` en `.env`. La carpeta `data/` debe admitir escritura por el UID y GID que indiques en `NOVA_UID` y `NOVA_GID` (predeterminados `1000`). `NOVA_MEDIA_DIR` apunta a una carpeta existente, `./Library` por defecto, montada como solo lectura.

```sh
docker compose up --build -d
```

En el panel registra `/media/library` como raíz de la biblioteca. El puerto se publica en la interfaz local. El uso de Docker es opcional.

## Estructura

```text
UmbraStream/
├── apps/
│   ├── server/
│   │   ├── prisma/          esquema y migraciones
│   │   ├── src/modules/     API, escaneo, metadatos y reproducción
│   │   └── tests/           pruebas de integración
│   └── web/
│       ├── src/             aplicación, pantallas y estilos
│       └── tests/           recorridos Playwright
├── packages/shared/        tipos de la API compartidos
├── docker/                 imagen del servidor
├── docs/                   API y arquitectura
├── scripts/                migraciones y arranque de pruebas
├── data/                   SQLite y cachés locales
├── Library/                archivos multimedia aportados para verificación
├── docker-compose.yml
└── .env.example
```

Consulta la [lista de endpoints](docs/API.md) y la [arquitectura](docs/ARQUITECTURA.md) para más detalles.

## Límites conocidos

- SQLite está preparado para una sola instancia. PostgreSQL requiere activar otro proveedor y generar migraciones propias.
- HLS admite H.264, HEVC y AV1 con salida hasta 2160p según el codificador y el navegador. AV1 por CPU, especialmente a 2160p, puede tardar más que la reproducción en tiempo real. Al reanudar o saltar lejos del tramo disponible, la transcodificación empieza cerca del minuto solicitado. Los saltos cortos al final del tramo pueden esperar a que llegue el siguiente segmento. La caché HLS se limpia al reiniciar.
- VideoToolbox requiere ejecutar UmbraStream directamente en macOS con un FFmpeg que lo incluya. La imagen Docker de Linux usa los codificadores de software disponibles en el contenedor.
- La ficha indica el rango del archivo original. Se conserva el rango PQ o HLG básico cuando HEVC o AV1 pueden codificarlo a 10 bits. La transcodificación no conserva los perfiles dinámicos de Dolby Vision o HDR10+. Cuando la pantalla no admite HDR, convierte a SDR con VideoToolbox en macOS o con `zscale` y `tonemap` si el FFmpeg los incluye.
- UmbraStream puede copiar el vídeo H.264, HEVC o AV1 a HLS/fMP4 sin recomprimirlo si el navegador y los límites de reproducción lo permiten. El audio de HLS usa AAC estéreo.
- Los subtítulos de texto ASS/SSA se dibujan con sus estilos y fuentes compatibles. WebVTT sirve de alternativa en navegadores donde el renderizador ASS no arranca. Las pistas de imagen (PGS de Blu-ray y VobSub de DVD) se incrustan en el vídeo al transcodificar, así que activarlas obliga a convertir.
- La vista de fotos reduce los archivos grandes a un máximo de 2560 píxeles de ancho. Las miniaturas de la línea de tiempo se generan bajo demanda y se reutilizan desde la caché.
- El resultado de las coincidencias externas y la disponibilidad de imágenes dependen de los proveedores. Los archivos NFO prevalecen para sus campos locales y las correcciones del administrador prevalecen sobre el escaneo.
