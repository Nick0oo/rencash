import { useLibreLanguage } from './language';
import { useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { router } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import {
  BellRing,
  Check,
  Clock3,
  Download,
  EyeOff,
  Fingerprint,
  HelpCircle,
  ListChecks,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react-native';
import { font, usePalette } from '@/theme/merchant';
import { Action, Copy, Notice, between, centered, messageOf } from '@/components/merchant-pilot/kit';
import { Bluetooth } from './Bluetooth';
import { Mail } from './Mail';
import { attribution } from './attribution';
import { libre } from './bridge';
import {
  exportFileName,
  exportNoticesJson,
  formatHour,
  formatScheduleLabel,
  mergeImportedNotices,
  parseNoticesImport,
} from './logic';
import { useLibreData, useLibrePrefs } from './store';
import { Badge, Chip, ModalSheet, SettingRow, ToggleRow } from './ui';

const HOURS = Array.from({ length: 24 }, (_, i) => i);

export function LibreSettings() {
  const { t, language, setLanguage, error: languageError, ready: languageReady } = useLibreLanguage();
  const c = usePalette();
  const { prefs, update: updatePrefs, storageError, accountId } = useLibrePrefs();
  const { status, setStatus, items, setItems, refresh } = useLibreData();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [appsOpen, setAppsOpen] = useState(false);
  const [licenseOpen, setLicenseOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);

  const section = { borderTopColor: c.line, borderTopWidth: 1, paddingTop: 16, gap: 8 };
  const listenerActivated = prefs?.listenerActivated ?? false;
  const listenerReady = Boolean(listenerActivated && status?.enabled);
  const schedule = prefs?.schedule ?? { startHour: 0, endHour: 0 };

  async function handleActivateListener() {
    setBusy('listener');
    setError('');
    setFeedback('');
    try {
      updatePrefs({ listenerActivated: true });
      await libre.activate(accountId);
      await libre.openSettings();
      setFeedback('Si concediste acceso en Android, vuelve aquí para confirmar el estado.');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy('');
    }
  }

  async function handleToggleApp(appId: string) {
    if (!status || busy) return;
    const exists = status.packages.includes(appId);
    const nextPackages = exists ? status.packages.filter((p) => p !== appId) : [...status.packages, appId];
    setBusy('apps');
    setError('');
    try {
      await libre.configure(nextPackages, status.voice);
      setStatus({ ...status, packages: nextPackages });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy('');
    }
  }

  async function handleToggleVoice() {
    if (!status || busy) return;
    const nextVoice = !status.voice;
    setBusy('voice');
    setError('');
    try {
      await libre.configure(status.packages, nextVoice);
      setStatus({ ...status, voice: nextVoice });
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy('');
    }
  }

  async function handleTestVoice() {
    if (busy) return;
    setBusy('testVoice');
    setError('');
    setFeedback('');
    try {
      await libre.testVoice();
      setFeedback('Se envió un anuncio de prueba al sintetizador de voz.');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy('');
    }
  }

  async function handleExportJson() {
    if (busy) return;
    setBusy('export');
    setError('');
    setFeedback('');
    try {
      const json = exportNoticesJson(items);
      const fileName = exportFileName(Date.now());
      if (Platform.OS === 'web') {
        const ok = await Clipboard.setStringAsync(json);
        if (!ok) throw Error('No se pudo copiar el respaldo JSON.');
        setFeedback(`Respaldo copiado (${items.length} registros).`);
        return;
      }
      const file = new File(Paths.cache, fileName);
      await file.write(json);
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(file.uri, {
          mimeType: 'application/json',
          dialogTitle: 'Exportar historial de avisos',
        });
        setFeedback(`Exportado ${fileName} (${items.length} registros).`);
      } else {
        await Clipboard.setStringAsync(json);
        setFeedback(`Respaldo copiado al portapapeles (${items.length} registros).`);
      }
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy('');
    }
  }

  async function handleImportJson() {
    if (busy) return;
    setBusy('import');
    setError('');
    setFeedback('');
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ['application/json', 'text/plain', '*/*'],
        copyToCacheDirectory: true,
      });
      if (picked.canceled || !picked.assets?.[0]?.uri) return;
      const asset = picked.assets[0];
      if ((asset.size ?? new File(asset.uri).size) > 4 * 1024 * 1024) {
        setError('El archivo supera el límite de 4 MiB.');
        return;
      }
      let raw = '';
      if (Platform.OS === 'web' && asset.file) {
        raw = await asset.file.text();
      } else {
        raw = await new File(asset.uri).text();
      }
      const parsed = parseNoticesImport(raw);
      if (parsed.tooLarge) {
        setError('El archivo supera el límite máximo de 4 MiB.');
        return;
      }
      if (parsed.malformed) {
        setError('El archivo JSON no tiene el formato esperado de Rencash Libre.');
        return;
      }
      const merged = mergeImportedNotices(items, parsed.items);
      const existingIds = new Set(items.map((e) => e.id));
      const fresh = merged.merged.filter((m) => !existingIds.has(m.id));
      if (fresh.length > 0) {
        await libre.importHistory(fresh);
        // Reload from the native store. Imported files are never proof of origin.
      }
      setFeedback(
        `Importación lista: ${merged.added} nuevos, ${merged.skipped} omitidos por duplicado` +
          (parsed.invalid > 0 ? `, ${parsed.invalid} inválidos.` : '.'),
      );
      await refresh(true);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy('');
    }
  }

  async function handleClearHistory() {
    if (busy) return;
    setBusy('clear');
    setError('');
    setFeedback('');
    try {
      await libre.clear();
      setItems([]);
      setClearOpen(false);
      setFeedback('Historial local borrado.');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy('');
    }
  }

  return (
    <View style={{ gap: 20 }}>
      <Notice>{error}</Notice>
      <Notice info>{feedback}</Notice>
      {storageError && (
        <Notice>
          No se pudieron guardar tus preferencias de Libre en el almacenamiento seguro del teléfono.
        </Notice>
      )}

      <View style={section}>
        <Copy kind="section" accessibilityRole="header">{t('Idioma')}</Copy>
        {languageReady && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {([['es', 'Español'], ['en', 'Inglés'], ['zh', 'Chino simplificado']] as const).map(([code, label]) => (
            <Chip key={code} label={t(label)} selected={language === code} onPress={() => setLanguage(code)} />
          ))}
        </View>}
        {languageError && <Notice>{t('No se pudo guardar o cargar el idioma.')}</Notice>}
      </View>

      {/* Listener & Apps */}
      <View style={section}>
        <View style={between}>
          <Copy kind="section" accessibilityRole="header">{t("Escucha de avisos")}</Copy>
          <Badge
            tone={listenerReady ? 'good' : 'alert'}
            label={listenerReady ? 'Activa' : listenerActivated ? 'Sin permiso' : 'Desactivada'}
          />
        </View>
        <Copy kind="caption" tone="muted">
            Para escuchar los abonos, inicia sesión en Nequi o DaviPlata en este mismo celular y activa sus notificaciones. Libre lee aquí los avisos de las apps que selecciones.
        </Copy>
        <SettingRow
          icon={BellRing}
          label={listenerReady ? 'Abrir acceso a notificaciones' : 'Activar y abrir permisos'}
          hint="Solo abre la configuración del sistema cuando tú lo pulsas."
          busy={busy === 'listener'}
          onPress={() => void handleActivateListener()}
        />
        <SettingRow
          icon={ListChecks}
          label={t("Apps escuchadas")}
          hint={
            status
              ? `${status.packages.length} de ${status.apps.length} apps seleccionadas`
              : 'Cargando lista de apps...'
          }
          onPress={() => setAppsOpen(true)}
        />
      </View>

      {/* Voice */}
      <View style={section}>
        <Copy kind="section" accessibilityRole="header">{t("Voz y anuncios")}</Copy>
        <ToggleRow
          icon={Volume2}
          label={t("Anunciar pagos en voz alta")}
          hint={t("Dice solo el monto entrante, nunca el texto completo.")}
          value={status?.voice ?? false}
          disabled={!status || busy === 'voice'}
          onToggle={() => void handleToggleVoice()}
        />
        <Action variant="soft" busy={busy === 'testVoice'} icon={Volume2} onPress={() => void handleTestVoice()}>{t("Probar voz")}</Action>
      </View>

      {/* Daily Schedule */}
      <View style={section}>
        <Copy kind="section" accessibilityRole="header">{t("Horario de caja")}</Copy>
        <SettingRow
          icon={Clock3}
          label={t("Horario diario")}
          hint={formatScheduleLabel(schedule)}
          onPress={() => setScheduleOpen(true)}
        />
      </View>

      {/* Privacy & QR */}
      <View style={section}>
        <Copy kind="section" accessibilityRole="header">{t("Privacidad y QR")}</Copy>
        <ToggleRow
          icon={EyeOff}
          label={t("Ocultar montos")}
          hint={t("Oculta cifras y conteos en Inicio, Historial y Cuentas.")}
          value={prefs?.hideAmounts ?? false}
          onToggle={() => updatePrefs((prev) => ({ ...prev, hideAmounts: !prev.hideAmounts }))}
        />
        <ToggleRow
          icon={Fingerprint}
          label={t("Pedir huella para el QR")}
          hint={t("Protege la vista, el reemplazo y el borrado del QR Bre-B.")}
          value={prefs?.requireBiometricForQr ?? true}
          onToggle={() =>
            updatePrefs((prev) => ({ ...prev, requireBiometricForQr: !prev.requireBiometricForQr }))
          }
        />
        <ToggleRow
          icon={ListChecks}
          label={t("Mostrar avisos no verificados")}
          hint="En Historial, incluye también los que no se suman al total."
          value={prefs?.showAllNotices ?? false}
          onToggle={() => updatePrefs((prev) => ({ ...prev, showAllNotices: !prev.showAllNotices }))}
        />
      </View>

      {/* Mail & Bluetooth integration owned by sibling agents */}
      <View style={section}>
        <Copy kind="section" accessibilityRole="header">{t("Correo")}</Copy>
        <Mail />
      </View>

      <View style={section}>
        <Copy kind="section" accessibilityRole="header">
          Bluetooth
        </Copy>
        <Bluetooth />
      </View>

      {/* JSON Export / Import / Clear */}
      <View style={section}>
        <Copy kind="section" accessibilityRole="header">{t("Respaldo e historial")}</Copy>
        <Copy kind="caption" tone="muted">
          El archivo JSON contiene importes y fechas. Guárdalo en un lugar privado. Los avisos importados se muestran sin verificar y quedan fuera del total.
        </Copy>
        <SettingRow
          icon={Download}
          label={t("Exportar historial JSON")}
          hint={`${items.length} ${items.length === 1 ? 'aviso guardado' : 'avisos guardados'}`}
          busy={busy === 'export'}
          onPress={() => void handleExportJson()}
        />
        <SettingRow
          icon={Upload}
          label={t("Importar historial JSON")}
          hint="Máximo 4 MiB · evita duplicados automáticamente"
          busy={busy === 'import'}
          onPress={() => void handleImportJson()}
        />
        <SettingRow
          icon={Trash2}
          label={t("Borrar historial local")}
          danger
          disabled={items.length === 0}
          onPress={() => setClearOpen(true)}
        />
      </View>

      {/* Replay onboarding */}
      <View style={section}>
        <SettingRow
          icon={HelpCircle}
          label="Ver introducción nuevamente"
          onPress={() => {
            updatePrefs({ onboardingDone: false });
            router.replace('/');
          }}
        />
      </View>

      <Action variant="plain" onPress={() => setLicenseOpen(true)}>Créditos y licencia MIT</Action>
      <ModalSheet visible={licenseOpen} title="Créditos" onClose={() => setLicenseOpen(false)}>
        <Copy selectable kind="caption">{attribution}</Copy>
      </ModalSheet>

      {/* Apps Modal */}
      <ModalSheet visible={appsOpen} title={t("Apps escuchadas")} onClose={() => setAppsOpen(false)}>
        {!status?.apps.length ? (
          <Copy tone="muted">{t("No hay apps disponibles reportadas por el sistema.")}</Copy>
        ) : (
          status.apps.map((app) => {
            const checked = status.packages.includes(app.id);
            return (
              <Pressable
                key={app.id}
                accessibilityRole="checkbox"
                accessibilityState={{ checked }}
                disabled={busy === 'apps'}
                onPress={() => void handleToggleApp(app.id)}
                style={({ pressed }) => ({
                  ...between,
                  paddingVertical: 12,
                  borderBottomWidth: 1,
                  borderColor: c.line,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <Copy style={{ fontFamily: font.bold }}>{app.name}</Copy>
                  <Copy kind="caption" tone="muted" numberOfLines={1}>
                    {app.id}
                  </Copy>
                </View>
                <View
                  style={{
                    ...centered,
                    width: 26,
                    height: 26,
                    borderRadius: 8,
                    borderWidth: 2,
                    borderColor: checked ? c.action : c.line,
                    backgroundColor: checked ? c.action : 'transparent',
                  }}
                >
                  {checked && <Check size={16} strokeWidth={3} color={c.onAction} />}
                </View>
              </Pressable>
            );
          })
        )}
      </ModalSheet>

      {/* Schedule Modal */}
      <ModalSheet visible={scheduleOpen} title={t("Horario diario")} onClose={() => setScheduleOpen(false)}>
        <Copy kind="caption" tone="muted">
          Si la hora final es menor que la inicial, el turno cruza la medianoche. Si ambas coinciden, se usa un ciclo completo de 24 horas.
        </Copy>
        <View style={{ gap: 8 }}>
          <Copy style={{ fontFamily: font.bold }}>Hora de inicio: {formatHour(schedule.startHour)}</Copy>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {HOURS.map((h) => {
              const selected = schedule.startHour === h;
              return (
                <Pressable
                  key={`s-${h}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() =>
                    updatePrefs((prev) => ({
                      ...prev,
                      schedule: { ...prev.schedule, startHour: h },
                    }))
                  }
                  style={{
                    ...centered,
                    width: 56,
                    height: 38,
                    borderRadius: 12,
                    backgroundColor: selected ? c.action : c.subtle,
                  }}
                >
                  <Copy kind="caption" style={{ fontFamily: font.bold, color: selected ? c.onAction : c.ink }}>
                    {formatHour(h)}
                  </Copy>
                </Pressable>
              );
            })}
          </View>
        </View>
        <View style={{ gap: 8 }}>
          <Copy style={{ fontFamily: font.bold }}>Hora de cierre: {formatHour(schedule.endHour)}</Copy>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {HOURS.map((h) => {
              const selected = schedule.endHour === h;
              return (
                <Pressable
                  key={`e-${h}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() =>
                    updatePrefs((prev) => ({
                      ...prev,
                      schedule: { ...prev.schedule, endHour: h },
                    }))
                  }
                  style={{
                    ...centered,
                    width: 56,
                    height: 38,
                    borderRadius: 12,
                    backgroundColor: selected ? c.action : c.subtle,
                  }}
                >
                  <Copy kind="caption" style={{ fontFamily: font.bold, color: selected ? c.onAction : c.ink }}>
                    {formatHour(h)}
                  </Copy>
                </Pressable>
              );
            })}
          </View>
        </View>
        <Notice info>{formatScheduleLabel(schedule)}</Notice>
        <Action onPress={() => setScheduleOpen(false)}>{t("Listo")}</Action>
      </ModalSheet>

      {/* Clear Confirmation Modal */}
      <ModalSheet visible={clearOpen} title={t("Borrar historial local")} onClose={() => setClearOpen(false)}>
        <Copy tone="muted">
          Esta acción elimina todos los avisos locales guardados en este teléfono. Exporta un respaldo JSON antes si quieres conservarlos.
        </Copy>
        <Action variant="danger" busy={busy === 'clear'} icon={Trash2} onPress={() => void handleClearHistory()}>{t("Borrar todo el historial")}</Action>
        <Action variant="plain" onPress={() => setClearOpen(false)}>{t("Cancelar")}</Action>
      </ModalSheet>
    </View>
  );
}
