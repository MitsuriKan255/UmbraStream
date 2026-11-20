# NovaStream

![Fotograma de la intro de NovaStream](docs/images/novastream-intro.png)

NovaStream es un **servidor multimedia personal autoalojado** para películas, series, música y fotos. Organiza tus carpetas en bibliotecas, guarda el progreso de cada cuenta y permite reproducir desde el navegador o desde una ventana de aplicación.

[Descargas y notas de versión](https://github.com/MitsuriKan255/NovaStream/releases) · [Guía técnica](docs/DESARROLLO.md) · [Cambios por versión](CHANGELOG.md)

## Instalar

Descarga el ZIP de tu plataforma desde **Releases**. Mientras el repositorio sea privado, los archivos están disponibles para las cuentas de GitHub con acceso.

| Plataforma | Requisitos | Inicio |
| --- | --- | --- |
| macOS | 13.5 o posterior, Apple Silicon o Intel | Abre `NovaStream.app` y busca su icono en la barra de menús. |
| Windows | Windows 11 x64 | Abre `NovaStream.exe` y busca su icono junto al reloj. Mantén `runtime` al lado del ejecutable. |

1. Extrae el ZIP completo.
2. Desde el icono, elige **Abrir en navegador** o **Abrir como app**. El modo app utiliza Chrome o Chromium en macOS y Edge, Chrome o Chromium en Windows.
3. Crea tu cuenta de administrador en el asistente inicial.
4. En **Administración → Bibliotecas**, explora las carpetas del servidor o pega sus rutas. Ajusta el escaneo y los proveedores de cada biblioteca. Puedes seguir el proceso desde **Tareas**.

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

**Estado de pruebas.** El arranque limpio se verificó en macOS con Apple Silicon e Intel mediante Rosetta. La compilación de Windows es preliminar y queda pendiente su validación en equipos físicos.

## Actualizar y conservar los datos

Desde la 0.3.6, el menú **Buscar actualizaciones** comprueba las publicaciones de GitHub y muestra la versión y sus novedades. Pulsa **Actualizar y reiniciar** para descargar el paquete, verificar su huella SHA-256 e instalarlo. La actualización del menú requiere que el repositorio y los archivos de la publicación sean públicos.

Para instalar la 0.3.6 desde una versión anterior o descargar mientras el repositorio siga privado, guarda una copia desde **Administración → Copias de seguridad**, cierra NovaStream y reemplaza la app de macOS o el ejecutable y la carpeta `runtime` en Windows. Las instalaciones de macOS que arrancan un proyecto local usan el ZIP `macOS-project-universal` junto a su `.env`. [Releases de NovaStream](https://github.com/MitsuriKan255/NovaStream/releases)

Los datos de las ediciones descargables se guardan en `~/Library/Application Support/NovaStream` en macOS y `%LOCALAPPDATA%\NovaStream` en Windows. Conserva esas carpetas al actualizar.

## Desarrollo

El servidor usa Node.js, Fastify, Prisma y SQLite. La interfaz usa React y Vite. Consulta la [guía de desarrollo y empaquetado](docs/DESARROLLO.md), la [arquitectura](docs/ARQUITECTURA.md) y la [referencia de la API](docs/API.md).

## Licencia

[Licencia de uso personal](LICENSE). Mitsuri conserva los derechos sobre el código y los recursos originales. Los componentes de terceros conservan sus licencias.
