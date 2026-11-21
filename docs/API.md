# API de UmbraStream

Todas las rutas tienen prefijo `/api`. Los cuerpos de escritura son JSON. Un error devuelve `{ "message": "…" }`. Después de instalar o entrar, el navegador envía la cookie de sesión automáticamente. Las lecturas de contenido aplican los permisos vigentes de cada biblioteca.

| Método | Ruta | Función y acceso |
|---|---|---|
| GET | `/health` | Identificador público del servicio para la app de menú. |
| GET | `/setup` | Estado de la instalación, público. |
| POST | `/setup` | Crea el primer administrador. Envía `username`, `password`, `name` y `token` cuando esté configurado. |
| POST | `/auth/login` | Inicia sesión con `username` y `password`. |
| GET | `/auth/me` | Cuenta de la sesión actual. |
| POST | `/auth/logout` | Revoca la sesión actual. |
| GET, POST | `/users` | Lista y alta de cuentas. Solo admin. |
| PATCH, DELETE | `/users/:id` | Edita, desactiva o elimina cuentas. Solo admin. |
| GET, POST | `/libraries` | Lista bibliotecas visibles. El alta requiere admin. |
| PATCH, DELETE | `/libraries/:id` | Edita o elimina una biblioteca. Solo admin. |
| POST | `/libraries/:id/scan` | Encola un escaneo incremental o completo con `mode`. Solo admin. |
| GET | `/jobs`, `/jobs/:id` | Tareas y errores por archivo. Solo admin. |
| POST | `/jobs/:id/cancel`, `/jobs/:id/retry` | Cancela o reintenta tareas. Solo admin. |
| GET | `/home` | Progreso reciente, próximos episodios, añadidos y episodios recientes, recomendaciones y bibliotecas. |
| GET | `/media`, `/media/options` | Catálogo paginado y opciones de género y año. |
| GET, PATCH | `/media/:id` | Ficha y descendientes. La edición de metadatos requiere admin. |
| GET, PUT | `/media/:id/identify` | Busca en TMDB por `q` o enlaza `tmdbId`. Solo admin. |
| GET | `/me/:collection` | `watchlist`, `favorites` o `history` de la cuenta. |
| PATCH | `/me/media/:id` | Cambia `favorite`, `watchlist` o `watched`. |
| PUT | `/me/progress/:id` | Guarda `position`, `duration` y, opcionalmente, `completed` o `started`. Valores en segundos. |
| GET | `/playback/:id` | Opciones de reproducción, audio y subtítulos. |
| GET, HEAD | `/playback/:id/file` | Lectura directa con `Range: bytes=…`. |
| GET | `/playback/:id/subtitles/:track` | Subtítulos en WebVTT. |
| GET | `/playback/:id/art/:kind` | `poster`, `backdrop`, `still`, `logo` u `original` (solo fotos). |
| POST | `/playback/:id/hls` | Solicita fMP4 HLS con `codec`, `supported`, `resolution` y, opcionalmente, el índice `audio`. Devuelve URL de estado y manifiesto. |
| GET | `/playback/:id/hls/:job` | Estado, códec y codificador realmente usados por HLS. |
| GET, HEAD | `/playback/:id/hls/:job/*` | Manifiestos y segmentos de una transcodificación autorizada. |
| GET, PATCH | `/admin/settings` | Proveedores y frecuencia de escaneo. Solo admin. |
| GET, POST | `/admin/backups` | Listar y crear copias. Solo admin. |
| GET | `/admin/backups/:file` | Descargar una copia. Solo admin. |
| GET | `/admin/metadata/review` | Títulos pendientes según tipo de incidencia. Solo admin. |
| POST | `/admin/metadata/probe` | Probar un proveedor. Solo admin. |
| POST | `/admin/metadata/:id/refresh` | Actualizar una ficha o un logotipo. Solo admin. |
| GET, POST | `/admin/imdb` | Estado del índice local de IMDb e inicio de la importación. Solo admin. |
| GET | `/media/:id/related` | Títulos accesibles con géneros en común. |
| GET | `/media/:id/artwork/:kind/options` | Imágenes disponibles para el editor. Solo admin. |
| PUT, DELETE | `/media/:id/artwork/:kind` | Guardar una imagen seleccionada o subida y restaurar la selección automática. Solo admin. |
| POST | `/admin/transcode/test` | Prueba de codificación VideoToolbox a 2160p para `codec`. Solo admin. |
| GET | `/admin/storage`, `/admin/logs` | Capacidad y auditoría. Solo admin. |

El catálogo acepta `library`, `q`, `genre`, `year`, `rating` (mínimo), `seen` (`watched` o `unwatched`), `sort` (`title`, `recent` o `rating`), `offset` y `limit`. La ficha y las colecciones personales también aceptan `offset` y `limit`.

El alta de biblioteca acepta `name`, `kind` (`movie`, `show`, `music` o `photo`), un array `roots` de rutas absolutas, `language` (p. ej. `es-ES`) y `externalMetadata`. El alta de usuario acepta `name`, `username`, `password`, `active`, `role` (`admin`, `user` o `guest`) y `libraries` (IDs de bibliotecas otorgadas).
