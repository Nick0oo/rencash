import { useCallback, useEffect, useState } from 'react';
import { PermissionsAndroid, Platform, Pressable, View } from 'react-native';
import {
  Bluetooth as BluetoothIcon,
  BluetoothConnected,
  BluetoothOff,
  Check,
  History,
  KeyRound,
  Radio,
  RefreshCw,
  ShieldCheck,
  Square,
  Unlink,
  Volume2,
} from 'lucide-react-native';
import {
  EMPTY_BLUETOOTH_STATE,
  formatPairingCode,
  generatePairingCode,
  getBluetoothState,
  isLibreBluetoothAvailable,
  isValidBluetoothAddress,
  isValidPairingCode,
  listBondedDevices,
  normalizePairingCode,
  requestHistory,
  sendHistory,
  startEmitter,
  startSpeaker,
  stopBluetooth,
  subscribeBluetoothState,
  unpairBluetooth,
  type BluetoothConnectionState,
  type BluetoothRole,
  type BluetoothStateSnapshot,
  type BondedDevice,
} from '@/modules/libre-bluetooth';
import {
  Action,
  Copy,
  Field,
  IconButton,
  Notice,
  Panel,
  between,
  centered,
  messageOf,
  row,
} from '@/components/merchant-pilot/kit';
import { font, usePalette } from '@/theme/merchant';

const CONNECTION_LABEL: Record<BluetoothConnectionState, string> = {
  idle: 'Inactivo',
  listening: 'Esperando parlante',
  connecting: 'Conectando',
  handshaking: 'Verificando código',
  connected: 'Conectado',
  disconnected: 'Sin conexión',
  unauthorized: 'Código rechazado',
};

function connectionTone(
  connection: BluetoothConnectionState,
): 'good' | 'alert' | 'danger' | 'muted' {
  if (connection === 'connected') return 'good';
  if (connection === 'unauthorized') return 'danger';
  if (connection === 'listening' || connection === 'connecting' || connection === 'handshaking') {
    return 'alert';
  }
  return 'muted';
}

export function Bluetooth() {
  const c = usePalette();
  const available = isLibreBluetoothAvailable();

  const [state, setState] = useState<BluetoothStateSnapshot>(EMPTY_BLUETOOTH_STATE);
  const [devices, setDevices] = useState<BondedDevice[]>([]);
  const [draftRole, setDraftRole] = useState<Exclude<BluetoothRole, 'off'>>('emitter');
  const [selectedAddress, setSelectedAddress] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const refresh = useCallback(async () => {
    if (!available) return;
    try {
      const next = await getBluetoothState();
      setState(next);
      if (next.role === 'emitter' || next.role === 'speaker') {
        setDraftRole(next.role);
      }
      if (next.peerAddress) {
        setSelectedAddress(next.peerAddress);
      }
      if (next.role === 'emitter' && next.pairingCode) {
        setCodeInput(next.pairingCode);
      }
      if (next.hasBluetoothPermission) {
        const bonded = await listBondedDevices();
        setDevices(bonded);
      } else {
        setDevices([]);
      }
    } catch (e) {
      setError(messageOf(e));
    }
  }, [available]);

  useEffect(() => {
    if (!available) return;
    void Promise.resolve().then(refresh);
    return subscribeBluetoothState((next) => {
      setState(next);
      if (next.role === 'off') {
        setCodeInput('');
      }
    });
  }, [available, refresh]);

  useEffect(() => {
    if (!available || draftRole !== 'emitter' || codeInput.length === 6) return;
    let cancelled = false;
    void generatePairingCode()
      .then((code) => {
        if (!cancelled) setCodeInput(code);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [available, draftRole, codeInput.length]);

  async function requestPermissions() {
    if (Platform.OS !== 'android') return;
    setBusy('permissions');
    setError('');
    setInfo('');
    try {
      const api = typeof Platform.Version === 'number' ? Platform.Version : Number(Platform.Version);
      const perms: Parameters<typeof PermissionsAndroid.requestMultiple>[0] = [];
      if (api >= 31 && PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT) {
        perms.push(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT);
      }
      if (api >= 33 && PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS) {
        perms.push(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      }
      if (perms.length > 0) {
        await PermissionsAndroid.requestMultiple(perms);
      }
      await refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy('');
    }
  }

  async function regenerateCode() {
    setBusy('code');
    setError('');
    try {
      const nextCode = await generatePairingCode();
      setCodeInput(nextCode);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy('');
    }
  }

  async function handleStart() {
    if (busy) return;
    setError('');
    setInfo('');

    const peer = devices.find((d) => d.address === selectedAddress);
    const peerAddress = peer?.address ?? selectedAddress;
    const peerName = peer?.name ?? state.peerName ?? 'Dispositivo Bluetooth';
    const cleanCode = normalizePairingCode(codeInput);

    if (!isValidBluetoothAddress(peerAddress)) {
      setError('Selecciona el teléfono emparejado que deseas autorizar.');
      return;
    }
    if (!isValidPairingCode(cleanCode)) {
      setError('Ingresa un código de autorización de 6 dígitos.');
      return;
    }

    setBusy('start');
    try {
      const next =
        draftRole === 'emitter'
          ? await startEmitter(peerAddress, peerName, cleanCode)
          : await startSpeaker(peerAddress, peerName, cleanCode);
      setState(next);
      setInfo(
        draftRole === 'emitter'
          ? 'Emisor activo. Ingresa el mismo código de 6 dígitos en el teléfono parlante.'
          : 'Conectando con el emisor autorizado…',
      );
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy('');
    }
  }

  async function handleSyncHistory() {
    if (busy) return;
    setBusy('history');
    setError('');
    setInfo('');
    try {
      if (state.role === 'emitter') {
        const res = await sendHistory();
        setInfo(
          res.sent > 0
            ? `Se enviaron ${res.sent} abono(s) verificados al parlante.`
            : 'No hay abonos verificados locales para enviar.',
        );
      } else if (state.role === 'speaker') {
        const ok = await requestHistory();
        setInfo(
          ok
            ? 'Solicitud de historial enviada al emisor.'
            : 'Conecta primero con el emisor para pedir el historial.',
        );
      }
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy('');
    }
  }

  async function handleStop() {
    if (busy) return;
    setBusy('stop');
    setError('');
    setInfo('');
    try {
      const next = await stopBluetooth();
      setState(next);
      setInfo('Enlace Bluetooth detenido.');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy('');
    }
  }

  async function handleUnpair() {
    if (busy) return;
    setBusy('unpair');
    setError('');
    setInfo('');
    try {
      const next = await unpairBluetooth();
      setState(next);
      setSelectedAddress('');
      setCodeInput('');
      setInfo('Dispositivo desvinculado y autorización borrada.');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy('');
    }
  }

  if (!available) {
    return (
      <View style={{ gap: 12 }}>
        <View style={row}>
          <BluetoothOff size={20} color={c.muted} />
          <Copy kind="section" accessibilityRole="header">
            Parlante Bluetooth
          </Copy>
        </View>
        <Copy tone="muted">
          El parlante de otro teléfono y el envío de historial por Bluetooth están disponibles en la
          edición Android de Rencash Libre.
        </Copy>
      </View>
    );
  }

  const isConnected = state.connection === 'connected';
  const HeaderIcon = isConnected
    ? BluetoothConnected
    : state.adapterEnabled
      ? BluetoothIcon
      : BluetoothOff;

  return (
    <View style={{ gap: 14 }}>
      <View style={between}>
        <View style={row}>
          <HeaderIcon size={20} color={isConnected ? c.good : c.active} />
          <Copy kind="section" accessibilityRole="header">
            Parlante Bluetooth
          </Copy>
        </View>
        <Copy
          kind="caption"
          tone={connectionTone(state.connection)}
          style={{ fontFamily: font.bold }}
        >
          {CONNECTION_LABEL[state.connection]}
        </Copy>
      </View>

      <Copy tone="muted">
        Usa otro teléfono emparejado como parlante o envía tu historial de abonos verificados por
        enlace Bluetooth cifrado.
      </Copy>

      {!state.sessionActive && (
        <Notice>
          No hay una sesión activa de Rencash Libre. El enlace Bluetooth se desactiva
          automáticamente al cerrar o cambiar de sesión.
        </Notice>
      )}

      {!state.hasBluetoothPermission ? (
        <Panel>
          <Copy style={{ fontFamily: font.bold }}>Permisos modernos de Android</Copy>
          <Copy tone="muted">
            Necesitamos permiso de dispositivos Bluetooth cercanos y notificaciones para mantener el
            servicio activo con botones de detener y desvincular.
          </Copy>
          <Action
            icon={ShieldCheck}
            busy={busy === 'permissions'}
            disabled={!!busy}
            onPress={requestPermissions}
          >
            Permitir Bluetooth y avisos
          </Action>
        </Panel>
      ) : !state.adapterEnabled ? (
        <Panel>
          <Notice>
            Enciende el Bluetooth y empareja ambos teléfonos en los ajustes de Android antes de
            autorizarlos aquí.
          </Notice>
          <Action variant="soft" icon={RefreshCw} disabled={!!busy} onPress={refresh}>
            Comprobar de nuevo
          </Action>
        </Panel>
      ) : state.running ? (
        <Panel>
          <View style={between}>
            <Copy style={{ fontFamily: font.bold }}>
              {state.role === 'emitter' ? 'Modo emisor (caja)' : 'Modo parlante'}
            </Copy>
            <Copy kind="caption" tone="muted">
              {state.peerName ?? 'Dispositivo autorizado'}
            </Copy>
          </View>

          {state.role === 'emitter' && state.pairingCode && (
            <View
              style={{
                padding: 14,
                borderRadius: 14,
                backgroundColor: c.subtle,
                alignItems: 'center',
                gap: 4,
              }}
            >
              <Copy kind="caption" tone="muted">
                Código de autorización mutua
              </Copy>
              <Copy
                selectable
                style={{ fontFamily: font.heavy, fontSize: 28, letterSpacing: 4 }}
              >
                {formatPairingCode(state.pairingCode)}
              </Copy>
              <Copy kind="caption" tone="muted">
                Ingrésalo en el teléfono parlante para confirmar el vínculo.
              </Copy>
            </View>
          )}

          <View style={{ ...between, flexWrap: 'wrap' }}>
            <Copy kind="caption" tone="muted">
              {state.role === 'emitter'
                ? `Enviados: ${state.sentCount}`
                : `Recibidos: ${state.receivedCount}`}
            </Copy>
            {state.droppedCount > 0 && (
              <Copy kind="caption" tone="alert">
                Rechazados: {state.droppedCount}
              </Copy>
            )}
          </View>

          <Action
            icon={History}
            busy={busy === 'history'}
            disabled={!!busy || !isConnected}
            onPress={handleSyncHistory}
          >
            {state.role === 'emitter' ? 'Enviar historial verificado' : 'Pedir historial al emisor'}
          </Action>

          <View style={{ ...row, gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Action
                variant="soft"
                icon={Square}
                busy={busy === 'stop'}
                disabled={!!busy}
                onPress={handleStop}
              >
                Detener
              </Action>
            </View>
            <View style={{ flex: 1 }}>
              <Action
                variant="danger"
                icon={Unlink}
                busy={busy === 'unpair'}
                disabled={!!busy}
                onPress={handleUnpair}
              >
                Desvincular
              </Action>
            </View>
          </View>
        </Panel>
      ) : (
        <Panel>
          <View style={{ gap: 8 }}>
            <Copy style={{ fontFamily: font.bold, fontSize: 14 }}>1. Elige el rol de este teléfono</Copy>
            <View accessibilityRole="radiogroup" style={{ ...row, gap: 10 }}>
              {(
                [
                  ['emitter', 'Emisor (Caja)', Radio],
                  ['speaker', 'Parlante', Volume2],
                ] as const
              ).map(([roleKey, label, Icon]) => {
                const selected = draftRole === roleKey;
                return (
                  <Pressable
                    key={roleKey}
                    accessibilityRole="radio"
                    accessibilityLabel={label}
                    aria-checked={selected}
                    onPress={() => {
                      setDraftRole(roleKey);
                      setError('');
                      setInfo('');
                      if (roleKey === 'speaker') setCodeInput('');
                    }}
                    style={({ pressed }) => ({
                      flex: 1,
                      padding: 12,
                      borderRadius: 14,
                      borderWidth: 1.5,
                      borderColor: selected ? c.active : c.line,
                      backgroundColor: selected ? c.goodBg : c.subtle,
                      gap: 6,
                      opacity: pressed ? 0.78 : 1,
                    })}
                  >
                    <View style={between}>
                      <Icon size={18} color={selected ? c.active : c.muted} />
                      {selected && (
                        <View
                          style={{
                            ...centered,
                            width: 20,
                            height: 20,
                            borderRadius: 10,
                            backgroundColor: c.action,
                          }}
                        >
                          <Check size={12} strokeWidth={3} color={c.onAction} />
                        </View>
                      )}
                    </View>
                    <Copy
                      kind="caption"
                      tone={selected ? 'active' : 'ink'}
                      style={{ fontFamily: font.bold }}
                    >
                      {label}
                    </Copy>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={{ gap: 8 }}>
            <View style={between}>
              <Copy style={{ fontFamily: font.bold, fontSize: 14 }}>
                2. Autoriza un teléfono emparejado
              </Copy>
              <IconButton
                label="Actualizar dispositivos Bluetooth emparejados"
                icon={RefreshCw}
                disabled={!!busy}
                onPress={refresh}
              />
            </View>

            {devices.length === 0 ? (
              <Copy kind="caption" tone="muted">
                No vemos teléfonos emparejados. Empareja ambos equipos primero en los ajustes
                Bluetooth de Android y pulsa actualizar.
              </Copy>
            ) : (
              <View style={{ gap: 8 }}>
                {devices.map((device) => {
                  const selected = selectedAddress === device.address;
                  return (
                    <Pressable
                      key={device.address}
                      accessibilityRole="radio"
                      accessibilityLabel={device.name}
                      aria-checked={selected}
                      onPress={() => setSelectedAddress(device.address)}
                      style={({ pressed }) => ({
                        ...between,
                        paddingVertical: 12,
                        paddingHorizontal: 14,
                        borderRadius: 14,
                        borderWidth: 1.3,
                        borderColor: selected ? c.active : c.line,
                        backgroundColor: selected ? c.goodBg : c.surface,
                        opacity: pressed ? 0.78 : 1,
                      })}
                    >
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Copy style={{ fontFamily: font.bold }} numberOfLines={1}>
                          {device.name}
                        </Copy>
                        <Copy kind="caption" tone="muted">
                          {device.address}
                        </Copy>
                      </View>
                      {selected && <Check size={18} color={c.active} />}
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>

          {draftRole === 'emitter' ? (
            <View style={{ gap: 8 }}>
              <View style={between}>
                <Copy style={{ fontFamily: font.bold, fontSize: 14 }}>
                  3. Código de autorización (6 dígitos)
                </Copy>
                <IconButton
                  label="Generar nuevo código de autorización"
                  icon={RefreshCw}
                  disabled={!!busy}
                  onPress={regenerateCode}
                />
              </View>
              <View
                style={{
                  padding: 12,
                  borderRadius: 14,
                  backgroundColor: c.subtle,
                  alignItems: 'center',
                }}
              >
                <Copy
                  selectable
                  style={{ fontFamily: font.heavy, fontSize: 26, letterSpacing: 4 }}
                >
                  {codeInput ? formatPairingCode(codeInput) : '------'}
                </Copy>
              </View>
            </View>
          ) : (
            <Field
              label="3. Código mostrado en el teléfono emisor"
              icon={KeyRound}
              keyboardType="number-pad"
              maxLength={7}
              placeholder="Ej. 482915"
              value={codeInput}
              onChangeText={(text) => setCodeInput(normalizePairingCode(text))}
            />
          )}

          <Action
            icon={ShieldCheck}
            busy={busy === 'start'}
            disabled={!!busy || !state.sessionActive || devices.length === 0}
            onPress={handleStart}
          >
            {draftRole === 'emitter'
              ? 'Autorizar y activar emisor'
              : 'Autorizar y conectar parlante'}
          </Action>

          {state.peerAddress && (
            <Action
              variant="danger"
              icon={Unlink}
              busy={busy === 'unpair'}
              disabled={!!busy}
              onPress={handleUnpair}
            >
              Desvincular equipo guardado
            </Action>
          )}
        </Panel>
      )}

      {state.lastError ? <Notice>{state.lastError}</Notice> : null}
      {error ? <Notice>{error}</Notice> : null}
      {info ? <Notice info>{info}</Notice> : null}

      <Copy kind="caption" tone="muted">
        Solo se transmiten abonos verificados (monto COP, hora, app e identificador) por enlace
        Bluetooth emparejado y cifrado. Nunca se envían textos, cuentas ni claves.
      </Copy>
    </View>
  );
}
