# Alojar Rencash en Render

Esta instalación corresponde a [Pro](ediciones.md#probar-pro). También puedes usar [Local con SQLite](ediciones.md#probar-local) o [Libre con avisos del teléfono](ediciones.md#probar-libre) sin instalar el servicio de Render.

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Nick0oo/rencash)

Necesitas una cuenta de Render y acceso al repositorio en GitHub. Autoriza el acceso de la aplicación de Render en GitHub si el repositorio es privado. Si usas un fork, en Render elige **New → Blueprint** y conecta la rama que contiene `render.yaml`. [Guía de Render](https://render.com/docs/deploy-to-render)

1. Abre el enlace, revisa los recursos y confirma la creación del Blueprint. La configuración crea un servicio web y una base de datos administrada. Render asigna el dominio HTTPS y genera las claves.
2. Cuando el servicio aparezca como **Live**, abre su URL. Desde la pantalla de ingreso puedes crear el primer comercio. En la app instalada, pega esa misma URL cuando te pida el servidor.
3. Desde **Configuración**, conecta tus credenciales de prueba de Factus Pay para probar los cobros. Cada instalación almacena sus propias cuentas, credenciales y cobros.

## Resumen de WhatsApp

El paso de preparación de PostgreSQL incluye la [migración de reportes](../db/migrations/002_daily_report.sql). Si quieres ofrecer el resumen diario, agrega las [variables de Kapso](whatsapp.md) al servicio web y actualízalo. Render ya proporciona la clave de cifrado mediante `VAULT_KEY_BASE64`. El proceso convierte esa clave al formato del servidor. Conserva su valor al actualizar.

## Costos y actualizaciones

El Blueprint usa un servicio Starter y PostgreSQL Basic de 256 MB con 1 GB de almacenamiento. El precio de referencia es USD 13,30 al mes, antes de impuestos y cargos por uso que puedan aplicar. Revisa los importes de tu cuenta antes de confirmar. [Precios de Render](https://render.com/pricing)

Para actualizar, usa **Manual Deploy** en el servicio web. Antes de iniciar la nueva versión, Render ejecuta las migraciones y verifica los permisos de PostgreSQL. Render guarda el historial en la base de datos entre despliegues. Conserva `AUTH_SECRET`, `DATABASE_RUNTIME_PASSWORD` y `VAULT_KEY_BASE64` al actualizar. Necesitas la misma `VAULT_KEY_BASE64` para leer las credenciales cifradas al restaurar la base de datos.

Render usa el acceso interno a PostgreSQL. El paso previo al despliegue usa la cuenta propietaria para preparar el esquema. El servidor de Rencash usa un usuario de base de datos con permisos restringidos.

La URL pública permite que cualquier visitante registre su propio comercio. Cada comercio accede a sus datos con su cuenta. Antes de cobrar, revisa la [conexión de Factus Pay](ediciones.md#pagos-reales-y-pruebas) de tu instalación.
