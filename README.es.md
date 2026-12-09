# UmbraStream

[English](README.md) · **Español**

![Fotograma de la intro de UmbraStream](docs/images/umbrastream-intro.png)

UmbraStream es un **servidor multimedia personal autoalojado** para películas, series, música y fotos. Organiza tus carpetas en bibliotecas, guarda el progreso de cada cuenta y permite reproducir desde el navegador o desde una ventana de aplicación.

[Web](https://umbra-stream-0203.mitsuri-account.workers.dev/) · [Descargas y notas de versión](https://github.com/MitsuriKan255/UmbraStream/releases) · [Guía técnica](docs/DESARROLLO.md) · [Cambios por versión](CHANGELOG.md)

## Instalar

Descarga el instalador de tu sistema desde la [web](https://umbra-stream-0203.mitsuri-account.workers.dev/) o las [releases](https://github.com/MitsuriKan255/UmbraStream/releases/latest). Instala dos apps:

- **UmbraStream Server**: el servidor. Aparece en la barra de menús de macOS o junto al reloj en Windows.
- **UmbraStream Player**: la app para ver tu biblioteca sin navegador, en el mismo equipo o en otro. Escribe la dirección del servidor, inicia sesión y la app recordará los dos. En el equipo del servidor, **Abrir como app** abre el Player ya conectado.

| Sistema | Instalador | Requisitos |
| --- | --- | --- |
| macOS | `UmbraStream-…-macOS.pkg` | Apple Silicon, macOS 13.5 o posterior. Instala las apps en Aplicaciones. |
| Windows | `UmbraStream-…-Windows-Setup.exe` | Windows 11 x64, Intel o AMD. Instala en tu usuario, con accesos en el menú Inicio, sin permisos de administrador. |

1. Abre el instalador y sigue los pasos.
2. Abre **UmbraStream Server** y crea tu cuenta de administrador en el asistente inicial.
3. En **Administración → Bibliotecas**, explora las carpetas del servidor o pega sus rutas. Ajusta el escaneo y los proveedores de cada biblioteca. Puedes seguir el proceso desde **Tareas**.
4. Abre **UmbraStream Player**, o usa **Abrir en navegador** desde el icono del servidor.

Las distribuciones incluyen el entorno del servidor y escuchan en `http://127.0.0.1:4330` por defecto. Si el equipo carece de FFmpeg y FFprobe, el primer inicio descarga una versión verificada. En caso de incidencia, abre **Mostrar logs** desde el icono.

## Qué incluye

- Bibliotecas, búsqueda por película o serie, recomendaciones por cuenta, favoritos y reanudación.
- Reproducción directa, remux y transcodificación HLS. Selección de audio y subtítulos, preferencias por serie y diagnóstico de reproducción.
- Metadatos e imágenes de archivos locales y proveedores externos. El editor permite comparar carátulas, fondos y logotipos por proveedor o subir imágenes propias.
- Detección de duplicados, revisión de episodios, traslado de carpetas con conservación del historial e importación de actividad desde un Jellyfin local.
- Administración de usuarios, sesiones, trabajos de escaneo, caché de transcodificación y copias de seguridad.

## Aceleración de vídeo

| Plataforma | Motor |
| --- | --- |
| macOS | VideoToolbox |
| Windows | Intel Quick Sync o AMD AMF |

Puedes comprobar el rendimiento desde **Administración → Reproducción** y **Diagnóstico de vídeo**. La disponibilidad de H.264, HEVC y AV1 hasta 2160p depende de los códecs que admitan el equipo, sus controladores y el navegador. El modo automático puede recurrir a la CPU.

**Mac con Intel.** La 0.3.9 es la última versión para Mac con Intel. Las versiones posteriores solo incluyen Apple Silicon y, si un Mac con Intel intenta actualizar, UmbraStream recupera la 0.3.9.

**Estado de pruebas.** El arranque limpio se verifica en macOS con Apple Silicon. La compilación de Windows es preliminar y queda pendiente su validación en equipos físicos.

## Actualizar y conservar los datos

Desde la 0.3.9, el menú **Buscar actualizaciones** consulta las [releases públicas](https://github.com/MitsuriKan255/UmbraStream/releases) del proyecto y muestra la versión y sus novedades. Pulsa **Actualizar y reiniciar** para descargar el paquete, verificar su huella SHA-256 e instalarlo.

Desde la 0.5.0, UmbraStream Server y UmbraStream Player comprueban cada día si hay una versión nueva y se actualizan con **Actualizar y reiniciar**, sin volver a descargar el instalador.

Los datos de las ediciones descargables se guardan en `~/Library/Application Support/NovaStream` en macOS y `%LOCALAPPDATA%\NovaStream` en Windows. Conserva esas carpetas al actualizar.

## Desarrollo

El servidor usa Node.js, Fastify, Prisma y SQLite. La interfaz usa React y Vite. Consulta la [guía de desarrollo y empaquetado](docs/DESARROLLO.md), la [arquitectura](docs/ARQUITECTURA.md) y la [referencia de la API](docs/API.md). Para publicar una versión, usa `npm run release` (detallado en la guía).

## Apoyar el proyecto

UmbraStream es gratis. Si te resulta útil, puedes apoyar su desarrollo con una donación opcional en [Ko-fi](https://ko-fi.com/mitsurikan255).

## Contribuir

UmbraStream es Open Source. Lee la [guía para contribuir](CONTRIBUTING.md) y el [código de conducta](CODE_OF_CONDUCT.md). Para avisar de un fallo de seguridad, sigue la [política de seguridad](SECURITY.md) en lugar de abrir una incidencia pública.

## Licencia

[MIT](LICENSE). Los componentes de terceros, como FFmpeg y mpv, conservan sus propias licencias (ver `apps/player/licenses`).
