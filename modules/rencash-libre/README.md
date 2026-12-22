# Motor Android de Rencash Libre

Expo registra `RencashLibre` mediante `expo-module.config.json`. Gradle incorpora el listener, el permiso de vibración y las consultas a paquetes únicamente cuando `RENCASH_EDITION=libre` está presente durante la configuración. Android entrega los avisos a su `NotificationListenerService` aunque la interfaz de Rencash esté cerrada.

`activate` recibe el SHA-256 hexadecimal de la cuenta. Los permisos de Android se conceden desde `openSettings` y `configure` guarda por cuenta las aplicaciones elegidas y la preferencia de voz. Una cuenta nueva empieza con la selección vacía y la voz apagada. El cierre de sesión debe llamar a `activate(null)`. Esto detiene la captura y descarta la cola de voz en el proceso Android. Al reactivar esa cuenta se recuperan su configuración y su historial.

La base SQLite reside en el directorio local excluido del respaldo automático. Guarda los campos estructurados de `NoticeItem` y una huella para detectar notificaciones repetidas. `account` identifica al proveedor local, por ejemplo `nequi`. El SHA-256 de sesión solo delimita los datos de cada cuenta de Rencash en el dispositivo. Las importaciones se guardan con `verified: false` y son silenciosas.

Los módulos nativos de Bluetooth y correo entregan eventos mediante `LibreEvents.receive`. El consumidor nativo valida el transporte antes de construir el evento y comprueba la sesión activa antes de entregarlo. Los eventos `bluetooth` con `history: true` se guardan en silencio. Los abonos nuevos y verificados de origen `bank` o `email` emiten `com.rencash.libre.PAYMENT` dirigido al paquete de Rencash. Los receptores de ese broadcast deben registrarse como no exportados.

## Límites

- La captura bancaria cubre los formatos reconocidos de Nequi Bre-B y Daviplata y requiere los certificados fijados del APK. Los cambios en el texto de los bancos o sus certificados pueden requerir actualizar el módulo. `verified` en un aviso bancario indica que Android lo atribuyó a una app firmada por un certificado admitido.
- El listener empieza con las publicaciones nuevas tras la activación. El deduplicador considera repetido un aviso del mismo paquete con el mismo texto normalizado y hasta tres segundos de diferencia. En la voz, los abonos de banco y correo con el mismo importe y etiqueta pueden compartir un anuncio cuando llegan con hasta dos minutos de diferencia.
- La voz requiere una voz española instalada que funcione sin red. En su ausencia queda la vibración si Android la permite. Las ráfagas se agrupan en un anuncio. Android puede suspender el listener por las políticas del dispositivo o al forzar el cierre de la aplicación.
- Las pruebas de JVM cubren los parsers y los datos del puente. El comportamiento del permiso, la entrega con la app cerrada y la voz requieren verificación en Android con la APK de Libre.

## Fixtures de Kotlin

Desde la raíz del proyecto, con `kotlinc`, `java` y `android.jar` disponibles. Ejemplo en PowerShell con el SDK en la ruta predeterminada de Windows.

```powershell
$src = 'modules/rencash-libre/android/src/main/java/com/rencash/libreengine'
$android = "$env:LOCALAPPDATA/Android/Sdk/platforms/android-35/android.jar"
$jar = Join-Path ([IO.Path]::GetTempPath()) 'rencash-libre-fixtures.jar'
kotlinc -classpath $android -include-runtime -d $jar "$src/BankNotices.kt" "$src/BankOrigin.kt" "$src/NoticeItem.kt" tests/libre-native-fixtures.kt
java -cp "$jar;$android" com.rencash.libreengine.Libre_native_fixturesKt
```
