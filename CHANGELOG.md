# Cambios de UmbraStream (antes NovaStream)

## 0.6.2

- **UmbraStream es Open Source** con licencia MIT. El código, las releases y las incidencias están ahora en [MitsuriKan255/UmbraStream](https://github.com/MitsuriKan255/UmbraStream).
- **Actualizaciones:** UmbraStream Server y UmbraStream Player buscan las versiones nuevas en el repositorio del proyecto. Las instalaciones anteriores se actualizan a esta versión desde los repositorios de descargas antiguos y después pasan al nuevo automáticamente.
- Los enlaces de las apps a las releases y la información de licencias apuntan al repositorio del proyecto.

## 0.6.1

- **UmbraStream Server (Mac):** el icono de la barra de menús es ahora el eclipse de UmbraStream en lugar del logo de NovaStream.

## 0.6.0

- **NovaStream pasa a llamarse UmbraStream.** Cambian el nombre de las apps (UmbraStream Server y UmbraStream Player), el icono, la intro y los instaladores. Las descargas están ahora en UmbraStream-Downloads.
- Nuevo tema en morado claro en la web, el Player y los instaladores, en lugar del verde.
- Al actualizar se conservan cuentas, bibliotecas, progreso, servidores guardados y sesiones. En Mac, las apps instaladas como NovaStream se renombran a UmbraStream la primera vez que las abres; en Windows se renombran los accesos directos del menú Inicio y del escritorio.

## 0.5.4

- **NovaStream Server actualiza también NovaStream Player** si está instalado en el mismo equipo, con la misma versión. Si el Player estaba abierto en el Mac, se cierra y se vuelve a abrir; en Windows, la versión nueva se usa la próxima vez que lo abras. El Player conserva su propio actualizador para los equipos donde solo está el Player. Empieza a funcionar al actualizar desde la 0.5.4.
- **NovaStream Player (Mac):** la ventana se puede mover arrastrando desde la cabecera, como cualquier barra de título, y el doble clic la amplía. El nombre del servidor ya no se superpone al logo.
- **NovaStream Player (Windows):** la barra de título es oscura, como la app, y desaparece la barra de menú gris. Sus opciones están en el menú de la ventana (clic derecho en la barra de título o Alt+Espacio) y los atajos siguen igual. «Cambiar servidor» también está en el menú de tu cuenta.
- Las filas de la página de inicio se desplazan de lado arrastrando con el ratón, como en Jellyfin, además de con el trackpad. Las flechas muestran solo el icono.

## 0.5.3

- **Reproductor nativo en NovaStream Player (Mac y Windows).** Los vídeos se abren en la propia app con mpv, sin convertir nada en el servidor: reproduce el archivo original con todas sus pistas de audio y subtítulos (también ASS y PGS). Usa la gráfica para decodificar: VideoToolbox en Mac y d3d11va en Windows.
- Tiene controles propios: barra de progreso, pausa, avanzar y retroceder 10 s, volumen, pistas de audio y subtítulos, siguiente episodio y pantalla completa. Atajos: espacio, ← →, ↑ ↓, F y Esc.
- El progreso se guarda en el servidor como siempre, así que reanudar y «Continuar viendo» siguen funcionando. Si un archivo no se puede abrir con mpv, se reproduce con el reproductor web desde el mismo punto.
- **Cambiar servidor** en el menú de tu cuenta (en NovaStream Player), sin cerrar la sesión. Verás la lista de servidores en los que has entrado, con su nombre, y podrás volver a cualquiera sin iniciar sesión de nuevo.
- Las filas de la página de inicio ya no muestran barras de desplazamiento y las carátulas se ven enteras al pasar el ratón.
- mpv y FFmpeg se incluyen bajo licencia LGPL; sus licencias están en la app (en Windows, Ayuda → Licencias de terceros).

## 0.5.2

- **NovaStream Server (Mac):** «Actualizar y reiniciar» ya no deja la app bloqueada. La descarga terminaba, pero la app no llegaba a cerrarse para instalar la versión nueva.
- Las actualizaciones que se quedan a medias se borran solas al cabo de una hora.
- **Windows:** si el antivirus o el indexador tienen un archivo abierto justo al actualizar, el instalador espera y lo reintenta en vez de volver a la versión anterior.
- Si tienes la 0.5.0 o la 0.5.1 en un Mac, instala esta versión una vez con el instalador `.pkg`. Desde aquí, las actualizaciones se instalan solas. Windows no estaba afectado.

## 0.5.1

- **NovaStream Player (Mac):** descargar una copia de seguridad o abrir una imagen ya no devuelve a la pantalla de conexión.
- Al abrir por primera vez una biblioteca grande, todas las carátulas aparecen; antes algunas se quedaban con el icono genérico hasta recargar.
- **Acceso desde la red local** muestra solo la dirección de tu red de casa (y Tailscale), con su etiqueta, sin las de las VPN.
- Al crear una biblioteca sin nombre se usa el de su tipo, por ejemplo «Series».
- Las copias automáticas empiezan cuando ya existe el administrador. En Copias de seguridad, el botón «Elegir» queda junto al campo de la carpeta.
- El instalador de Windows es más robusto al comprobar si NovaStream está abierto.
- NovaStream Server para Mac se compila solo para Apple Silicon.

## 0.5.0

- **Instaladores.** Ahora se descarga un instalador por sistema: `NovaStream-0.5.0-macOS.pkg` para Mac y `NovaStream-0.5.0-Windows-Setup.exe` para Windows. Cada uno instala dos apps: **NovaStream Server** y **NovaStream Player**. En Mac se instalan en Aplicaciones. En Windows se instalan en tu usuario, sin permisos de administrador, con accesos en el menú Inicio y desinstalación desde Configuración.
- **NovaStream Player**, para Mac y Windows. Es la app para ver tu biblioteca sin navegador, desde el mismo equipo o desde otro. Escribe la dirección del servidor, inicia sesión y la app recuerda los dos. Tiene pantalla completa, cambio de servidor y actualizaciones propias.
- En el equipo del servidor, **Abrir como app** abre NovaStream Player ya conectado si está instalado.
- La app del servidor pasa a llamarse **NovaStream Server**. En Mac, el instalador manda a la Papelera la copia antigua «NovaStream.app». Tus cuentas, bibliotecas y progreso se conservan.
- En Mac, NovaStream solo funciona en Apple Silicon.

## 0.4.1

- **Aviso automático de actualizaciones.** NovaStream comprueba si hay una versión nueva un minuto después de arrancar y luego una vez al día. Si la hay, avisa una sola vez con una notificación en macOS o un globo junto al reloj en Windows, y el menú muestra «Instalar NovaStream…». Al pulsarlo se ven las novedades y se instala con «Actualizar y reiniciar».
- Desde la 0.4.0, pulsa «Buscar actualizaciones» una última vez para instalar esta versión. A partir de aquí te avisará sola.

## 0.4.0

- **Mac con Intel: la 0.3.9 es su última versión.** Desde la 0.4.0, la edición de macOS solo funciona en Mac con Apple Silicon. Si usas un Mac con Intel, no pulses «Actualizar y reiniciar»: NovaStream recupera la 0.3.9 automáticamente, pero descargará la versión nueva para nada. Windows 11 sigue funcionando en equipos con Intel o AMD.
- **Acceso desde la red local**, activado por defecto. Otros dispositivos de tu red o de Tailscale pueden conectarse. Las direcciones y el interruptor están en **Administración → General**. Las conexiones desde internet se rechazan siempre y la cuenta de administrador solo se crea desde el propio equipo.
- **Copias de seguridad automáticas**: una copia diaria, se conservan las 7 últimas y puedes guardarlas también en otra carpeta, como iCloud Drive o un disco externo. Se configura en **Administración → Copias de seguridad**.
- Actualizado el servidor de archivos web para corregir dos fallos de seguridad.
- La edición de macOS pesa unos 60 MB menos.

## 0.3.9

- **Buscar actualizaciones** consulta las releases públicas de NovaStream-Downloads en macOS y Windows. Desde la 0.3.8 o anteriores, instala esta versión una vez a mano.
- Los paquetes ya no incluyen archivos de depuración `.map`, así que pesan menos.

## 0.3.8

- Selector de tipo de biblioteca con tarjetas visibles y selección mediante teclado.
- Mejora la jerarquía del formulario y el contraste de campos, rutas y controles avanzados. Ajusta el explorador de carpetas y sitúa las acciones encima de la navegación móvil.

## 0.3.7

- Nuevo editor de bibliotecas con secciones de carpetas, escaneo, metadatos e imágenes. Explora las carpetas y unidades del servidor o pega las rutas directamente.
- Ajustes por biblioteca para vigilancia de cambios, intervalo de escaneo, agrupación de coincidencias y lectura de NFO. Las series pueden personalizar los especiales y usar numeración integrada.
- Prioridades de proveedores independientes para títulos, episodios y sus imágenes. Las bibliotecas musicales pueden usar MusicBrainz, la etiqueta ARTISTS, separadores de géneros y portadas integradas.

## 0.3.6

- **Buscar actualizaciones** comprueba la versión desde el menú de macOS o la bandeja de Windows. Con acceso público a GitHub, permite leer las novedades y elegir **Actualizar y reiniciar**.
- Descarga verificada mediante SHA-256. Se sustituyen los archivos de la aplicación, con recuperación de la versión anterior si el servidor actualizado no arranca. Las carpetas de datos y perfiles quedan fuera del reemplazo.
- Paquete de actualización de macOS para instalaciones vinculadas a un proyecto local. Conserva el directorio del proyecto, la configuración y los perfiles.
- Licencia de uso personal para las nuevas versiones de NovaStream. Los componentes de terceros conservan sus licencias.

## 0.3.5

- Añade **Buscar actualizaciones** al menú nativo de macOS y a la bandeja de Windows. Abre las publicaciones privadas de GitHub en el navegador habitual de macOS o en Edge en Windows.

## 0.3.4

- Distribución limpia de macOS para Apple Silicon e Intel. Incluye una app de barra de menús y un entorno de ejecución propio.
- Primera compilación para Windows 11 x64. Incluye bandeja del sistema, apertura en navegador o app y cierre de los procesos del servidor desde la bandeja.
- Transcodificación en Windows con Intel Quick Sync o AMD AMF. Diagnóstico a 2160p y opción de usar CPU.
- Configuración y datos por usuario del sistema. Descarga verificada de FFmpeg al arrancar si el equipo carece de las herramientas multimedia.
- Primera publicación privada de las distribuciones portátiles. El arranque de macOS se verificó en Apple Silicon e Intel mediante Rosetta. La edición de Windows está pendiente de validación en equipos físicos.
