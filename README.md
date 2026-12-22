<p align="center">
  <img src="docs/assets/rencash.svg" alt="Rencash · Gestor y validador de cobros Bre-B con Factus Pay" width="100%">
</p>

<p align="center">
  <a href="#android"><img src="docs/assets/android.svg" alt="Descargar Rencash 1.3.0 para Android" height="48"></a>
</p>

<p align="center">
  <a href="docs/ediciones.md#probar-libre">Libre</a> ·
  <a href="docs/ediciones.md#probar-local">Local</a> ·
  <a href="docs/ediciones.md#probar-pro">Pro</a> ·
  <a href="#android">Android 1.3.0 y firma</a> ·
  <a href="#iphone-y-ipad">iPhone y iPad</a> ·
  <a href="#servidor-comunitario">Servidor comunitario</a> ·
  <a href="#primer-cobro">Primer cobro</a> ·
  <a href="#desarrollo">Desarrollo</a> ·
  <a href="LICENSE">Licencia</a> ·
  <a href="PRIVACY.md">Privacidad</a>
</p>

## Elige tu edición

[Visitar Rencash](https://rencash.ren-tech.co/) · [Comparar ediciones](https://rencash.ren-tech.co/comparar/) · [Guías](https://rencash.ren-tech.co/docs/) · [Blog](https://rencash.ren-tech.co/blog/)

**Rencash Libre** y **Rencash Local** son **gratuitas para uso propio** del comercio y tienen su **código disponible** para leer, estudiar y auditar en [GitHub (`Nick0oo/rencash`)](https://github.com/Nick0oo/rencash) bajo la [Elastic License 2.0](LICENSE). Puedes usar, modificar y redistribuir el software respetando sus condiciones.

**Rencash Pro** es **exclusivamente de pago y administrado por Rencash**. Apunta directamente al servicio oficial (`https://rencash.nico-salas2205.workers.dev`), **sin configurar servidor**, y requiere **activación comercial manual por Rencash** mediante contratación por [WhatsApp](https://wa.me/573138467773). Para crear cuenta en Pro se usa el código de activación (invitación) entregado por el equipo Rencash, junto con correo y teléfono. Los proveedores externos (como Factus Pay) pueden cobrar por sus propios servicios.

| Edición | Modelo y acceso | Cómo funciona | Dónde se guarda el historial | Descarga oficial 1.3.0 |
| --- | --- | --- | --- | --- |
| [**Libre**](docs/ediciones.md#probar-libre) | Gratis para uso propio · Código disponible | Android lee avisos de aplicaciones autorizadas y anuncia los abonos. Muestra tu propio QR Bre-B. Un aviso no certifica el pago. | En el teléfono, con exportación JSON. | [Rencash-Libre.apk](https://rencash-android.pages.dev/Rencash-Libre.apk) (Android 8+) |
| [**Local**](docs/ediciones.md#probar-local) | Gratis para uso propio · Código disponible | El teléfono crea y consulta cobros directamente en Factus Pay. No necesitas servidor de Rencash. | En SQLite en el teléfono, con copias cifradas que puedes exportar y restaurar. | [Rencash-Local.apk](https://rencash-android.pages.dev/Rencash-Local.apk) (Android 7+) |
| [**Pro**](docs/ediciones.md#probar-pro) | Exclusivamente de pago · Administrado por Rencash · [Contratar](https://wa.me/573138467773) | Varios dispositivos conectados directo a `https://rencash.nico-salas2205.workers.dev`, webhook de Factus y [cierre diario opcional por WhatsApp](docs/whatsapp.md). Cuenta por invitación, sin configurar servidor. | En el servicio administrado de Rencash. | [Rencash.apk](https://rencash-android.pages.dev/Rencash.apk) (Android 7+) |

> [!NOTE]
> **¿Cómo distinguir un pago real de una prueba?** Factus Pay procesa pagos reales en producción. La APK de Local 1.3.0 y el servicio Pro verificado para esta entrega apuntan al [entorno de pruebas](docs/ediciones.md#pagos-reales-y-pruebas). Antes de entregar el pedido, comprueba el importe y la referencia en la cuenta que recibe el dinero.
>
> Las [plantillas de WhatsApp de Pro](docs/whatsapp.md) están en revisión. Las tres APK se verifican con la misma firma y sus [sumas SHA-256](https://rencash-android.pages.dev/SHA256SUMS.txt).

Todas las ediciones piden una cuenta y autorización para registrar el correo con Ren tech. Consulta [las diferencias, descargas y guías de cada edición](docs/ediciones.md#conseguir-la-aplicación).

**Gestiona y valida tus cobros Bre-B con Factus Pay en Pro y Local.** Genera un QR por venta, recibe la confirmación del pago y encuentra cada cobro por nota o referencia. Al cerrar el día, comparte el total sin exponer los datos de tus clientes.

Usa Rencash en Android, iPhone o desde el navegador. El código fuente comunitario está publicado en [github.com/Nick0oo/rencash](https://github.com/Nick0oo/rencash) para que puedas leerlo, estudiarlo y adaptarlo para tu propio uso bajo la [Elastic License 2.0](LICENSE).

<p align="center">
  <img src="docs/screenshots/inicio.png" alt="Inicio con total de los últimos siete días y gráfico diario" width="31%">
  &nbsp;
  <img src="docs/screenshots/cobrar.png" alt="Cobrar con teclado de montos en pesos colombianos" width="31%">
  &nbsp;
  <img src="docs/screenshots/historial.png" alt="Historial con buscador y filtros por estado" width="31%">
</p>

## Abrir la app

### Android

Publicamos la versión **1.3.0** con tres APK oficiales independientes, todas firmadas con **el mismo firmante oficial** de Rencash (funcionan sin Expo Go):

- **Rencash Libre** (gratis para uso propio · Android 8 o superior): [Rencash-Libre.apk](https://rencash-android.pages.dev/Rencash-Libre.apk)
- **Rencash Local** (gratis para uso propio · Android 7 o superior): [Rencash-Local.apk](https://rencash-android.pages.dev/Rencash-Local.apk)
- **Rencash Pro** (exclusivamente de pago y administrado por Rencash · Android 7 o superior): [Rencash.apk](https://rencash-android.pages.dev/Rencash.apk)

En **Pro oficial**, la aplicación apunta directamente a `https://rencash.nico-salas2205.workers.dev` **sin configurar servidor**. Para crear tu cuenta necesitas la activación comercial manual de Rencash ([contratación por WhatsApp](https://wa.me/573138467773)), con la cual recibes un código de activación (invitación) para registrarte con tu correo y teléfono e iniciar sesión.

**No confundas compilaciones de prueba con las APK oficiales.** Los archivos generados localmente desde el código (`dist/android/rencash-*.apk` o `rencash-preview.apk`) usan firma de desarrollo y son solo para pruebas técnicas.

<details>
<summary>Comprobar la descarga y la firma oficial</summary>

Compara el hash de cualquiera de las tres APK oficiales con [SHA256SUMS.txt](https://rencash-android.pages.dev/SHA256SUMS.txt). Si tienes las herramientas de Android, comprueba también el certificado. Las tres ediciones oficiales comparten el mismo firmante.

```powershell
Get-FileHash .\Rencash.apk -Algorithm SHA256
Get-FileHash .\Rencash-Local.apk -Algorithm SHA256
Get-FileHash .\Rencash-Libre.apk -Algorithm SHA256
apksigner verify --print-certs Rencash.apk
```

Huella SHA-256 del certificado oficial de Rencash

```text
d3b25830b0aa46bec90c042aec7151fd65706671f19f0a5c85a7e7a9d2f695a6
```

La [compilación local de prueba](docs/android-apk.md) usa otra firma. Android puede impedir que una compilación de prueba sustituya a una APK oficial o viceversa.

</details>

### iPhone y iPad

En **Pro oficial**, abre `https://rencash.nico-salas2205.workers.dev/ingresar` en Safari (o `/ingresar` en tu instancia comunitaria si operas una propia). Toca **Compartir → Añadir a pantalla de inicio → Abrir como app web**. Usa un dominio estable y mantén la conexión a internet. Esta versión para iOS se distribuye como [app web](https://support.apple.com/es-es/guide/iphone/iphea86e5236/27/ios/27).

### Navegador

Abre la misma dirección en el computador. Si tienes el QR en pantalla, usa la cámara de tu teléfono desde el simulador del siguiente paso.

## Servidor comunitario

> [!IMPORTANT]
> **Distinción entre servicio Pro administrado y software de servidor comunitario:**
> - **Rencash Pro oficial** (`https://rencash.nico-salas2205.workers.dev`) es un servicio **exclusivamente de pago y administrado por Rencash**, con activación comercial manual vía [WhatsApp](https://wa.me/573138467773). No requiere que instales ni configures ningún servidor.
> - Las opciones de esta sección corresponden al **software comunitario** del repositorio [github.com/Nick0oo/rencash](https://github.com/Nick0oo/rencash), disponible para que un comercio lo estudie y lo autoaloje en su propia infraestructura para **uso propio** bajo la [Elastic License 2.0](LICENSE). ELv2 restringe ofrecer las funciones sustanciales del software a terceros como servicio alojado o administrado.

Para crear una instalación comunitaria propia, elige **Cloudflare** o **Render**. Cada servidor mantiene cuentas, claves y cobros independientes. Puedes añadir **Amplify** si quieres alojar la web por separado.

> [!TIP]
> Para practicar, usa el [simulador de Factus Pay](https://pay-api-sandbox.factus.com.co/simulator) con credenciales de prueba. Si administras tu propio servidor, revisa [cómo distinguir los dos entornos](docs/ediciones.md#pagos-reales-y-pruebas) antes de conectar una cuenta de producción.

Al crear una cuenta en la app oficial autorizas el registro de tu correo en Ren tech, también en instalaciones comunitarias propias. La base de registro se mantiene separada de los cobros. Consulta [qué se guarda y cómo retirar la autorización](PRIVACY.md).

| Plataforma (servidor comunitario) | Qué se instala | Cómo empezar |
| --- | --- | --- |
| [Cloudflare Workers](docs/cloudflare.md) | Web, API, webhook y SQLite en un Durable Object | [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Nick0oo/rencash) |
| [Render](docs/deploy.md) | Web, API, webhook y PostgreSQL administrado en un plan de pago | [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Nick0oo/rencash) |
| [AWS Amplify Hosting](docs/amplify.md) | Web y proxy hacia una API comunitaria de Rencash que ya tengas | [![Configurar AWS Amplify](docs/assets/amplify.svg)](https://console.aws.amazon.com/amplify/home) |

Para desplegar tu servidor comunitario por terminal en Cloudflare, activa tu subdominio `workers.dev` y ejecuta estos comandos desde el proyecto con Node.js 24 actualizado y pnpm 10.

```sh
pnpm install --frozen-lockfile
pnpm exec wrangler login
pnpm cloudflare
```

El último comando imprime la URL y, en la primera instalación, la ubicación de la clave de cifrado. **Respalda esa clave** para conservar el acceso a las credenciales de Factus. Abre `/healthz` en tu dominio y comprueba que devuelve `{"status":"ok"}`.

**En AWS**, el botón abre la consola. [AWS retiró el despliegue en un clic](https://docs.aws.amazon.com/amplify/hosting/userguide/one-click.html). Conecta `main`, define `RENCASH_API_ORIGIN` con la dirección HTTPS de tu servidor comunitario y sigue la [guía de Amplify](docs/amplify.md) para activar el procesamiento del lado del servidor. Revisa los recursos y cargos de tu cuenta antes de publicar.

## Personalizar Inicio

<p align="center">
  <img src="docs/screenshots/configuracion.png" alt="Configuración con el tema claro seleccionado" width="35%">
  &nbsp;
  <img src="docs/screenshots/configuracion-oscura.png" alt="Configuración con el tema oscuro seleccionado" width="35%">
</p>

En **Configuración → Apariencia**, elige **Claro**, **Oscuro** o **Sistema**. Con Sistema, Rencash cambia de tema junto con tu dispositivo.

Si atiendes a clientes con la pantalla a la vista, activa **Ocultar montos al volver**. Cada vez que regreses a Inicio, tus importes y el gráfico quedarán ocultos hasta que toques el ojo. El historial y la pantalla de cobro siguen mostrando las cifras que necesitas para atender la venta.

Inicio recuerda si estabas mirando hoy, los últimos 7 días o los últimos 30. Estas preferencias se guardan en el dispositivo o navegador y permanecen al cerrar sesión.

## Cambiar de teléfono

- **En Rencash Pro oficial:** instala [Rencash.apk](https://rencash-android.pages.dev/Rencash.apk) en el nuevo teléfono e inicia sesión con tu cuenta. La app ya apunta a `https://rencash.nico-salas2205.workers.dev` sin configurar servidor. Conservas el historial y la conexión con Factus.
- **En Rencash Local:** exporta primero una copia cifrada `.rcl` desde **Configuración → Copia cifrada de ventas** y restáurala en el nuevo teléfono.
- **En Rencash Libre:** exporta tu historial JSON antes de cambiar de equipo.
- **En un servidor comunitario propio:** copia la dirección HTTPS de tu instalación antes de cerrar sesión y úsala en el nuevo teléfono.

**¿Dónde están mis datos?**

En **Libre** y **Local**, los datos viven en tu teléfono. En **Pro oficial**, la base de datos reside en el servicio administrado de Rencash. En una **instalación comunitaria propia**, Cloudflare usa SQLite en un Durable Object y Render usa PostgreSQL, y las copias de seguridad son tarea de quien administra esa instalación.

**¿Por qué Pro usa un servidor?**

El proveedor de pagos envía el aviso (webhook) a una dirección HTTPS pública. El servidor lo recibe aunque el teléfono esté apagado, protege las credenciales, sincroniza varios dispositivos y consulta a Factus para confirmar el estado. El flujo de Pro requiere conexión.

## Primer cobro

1. **Abre tu comercio.**
   - En **Pro oficial**: tras la activación comercial manual con Rencash ([WhatsApp](https://wa.me/573138467773)), abre la app (sin configurar servidor), ingresa el código de activación (invitación), el nombre del negocio, correo, teléfono y contraseña, confirma la autorización del correo y crea la cuenta.
   - En **Local** (o en un servidor comunitario propio): ingresa el nombre del negocio, correo y contraseña, lee el aviso, confirma la autorización del correo y crea la cuenta. Puedes conectar Factus después.
2. **Conecta Factus Pay para la prueba.** En Configuración, guarda y comprueba las credenciales del entorno de pruebas. Son independientes de tu cuenta de Rencash.
3. **Activa los avisos (Pro / servidor comunitario).** Genera la URL y la clave en **Configurar webhook**. La clave aparece una sola vez. Guarda ambos valores en el [panel de pruebas de Factus Pay](https://pay-api-sandbox.factus.com.co/login). Cada compañía admite una URL. Revisa la anterior antes de reemplazarla. En **Local**, toca **Verificar pago** para consultar la operación directamente. El teléfono no recibe webhooks.
4. **Genera el QR.** Toca **Cobrar**, escribe `34500`, añade la nota `Mesa 4` y revisa el total. Puedes cobrar entre $10.000 y $12.100.000 COP. El QR dura hasta 20 minutos.
5. **Simula el pago.** Abre el [simulador de Factus](https://pay-api-sandbox.factus.com.co/simulator) en otro dispositivo, escanea el QR y elige el resultado exitoso. Busca `Mesa 4` en **Historial** y comprueba que aparece como pagado.

### Si algo se queda pendiente

| Qué ves | Qué comprobar |
| --- | --- |
| Conexión activa y webhook sin verificar | Factus solo [avisa de pagos exitosos](https://pay-developers.factus.com.co/webhooks/). Rencash contrasta la referencia, el monto y el estado con el proveedor antes de verificarlo. Guardar la URL por sí solo no genera un aviso. |
| El banco muestra otra llave o la rechaza | Detén la operación y comprueba el destinatario. Para este ejercicio usa el [simulador de Factus Pay](https://pay-developers.factus.com.co/sandbox/simulator/). |
| Se cortó la conexión al crear el QR | Reintenta el mismo cobro para conservar la referencia. Revisa el historial antes de crear otro. |
| Cambiaste de servidor comunitario y el historial está vacío | Vuelve a la dirección original. Las instalaciones independientes no comparten datos. |

## Cerrar el día

En **Inicio**, elige hoy, 7 días o 30 días. Toca una barra para consultar ese día o un estado para abrir el historial filtrado. El icono del ojo oculta los importes y el gráfico.

- **Total confirmado.** Cada pago se atribuye a la fecha de creación del cobro en Colombia. Un QR creado ayer y pagado hoy suma en el total de ayer.
- **Compartir resumen.** Envía cantidades y totales sin nombres, notas ni referencias. En la web puedes copiar el resumen al portapapeles.
- **Repetir cobro.** Abre un cobro pagado o vencido para recuperar el monto y la nota. Revisa ambos antes de generar el nuevo QR.

## Desarrollo

### Entorno local en Windows

Con Node.js 24, pnpm 10 y PostgreSQL 17 en el `PATH`, ejecuta **`pnpm pilot`**. El comando instala las dependencias, levanta PostgreSQL, la API y Expo, y muestra enlaces y códigos QR para el teléfono. Usa `pnpm pilot:stop` para apagarlo.

El túnel temporal permite registrarse a quien conozca la URL. Si cambia al reiniciar, actualiza el webhook en Factus. Los datos y las claves permanecen en `%LOCALAPPDATA%\RencashPilot`. Mantén una copia privada antes de actualizar.

### Pruebas

```sh
pnpm install --frozen-lockfile
npm ci --prefix services/pilot-api
pnpm test:postgres
pnpm exec tsc --noEmit
pnpm lint
```

`pnpm test:postgres` crea y apaga tres clústeres temporales con PostgreSQL 17. Para ejecutar las pruebas que no requieren PostgreSQL usa `pnpm test`. Los casos de pago usan respuestas simuladas.

| Si vas a cambiar… | Empieza aquí |
| --- | --- |
| Las pantallas y la sesión | [Rutas de Expo](app) · [Componentes de comercio](components/merchant-pilot) |
| Los cobros y avisos | [API de comercio](services/pilot-merchant-http/src) · [Factus Pay](services/factus-sandbox/src) · [Webhook](services/factus-webhook/src) |
| El almacenamiento | [Worker y SQLite](services/pilot-cloudflare/src/main.mjs) · [Servidor PostgreSQL](services/pilot-api/LAUNCH.md) · [Base de datos](db) |
| Los paquetes de distribución | [Android](docs/android-apk.md) · [Cloudflare](docs/cloudflare.md) · [Render](docs/deploy.md) · [Amplify](docs/amplify.md) |

## Seguridad y licencia

En instalaciones comunitarias sin invitación, el registro admite cuentas nuevas sin verificar la propiedad del correo y todavía falta la recuperación de cuentas; limita quién tiene acceso al servidor. En **Pro oficial**, el alta requiere activación comercial manual y código de invitación emitido por Rencash. Al reportar un problema, omite contraseñas, tokens, códigos de activación, URL completas del webhook y datos de clientes.

El código de Rencash está disponible bajo [Elastic License 2.0](LICENSE). Puedes usarlo, modificarlo y redistribuirlo bajo sus condiciones. Respeta el mecanismo de activación, las funcionalidades protegidas y los avisos de autoría y licencia. La licencia restringe ofrecer a terceros un conjunto sustancial de sus funciones como servicio alojado o administrado. Los componentes de terceros conservan sus [avisos](NOTICE).

**Rencash Pro** es la oferta comercial **exclusivamente de pago y administrada por Rencash** ([contratación por WhatsApp](https://wa.me/573138467773)), separada del software comunitario gratuito para uso propio.

Consulta los [ejemplos de uso y distribución](docs/licencia-comercial.md). Para datos personales o permisos comerciales, escribe a [Ren tech](mailto:Rentechnocol2025@gmail.com). Nunca publiques información privada en un issue.
