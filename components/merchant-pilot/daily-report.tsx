import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { KeyRound, Phone } from 'lucide-react-native';
import type { DailyReportStatus } from '@/components/merchant-pilot/api';
import { Action, Copy, Field, Notice } from '@/components/merchant-pilot/kit';
import { normalizeColombianMobile } from '@/components/merchant-pilot/phone';
import { useMerchant } from '@/components/merchant-pilot/session';

type Operation = 'save' | 'enable' | 'disable' | 'send' | 'verify';

function reportError(error: unknown, operation?: Operation) {
  const status = (error as { status?: number } | null)?.status;
  if (status === 401 || status === 403) return 'Revisa tu sesión de administrador e inténtalo de nuevo.';
  if (status === 404 || status === 503 || !operation)
    return 'El reporte por WhatsApp no está disponible en este momento.';
  if (status === 429) return 'Espera unos minutos antes de volver a solicitar un código.';
  if (operation === 'verify') {
    if (status === 400) return 'El código es incorrecto. Revisa el mensaje de WhatsApp.';
    if (status === 409) return 'El código ya no está vigente. Solicita otro código por WhatsApp.';
  }
  if (status === 409) return 'El estado del reporte cambió. Actualiza e inténtalo de nuevo.';
  return 'No se pudo completar la acción. Intenta de nuevo.';
}

export function DailyReport() {
  const { api, token } = useMerchant();
  const [report, setReport] = useState<DailyReportStatus | null>(null);
  const [revision, setRevision] = useState(0);
  const [phoneDraft, setPhoneDraft] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [operation, setOperation] = useState<Operation | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const pending = useRef(false);

  useEffect(() => {
    let active = true;
    void api.getDailyReport(token).then(
      (result) => {
        if (active) setReport(result);
      },
      (failure: unknown) => {
        if (active) setError(reportError(failure));
      },
    );
    return () => {
      active = false;
    };
  }, [api, token, revision]);

  function reload() {
    setReport(null);
    setError('');
    setRevision((previous) => previous + 1);
  }

  async function run(next: Operation, action: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setOperation(next);
    setError('');
    setInfo('');
    try {
      await action();
    } catch (failure) {
      setError(reportError(failure, next));
    } finally {
      pending.current = false;
      setOperation(null);
    }
  }

  function savePhone() {
    if (!report || phoneDraft === null || pending.current) return;
    const ownerPhone = normalizeColombianMobile(phoneDraft);
    if (!ownerPhone) {
      setError('Ingresa un celular colombiano válido.');
      return;
    }
    void run('save', async () => {
      setReport(await api.putDailyReport(token, { ownerPhone, dailyReport: report.dailyReport }));
      setPhoneDraft(null);
      setCode('');
      setInfo('Celular guardado.');
    });
  }

  function changeAuthorization(dailyReport: boolean) {
    if (!report) return;
    void run(dailyReport ? 'enable' : 'disable', async () => {
      setReport(await api.putDailyReport(token, { ownerPhone: report.ownerPhone, dailyReport }));
      setCode('');
    });
  }

  function sendCode() {
    void run('send', async () => {
      await api.requestDailyReportCode(token);
      setCode('');
      setInfo('Solicitamos el código. Revisa WhatsApp.');
    });
  }

  function verifyCode() {
    if (pending.current) return;
    if (!/^\d{6}$/.test(code)) {
      setError('Ingresa los seis dígitos del código de WhatsApp.');
      return;
    }
    void run('verify', async () => {
      await api.verifyDailyReportCode(token, code);
      setCode('');
      reload();
    });
  }

  const busy = operation !== null;
  const needsVerification = report?.available && report.dailyReport && !!report.ownerPhone && !report.verified;
  const canRefresh = error ? phoneDraft === null : report?.available === false;

  return (
    <View style={{ gap: 8 }}>
      <Copy kind="section" accessibilityRole="header">Reporte diario por WhatsApp</Copy>
      <Copy tone="muted">
        Recibe el resumen de los cobros de ayer a las 8:00 a. m., hora de Colombia.
        La autorización es opcional y puedes desactivarla aquí. No se envían avisos por cada venta.
      </Copy>
      {!report && !error && (
        <Copy tone="muted" accessibilityLiveRegion="polite">Consultando estado…</Copy>
      )}
      {report && (
        <>
          <Copy>{report.ownerPhone ? `Celular terminado en ${report.ownerPhone.slice(-4)}` : 'Aún no has guardado un celular.'}</Copy>
          <Copy tone="muted" accessibilityLiveRegion="polite">
            {!report.dailyReport
              ? 'Reporte desactivado.'
              : !report.verified
                ? 'Confirma el celular para activar el reporte.'
                : report.available ? 'Celular verificado. Reporte activo.' : 'Celular verificado. Autorización guardada.'}
          </Copy>
          {!report.available && <Notice info>El envío por WhatsApp no está disponible en este momento.</Notice>}
          {phoneDraft !== null ? (
            <>
              <Field
                icon={Phone}
                label="Celular colombiano del dueño"
                keyboardType="phone-pad"
                placeholder="Ej. +57 300 123 4567"
                maxLength={32}
                editable={!busy}
                value={phoneDraft}
                onChangeText={setPhoneDraft}
              />
              <Action busy={operation === 'save'} disabled={busy && operation !== 'save'} onPress={savePhone}>
                Guardar celular
              </Action>
              <Action
                variant="plain"
                disabled={busy}
                onPress={() => {
                  setPhoneDraft(null);
                  setError('');
                }}
              >
                Cancelar
              </Action>
            </>
          ) : (
            <>
              <Action
                variant="soft"
                disabled={busy}
                onPress={() => {
                  setPhoneDraft('');
                  setError('');
                  setInfo('');
                }}
              >
                {report.ownerPhone ? 'Cambiar celular' : 'Añadir celular'}
              </Action>
              {report.dailyReport ? (
                <Action
                  variant="plain"
                  busy={operation === 'disable'}
                  disabled={busy && operation !== 'disable'}
                  onPress={() => changeAuthorization(false)}
                >
                  Desactivar reporte
                </Action>
              ) : report.available && report.ownerPhone ? (
                <Action
                  busy={operation === 'enable'}
                  disabled={busy && operation !== 'enable'}
                  onPress={() => changeAuthorization(true)}
                >
                  Autorizar reporte
                </Action>
              ) : null}
              {needsVerification && (
                <>
                  <Action
                    variant="soft"
                    busy={operation === 'send'}
                    disabled={busy && operation !== 'send'}
                    onPress={sendCode}
                  >
                    Solicitar código por WhatsApp
                  </Action>
                  <Field
                    icon={KeyRound}
                    label="Código de WhatsApp (6 dígitos)"
                    keyboardType="number-pad"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={code}
                    onChangeText={(value) => setCode(value.replace(/\D/g, ''))}
                    editable={!busy}
                    returnKeyType="done"
                    onSubmitEditing={verifyCode}
                  />
                  <Action
                    busy={operation === 'verify'}
                    disabled={(busy && operation !== 'verify') || code.length !== 6}
                    onPress={verifyCode}
                  >
                    Verificar celular
                  </Action>
                </>
              )}
            </>
          )}
        </>
      )}
      <Notice>{error}</Notice>
      <Notice info>{info}</Notice>
      {canRefresh && (
        <Action
          variant="plain"
          disabled={busy}
          onPress={() => {
            setInfo('');
            setCode('');
            reload();
          }}
        >
          Actualizar estado
        </Action>
      )}
    </View>
  );
}
