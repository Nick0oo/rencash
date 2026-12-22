import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy as CopyIcon,
  KeyRound,
  Mail,
  ShieldCheck,
  Webhook,
} from 'lucide-react-native';
import * as Clipboard from 'expo-clipboard';
import { usePalette } from '@/theme/merchant';
import type { Factus } from './api';
import {
  Action,
  Copy,
  Field,
  Header,
  IconButton,
  Notice,
  Page,
  Panel,
  Steps,
  Waiting,
  between,
  centered,
  messageOf,
  row,
} from './kit';
import { useMerchant } from './session';
import { edition } from '@/shared/edition';

type SetupState = { status: Factus | null; update: (s: Factus) => void; refresh: () => Promise<void> };
const Context = createContext<SetupState | null>(null);
export function useFactus() {
  const ctx = useContext(Context);
  if (!ctx) throw Error('Missing Factus context');
  return ctx;
}

export function FactusProvider({ children }: { children: ReactNode }) {
  const { api, token, principal, signOut } = useMerchant();
  const [status, setStatus] = useState<Factus | null>(null);
  const version = useRef(0);
  const update = useCallback((next: Factus) => {
    version.current++;
    setStatus(next);
  }, []);
  const [error, setError] = useState('');
  const [first, setFirst] = useState<boolean | null>(null);
  const admin = principal.role === 'admin';
  const refresh = useCallback(async () => {
    if (!admin || edition === 'libre') return;
    const request = ++version.current;
    try {
      const next = await api.status(token);
      if (request !== version.current) return;
      setError('');
      setFirst((current) => current ?? !next.configured);
      setStatus(next);
    } catch (e) {
      if (request === version.current) setError(messageOf(e));
    }
  }, [admin, api, token]);
  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);
  if (admin && !status && edition !== 'libre')
    return (
      <Waiting error={error} retry={refresh}>
        {error && (
          <Action variant="plain" onPress={() => void signOut().catch((e) => setError(messageOf(e)))}>
            Cerrar sesión
          </Action>
        )}
      </Waiting>
    );
  return (
    <Context.Provider value={{ status, update, refresh }}>
      {first ? <Setup onDone={() => setFirst(false)} initial /> : children}
    </Context.Provider>
  );
}

function Secret({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(false);
  async function copy() {
    try {
      if (!(await Clipboard.setStringAsync(value))) throw Error();
      setCopied(true);
      setError(false);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError(true);
    }
  }
  return (
    <View style={{ gap: 4 }}>
      <View style={between}>
        <Copy kind="button">{copied ? 'Copiado' : label}</Copy>
        <IconButton icon={copied ? Check : CopyIcon} label={'Copiar ' + label} onPress={copy} />
      </View>
      <Copy selectable kind="caption">
        {value}
      </Copy>
      {error && <Copy tone="danger">Mantén pulsado el texto para copiarlo.</Copy>}
    </View>
  );
}

export function Setup({
  onDone,
  initial = false,
  webhookOnly = false,
}: {
  onDone: () => void;
  initial?: boolean;
  webhookOnly?: boolean;
}) {
  const { token, api } = useMerchant();
  const { status, update } = useFactus();
  const c = usePalette();
  const local = edition === 'local';
  const [step, setStep] = useState(webhookOnly && !local ? 1 : 0);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [callback, setCallback] = useState<{ url: string; key: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  if (!status)
    return (
      <Page>
        <Header back={onDone} />
        <Notice>Solo un administrador puede conectar Factus.</Notice>
      </Page>
    );
  async function run(action: 'credentials' | 'issue') {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      if (action === 'credentials') {
        if (!email.trim() || !password) return setError('Completa el correo y la contraseña de Factus Pay.');
        const saved = await api.credentials(token, email.trim(), password);
        update(saved);
        setPassword('');
        const checked = await api.check(token);
        update(checked);
        if (checked.connection !== 'connected')
          return setError('No pudimos conectar. Revisa el correo y la contraseña de Factus Pay.');
        setEmail('');
        setStep(local ? 2 : 1);
      } else {
        const result = await api.webhook(token);
        setCallback(result);
        update(await api.status(token).catch(() => ({ ...status!, webhook: 'unknown' as const })));
      }
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  const done = () => {
    setCallback(null);
    onDone();
  };
  const Icon = step === 0 ? ShieldCheck : step === 1 ? Webhook : CheckCircle2;
  return (
    <Page compact>
      {initial ? <Header /> : <Header title="Factus Pay" back={done} disabled={busy} />}
      <Steps labels={local ? ['1. Conexión', '2. Listo'] : ['1. Conexión', '2. Webhook', '3. Listo']} index={local && step === 2 ? 1 : step} />
      <View style={{ gap: 12 }}>
        <View style={{ ...centered, width: 56, height: 56, borderRadius: 18, backgroundColor: c.action }}>
          <Icon size={28} color={c.onAction} />
        </View>
        <Copy kind="title" accessibilityRole="header">
          {['Conecta Factus Pay', 'Activa los avisos de pago', 'Todo listo para cobrar'][step]}
        </Copy>
        <Copy tone="muted">
          {local ? (step === 0
            ? 'Usa tu cuenta de pruebas de Factus Pay. Guardamos el token protegido en este teléfono. Al conectar el mismo usuario en otro equipo se cerrará esta conexión.'
            : 'Verificamos el pago con el QR abierto y al regresar a la app. También puedes tocar Verificar pago. Necesitas internet para crear y consultar cobros.') : step === 0
            ? 'Ingresa los datos de tu cuenta de Factus Pay. Las credenciales se guardan cifradas en tu servidor.'
            : step === 1
              ? 'Genera los dos datos aquí. En el panel de Factus Pay, entra en Webhook, pega la URL y la clave y guarda los cambios.'
              : 'Ya puedes crear tu primer QR. El webhook se verificará al recibir y comprobar un pago.'}
        </Copy>
      </View>
      {step === 0 && (
        <>
          <Field
            label="Correo de Factus"
            placeholder="tu@correo.com"
            icon={Mail}
            keyboardType="email-address"
            autoComplete="off"
            value={email}
            onChangeText={setEmail}
          />
          <Field
            label="Contraseña de Factus"
            placeholder="Tu contraseña de Factus Pay"
            icon={KeyRound}
            secureTextEntry
            autoComplete="off"
            value={password}
            onChangeText={setPassword}
          />
          <Notice>{error}</Notice>
          <Action busy={busy} icon={ArrowRight} onPress={() => run('credentials')}>
            Guardar y comprobar
          </Action>
        </>
      )}
      {step === 1 && (
        <>
          <View style={row}>
            <CheckCircle2 size={19} color={c.active} />
            <Copy tone="active">
              {status.connection === 'connected' ? 'Factus conectado' : 'Credenciales guardadas'}
            </Copy>
          </View>
          {callback ? (
            <>
              <Panel>
                <Secret label="URL del webhook" value={callback.url} />
                <View style={{ height: 1, backgroundColor: c.line }} />
                <Secret label="Clave" value={callback.key} />
              </Panel>
              <Copy tone="muted" kind="caption">
                La clave solo se muestra aquí. Cópiala antes de continuar.
              </Copy>
              <Action
                icon={ArrowRight}
                onPress={() => {
                  setCallback(null);
                  setStep(2);
                }}
              >
                Ya guardé los datos
              </Action>
            </>
          ) : (
            <>
              {!initial && (
                <Notice info>
                  Generar una clave nueva invalida la anterior. Actualiza también el webhook en Factus.
                </Notice>
              )}
              <Notice>{error}</Notice>
              <Action
                busy={busy}
                icon={KeyRound}
                onPress={() => {
                  if (!initial && !confirm) setConfirm(true);
                  else void run('issue');
                }}
              >
                {confirm ? 'Confirmar cambio de clave' : 'Generar URL y clave'}
              </Action>
            </>
          )}
        </>
      )}
      {step === 2 && (
        <Action icon={ArrowRight} onPress={done}>
          {initial ? 'Ir al inicio' : 'Finalizar'}
        </Action>
      )}
      {step < 2 && !callback && (
        <Action variant="plain" disabled={busy} onPress={done}>
          {initial ? 'Configurar más tarde' : 'Volver'}
        </Action>
      )}
    </Page>
  );
}
