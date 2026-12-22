# Rencash en Cloudflare

Esta guía corresponde a [Rencash Pro](ediciones.md#probar-pro). Para [Local](ediciones.md#probar-local) y [Libre](ediciones.md#probar-libre) puedes empezar directamente desde el teléfono.

Cada instalación tiene su propia dirección HTTPS y su propia base. El Worker sirve la web, la API y el webhook de Factus Pay. Un Durable Object con SQLite guarda las cuentas, las sesiones, las credenciales cifradas, los cobros y las notificaciones. El equipo que ejecuta el despliegue se puede apagar al terminar.

## Desde GitHub

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Nick0oo/rencash)

El [botón oficial](https://developers.cloudflare.com/workers/platform/deploy-buttons/) necesita un repositorio público. Si este repositorio sigue privado, usa la instalación por terminal de la siguiente sección. Ambos caminos crean una instalación independiente. Elige uno para evitar publicar dos Workers por accidente.

1. Activa tu subdominio `workers.dev`. Autoriza la conexión con GitHub y elige un nombre libre para el Worker. Deja la raíz del repositorio como directorio de trabajo.
2. En `RENCASH_ORIGIN`, escribe la dirección final exacta, por ejemplo `https://rencash.tu-subdominio.workers.dev`. Sustituye el nombre y el subdominio por los tuyos. Omite la barra final. El Worker rechaza las peticiones a otros orígenes.
3. Genera una clave local con `openssl rand -hex 32` o con el comando de Node.js de abajo. Guárdala en un gestor de contraseñas y pégala como secreto `VAULT_KEY_HEX`. El archivo [.dev.vars.example](../.dev.vars.example) solo declara el nombre. Nunca guardes el valor en Git.
4. Comprueba que la compilación ejecute `pnpm build` y el despliegue `npx wrangler deploy`. El [archivo de Wrangler](../wrangler.jsonc) configura los recursos estáticos y la migración inicial de SQLite. Revisa el consumo previsto antes de confirmar.
5. Al terminar, comprueba `/healthz` e ingresa por `/ingresar`. Si recibes un 400, compara la URL publicada y `RENCASH_ORIGIN`. Si recibes un 503, comprueba que el secreto tenga exactamente 64 caracteres hexadecimales y que el Durable Object esté vinculado. Conserva el mismo origen y la clave original en las actualizaciones.

```sh
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

## Desde la terminal

1. Activa un subdominio workers.dev en tu cuenta de Cloudflare. Revisa los [límites de Workers](https://developers.cloudflare.com/workers/platform/limits/) y el [consumo de Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/).
2. Desde la raíz del proyecto con Node.js 24 y pnpm 10, ejecuta `pnpm install --frozen-lockfile` y `pnpm exec wrangler login`. Si tienes varias cuentas, define `CLOUDFLARE_ACCOUNT_ID` con la cuenta de destino.
3. Ejecuta `pnpm cloudflare`. El comando consulta tu subdominio, exporta la web y configura el almacenamiento. Si el nombre ya está ocupado por otro proyecto, elige otro valor de `name` en `wrangler.jsonc` antes del primer despliegue.
4. Respalda de forma privada el archivo de clave que imprime el comando. Al crear una instalación se genera una clave aleatoria de 32 bytes y se guarda como secreto de Workers con el nombre `VAULT_KEY_HEX`. Conserva la clave original en todas las actualizaciones para poder leer las credenciales guardadas.
5. Abre el enlace de ingreso o confirma el servidor en la app instalada. La web usa su propio dominio. Cada persona se registra en Rencash y configura su cuenta de Factus Pay desde la app.

La instalación en Cloudflare es independiente del piloto local y de Render. No se copian cuentas, credenciales ni cobros entre instalaciones.

## Conexión y avisos de pago

En **Configuración → Factus Pay**, guarda y comprueba el correo y la contraseña de Factus. En **Configurar webhook**, genera la URL y la clave. Copia ambos valores antes de salir y guárdalos en **Webhook** del [panel de pruebas de Factus Pay](https://pay-api-sandbox.factus.com.co/login). Cada compañía tiene una sola URL. Cambiar la clave invalida la anterior. [Documentación del proveedor](https://pay-developers.factus.com.co/webhooks/)

La app recibe los avisos en una ruta única por comercio. Guarda el aviso antes de responder y verifica referencia, monto y estado con Factus antes de marcar el pago. El Webhook aparece verificado después de una confirmación válida. El proveedor de esta versión es el entorno de pruebas. No registres una cuenta de producción.

## Resumen de WhatsApp

El Worker incluye una tarea diaria a las 13:00 UTC, las 8 de la mañana en Colombia. Si quieres habilitarla, configura los [secretos y plantillas de Kapso](whatsapp.md) en el Worker y comprueba el horario en los disparadores programados de Cloudflare. Conserva la clave de Kapso fuera del repositorio y del cliente móvil. Cada administrador decide si activa el envío y verifica su celular desde Configuración.

## Actualizar

- `pnpm cloudflare --dry-run` comprueba la cuenta y construye los archivos sin publicar versiones.
- `pnpm cloudflare` publica la versión web y el Worker. Conserva el nombre, la clase `RencashStore`, el identificador del objeto y su clave. Cambiarlos puede dejar tus datos inaccesibles.
- `pnpm cloudflare --apk dist/android/Rencash.apk` también ofrece un enlace de descarga de la APK firmada que indiques. Inclúyela de nuevo en los siguientes despliegues para mantener el enlace. El enlace incluye el SHA-256 del archivo. Cualquiera que lo tenga puede descargarlo. Comprueba la firma y el hash antes de distribuir una compilación.
- `GET /healthz` debe responder con estado 200 y `{"status":"ok"}`. Prueba el registro, el inicio de sesión y el historial desde el enlace de ingreso.

## Alcance

La versión de Cloudflare usa un único objeto por instalación. Es adecuada para probar un comercio o una comunidad pequeña. Antes de abrir una instancia de uso masivo conviene añadir verificación y recuperación de correo, revisar la capacidad y probar la restauración de datos. Evita registrar consultas HTTP completas, ya que las notificaciones de Factus llevan la clave en la URL.
