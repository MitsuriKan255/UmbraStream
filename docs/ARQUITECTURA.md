# Arquitectura

Fastify sirve la API y el frontend de producción desde un único origen. React consulta la API real y carga hls.js para HLS en navegadores con Media Source Extensions y usa el reproductor nativo cuando está disponible como alternativa. Prisma aplica las migraciones de SQLite. La configuración prevista es una instancia del servidor por base de datos y carpeta de caché.

- `modules/auth` crea el administrador inicial una sola vez, guarda contraseñas con bcrypt y persiste únicamente el resumen de cada token de sesión.
- `modules/users` administra cuentas y permisos explícitos para invitados. La sesión se valida contra la cuenta activa en cada solicitud protegida.
- `modules/libraries`, `modules/scanning` y `modules/metadata` gestionan raíces, archivos, una cola persistente y metadatos. Cada registro de archivo usa una raíz y una ruta relativa. El escaneo incremental reutiliza la información técnica de los archivos sin cambios y relee los metadatos locales. El escaneo completo también vuelve a inspeccionar la información técnica. La cola recupera tareas interrumpidas al arrancar y reintenta una vez una tarea fallida.
- `modules/media`, `modules/watchlist` y `modules/playback-progress` exponen catálogo, historial y actividad individual. Las correcciones manuales se almacenan aparte de los metadatos de origen y se reaplican en cada escaneo.
- `modules/streaming` y `modules/transcode` sirven rangos HTTP, imágenes, subtítulos y HLS. La transcodificación se limita por concurrencia y la caché HLS se elimina por antigüedad o volumen. Las secciones de vídeo transcodificado se publican a medida que FFmpeg las termina.
- `modules/settings` expone la configuración en caliente de proveedores y escaneo, estado de FFmpeg, información de almacenamiento y auditoría.

## PostgreSQL

El perfil entregado usa SQLite, modo WAL y una consulta JSON para detectar bibliotecas que necesitan actualizar datos técnicos. Para habilitar PostgreSQL, cambia el proveedor del esquema y la validación y normalización de la URL, adapta esas operaciones y genera un historial de migraciones propio. La migración de datos requiere exportar e importar conservando IDs, relaciones, fechas y campos JSON.

## Metadatos locales

UmbraStream interpreta NFO XML con el mismo nombre base que el archivo y archivos `tvshow.nfo` y `season.nfo`. Puede leer título original, sinopsis, año, valoración, géneros, fecha, reparto, dirección e identificador de TMDB cuando están presentes. Las menciones a imágenes absolutas o remotas dentro de un NFO se ignoran. Para usar imágenes locales, colócalas en la raíz registrada junto al contenido con nombres como `poster.jpg`, `fanart.jpg`, `backdrop.jpg`, `cover.jpg` o `nombre-del-episodio-thumb.jpg`. La aplicación nunca escribe en las raíces multimedia.
