<p align="center">
  <img src="docs/assets/rencash.svg" alt="Rencash · Gestor y validador de cobros Bre-B con Factus Pay" width="100%">
</p>

<p align="center">
  <a href="https://github.com/Nick0oo/rencash/releases/download/v1.2.0/Rencash.apk"><img src="docs/assets/android.svg" alt="Descargar Rencash para Android" height="48"></a>
</p>

<p align="center">
  <a href="https://github.com/Nick0oo/rencash/releases/tag/v1.2.0">Versión 1.2.0 y firma</a> ·
  <a href="#iphone-y-ipad">iPhone y iPad</a> ·
  <a href="#instalar-tu-servidor">Instalar tu servidor</a> ·
  <a href="#primer-cobro">Primer cobro</a> ·
  <a href="#desarrollo">Desarrollo</a> ·
  <a href="LICENSE">Licencia</a> ·
  <a href="PRIVACY.md">Privacidad</a>
</p>

**Gestiona y valida tus cobros Bre-B con Factus Pay.** Genera un QR por venta, recibe la confirmación del pago y encuentra cada cobro por nota o referencia. Al cerrar el día, comparte el total sin exponer los datos de tus clientes.

Usa Rencash en Android, iPhone o desde el navegador. El código está disponible para que puedas adaptarlo y alojarlo en tu propio servidor.

<p align="center">
  <img src="docs/screenshots/inicio.png" alt="Inicio con total de los últimos siete días y gráfico diario" width="31%">
  &nbsp;
  <img src="docs/screenshots/cobrar.png" alt="Cobrar con teclado de montos en pesos colombianos" width="31%">
  &nbsp;
  <img src="docs/screenshots/historial.png" alt="Historial con buscador y filtros por estado" width="31%">
</p>

## Instalar tu servidor

Si ya tienes una dirección de Rencash, [abre la app](#abrir-la-app). Para crear tu propia instalación, elige **Cloudflare** o **Render**. Cada servidor mantiene cuentas, claves y cobros independientes. Puedes añadir **Amplify** si quieres alojar la web por separado.

> [!TIP]
> Si es tu primera vez con Factus Pay, empieza en **Sandbox**. La descarga viene configurada para ese entorno. Usa el [simulador de pagos](https://pay-api-sandbox.factus.com.co/simulator) para conocer el recorrido sin mover dinero. Si administras tu propio servidor, habla con [Factus Pay](https://pay-developers.factus.com.co/) para habilitar producción y adapta la integración antes de recibir dinero real.

Al crear una cuenta en la app oficial autorizas el registro de tu correo en Ren tech, también en instalaciones propias. La base de registro se mantiene separada de los cobros. Consulta [qué se guarda y cómo retirar la autorización](PRIVACY.md).

| Plataforma | Qué se instala | Cómo empezar |
| --- | --- | --- |
| [Cloudflare Workers](docs/cloudflare.md) | Web, API, webhook y SQLite en un Durable Object | [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Nick0oo/rencash) |
| [Render](docs/deploy.md) | Web, API, webhook y PostgreSQL administrado en un plan de pago | [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Nick0oo/rencash) |
| [AWS Amplify Hosting](docs/amplify.md) | Web y proxy hacia una API de Rencash que ya tengas | [![Configurar AWS Amplify](docs/assets/amplify.svg)](https://console.aws.amazon.com/amplify/home) |

Para desplegar por terminal en Cloudflare, activa tu subdominio `workers.dev` y ejecuta estos comandos desde el proyecto con Node.js 24 actualizado y pnpm 10.

```sh
pnpm install --frozen-lockfile
pnpm exec wrangler login
pnpm cloudflare
```

El último comando imprime la URL y, en la primera instalación, la ubicación de la clave de cifrado. **Respalda esa clave** para conservar el acceso a las credenciales de Factus. Abre `/healthz` en tu dominio y comprueba que devuelve `{"status":"ok"}`.

**En AWS**, el botón abre la consola. [AWS retiró el despliegue en un clic](https://docs.aws.amazon.com/amplify/hosting/userguide/one-click.html). Conecta `main`, define `RENCASH_API_ORIGIN` con la dirección HTTPS de tu servidor y sigue la [guía de Amplify](docs/amplify.md) para activar el procesamiento del lado del servidor. Revisa los recursos y cargos de tu cuenta antes de publicar.

## Abrir la app

### Android

Instala la [APK firmada para Android 7 o superior](https://github.com/Nick0oo/rencash/releases/download/v1.2.0/Rencash.apk). Funciona sin Expo Go. **Verifica el servidor sugerido antes de iniciar sesión**. Para usar el tuyo, pega su dirección HTTPS sin `/ingresar`. Puedes cambiarla al cerrar sesión desde Configuración.

<details>
<summary>Comprobar la descarga y la firma</summary>

Compara el hash con [SHA256SUMS.txt](https://github.com/Nick0oo/rencash/releases/download/v1.2.0/SHA256SUMS.txt). Si tienes las herramientas de Android, comprueba también el certificado.

```powershell
Get-FileHash .\Rencash.apk -Algorithm SHA256
apksigner verify --print-certs Rencash.apk
```

Huella SHA-256 del certificado de Rencash

```text
d3b25830b0aa46bec90c042aec7151fd65706671f19f0a5c85a7e7a9d2f695a6
```

La [compilación local de desarrollo](docs/android-apk.md) usa otra firma. Android puede impedir que una versión sustituya a la otra.

</details>

### iPhone y iPad

Abre `/ingresar` en Safari. Toca **Compartir → Añadir a pantalla de inicio → Abrir como app web**. Usa un dominio estable y mantén la conexión a internet. Esta versión para iOS se distribuye como [app web](https://support.apple.com/es-es/guide/iphone/iphea86e5236/27/ios/27).

### Navegador

Abre la misma dirección en el computador. Si tienes el QR en pantalla, usa la cámara de tu teléfono desde el simulador del siguiente paso.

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

En **Configuración → Servidor**, copia la dirección antes de cerrar la sesión. Abre Rencash en el nuevo teléfono, usa la misma dirección y entra con la misma cuenta. Conservas el historial y la conexión con Factus.

**¿Dónde están mis datos?**

La app conserva la dirección y la sesión. La base de datos está en el servidor. Cloudflare usa SQLite en un Durable Object y Render usa PostgreSQL. Hacer una copia de seguridad del servidor es tarea de quien administra esa instalación.

**¿Por qué necesito un servidor?**

El proveedor envía el aviso a una dirección HTTPS pública. El servidor lo recibe aunque el teléfono esté apagado, protege las credenciales y consulta a Factus para confirmar el estado. El flujo actual requiere conexión.

**¿Puedo cambiar de servidor?**

Sí. Cambiar la dirección te conecta a otra instalación. Para trasladar cuentas y cobros entre servidores hace falta una migración independiente.

## Primer cobro

1. **Abre tu comercio.** Ingresa el nombre del negocio, correo y contraseña. Lee el aviso, confirma la autorización del correo y crea la cuenta. Puedes conectar Factus después.
2. **Conecta Factus Pay.** En Configuración, arriba a la derecha, guarda y comprueba tus credenciales de pruebas. Son independientes de tu cuenta de Rencash.
3. **Activa los avisos.** Genera la URL y la clave en **Configurar webhook**. La clave aparece una sola vez. Guarda ambos valores en el [panel de Factus Pay](https://pay-api-sandbox.factus.com.co/login). Cada compañía admite una URL. Revisa la anterior antes de reemplazarla.
4. **Genera el QR.** Toca **Cobrar**, escribe `34500`, añade la nota `Mesa 4` y revisa el total. Puedes cobrar entre $10.000 y $12.100.000 COP. El QR dura hasta 20 minutos.
5. **Simula el pago.** Abre el [simulador de Factus](https://pay-api-sandbox.factus.com.co/simulator) en otro dispositivo, escanea el QR y elige el resultado exitoso. Busca `Mesa 4` en **Historial** y comprueba que aparece como pagado.

### Si algo se queda pendiente

| Qué ves | Qué comprobar |
| --- | --- |
| Conexión activa y webhook sin verificar | Factus solo [avisa de pagos exitosos](https://pay-developers.factus.com.co/webhooks/). Rencash contrasta la referencia, el monto y el estado con el proveedor antes de verificarlo. Guardar la URL por sí solo no genera un aviso. |
| El banco muestra otra llave o la rechaza | Usa el [simulador](https://pay-developers.factus.com.co/sandbox/simulator/). Evita intentar una transferencia real. |
| Se cortó la conexión al crear el QR | Reintenta el mismo cobro para conservar la referencia. Revisa el historial antes de crear otro. |
| Cambiaste de servidor y el historial está vacío | Vuelve a la dirección original. Las instalaciones no comparten datos. |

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

`pnpm test:postgres` crea y apaga dos clústeres temporales con PostgreSQL 17. Para ejecutar las pruebas que no requieren PostgreSQL usa `pnpm test`. Los casos de pago usan respuestas simuladas.

| Si vas a cambiar… | Empieza aquí |
| --- | --- |
| Las pantallas y la sesión | [Rutas de Expo](app) · [Componentes de comercio](components/merchant-pilot) |
| Los cobros y avisos | [API de comercio](services/pilot-merchant-http/src) · [Factus Pay](services/factus-sandbox/src) · [Webhook](services/factus-webhook/src) |
| El almacenamiento | [Worker y SQLite](services/pilot-cloudflare/src/main.mjs) · [Servidor PostgreSQL](services/pilot-api/LAUNCH.md) · [Base de datos](db) |
| Los paquetes de distribución | [Android](docs/android-apk.md) · [Cloudflare](docs/cloudflare.md) · [Render](docs/deploy.md) · [Amplify](docs/amplify.md) |

## Seguridad y licencia

El registro admite cuentas nuevas sin verificar la propiedad del correo y todavía falta la recuperación de cuentas. Limita quién tiene acceso al servidor. Al reportar un problema, omite contraseñas, tokens, URL completas del webhook y datos de clientes.

Rencash se publica como **código disponible bajo la [Licencia de Uso Comunitario](LICENSE)**. Puedes estudiar, modificar, compartir gratuitamente y alojar el software para tu negocio. Puedes cobrar por tus propios productos. Vender Rencash, ofrecer su alojamiento de pago a terceros o cobrar comisiones por operar la plataforma requiere autorización escrita. Estas restricciones comerciales quedan fuera de la [definición de código abierto de la OSI](https://opensource.org/osd).

Consulta los [ejemplos de uso comercial y cómo solicitar autorización](docs/licencia-comercial.md). Para datos personales o permisos comerciales, escribe a [Ren tech](mailto:Rentechnocol2025@gmail.com). Nunca publiques información privada en un issue.
