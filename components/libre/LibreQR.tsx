import { useLibreLanguage } from './language';
import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { Modal, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import * as LocalAuthentication from 'expo-local-authentication';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import { Camera, CameraView, useCameraPermissions } from 'expo-camera';
import QRCode from 'react-native-qrcode-svg';
import { captureRef } from 'react-native-view-shot';
import {
  Camera as CameraIcon,
  Check,
  Copy as CopyIcon,
  Fingerprint,
  Image as ImageIcon,
  KeyRound,
  QrCode,
  Share2,
  Trash2,
  X,
} from 'lucide-react-native';
import { brand, font, usePalette } from '@/theme/merchant';
import { Action, Copy, Field, Header, Notice, Page, Panel, between, centered, row } from '@/components/merchant-pilot/kit';
import { breBMerchant, validateBreBInput, type BreBMerchant } from './logic';
import { useLibrePrefs } from './store';
import { Badge, LibreNav, ModalSheet } from './ui';

type PendingQr = { payload: string; merchant: BreBMerchant };

function validationErrorText(reason: string): string {
  switch (reason) {
    case 'empty':
      return 'Pega el contenido de un QR Bre-B o escanéalo.';
    case 'too_short':
      return 'El código es demasiado corto para ser un QR Bre-B.';
    case 'too_long':
      return 'El código supera el tamaño máximo permitido (4096 caracteres).';
    case 'format':
      return 'No tiene formato EMVCo válido (debe iniciar con 0002 y cerrar con 6304).';
    case 'crc':
      return 'La firma CRC del QR no coincide. Revisa que no esté alterado o incompleto.';
    case 'provider':
      return 'No se detectó el identificador Bre-B (CO.COM.RBM) en este QR.';
    default:
      return 'QR Bre-B no válido.';
  }
}

export function LibreQR() {
  const { t } = useLibreLanguage();
  const c = usePalette();
  const safe = useSafeAreaInsets();
  const { prefs, update: updatePrefs } = useLibrePrefs();
  const [cameraPerm, requestCameraPerm] = useCameraPermissions();
  const [unlocked, setUnlocked] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [pasteInput, setPasteInput] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, setPending] = useState<PendingQr | null>(null);
  const [sharing, setSharing] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedPayload, setCopiedPayload] = useState(false);
  const scanLock = useRef(false);
  const qrCardRef = useRef<ComponentRef<typeof View>>(null);

  const savedPayload = prefs?.breBPayload ?? null;
  const requireBio = prefs?.requireBiometricForQr ?? true;
  const isLocked = Boolean(savedPayload && requireBio && !unlocked);

  const merchant = useMemo(() => (savedPayload ? breBMerchant(savedPayload) : null), [savedPayload]);

  async function authenticate(promptMessage: string): Promise<boolean> {
    if (!requireBio || Platform.OS === 'web') return true;
    setAuthBusy(true);
    setError('');
    try {
      const hasHardware = await LocalAuthentication.hasHardwareAsync();
      const enrolled = hasHardware && (await LocalAuthentication.isEnrolledAsync());
      if (!enrolled) {
        setFeedback('Este dispositivo no tiene huella o bloqueo biométrico configurado.');
        return true;
      }
      const res = await LocalAuthentication.authenticateAsync({
        promptMessage,
        cancelLabel: 'Cancelar',
        disableDeviceFallback: false,
      });
      if (!res.success) {
        setError('No se verificó tu identidad.');
        return false;
      }
      return true;
    } catch {
      setError('No se pudo verificar tu huella en este dispositivo.');
      return false;
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleUnlock() {
    if (await authenticate('Verifica tu identidad para ver tu QR Bre-B')) {
      setUnlocked(true);
    }
  }

  function proposePayload(raw: string) {
    setError('');
    setFeedback('');
    const result = validateBreBInput(raw);
    if (!result.ok) {
      setError(validationErrorText(result.reason));
      return false;
    }
    setPending({ payload: result.payload, merchant: result.merchant });
    return true;
  }

  async function handleOpenCamera() {
    setError('');
    if (Platform.OS === 'web') {
      setError('El escáner de cámara no está disponible en web. Pega el contenido Bre-B.');
      return;
    }
    const perm = cameraPerm?.granted ? cameraPerm : await requestCameraPerm();
    if (!perm.granted) {
      setError('Permiso de cámara denegado. Puedes pegar el código o elegir una imagen.');
      return;
    }
    scanLock.current = false;
    setScannerOpen(true);
  }

  async function handlePickImage() {
    setError('');
    setFeedback('');
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 1,
      });
      if (result.canceled || !result.assets?.[0]?.uri) return;
      const uri = result.assets[0].uri;
      if (typeof Camera.scanFromURLAsync === 'function') {
        const scanned = await Camera.scanFromURLAsync(uri, ['qr']);
        const first = scanned?.[0]?.data;
        if (first) {
          proposePayload(first);
          return;
        }
        setError('No se encontró un código QR legible en la imagen seleccionada.');
      } else {
        setError('La lectura automática de QR desde galería no está disponible en esta plataforma. Usa la cámara o pega el código.');
      }
    } catch {
      setError('No se pudo leer el QR desde la imagen. Prueba escanearlo con la cámara o pegarlo.');
    }
  }

  async function handleConfirmSave() {
    if (!pending) return;
    if (savedPayload && !(await authenticate('Confirma con huella para reemplazar tu QR Bre-B'))) {
      return;
    }
    updatePrefs({ breBPayload: pending.payload });
    setUnlocked(true);
    setPending(null);
    setPasteOpen(false);
    setPasteInput('');
    setFeedback('QR Bre-B validado con CRC y guardado localmente.');
  }

  async function handleDelete() {
    if (!(await authenticate('Confirma con huella para eliminar tu QR Bre-B'))) {
      return;
    }
    updatePrefs({ breBPayload: null });
    setConfirmDelete(false);
    setUnlocked(false);
    setFeedback('QR Bre-B eliminado de este teléfono.');
  }

  async function handleCopy(text: string, kind: 'key' | 'payload') {
    try {
      const ok = await Clipboard.setStringAsync(text);
      if (!ok) throw Error();
      if (kind === 'key') {
        setCopiedKey(true);
        setTimeout(() => setCopiedKey(false), 2200);
      } else {
        setCopiedPayload(true);
        setTimeout(() => setCopiedPayload(false), 2200);
      }
    } catch {
      setError('No se pudo copiar al portapapeles.');
    }
  }

  async function handleShareQr() {
    if (!savedPayload || !qrCardRef.current) return;
    if (Platform.OS === 'web') {
      await handleCopy(savedPayload, 'payload');
      setFeedback('Código Bre-B copiado al portapapeles.');
      return;
    }
    setSharing(true);
    setError('');
    try {
      const uri = await captureRef(qrCardRef, { format: 'png', quality: 1, result: 'tmpfile' });
      const available = await Sharing.isAvailableAsync();
      if (!available) {
        setError('Compartir archivos no está disponible en este dispositivo.');
        return;
      }
      await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Compartir QR Bre-B' });
    } catch {
      setError('No se pudo generar la imagen del QR para compartir.');
    } finally {
      setSharing(false);
    }
  }

  return (
    <Page footer={<LibreNav active="cobrar" />}>
      <Header gear />
      <View style={{ gap: 14 }}>
        <View style={{ gap: 2 }}>
          <Copy kind="title" accessibilityRole="header">{t("Mi QR Bre-B")}</Copy>
          <Copy kind="caption" tone="muted">
            Validado localmente con CRC-16 · sin servidor
          </Copy>
        </View>

        <Notice>{error}</Notice>
        <Notice info>{feedback}</Notice>

        {isLocked ? (
          <Panel style={{ alignItems: 'center', paddingVertical: 32, gap: 14 }}>
            <View
              style={{
                ...centered,
                width: 64,
                height: 64,
                borderRadius: 22,
                backgroundColor: c.goodBg,
                borderCurve: 'continuous',
              }}
            >
              <Fingerprint size={32} color={c.active} />
            </View>
            <Copy kind="section" style={{ textAlign: 'center' }}>{t("QR protegido con huella")}</Copy>
            <Copy tone="muted" style={{ textAlign: 'center' }}>{t("Verifica tu identidad para mostrar, cambiar o eliminar tu QR Bre-B.")}</Copy>
            <Action busy={authBusy} icon={Fingerprint} onPress={() => void handleUnlock()}>{t("Desbloquear QR")}</Action>
          </Panel>
        ) : savedPayload && merchant ? (
          <>
            <View
              ref={qrCardRef}
              collapsable={false}
              style={{
                backgroundColor: brand.white,
                borderRadius: 26,
                padding: 24,
                alignItems: 'center',
                gap: 14,
                borderWidth: 1,
                borderColor: c.line,
                borderCurve: 'continuous',
              }}
            >
              <Copy style={{ fontFamily: font.heavy, fontSize: 18, color: brand.black }}>
                {merchant.name || 'QR Bre-B'}
              </Copy>
              <QRCode value={savedPayload} size={220} color={brand.black} backgroundColor={brand.white} />
              {merchant.city ? (
                <Copy kind="caption" style={{ color: '#586175' }}>
                  {merchant.city}
                </Copy>
              ) : null}
              <Copy kind="caption" style={{ color: '#586175', fontSize: 12 }}>
                Rencash Libre · Bre-B
              </Copy>
            </View>

            {merchant.key ? (
              <Panel style={{ gap: 10 }}>
                <View style={between}>
                  <View style={{ ...row, gap: 8 }}>
                    <KeyRound size={18} color={c.active} />
                    <Copy kind="caption" tone="muted" style={{ fontFamily: font.bold }}>
                      Llave Bre-B extraída
                    </Copy>
                  </View>
                  <Badge tone="good" label="CRC válido" />
                </View>
                <View style={between}>
                  <Copy selectable kind="section" style={{ fontVariant: ['tabular-nums'], flex: 1 }}>
                    {merchant.key}
                  </Copy>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Copiar llave Bre-B"
                    onPress={() => void handleCopy(merchant.key!, 'key')}
                    style={{
                      ...row,
                      gap: 6,
                      paddingHorizontal: 12,
                      minHeight: 40,
                      borderRadius: 14,
                      backgroundColor: c.subtle,
                    }}
                  >
                    {copiedKey ? <Check size={16} color={c.good} /> : <CopyIcon size={16} color={c.ink} />}
                    <Copy kind="caption" style={{ fontFamily: font.bold }}>
                      {copiedKey ? 'Copiada' : 'Copiar'}
                    </Copy>
                  </Pressable>
                </View>
              </Panel>
            ) : (
              <Badge tone="alert" label="CRC válido · sin llave numérica en plantilla Bre-B" />
            )}

            <Action busy={sharing} icon={Share2} onPress={() => void handleShareQr()}>
              {Platform.OS === 'web' ? 'Copiar código QR' : 'Compartir imagen QR'}
            </Action>

            <Action
              variant="soft"
              icon={copiedPayload ? Check : CopyIcon}
              onPress={() => void handleCopy(savedPayload, 'payload')}
            >
              {copiedPayload ? 'Código EMVCo copiado' : 'Copiar texto EMVCo'}
            </Action>

            <View style={{ ...row, gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Action variant="soft" icon={CameraIcon} onPress={() => void handleOpenCamera()}>{t("Escanear")}</Action>
              </View>
              <View style={{ flex: 1 }}>
                <Action variant="soft" icon={ImageIcon} onPress={() => void handlePickImage()}>
                  Galería
                </Action>
              </View>
            </View>

            <Action variant="plain" onPress={() => setPasteOpen(true)}>
              Pegar otro código Bre-B
            </Action>

            <Action variant="danger" icon={Trash2} onPress={() => setConfirmDelete(true)}>{t("Eliminar QR")}</Action>
          </>
        ) : (
          <Panel style={{ gap: 14 }}>
            <View
              style={{
                ...centered,
                width: 60,
                height: 60,
                borderRadius: 20,
                backgroundColor: c.goodBg,
                borderCurve: 'continuous',
              }}
            >
              <QrCode size={30} color={c.active} />
            </View>
            <Copy kind="section">{t("Agrega tu QR Bre-B")}</Copy>
            <Copy tone="muted">
              Verificamos la firma CRC-16/CCITT-FALSE y extraemos tu llave Bre-B sin alterar el código emitido por tu banco.
            </Copy>
            <Action icon={CameraIcon} onPress={() => void handleOpenCamera()}>
              Escanear con cámara
            </Action>
            <Action variant="soft" icon={ImageIcon} onPress={() => void handlePickImage()}>
              Elegir imagen de galería
            </Action>
            <Action variant="plain" onPress={() => setPasteOpen(true)}>
              Pegar código Bre-B
            </Action>
          </Panel>
        )}
      </View>

      {/* Camera Scanner Modal */}
      <Modal visible={scannerOpen} animationType="slide" onRequestClose={() => setScannerOpen(false)}>
        <View style={{ flex: 1, backgroundColor: '#000000' }}>
          <CameraView
            style={{ flex: 1 }}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => {
              if (scanLock.current || !data) return;
              scanLock.current = true;
              setScannerOpen(false);
              proposePayload(data);
            }}
          />
          <View
            style={{
              position: 'absolute',
              top: safe.top + 14,
              left: 20,
              right: 20,
              ...between,
            }}
          >
            <Copy style={{ color: '#FFFFFF', fontFamily: font.bold }}>{t("Escanea tu QR Bre-B")}</Copy>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cerrar cámara"
              onPress={() => setScannerOpen(false)}
              style={{
                ...centered,
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: 'rgba(0,0,0,0.6)',
              }}
            >
              <X size={22} color="#FFFFFF" />
            </Pressable>
          </View>
        </View>
      </Modal>

      {/* Paste Payload Sheet */}
      <ModalSheet visible={pasteOpen} title="Pegar código Bre-B" onClose={() => setPasteOpen(false)}>
        <Copy kind="caption" tone="muted">
          Pega el texto exacto EMVCo (inicia con 0002, contiene CO.COM.RBM y cierra con 6304 + CRC).
        </Copy>
        <Field
          label="Código EMVCo Bre-B"
          placeholder="000201010211..."
          multiline
          numberOfLines={4}
          value={pasteInput}
          onChangeText={setPasteInput}
          style={{ minHeight: 110, textAlignVertical: 'top' }}
        />
        <Action
          onPress={() => {
            if (proposePayload(pasteInput)) setPasteOpen(false);
          }}
        >{t("Validar QR")}</Action>
      </ModalSheet>

      {/* Confirmation Preview Sheet */}
      <ModalSheet
        visible={pending !== null}
        title={savedPayload ? 'Reemplazar QR Bre-B' : 'Guardar QR Bre-B'}
        onClose={() => setPending(null)}
      >
        {pending && (
          <View style={{ gap: 14 }}>
            <Badge tone="good" label="CRC-16 válido · proveedor Bre-B detectado" />
            <Panel style={{ gap: 6 }}>
              <Copy kind="caption" tone="muted">{t("Comercio")}</Copy>
              <Copy kind="button">{pending.merchant.name || 'No especificado en el QR'}</Copy>
              <Copy kind="caption" tone="muted" style={{ marginTop: 6 }}>{t("Ciudad")}</Copy>
              <Copy>{pending.merchant.city || 'No especificada'}</Copy>
              <Copy kind="caption" tone="muted" style={{ marginTop: 6 }}>{t("Llave Bre-B")}</Copy>
              <Copy selectable style={{ fontFamily: font.bold, fontVariant: ['tabular-nums'] }}>
                {pending.merchant.key || 'No presente en el QR'}
              </Copy>
            </Panel>
            <Action busy={authBusy} onPress={() => void handleConfirmSave()}>
              {savedPayload ? 'Confirmar reemplazo' : 'Guardar QR'}
            </Action>
            <Action variant="plain" onPress={() => setPending(null)}>{t("Cancelar")}</Action>
          </View>
        )}
      </ModalSheet>

      {/* Delete Confirmation Sheet */}
      <ModalSheet visible={confirmDelete} title={t("Eliminar QR Bre-B")} onClose={() => setConfirmDelete(false)}>
        <Copy tone="muted">
          Se borrará el QR guardado de este teléfono. Podrás volver a escanearlo o pegarlo cuando quieras.
        </Copy>
        <Action variant="danger" busy={authBusy} icon={Trash2} onPress={() => void handleDelete()}>{t("Eliminar definitivamente")}</Action>
        <Action variant="plain" onPress={() => setConfirmDelete(false)}>{t("Cancelar")}</Action>
      </ModalSheet>
    </Page>
  );
}
