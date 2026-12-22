# Publicar la web de Rencash en AWS Amplify Hosting

Amplify sirve la web de Expo y reenvía `/v1/*` y `/healthz` al servidor de Rencash que ya tengas en Cloudflare o Render. Necesitas ese servidor funcionando antes de empezar. La base de datos, las claves de cifrado y los webhooks de Factus permanecen en el servidor. Este despliegue no incluye el APK.

## Conectar el repositorio

1. Comprueba que `https://api.example.com/healthz` devuelve `{"status":"ok"}`, sustituyendo el dominio por el de tu servidor.
2. Abre la [consola de Amplify](https://console.aws.amazon.com/amplify/home), crea una aplicación de Hosting y conecta el repositorio y la rama de confianza. AWS [retiró el despliegue con un clic](https://docs.aws.amazon.com/amplify/hosting/userguide/one-click.html).
3. Usa la raíz del repositorio y conserva [amplify.yml](../amplify.yml). El comando de compilación es `node scripts/amplify/build.mjs` y el directorio de salida es `.amplify-hosting`.
4. En la configuración avanzada, agrega la variable de compilación `RENCASH_API_ORIGIN` con el origen HTTPS exacto del servidor, por ejemplo `https://api.example.com`. Omite la barra final, rutas y credenciales. Usa un dominio bajo tu control, distinto al de la web de Amplify. El proxy enviará allí contraseñas y sesiones. No agregues secretos de Factus, de autenticación ni de base de datos a Amplify.
5. En **Advanced settings → Server-Side Rendering (SSR) deployment**, activa **Enable SSR app logs** y selecciona o crea el rol de servicio de IAM para CloudWatch, según la [guía de AWS para adaptadores SSR](https://docs.aws.amazon.com/amplify/hosting/userguide/server-side-rendering-amplify.html). Guarda y despliega. Evita reglas globales que redirijan las solicitudes a `/index.html`, ya que interceptarían la API.

## Comprobar el resultado

En el dominio de Amplify, abre `/healthz` y confirma que devuelve el mismo JSON. Sin sesión, `/v1/merchant/session` debe devolver HTTP 401 en JSON. Abre `/ingresar`, recarga y comprueba el inicio y cierre de sesión con una cuenta de prueba. Si cambia el origen del servidor, actualiza la variable y vuelve a compilar.

El [manifiesto de despliegue](https://docs.aws.amazon.com/amplify/hosting/userguide/ssr-deployment-specification.html) separa los recursos estáticos del proceso Node.js que sirve las rutas de la aplicación y reenvía las solicitudes. El navegador usa su propio dominio. El proxy descarta cookies, rechaza redirecciones y desactiva la caché de respuestas privadas.

## Prueba local en PowerShell

Con Node.js 24 actualizado y pnpm 10.8.1, desde la raíz del repositorio, sustituye el dominio de ejemplo antes de iniciar sesión.

```powershell
pnpm install --frozen-lockfile
node --test tests/amplify.test.mjs
$env:RENCASH_API_ORIGIN = 'https://api.example.com'
node scripts/amplify/build.mjs
```

La compilación reemplaza `.amplify-hosting` y no publica nada en AWS. Las pruebas usan un servidor local con respuestas simuladas.
