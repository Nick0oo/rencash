# Rencash Libre · avisos por correo

Servicio opcional e independiente del servidor del piloto para la edición Libre de Rencash. Requiere Android, una sesión de comercio y un servidor HTTPS propio de confianza sobre Cloudflare Workers + Email Routing + D1. No pide acceso al buzón ni credenciales bancarias. La app confía en la respuesta del servidor elegido. Un aviso acredita la procedencia verificada del correo, sin sustituir la confirmación final del abono en tu banco.

## Qué puede recibir el Worker

El Worker soporta **dos rutas de ingreso** (pueden usarse por separado o en paralelo):

1. **Reenvío directo de avisos bancarios con DKIM alineado (`DIRECT_BANKS`)**: pensado para reenviar automáticamente correos originales de **Bancolombia** y **Nequi** hacia la dirección privada del dispositivo sin necesidad de intermediario.
2. **Alertas firmadas por un intermediario propio (`ISSUER_SPKI`)**: conserva la compatibilidad con el protocolo mínimo firmado (`X-Rencash-Payment` + `X-Rencash-Signature`).

Si un mensaje trae `X-Rencash-Payment` o `X-Rencash-Signature`, el Worker valida únicamente la ruta firmada y **falla en cerrado** si la firma es inválida (nunca cae a reenvío directo). En ningún caso se confía en cabeceras `From` sin autenticar ni en `Authentication-Results` recibidos de terceros, y nunca se almacenan correos crudos, cuerpos, cabeceras ni datos personales.

---

## Ruta 1: Reenvío directo de Bancolombia y Nequi (DKIM alineado)

Activada cuando `DIRECT_BANKS` incluye `bancolombia` y/o `nequi` (por defecto `"bancolombia,nequi"` en `wrangler.jsonc`).

### Comprobaciones obligatorias

El Worker lee `message.raw` en memoria (límite máximo de 512 KiB) y ejecuta verificación criptográfica RFC 6376 con `mailauth` (`dkimVerify`) resolviendo las claves públicas DNS TXT por DNS-over-HTTPS (`https://cloudflare-dns.com/dns-query`), más análisis MIME en memoria con `postal-mime`:

- **Remitente y alineación DKIM**: debe existir exactamente una cabecera `From`, una `Subject` y una `Date` (se rechazan cabeceras duplicadas). El dominio de `From` y el dominio firmante `d=` de una firma `DKIM-Signature` válida deben estar alineados (`from === d` o subdominio de `d`) y pertenecer a la lista explícita del banco:
  - **Bancolombia**: `notificacionesbancolombia.com`, `an.notificacionesbancolombia.com`, `bancolombia.com.co`
  - **Nequi**: `nequi.com`, `nequi.com.co`
- **Integridad criptográfica**: se rechaza `rsa-sha1`, claves RSA menores a 1024 bits y cualquier firma que use la etiqueta `l=` (límite parcial de cuerpo). La lista `h=` de la firma válida debe cubrir obligatoriamente `from`, `subject` y `date`.
- **Frescura temporal**: la fecha `Date` firmada por DKIM debe estar dentro de la ventana de hasta 15 minutos atrás y 1 minuto adelante respecto al reloj del Worker, y ser posterior o igual a la vinculación del dispositivo (`linked <= at`).
- **Solo abonos entrantes en COP**: se extraen pesos enteros (`1` a `999999999999`) aceptando formatos colombianos (`$50.000`, `$50,000`, `$1.250.000,00`, `$80,000.00`, `COP 50000`). Se rechazan explícitamente compras, retiros, envíos salientes, débitos, códigos OTP/clave dinámica, centavos distintos de `.00`/`,00` y correos con múltiples montos ambiguos.
- **Sin almacenamiento de correos**: solo se guarda en D1 `(mailbox, id, amount, at, app)`, donde `id` es el SHA-256 de `mailbox` combinado con la referencia bancaria, `Message-ID` firmado o huella del aviso.

### Cómo configurar el reenvío en tu correo

Configura una **regla de reenvío automático** (por ejemplo, un filtro en Gmail, Outlook o Fastmail) que reenvíe el mensaje original sin modificarlo hacia la dirección privada `<32-hex>@<MAIL_DOMAIN>` mostrada en la app:

- **No uses reenvío manual (`Fwd:`)**: el cliente reescribe cuerpo y cabeceras y rompe la firma DKIM del banco.
- **No reenvíes todo tu buzón**: filtra únicamente avisos de Bancolombia y/o Nequi.
- **No compartas la dirección privada**: la firma DKIM del banco autentica el origen e integridad del correo bancario, pero no firma la dirección de reenvío destino; el secreto de la dirección de 128 bits aísla el buzón de cada dispositivo.

Ejemplo de filtro sugerido en Gmail:

- **De**: `alertasynotificaciones@notificacionesbancolombia.com OR notificaciones@nequi.com.co OR notificaciones@nequi.com`
- **Acción**: Reenviar automáticamente a `<tu-buzon-privado>@<tu-dominio-de-avisos>`

### Ejemplos de avisos aceptados y rechazados

Aceptados (cuando llegan con firma DKIM alineada y válida del banco):

- Bancolombia: `Bancolombia le informa Recepcion transferencia de JUAN PEREZ por $50,000 en la cuenta *1234. Referencia: BC001234` → `50000`
- Bancolombia: `Bancolombia te informa que recibiste una transferencia de MARIA LOPEZ por $125.000,00 en tu cuenta *5678.` → `125000`
- Nequi: `¡Recibiste $45.000 en tu Nequi! De: Juan Perez. Referencia: NQ998877` → `45000`
- Nequi: `Te enviaron $ 120.000,00 a tu Nequi` → `120000`

Rechazados siempre:

- Cualquier correo sin firma DKIM válida del banco (aunque tenga `From` bancario o un `Authentication-Results: dkim=pass` falsificado).
- Correos firmados con un dominio DKIM distinto al banco (`d=otro-dominio.com`), modificados tras firmar, con `l=`, con `Date` sin firmar o con más de 15 minutos de antigüedad.
- Salidas o avisos no crediticios: `Compra por $50,000`, `Retiro por $100,000`, `Transferencia por $50,000 desde su cuenta`, `Enviaste $45.000 desde tu Nequi`, `Pagaste $30.000`, `Clave dinamica` / `Codigo de verificacion`.

---

## Ruta 2: Alertas firmadas por un intermediario propio

Si prefieres operar un emisor/intermediario propio que verifique cada pago antes de enviarlo, el Worker mantiene compatibilidad completa con `X-Rencash-Payment` y `X-Rencash-Signature`. El intermediario debe enviar un mensaje mínimo sin nombres, cuentas, adjuntos ni el cuerpo original.

El valor de `X-Rencash-Payment` usa este formato ASCII con un único espacio entre campos:

    v1 COP credit <pesos> <epoch_ms> <referencia>

Pesos positivos de 1 a 12 dígitos sin ceros iniciales. Fecha de pago de 13 dígitos, posterior o igual a la vinculación, con hasta 15 minutos de retraso y un minuto de adelanto. Referencia opaca única por pago de 32 caracteres hexadecimales en minúsculas, estable al reintentar. `X-Rencash-Signature` contiene la firma ECDSA P-256 con SHA-256 en formato P1363 de 64 bytes, codificada en Base64 estándar con relleno. Los bytes firmados son UTF-8, con LF y sin salto final:

    rencash-libre-mail
    <dirección completa de destino en minúsculas>
    <valor exacto de X-Rencash-Payment>

La clave privada permanece en el emisor. `ISSUER_SPKI` contiene únicamente la clave pública DER SPKI en Base64. Si solo usas reenvío directo bancario, `ISSUER_SPKI` puede permanecer vacío.

---

## Preparación del operador

1. Instalar las dependencias propias del servicio (aisladas en `services/libre-mail/package.json`) y ejecutar las pruebas offline con Node 24:

       npm install --prefix services/libre-mail
       node --test services/libre-mail/worker.test.mjs

   Las pruebas generan claves RSA-2048 y ECDSA P-256 efímeras, usan DNS simulado en memoria y SQLite en memoria con interfaz D1 simulada. No requieren red ni secretos reales. La suite raíz (`pnpm test` / `node --test`) permanece operativa incluso si no se han instalado las dependencias dentro de `services/libre-mail`.
2. Preparar una base D1 exclusiva y aplicar `services/libre-mail/schema.sql` con las claves foráneas activas. En una copia local de `services/libre-mail/wrangler.jsonc` sustituir `database_id`, `MAIL_DOMAIN` por el dominio dedicado en minúsculas, ajustar `DIRECT_BANKS` (`"bancolombia,nequi"` o `""` si solo usarás intermediario) y opcionalmente `ISSUER_SPKI`. Mantener `compatibility_flags: ["nodejs_compat"]`. La configuración inicial (`alerts.example.invalid`) no acepta altas ni avisos.
3. Revisar el paquete sin desplegar mediante dry-run explícito de este servicio (nunca con la configuración raíz):

       npx wrangler deploy --dry-run --config services/libre-mail/wrangler.jsonc

   Cuando se autorice, publicar con `npx wrangler deploy --config services/libre-mail/wrangler.jsonc` y asignar un dominio HTTPS exclusivo al Worker desde Cloudflare. Mantener `workers_dev`, `preview_urls` y `observability` desactivados. No habilitar registros de cabeceras ni cuerpos. Limitar solicitudes por IP, especialmente `POST /v1/device`.
4. Habilitar Email Routing en el dominio de correo dedicado y configurar su regla catch-all hacia este Worker. Verificar el cron horario de limpieza y probar con avisos sintéticos antes de ofrecer altas.
5. Para cada dispositivo autorizado generar 32 bytes aleatorios criptográficos y entregar su representación hexadecimal minúscula una sola vez por un canal privado. Insertar mediante parámetros en D1 únicamente el SHA-256 hexadecimal del texto del código y su vencimiento cercano en milisegundos. El operador debe comprobar la identidad del comercio al emitirlo. No compartir códigos ni registrarlos en comandos o logs:

       INSERT INTO devices(invite,expires) VALUES (?,?);

La app envía el código como Bearer en `POST /v1/device`. Una actualización atómica lo consume y devuelve una dirección de 128 bits y un token aleatorio independiente de 256 bits. D1 conserva el resumen del token. Ante una respuesta perdida o una instalación borrada, el operador puede eliminar la fila por resumen de invitación y emitir otra. Eliminar la fila también borra los avisos asociados.

## Operación y límites

- En Ajustes introducir el origen HTTPS sin ruta y el código. Copiar la dirección privada a la regla de reenvío automático de Bancolombia/Nequi o al intermediario firmado. No usar servidores desconocidos. El identificador de usuario se usa localmente para separar credenciales en `SecureStore`.
- Iniciar `watchMail(accountId)` tras activar la sesión nativa y llamar a su limpieza al cambiar de usuario o cerrar sesión. Consulta `GET /v1/notices?after=0` con el token Bearer y avanza por secuencia, hasta 50 filas por consulta. Al abrir, volver al primer plano o cada 15 segundos consulta los avisos. En Android se puede iniciar desde Ajustes una consulta opcional cada 15 segundos cuando la actividad no está visible. Requiere notificaciones habilitadas y muestra la acción Detener. El botón manual consulta un lote.
- Se guarda el cursor tras cada importación. Una interrupción puede repetir la entrega al puente, que debe deduplicar por `id`. Solo se importa importe, fecha, identificador opaco y etiquetas fijas. La app no recibe el mensaje original. D1 excluye avisos de 24 horas o más y los elimina en la siguiente limpieza horaria. El historial local se gestiona aparte.
- Revocar usa `DELETE /v1/device` con Bearer y elimina la vinculación en cascada. La app conserva las credenciales si falla la solicitud para permitir reintentos. Desactivar también la regla de reenvío o el emisor. Cerrar sesión detiene la consulta y conserva la vinculación para la próxima sesión del mismo usuario.

## Actualización y prueba de Android

En bases existentes aplicar una sola vez `services/libre-mail/add-app.sql` antes del Worker actualizado. En bases nuevas basta `schema.sql`. Solo DKIM aporta `Nequi` o `Bancolombia`. Las filas antiguas y el intermediario tienen `app` nulo y se presentan como Correo. La voz suprime una coincidencia de otra vía por entidad e importe durante 120 segundos. El historial conserva evidencias de ambas vías.

El servicio dataSync usa una copia cifrada en memoria con clave de Android Keystore. No se reinicia al morir el proceso, quitar la tarea o alcanzar el límite del sistema. Volver a activarlo manualmente. Detener, cambiar de cuenta y revocar invalidan la consulta pendiente. El cursor nativo por usuario y buzón se comparte con el primer plano. No hay Firebase.

Prueba con un servidor HTTPS simulado y datos sintéticos. Denegar notificaciones y comprobar que sigue la consulta manual. Concederlas, iniciar, pulsar Inicio y devolver dos veces la misma secuencia. Comprobar un único evento al regresar, y una sola locución al combinarlo con una notificación Nequi del mismo importe. Repetir reteniendo la respuesta hasta después de Detener, revocar o cambiar de cuenta y verificar que se descarta.
