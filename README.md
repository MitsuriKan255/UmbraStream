# NovaStream

![Fotograma de la intro de NovaStream](docs/images/novastream-intro.png)

NovaStream es un **servidor multimedia personal autoalojado** para películas, series, música y fotos. Organiza tus carpetas en bibliotecas, guarda el progreso de cada cuenta y permite reproducir desde el navegador o desde una ventana de aplicación.

[Descargas y notas de versión](https://github.com/MitsuriKan255/NovaStream/releases) · [Guía técnica](docs/DESARROLLO.md) · [Cambios por versión](CHANGELOG.md)

## Instalar

Descarga el ZIP de tu plataforma desde **Releases**. El repositorio es privado. Para ver y descargar los archivos, inicia sesión con una cuenta de GitHub que tenga acceso.

| Plataforma | Requisitos | Inicio |
| --- | --- | --- |
| macOS | 13.5 o posterior, Apple Silicon o Intel | Abre `NovaStream.app` y busca su icono en la barra de menús. |
| Windows | Windows 11 x64 | Abre `NovaStream.exe` y busca su icono junto al reloj. Mantén `runtime` al lado del ejecutable. |

1. Extrae el ZIP completo.
2. Desde el icono, elige **Abrir en navegador** o **Abrir como app**. El modo app utiliza Chrome o Chromium en macOS y Edge, Chrome o Chromium en Windows.
3. Crea tu cuenta de administrador en el asistente inicial.
4. Añade tus carpetas desde **Administración → Bibliotecas**. Puedes seguir el escaneo desde **Tareas**.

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

1. Crea una copia desde **Administración → Copias de seguridad**.
2. Abre **Buscar actualizaciones** desde el icono de NovaStream en la barra de menús o la bandeja del sistema. Descarga la nueva versión desde GitHub. [Releases de NovaStream](https://github.com/MitsuriKan255/NovaStream/releases)
3. Cierra el servidor con **Salir de NovaStream**. En macOS, reemplaza `NovaStream.app`. En Windows, extrae la distribución completa y sustituye también `runtime`.
4. Abre NovaStream. La aplicación reutiliza la configuración y las cuentas de la instalación.

En macOS se abre el navegador predeterminado. En Windows se abre Edge si está instalado y, si no, el navegador predeterminado. Usa tu sesión habitual de GitHub con acceso al repositorio privado. La descarga y la instalación son manuales.

Los datos de las ediciones descargables se guardan en `~/Library/Application Support/NovaStream` en macOS y `%LOCALAPPDATA%\NovaStream` en Windows. Conserva esas carpetas al actualizar.

## Desarrollo

El servidor usa Node.js, Fastify, Prisma y SQLite. La interfaz usa React y Vite. Consulta la [guía de desarrollo y empaquetado](docs/DESARROLLO.md), la [arquitectura](docs/ARQUITECTURA.md) y la [referencia de la API](docs/API.md).

## Licencia

[MIT](LICENSE). Los componentes de terceros conservan sus licencias. Las distribuciones incluyen los avisos correspondientes.
