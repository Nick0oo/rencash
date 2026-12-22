# Privacidad en Rencash

**Responsable del registro central** · Ren tech · [Rentechnocol2025@gmail.com](mailto:Rentechnocol2025@gmail.com)

Aviso de registro `ren-tech-v1` · 12 de diciembre de 2026

## Al crear una cuenta

La app oficial pide tu autorización antes de registrarte:

- **Rencash Pro oficial** (servicio exclusivamente de pago y administrado por Rencash en `https://rencash.nico-salas2205.workers.dev`) crea la cuenta en el servidor oficial de Rencash mediante un código de activación (invitación) entregado manualmente tras la contratación comercial ([WhatsApp](https://wa.me/573138467773)), junto con correo, teléfono y contraseña, sin configurar servidor.
- **Rencash Local y Rencash Libre** (gratuitas para uso propio, con código disponible para leer y estudiar en [GitHub](https://github.com/Nick0oo/rencash) bajo la [Elastic License 2.0](LICENSE)) crean la cuenta en el dispositivo y guardan el verificador de contraseña y la sesión en el almacenamiento protegido del teléfono.
- Si operas el **software de servidor comunitario** en tu propia infraestructura para uso propio, la cuenta se crea en tu propia instalación.

Cuando creas la cuenta, la app o el servidor envía tu correo electrónico y la versión de la autorización a Ren tech, también cuando usas una instalación comunitaria propia. La finalidad es mantener un registro de usuarios y poder enviarte un correo de bienvenida. No se usa para campañas publicitarias.

Ren tech guarda un registro por correo en una base SQLite separada en Cloudflare, con fecha del primer registro, versión del aviso y estado de bienvenida. Un mismo correo puede tener cuentas en varias ediciones o instalaciones. El registro central no comprueba la titularidad del correo ni da acceso a esas cuentas. El proveedor de infraestructura procesa las solicitudes de red necesarias para prestar el servicio.

La app no envía al registro central la contraseña, el código de activación, el nombre del negocio, las credenciales de Factus, claves del webhook, referencias, notas ni importes. Si la conexión con el registro falla, se conserva la cuenta y la app te lo avisa. Local y Libre conservan la solicitud pendiente en el almacenamiento protegido. Durante siete días reintentan enviarla al iniciar o recuperar la sesión. La eliminan al recibir confirmación o al detectar que venció. Las cuentas creadas con versiones anteriores no se incorporan retroactivamente.

## En tu teléfono

En **Local**, el historial de cobros se guarda en una base SQLite por cuenta. Las credenciales de conexión van directamente a Factus Pay (entorno de pruebas en Local 1.3.0) y el token de acceso se guarda en el almacenamiento protegido del sistema. Las copias cifradas incluyen los cobros, sus referencias y notas, sin las claves de acceso. La persona que tenga una copia y su contraseña puede leer esos datos.

En **Libre**, el permiso de acceso a notificaciones permite a Android entregar avisos a la aplicación. El lector filtra los de las aplicaciones que habilites, verifica su procedencia y conserva datos de los movimientos sin almacenar el texto original. Puedes desautorizar el lector desde los ajustes de Android. El historial JSON que exportes contiene información de los movimientos sin cifrar. El envío a un segundo teléfono autorizado por Bluetooth incluye identificador de aviso, origen, hora e importe. El teléfono receptor conserva su copia.

La validación por correo de Libre es opcional. Si la activas, los mensajes que reenvíes pasan por el servicio de correo que hayas configurado. Este procesa el contenido para validar su procedencia y extraer los datos del movimiento. Consulta los [datos, plazos y controles de desvinculación](docs/libre-mail.md). El registro central de usuarios no recibe ese historial.

Cerrar sesión conserva los datos locales. Si desinstalas una edición local o borras sus datos, puedes perder el historial. Proteger los archivos exportados, guardar las contraseñas y eliminar las copias compartidas depende de ti.

## Número del dueño y WhatsApp en Pro

**Rencash Pro oficial** recibe el celular colombiano del dueño al crear el comercio con el código de activación (invitación), correo y teléfono. El registro comunitario de correos no recibe ese número. La autorización para recibir el resumen diario se pide por separado. Para activar el envío debes verificar el número mediante un código. Puedes cambiarlo o desactivar los mensajes en **Configuración**. Las plantillas de WhatsApp de Rencash Pro se encuentran actualmente **en revisión** antes de habilitar los envíos automáticos.

Cuando solicitas el código o activas el cierre, el servicio usa Kapso y WhatsApp para entregar los mensajes al número indicado. El cierre incluye la fecha, la cantidad de cobros confirmados y el total en pesos. No incluye referencias, notas ni identidades de compradores. El servidor registra el estado de los envíos y limita los intentos de verificación. Puedes solicitar a Rencash (o al administrador de tu instalación comunitaria propia) que elimine los datos del número y sus registros de entrega.

## Servicio administrado Pro y servidores comunitarios

El servicio **Rencash Pro oficial** (`https://rencash.nico-salas2205.workers.dev`), administrado por Rencash, guarda las cuentas, las sesiones, las credenciales cifradas de Factus, las notificaciones y los cobros de los comercios activos. Si utilizas el **software de servidor comunitario** en una instalación propia, esos datos se guardan en el servidor que tú administres; verifica siempre quién lo opera antes de ingresar información. Las solicitudes a Factus Pay están sujetas a las condiciones de ese proveedor. Consulta el [entorno de cada instalación](docs/ediciones.md#pagos-reales-y-pruebas) antes de ingresar tus datos.

Cuando Ren tech administra el servicio oficial Pro, puede consultar desde un panel privado el identificador y correo del comercio y el número de cobros confirmados por mes de creación, para gestionar y calcular el uso del servicio. El panel no muestra los importes ni el detalle de los cobros. El conteo excluye instalaciones comunitarias de terceros. El servidor necesita procesar los importes y las referencias para operar, aunque esos datos no se muestren en el panel.

La aplicación Pro oficial apunta directamente a `https://rencash.nico-salas2205.workers.dev` y conserva la sesión en el dispositivo. En una instalación comunitaria propia, la app guarda también la dirección del servidor. Cerrar sesión no elimina la cuenta ni los registros del servidor.

El tema, el período que elegiste en Inicio y la opción para ocultar montos se guardan en el dispositivo o navegador. Estas preferencias persisten al cerrar sesión y se comparten entre las cuentas que usen esa instalación. No se envían al registro central. Cuando consultas el resumen, el servidor recibe el período solicitado para calcularlo.

## Tus derechos

Puedes conocer, actualizar y rectificar tus datos, pedir prueba de la autorización, consultar su uso, revocarla y solicitar la supresión de tu correo. Escribe a [Ren tech](mailto:Rentechnocol2025@gmail.com) desde el correo correspondiente e indica tu solicitud. No adjuntes contraseñas, códigos de activación, documentos bancarios ni claves del webhook. Conservamos el registro mientras sea necesario para su finalidad, sujeto a solicitudes de eliminación y a las obligaciones legales aplicables.

Para gestionar la cuenta de una instalación comunitaria independiente, contacta también a su administrador. Eliminar un registro central no elimina los cobros del comercio ni revoca el acceso a otra instalación.
