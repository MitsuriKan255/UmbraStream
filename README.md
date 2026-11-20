# NovaStream

![Fotograma de la intro de NovaStream](docs/images/novastream-intro.png)

NovaStream es un **servidor multimedia personal autoalojado** para películas, series, música y fotos. Organiza tus carpetas en bibliotecas, guarda el progreso de cada cuenta y permite reproducir desde el navegador o desde una ventana de aplicación.

[Descargas y notas de versión](https://github.com/MitsuriKan255/NovaStream-Downloads/releases) · [Guía técnica](docs/DESARROLLO.md) · [Cambios por versión](CHANGELOG.md)

## Instalar

Descarga el instalador de tu sistema desde las [releases de NovaStream-Downloads](https://github.com/MitsuriKan255/NovaStream-Downloads/releases/latest). Instala dos apps:

- **NovaStream Server**: el servidor. Aparece en la barra de menús de macOS o junto al reloj en Windows.
- **NovaStream Player**: la app para ver tu biblioteca sin navegador, en el mismo equipo o en otro. Escribe la dirección del servidor, inicia sesión y la app recordará los dos. En el equipo del servidor, **Abrir como app** abre el Player ya conectado.

| Sistema | Instalador | Requisitos |
| --- | --- | --- |
| macOS | `NovaStream-…-macOS.pkg` | Apple Silicon, macOS 13.5 o posterior. Instala las apps en Aplicaciones. |
| Windows | `NovaStream-…-Windows-Setup.exe` | Windows 11 x64, Intel o AMD. Instala en tu usuario, con accesos en el menú Inicio, sin permisos de administrador. |

1. Abre el instalador y sigue los pasos.
2. Abre **NovaStream Server** y crea tu cuenta de administrador en el asistente inicial.
3. En **Administración → Bibliotecas**, explora las carpetas del servidor o pega sus rutas. Ajusta el escaneo y los proveedores de cada biblioteca. Puedes seguir el proceso desde **Tareas**.
4. Abre **NovaStream Player**, o usa **Abrir en navegador** desde el icono del servidor.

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

**Mac con Intel.** La 0.3.9 es la última versión para Mac con Intel. Las versiones posteriores solo incluyen Apple Silicon y, si un Mac con Intel intenta actualizar, NovaStream recupera la 0.3.9.

**Estado de pruebas.** El arranque limpio se verifica en macOS con Apple Silicon. La compilación de Windows es preliminar y queda pendiente su validación en equipos físicos.

## Actualizar y conservar los datos

Desde la 0.3.9, el menú **Buscar actualizaciones** consulta las releases públicas de [NovaStream-Downloads](https://github.com/MitsuriKan255/NovaStream-Downloads/releases) y muestra la versión y sus novedades. Pulsa **Actualizar y reiniciar** para descargar el paquete, verificar su huella SHA-256 e instalarlo.

Si vienes de la 0.3.8 o anterior, instala la 0.3.9 una vez a mano: guarda una copia desde **Administración → Copias de seguridad**, cierra NovaStream y reemplaza la app de macOS o el ejecutable y la carpeta `runtime` en Windows. Las instalaciones de macOS que arrancan un proyecto local usan el ZIP `macOS-project-universal` junto a su `.env`.

Los datos de las ediciones descargables se guardan en `~/Library/Application Support/NovaStream` en macOS y `%LOCALAPPDATA%\NovaStream` en Windows. Conserva esas carpetas al actualizar.

## Desarrollo

El servidor usa Node.js, Fastify, Prisma y SQLite. La interfaz usa React y Vite. Consulta la [guía de desarrollo y empaquetado](docs/DESARROLLO.md), la [arquitectura](docs/ARQUITECTURA.md) y la [referencia de la API](docs/API.md). Para publicar una versión, usa `npm run release` (detallado en la guía).

## Licencia

[Licencia de uso personal](LICENSE). Mitsuri conserva los derechos sobre el código y los recursos originales. Los componentes de terceros conservan sus licencias.
