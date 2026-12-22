# Resumen diario por WhatsApp

[Rencash Pro](ediciones.md#probar-pro) —servicio **exclusivamente de pago y administrado por Rencash** en `https://rencash.nico-salas2205.workers.dev`, con activación comercial manual por [WhatsApp](https://wa.me/573138467773)— ofrece al dueño un mensaje a las **8 de la mañana en Colombia** con la cantidad de cobros confirmados y el total de ayer. Cuenta los cobros por fecha de creación en Colombia y consulta su estado al preparar el reporte. Incluye los días sin ventas. Las notas, referencias y datos de compradores quedan fuera del mensaje.

> [!NOTE]
> **Estado actual:** las **plantillas de WhatsApp de Rencash Pro están en revisión** (pendientes de aprobación antes de habilitar los envíos automáticos) y los cobros operan actualmente en **Factus Pay Sandbox** (pruebas sin dinero real).

Pro usa un solo emisor de WhatsApp por instalación. Cada comercio elige un celular de destino y verifica que lo controla. El contacto público comercial y de soporte (`https://wa.me/573138467773`) se usa por separado. **Libre** y **Local** son gratuitas para uso propio y funcionan sin Kapso.

## Activarlo en el comercio

1. En **Pro oficial**, tras la activación comercial manual por Rencash, crea tu cuenta con el código de activación (invitación), tu correo y el celular colombiano del dueño (sin configurar servidor). Si ya tienes cuenta, entra como administrador y abre **Configuración**.
2. Activa la opción del resumen diario y guarda los cambios. Mientras las plantillas estén en revisión o si la integración no está activa en el servidor, la app guarda tu preferencia y mantiene los envíos suspendidos.
3. Una vez habilitado el envío, solicita el código por WhatsApp e introduce los seis dígitos en la app. Vence en diez minutos. Cambiar de número requiere verificarlo de nuevo.
4. Para dejar de recibir mensajes, desactiva el resumen en **Configuración**. El cambio se aplica a los cierres que aún no estén en proceso.

## Preparar el servidor (operación y servidor comunitario)

En **Rencash Pro oficial**, Rencash administra el servidor y la configuración de Kapso. Los detalles técnicos que siguen describen la operación del servicio y aplican también si despliegas el **software de servidor comunitario** ([github.com/Nick0oo/rencash](https://github.com/Nick0oo/rencash)) para uso propio bajo la [Elastic License 2.0](../LICENSE), el cual es independiente de la oferta Pro administrada.

El Worker usa el programador de Cloudflare a las 13:00 UTC. El proceso de PostgreSQL comprueba la hora cada 30 segundos durante la franja de las 8 de la mañana en Colombia. Ambos usan el servicio de `services/daily-report` y reservan cada envío antes de contactar a Kapso. Si el servidor está apagado durante toda la franja, ese cierre puede quedar sin enviar.

Para activar la integración usa un número conectado y dos plantillas aprobadas. Revisa la [política de WhatsApp](https://business.whatsapp.com/policy) y la [guía de Kapso](https://docs.kapso.ai/docs/introduction). Usa un proyecto de prueba para ensayar la integración. Los cobros de Factus Sandbox son simulados y deben quedar identificados como pruebas en el texto de la plantilla.

Configura estos valores mediante variables de entorno o secretos del servidor. La APK nunca debe incluir la clave de Kapso. Si algún valor falta o tiene un formato inválido, la app permite guardar preferencias y mantiene suspendidos los códigos de verificación y los envíos diarios.

| Variable | Valor esperado |
| --- | --- |
| `KAPSO_API_KEY` | Clave de proyecto de Kapso. |
| `KAPSO_PHONE_NUMBER_ID` | Identificador numérico del número emisor en Kapso. |
| `KAPSO_OTP_TEMPLATE` | Nombre aprobado de la plantilla de autenticación, por ejemplo `rencash_pro_codigo`. |
| `KAPSO_REPORT_TEMPLATE` | Nombre aprobado de la plantilla de resumen, por ejemplo `rencash_pro_resumen_diario`. |
| `KAPSO_LANGUAGE` | Código de idioma aprobado para ambas plantillas, por ejemplo `es`. |
| `VAULT_KEY_HEX` | Clave estable de 32 bytes expresada como 64 caracteres hexadecimales. Cambiarla invalida los códigos pendientes. |

Si operas un servidor comunitario propio con tu cuenta de WhatsApp Business, solicita las dos plantillas en esa cuenta. Comprueba que ambas figuren como `APPROVED` en el idioma elegido antes de habilitar envíos. Los nombres admiten letras minúsculas, números y guiones bajos. Consulta la [referencia de Kapso](https://docs.kapso.ai/api/introduction).

| Plantilla | Parámetros |
| --- | --- |
| Autenticación (`AUTHENTICATION`) | Un código de seis dígitos en el cuerpo y el mismo código como parámetro de URL del botón «Copiar código» en la posición 0. Validez de diez minutos. |
| Resumen (`UTILITY`) | Tres campos de texto en este orden. Fecha `YYYY-MM-DD`, cantidad de pagos y total decimal en COP. |

Así se lee el resumen de pruebas con los valores `2026-12-20`, `3` y `42500.00`.

> **Rencash Pro · Resumen del 2026-12-20**
>
> Cobros confirmados en tu comercio · 3<br>
> Total confirmado · **42500.00 COP**
>
> Los cobros de Factus Pay Sandbox son de prueba y no mueven dinero real. Puedes desactivar este resumen en Configuración de Rencash.

## Titularidad y entrega

El servidor acepta números en formato `+573` seguido de nueve dígitos. Del código aleatorio solo conserva un HMAC ligado al comercio y al número. Admite cinco intentos fallidos, exige un minuto entre solicitudes del mismo comercio y limita cada celular a tres solicitudes por hora. Desactivar el resumen invalida el código pendiente. Si el número ya estaba verificado, conserva esa verificación al reactivar el resumen.

`sendDue()` calcula el día anterior en Colombia. El total viaja como cadena decimal. Cada instalación usa su propio programador y su propia base de datos.

Antes de enviar, `store.claim` debe comprobar atómicamente que el número sigue siendo el destinatario activo y verificado, y reservar una sola vez por comercio y día. Un resultado HTTP exitoso se registra como `sent` (aceptado por el proveedor, no necesariamente entregado); un error o resultado incierto se registra como `review`. No hay reintentos automáticos, tampoco si el proceso falla después de reservar: se necesita conciliación operativa antes de cualquier reenvío manual. Una solicitud de código de resultado incierto conserva el intervalo de espera; no se reenvía automáticamente. No registrar códigos, teléfonos, cuerpos, credenciales ni errores del proveedor que puedan contenerlos.

## Contrato de almacenamiento

- `read(merchantId)` devuelve `{ ownerPhone, dailyReport, verified, version, codeHash, codeExpires, attempts, sentAt }`; sin registro devuelve `null`, `false`, `false`, `0`, `null`, `0`, `0`, `0`, respectivamente. Las fechas son milisegundos epoch.
- `write(merchantId, expectedVersion, nextState)` compara la versión de forma atómica, incrementa `version` en caso de éxito y devuelve un booleano. `nextState` contiene los demás campos, sin `version`.
- `limit(phone, nowMs)` aplica atómicamente el máximo global de tres solicitudes por número en una ventana móvil de una hora y devuelve si se permite la solicitud.
- `due(day, limit)` devuelve hasta `limit` filas no reservadas `{ merchantId, ownerPhone, count, amount }`, solo de destinatarios activos y verificados, con montos decimales de dos cifras y conteos enteros no negativos.
- `claim(merchantId, day, ownerPhone)` valida y reserva atómicamente; `finish(merchantId, day, 'sent' | 'review')` conserva el estado de la reserva. Las reservas incompletas no deben aparecer de nuevo en `due`.

La lectura de candidatos y la reserva son operaciones distintas: una desactivación posterior a una reserva ya confirmada no puede cancelar un envío en curso. Las garantías de exclusión dependen de que el adaptador implemente las operaciones atómicas descritas. El servicio no reemplaza autenticación de usuario, autorización de comercio, persistencia ni programación del cron.
