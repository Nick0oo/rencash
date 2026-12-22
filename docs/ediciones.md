# Rencash para Android (ediciones 1.3.0)

La aplicación usa un solo proyecto Expo y genera tres paquetes independientes. Puedes instalarlos al mismo tiempo. Ningún botón dentro de la aplicación cambia el paquete, los permisos o el lugar donde se guardan los movimientos.

**Libre** y **Local** son **gratuitas para uso propio** del comercio y cuentan con **código disponible** para leer, estudiar y auditar en [GitHub (`Nick0oo/rencash`)](https://github.com/Nick0oo/rencash) bajo la [Elastic License 2.0](../LICENSE).

**Pro** es **exclusivamente de pago y administrado por Rencash**. La APK oficial apunta directamente a `https://rencash.nico-salas2205.workers.dev`, **sin configurar servidor**, y requiere **activación comercial manual por Rencash** ([contratación por WhatsApp](https://wa.me/573138467773)).

| Edición | Paquete Android | Modelo y requisitos | Descarga oficial 1.3.0 | Para empezar |
| --- | --- | --- | --- | --- |
| [Libre](#probar-libre) | `com.rencash.libre` | Gratis para uso propio · Android 8+ | [Rencash-Libre.apk](https://rencash-android.pages.dev/Rencash-Libre.apk) | Crea la cuenta en el dispositivo. Activa el lector solo si quieres escuchar avisos. |
| [Local](#probar-local) | `com.rencash.local` | Gratis para uso propio · Android 7+ | [Rencash-Local.apk](https://rencash-android.pages.dev/Rencash-Local.apk) | Crea la cuenta en el dispositivo y conecta tu usuario de Factus Pay. |
| [Pro](#probar-pro) | `com.rencash.app` | Exclusivamente de pago · Administrado por Rencash · Android 7+ | [Rencash.apk](https://rencash-android.pages.dev/Rencash.apk) | Contrata por [WhatsApp](https://wa.me/573138467773), recibe tu código de activación y crea tu cuenta con correo y teléfono (sin configurar servidor). |

> [!NOTE]
> Consulta el [entorno de Factus Pay](#pagos-reales-y-pruebas) antes de cobrar. Las plantillas de WhatsApp de Rencash Pro siguen en revisión.

## Conseguir la aplicación

### Descargas oficiales 1.3.0

Las tres APK oficiales de la publicación **1.3.0** están firmadas con **el mismo firmante oficial** de Rencash (`d3b25830b0aa46bec90c042aec7151fd65706671f19f0a5c85a7e7a9d2f695a6`) y pueden verificarse con [SHA256SUMS.txt](https://rencash-android.pages.dev/SHA256SUMS.txt):

- **Rencash Libre** (Android 8+): [https://rencash-android.pages.dev/Rencash-Libre.apk](https://rencash-android.pages.dev/Rencash-Libre.apk)
- **Rencash Local** (Android 7+): [https://rencash-android.pages.dev/Rencash-Local.apk](https://rencash-android.pages.dev/Rencash-Local.apk)
- **Rencash Pro** (Android 7+): [https://rencash-android.pages.dev/Rencash.apk](https://rencash-android.pages.dev/Rencash.apk)
- **Sumas SHA-256 oficiales:** [https://rencash-android.pages.dev/SHA256SUMS.txt](https://rencash-android.pages.dev/SHA256SUMS.txt)

El orquestador publica y revisa las APK firmadas y `SHA256SUMS.txt` antes de publicar los enlaces en la web.

### Compilaciones locales de prueba (desde el código fuente)

**No confundas las compilaciones locales de prueba con las APK oficiales.** Si quieres compilar desde el código fuente de [github.com/Nick0oo/rencash](https://github.com/Nick0oo/rencash) para pruebas técnicas, sigue [los pasos de compilación](#compilar). Esas compilaciones usan firma de desarrollo y quedan en `dist/android/`. Abre después `dist/android/ediciones.md` en tu equipo para ver los archivos locales y sus sumas SHA-256 de prueba. La [guía de distribución](android-apk.md#publish-the-signed-apk-separately) explica cómo preparar una publicación oficial firmada.

| Compilación de prueba | Comando | Archivo de prueba en `dist/android/` | Código |
| --- | --- | --- | --- |
| Avisos y QR propio (Libre) | `pnpm android:apk libre` | `rencash-libre.apk` | [Interfaz](../components/libre/) y [lector de Android](../modules/rencash-libre/) |
| Cobros desde un teléfono (Local) | `pnpm android:apk local` | `rencash-local.apk` | [Factus y SQLite](../components/local/) |
| Cliente con servidor (Pro / pruebas) | `pnpm android:apk pro` | `rencash-pro.apk` | [Servidor](../services/pilot-api/) y [reportes](../services/daily-report/) |

Pasa el APK al teléfono y ábrelo. Si Android pide permiso para instalarlo, autoriza solo la fuente que elegiste. En las compilaciones de prueba comprueba que veas el nombre de la edición junto a Rencash antes de crear la cuenta.

En Local y Libre, el registro envía el correo y la autorización al registro de Ren tech. La contraseña de la cuenta se comprueba en el dispositivo. Si la conexión con el registro falla, puedes volver a entrar con los datos que acabas de crear. La aplicación reintentará el envío al iniciar o recuperar la sesión durante siete días. Crear otra cuenta con el mismo correo en otro teléfono no sincroniza tus movimientos.

## Pagos reales y pruebas

En producción, **Factus Pay permite cobrar dinero real**. Para recibir un pago, necesitas una cuenta habilitada por Factus Pay y una integración conectada a producción. El QR tiene la misma estructura en ambos entornos. Consulta las [preguntas frecuentes de Factus Pay](https://pay-developers.factus.com.co/preguntas-frecuentes/) y las [direcciones de la API para crear recaudos](https://pay-developers.factus.com.co/recaudos/crear/).

- **Libre** muestra el QR de tu cuenta y lee los avisos del banco en el mismo teléfono. Comprueba el abono en la aplicación bancaria antes de entregar el pedido.
- **Local 1.3.0** se conecta directamente a la API de pruebas. **Pro** usa el entorno definido por su servidor, que en esta entrega apunta a pruebas. Una confirmación del simulador sirve para ensayar el flujo. No la cuentes como ingreso.
- **Servidor propio**. Verifica a qué dirección se envían las solicitudes. Factus Pay usa `pay-api.factus.com.co` para producción y `pay-api-sandbox.factus.com.co` para pruebas. Cambiar únicamente las credenciales no cambia el destino de la integración.

## Probar Local

<img src="screenshots/local-historial.png" alt="Cobro de prueba de 12 500 pesos que sigue en revisión después de restaurar la copia sin conexión" width="290">

En esta prueba se restauró un cobro sin confirmación del banco. Por eso el historial lo muestra **En revisión**. Si vas a restaurar antes de conectar Factus, toca **Configurar más tarde** al iniciar la aplicación.

1. Conecta Factus Pay en Configuración. Usa una cuenta de prueba separada si también operas Pro. Cada nueva autenticación de un mismo usuario invalida su token anterior según [Factus Pay](https://pay-developers.factus.com.co/autenticacion/).
2. Crea un cobro de 10 000 COP y simula el pago en otro equipo. La consulta se repite con el QR abierto. También puedes tocar **Verificar pago**. Al volver al primer plano se consultan los cobros pendientes. Local consulta Factus Pay por internet sin recibir webhooks.
3. Cierra la aplicación, desconecta internet y vuelve a iniciar sesión. Verifica el historial y los totales sin conexión. Una venta pendiente permanece pendiente hasta que Factus confirme referencia e importe.
4. En **Configuración → Copia cifrada de ventas**, escribe una contraseña de al menos diez caracteres. Toca **Guardar en una carpeta** y elige una carpeta en el teléfono. También puedes usar **Compartir copia** para enviarla a otro lugar. El archivo `.rcl` admite hasta 32 MiB e incluye los datos de SQLite sin contraseñas, tokens ni sesiones.
5. Para restaurar, primero guarda una copia de las ventas actuales. En el otro equipo crea la cuenta con el mismo correo. Escribe la contraseña del archivo en Configuración, toca **Restaurar copia** y selecciona el archivo. Verifica la cantidad de cobros antes de aceptar. La restauración sustituye las ventas locales.
6. Vuelve a conectar la misma cuenta de Factus para consultar cobros restaurados. Sin la contraseña del archivo no hay recuperación de la copia.

## Probar Libre

Para escuchar abonos por notificaciones, instala Libre en **el mismo celular en el que usas Nequi o DaviPlata**. Inicia sesión en la cuenta que recibe los pagos y permite sus notificaciones. El segundo celular enlazado por Bluetooth puede servir de parlante. Local y Pro consultan Factus Pay y no requieren la app bancaria en el celular de cobro.

<img src="screenshots/libre-inicio.png" alt="Inicio de Rencash Libre con una tienda de prueba y la escucha de avisos desactivada" width="290">

- **Avisos y voz.** En Configuración concede el permiso en Android, marca las aplicaciones que deseas escuchar y prueba la voz. Se comprueba el certificado de las aplicaciones compatibles. La captura de notificaciones reconoce formatos específicos de Nequi y Daviplata. Si cambia el formato del aviso o la firma, puede no detectarse. Las salidas no se anuncian como ingresos.
- **QR.** Carga o escanea un QR Bre-B compatible o pega su contenido. Comprueba el comercio y la llave antes de mostrarlo. La app puede pedir autenticación local al mostrar, cambiar y borrar el código.
- **Cuentas.** El radar usa los avisos detectados para estimar movimientos. No conoce el saldo bancario. La cuenta exenta es un ajuste para la simulación del comercio. Comprueba los cobros y el gravamen con tu entidad. El valor de la UVT de 2026 procede de la [Resolución DIAN 000238 de 2025](https://normograma.dian.gov.co/dian/compilacion/docs/resolucion_dian_0238_2025.htm).
- **Historial.** Guarda el JSON en un lugar privado. Al importarlo, los registros quedan sin verificar para que nadie pueda presentar un archivo editado como evidencia bancaria.
- **Parlante.** Empareja los dos teléfonos en Android. Selecciona los roles en la aplicación, autoriza ambos extremos y comprueba que el historial inicial llega sin anuncios en ráfaga. La sincronización inicial comparte hasta 200 abonos verificados. La conexión requiere Bluetooth en ambos equipos.
- **Correo.** La vinculación requiere un servicio propio con dominio, recepción de correo y validación del remitente. Consulta [la guía del Worker](libre-mail.md). La escucha de fondo es opcional y está sujeta a los límites de Android.
- **Privacidad.** Revisa los permisos y la [política de datos](../PRIVACY.md). Los avisos son indicios. Confirma la operación en tu banco antes de entregar un pedido.

La referencia de funcionamiento es el [proyecto QR Libre](https://github.com/ASSSIE-SAS/qr-libre/tree/c539249d8ce17cfea46c8f3d966352fbe88cfc46). La aplicación tiene marca propia, una interfaz React Native y módulos Android de Rencash. Las adaptaciones conservan el [aviso MIT](../components/libre/attribution.ts) en Configuración. La aplicación no usa el servidor privado de ASSSIE SAS ni sus recursos de marca. El emparejamiento implementado está pensado para dos teléfonos Rencash. No presupone compatibilidad con su firmware de pantalla externa.

## Probar Pro

Al contratar, recibes una invitación vinculada a tu correo. Tienes siete días para activar la cuenta. Si ya usabas el servidor, inicia sesión con tus credenciales y escribe el código cuando se solicite. Tus cobros se conservan. La invitación es independiente del código de seis cifras para verificar WhatsApp.

**Rencash Pro** es un servicio **exclusivamente de pago y administrado por Rencash**:

1. **Activación comercial manual.** Solicita la contratación y activación con el equipo Rencash por [WhatsApp (`https://wa.me/573138467773`)](https://wa.me/573138467773).
2. **Instalación sin configurar servidor.** Instala la APK oficial [Rencash.apk](https://rencash-android.pages.dev/Rencash.apk) (Android 7+). La aplicación apunta directamente a `https://rencash.nico-salas2205.workers.dev`, por lo que no pide configurar ninguna dirección de servidor.
3. **Crear cuenta e iniciar sesión.** Crea la cuenta usando el **código de activación (invitación)** entregado por el equipo Rencash, junto con el correo electrónico, el celular colombiano del dueño y la contraseña; después inicia sesión.
4. **Factus Pay y resumen por WhatsApp.** Para este ejercicio usa las credenciales y el panel de pruebas de Factus Pay. Configura el webhook de Pro. En Configuración puedes activar el resumen diario de los cobros creados ayer en Colombia y confirmados al preparar el reporte. Revisa los requisitos en la [guía de WhatsApp](whatsapp.md).

> [!NOTE]
> **Servidor comunitario (distinto de Pro administrado):** si despliegas el software de servidor comunitario del repositorio en [Cloudflare](cloudflare.md) o [Render](deploy.md) para uso propio de tu negocio bajo la [Elastic License 2.0](../LICENSE), esa instancia es independiente del servicio oficial Pro administrado por Rencash. La interfaz web usa el origen de la instalación. Mantén las claves de Kapso fuera de la app y del código fuente.

## Compilar

Usa las herramientas de la [guía de Android](android-apk.md) con el SDK completo. Desde la raíz ejecuta `pnpm install --frozen-lockfile` y uno de estos comandos.

```sh
pnpm android:apk libre
pnpm android:apk local
pnpm android:apk pro
pnpm android:all
```

Las APK de prueba quedan en `dist/android/rencash-<edición>.apk`. Cada paquete tiene su propio identificador y almacenamiento. **Estas compilaciones son de prueba y usan firma de desarrollo**, distinta de la firma oficial de 1.3.0. No desinstales una aplicación con datos sin tener un respaldo. Los componentes nativos de Libre requieren Android 8 o superior y una compilación propia. Expo Go no incorpora el lector de notificaciones.

El script conserva el proyecto nativo generado de cada edición fuera de Git. Si aparece un directorio Android no gestionado, consérvalo fuera del proyecto antes de generar los paquetes. Después de cambios de plugins o iconos vuelve a generar los directorios nativos. Para desarrollo con Metro usa el mismo `RENCASH_EDITION` en el servidor Expo y la compilación.

## Comprobar los cambios

```sh
pnpm exec tsc --noEmit
pnpm lint
pnpm test:postgres
npm ci --prefix services/libre-mail
node --test services/libre-mail/worker.test.mjs
pnpm build
```

Las pruebas de base de datos crean tres clústeres temporales. Comprueba aparte las notificaciones y la voz con la pantalla apagada, los dos teléfonos, la lectura óptica del QR, la recepción del correo y la entrega de WhatsApp con cuentas autorizadas (una vez aprobadas las plantillas en revisión). Un envío aceptado por el proveedor puede llegar después de las 8:00 o fallar.
