import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import { router, useFocusEffect } from 'expo-router';
import {
  ScanLine,
  Check,
  ChevronRight,
  Copy as CopyIcon,
  ExternalLink,
  KeyRound,
  LogOut,
  RefreshCw,
  Server,
  Store,
  Webhook,
  type LucideIcon,
} from 'lucide-react-native';
import { brand, font, usePalette } from '@/theme/merchant';
import {
  Copy,
  Header,
  IconButton,
  Notice,
  Page,
  between,
  centered,
  goHome,
  messageOf,
  row,
} from '@/components/merchant-pilot/kit';
import { useFactus } from '@/components/merchant-pilot/factus';
import { useMerchant } from '@/components/merchant-pilot/session';
import { PreferencesPanel } from '@/components/merchant-pilot/preferences';

const simulator = 'https://pay-api-sandbox.factus.com.co/simulator';

function Setting({
  icon: Icon,
  label,
  onPress,
  disabled,
  busy,
  danger,
  navigate,
  external,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  disabled: boolean;
  busy?: boolean;
  danger?: boolean;
  navigate?: boolean;
  external?: boolean;
}) {
  const c = usePalette();
  const color = danger ? c.danger : c.active;
  return (
    <Pressable
      accessibilityRole={external ? 'link' : 'button'}
      accessibilityLabel={label}
      accessibilityHint={external ? 'Se abre en el navegador' : undefined}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        ...row,
        minHeight: 48,
        paddingVertical: 10,
        paddingHorizontal: 6,
        marginHorizontal: -6,
        borderRadius: 10,
        backgroundColor: pressed ? c.subtle : 'transparent',
        opacity: disabled && !busy ? 0.5 : 1,
      })}
    >
      {busy ? <ActivityIndicator color={color} style={{ width: 20 }} /> : <Icon color={color} size={20} />}
      <Copy style={{ flex: 1, fontFamily: font.bold, color }}>{label}</Copy>
      {navigate && <ChevronRight color={c.muted} size={18} />}
      {external && <ExternalLink color={c.muted} size={17} />}
    </Pressable>
  );
}

export default function Settings() {
  const { principal, api, token, signOut, origin, changeServer } = useMerchant();
  const { status, update, refresh } = useFactus();
  const admin = principal.role === 'admin';
  const c = usePalette();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [checkResult, setCheckResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [simulatorError, setSimulatorError] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useFocusEffect(
    useCallback(() => {
      setCheckResult(null);
      setSimulatorError(false);
      setError('');
      void refresh();
    }, [refresh]),
  );

  useEffect(() => {
    if (copyState !== 'copied') return;
    const timer = setTimeout(() => setCopyState('idle'), 2500);
    return () => clearTimeout(timer);
  }, [copyState]);

  async function copyServer() {
    try {
      setCopyState((await Clipboard.setStringAsync(origin)) ? 'copied' : 'failed');
    } catch {
      setCopyState('failed');
    }
  }

  async function run(action: 'check' | 'logout' | 'server' | 'simulator') {
    if (busy) return;
    setBusy(action);
    setError('');
    setCheckResult(null);
    setSimulatorError(false);
    try {
      if (action === 'check') {
        if (!admin) return;
        const next = await api.check(token);
        update(next);
        const ok = next.connection === 'connected';
        setCheckResult({
          ok,
          message: ok
            ? 'Conexión comprobada.'
            : 'No se pudo conectar. Revisa las credenciales de Factus Pay.',
        });
      } else if (action === 'simulator') {
        await Linking.openURL(simulator);
      } else {
        await signOut();
        if (action === 'server') changeServer?.();
      }
    } catch (e) {
      if (action === 'check') setCheckResult({ ok: false, message: messageOf(e) });
      else if (action === 'simulator') setSimulatorError(true);
      else setError(messageOf(e));
    } finally {
      setBusy('');
    }
  }

  const section = { borderTopColor: c.line, borderTopWidth: 1, paddingTop: 16, gap: 8 };
  return (
    <Page>
      <Header back={goHome} title="Configuración" />
      <View style={row}>
        <View style={{ ...centered, width: 46, height: 46, borderRadius: 16, backgroundColor: brand.lime }}>
          <Store color={brand.forest} size={23} />
        </View>
        <View style={{ flex: 1 }}>
          <Copy kind="section" accessibilityRole="header">
            {principal.name || 'Mi negocio'}
          </Copy>
          <Copy tone="muted">{admin ? 'Administrador' : 'Vendedor'}</Copy>
        </View>
      </View>

      <View style={section}>
        <PreferencesPanel />
      </View>
      <View style={section}>
        <Copy kind="section" accessibilityRole="header">Factus Pay</Copy>
        <Copy tone="muted">
          Estás en el entorno de pruebas. Los pagos con estos QR no mueven dinero real.
        </Copy>
        {admin && status ? (
          <>
            <View style={{ ...between, flexWrap: 'wrap' }}>
              <Copy>Conexión</Copy>
              <Copy
                tone={
                  !status.configured
                    ? 'muted'
                    : status.connection === 'connected'
                      ? 'good'
                      : status.connection === 'failed'
                        ? 'danger'
                        : 'muted'
                }
              >
                {!status.configured
                  ? 'Sin configurar'
                  : status.connection === 'connected'
                    ? 'Conectada'
                    : status.connection === 'failed'
                      ? 'Fallida'
                      : 'Sin comprobar'}
              </Copy>
            </View>
            {status.configured && (
              <>
                <View style={{ ...between, flexWrap: 'wrap' }}>
                  <Copy>Webhook</Copy>
                  <Copy tone={status.webhook === 'verified' ? 'good' : 'alert'}>
                    {status.webhook === 'verified' ? 'Verificado' : 'Sin verificar'}
                  </Copy>
                </View>
                {status.webhook !== 'verified' && (
                  <Copy kind="caption" tone="muted">
                    El webhook se verifica cuando Factus avisa de un pago y Rencash lo confirma.
                  </Copy>
                )}
              </>
            )}
            <View>
              {status.configured && (
                <>
                  <Setting
                    icon={RefreshCw}
                    label="Comprobar conexión"
                    disabled={!!busy}
                    busy={busy === 'check'}
                    onPress={() => run('check')}
                  />
                  {!!checkResult && (
                    <Copy
                      accessibilityLiveRegion="polite"
                      kind="caption"
                      tone={checkResult.ok ? 'good' : 'danger'}
                    >
                      {checkResult.message}
                    </Copy>
                  )}
                </>
              )}
              <Setting
                icon={KeyRound}
                label={status.configured ? 'Cambiar credenciales' : 'Conectar Factus Pay'}
                disabled={!!busy}
                navigate
                onPress={() => router.push('/conectar')}
              />
              {status.configured && (
                <Setting
                  icon={Webhook}
                  label="Configurar webhook"
                  disabled={!!busy}
                  navigate
                  onPress={() => router.push('/conectar?webhook=1')}
                />
              )}
            </View>
          </>
        ) : (
          <Copy tone="muted">El administrador del negocio gestiona la conexión y los avisos de pago.</Copy>
        )}
        <Setting
          icon={ScanLine}
          label="Abrir simulador de pagos"
          external
          disabled={!!busy}
          onPress={() => run('simulator')}
        />
        {simulatorError && <Notice>No se pudo abrir el simulador de Factus Pay.</Notice>}
      </View>

      <View style={section}>
        <View style={row}>
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Copy kind="section" accessibilityRole="header">
              Servidor
            </Copy>
            <Copy selectable>{origin}</Copy>
          </View>
          <IconButton
            icon={copyState === 'copied' ? Check : CopyIcon}
            label="Copiar URL del servidor"
            onPress={copyServer}
          />
        </View>
        {copyState !== 'idle' && (
          <Copy
            accessibilityLiveRegion="polite"
            kind="caption"
            tone={copyState === 'copied' ? 'good' : 'danger'}
          >
            {copyState === 'copied'
              ? 'Dirección copiada.'
              : 'Selecciona la dirección para copiarla manualmente.'}
          </Copy>
        )}
        <Copy tone="muted">
          Los datos de tu negocio se guardan en este servidor. Si cambias de celular, usa esta dirección e
          inicia sesión con la misma cuenta.
        </Copy>
        {changeServer && (
          <Setting
            icon={Server}
            label="Cerrar sesión y cambiar servidor"
            disabled={!!busy}
            busy={busy === 'server'}
            onPress={() => run('server')}
          />
        )}
      </View>

      <View style={section}>
        <Notice>{error}</Notice>
        <Setting
          icon={LogOut}
          label="Cerrar sesión"
          danger
          disabled={!!busy}
          busy={busy === 'logout'}
          onPress={() => run('logout')}
        />
        <Copy kind="caption" tone="muted" style={{ textAlign: 'center' }}>
          Rencash{Constants.expoConfig?.version && ' · Versión ' + Constants.expoConfig.version}
        </Copy>
      </View>
    </Page>
  );
}
