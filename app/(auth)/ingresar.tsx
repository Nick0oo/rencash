import { useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { ArrowRight, LockKeyhole, Mail, Phone, Square, SquareCheck, Store } from 'lucide-react-native';
import { usePalette } from '@/theme/merchant';
import { edition, managedOrigin, proContact } from '@/shared/edition';
import { usePilot } from '@/components/merchant-pilot/session';
import { Action, Copy, Field, Header, Notice, Page, messageOf } from '@/components/merchant-pilot/kit';
import { ReceiptArt } from '@/components/merchant-pilot/art';
import { normalizeColombianMobile } from '@/components/merchant-pilot/phone';

const pro = edition === 'pro';
const confirmReport = 'Confirma tu número en Configuración para activar el reporte de WhatsApp.';

export default function SignIn() {
  const { api, signIn, origin } = usePilot();
  const managed = pro && origin === managedOrigin;
  const [register, setRegister] = useState(!managed);
  const [activation, setActivation] = useState('');
  const [needsActivation, setNeedsActivation] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [dailyReport, setDailyReport] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [details, setDetails] = useState(false);
  const Check = accepted ? SquareCheck : Square;
  const ReportCheck = dailyReport ? SquareCheck : Square;
  const colors = usePalette();
  async function submit() {
    if (busy) return;
    if ((register && !name.trim()) || !/^\S+@\S+\.\S+$/.test(email.trim()) || !password)
      return setMessage('Completa los campos y revisa tu correo.');
    if (register && (password.length < 8 || password.length > 128))
      return setMessage('Usa entre 8 y 128 caracteres para tu contraseña.');
    const ownerPhone = register && pro ? normalizeColombianMobile(phone) : null;
    if (register && managed && !activation.trim()) return setMessage('Escribe el código de activación que te entregó Rencash.');
    if (register && pro && !ownerPhone) return setMessage('Ingresa un celular colombiano válido del dueño del negocio.');
    if (register && !accepted) return setMessage('Revisa el uso de tu correo y confirma la autorización.');
    setBusy(true);
    setMessage('');
    let created = false;
    try {
      if (register) {
        const account = {
          ...(managed ? { activationCode: activation.trim() } : {}),
          merchantName: name.trim(),
          email: email.trim(),
          password,
          consent: 'ren-tech-v1' as const,
        };
        const result = await api.register(ownerPhone ? { ...account, ownerPhone, dailyReport } : account);
        created = true;
        setActivation('');
        setPhone('');
        setDailyReport(false);
        if (result.registry === 'unavailable') {
          setRegister(false);
          const next = pro ? 'Tu cuenta quedó creada. El registro central del correo no respondió. Ya puedes iniciar sesión.'
            : 'La cuenta está lista en este teléfono. Puedes entrar sin conexión. Reintentaremos registrar tu correo al iniciar sesión durante los próximos siete días.';
          setMessage(ownerPhone && dailyReport ? `${next} ${confirmReport}` : next);
          return;
        }
      }
      await signIn(email.trim(), password, managed && !register ? activation.trim() : undefined);
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (managed && !register && status === 403) {
        setNeedsActivation(true);
        setMessage('Para activar esta cuenta, contrata Pro por WhatsApp e ingresa el código que te entreguemos.');
        return;
      }
      if (created) {
        setRegister(false);
        const next = 'Tu cuenta quedó creada. Ingresa con tu correo y contraseña.';
        setMessage(ownerPhone && dailyReport ? `${next} ${confirmReport}` : next);
      } else
        setMessage(
          status === 409
            ? 'Ya hay una cuenta con este correo. Prueba iniciar sesión.'
            : status === 401
              ? 'Revisa el correo y la contraseña.'
              : ownerPhone && e instanceof SyntaxError
                ? 'No pudimos confirmar el registro. Intenta iniciar sesión con tu correo y contraseña.'
                : messageOf(e),
        );
    } finally {
      setBusy(false);
    }
  }
  return (
    <Page compact>
      <Header />
      <ReceiptArt height={register ? 84 : 165} />
      <View style={{ gap: 7 }}>
        <Copy kind="title" accessibilityRole="header">
          {managed ? register ? 'Activa tu cuenta Pro' : 'Ingresa a Rencash Pro' : register ? 'Crea tu cuenta' : 'Qué bueno verte'}
        </Copy>
        <Copy tone="muted">
          {managed
            ? register
              ? 'Usa el correo y el código de activación que acordaste con nuestro equipo.'
              : 'Servicio de pago administrado por Rencash. Ingresa con tu cuenta o solicita la activación por WhatsApp.'
            : register && !pro
            ? 'Tu cuenta se crea en este teléfono y tus cobros quedan solo en el dispositivo. Ren tech registra tu correo y tu autorización.'
            : register
              ? 'Cobra con QR y sigue cada pago de tu negocio.'
              : 'Ingresa para consultar tus cobros.'}
        </Copy>
      </View>
      <View style={{ gap: 15 }}>
        {managed && (register || needsActivation) && (
          <Field
            icon={LockKeyhole}
            label="Código de activación de Pro"
            placeholder="Pega el código que te entregamos"
            value={activation}
            onChangeText={setActivation}
            editable={!busy}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={96}
          />
        )}
        {register && (
          <Field
            icon={Store}
            label="Nombre del negocio"
            placeholder="Ej. Café del Parque"
            autoCapitalize="words"
            maxLength={160}
            editable={!busy}
            value={name}
            onChangeText={setName}
          />
        )}
        <Field
          icon={Mail}
          label="Correo electrónico"
          keyboardType="email-address"
          autoComplete="email"
          maxLength={254}
          editable={!busy}
          placeholder="tu@correo.com"
          value={email}
          onChangeText={setEmail}
        />
        <Field
          icon={LockKeyhole}
          label="Contraseña"
          secureTextEntry
          autoComplete={register ? 'new-password' : 'current-password'}
          placeholder={register ? 'Mínimo 8 caracteres' : 'Tu contraseña'}
          editable={!busy}
          value={password}
          onChangeText={setPassword}
          returnKeyType={register ? 'done' : 'go'}
          onSubmitEditing={register ? undefined : submit}
        />
        {register && pro && (
          <Field
            icon={Phone}
            label="Celular colombiano del dueño"
            keyboardType="phone-pad"
            autoComplete="tel"
            editable={!busy}
            maxLength={32}
            placeholder="Ej. +57 300 123 4567"
            value={phone}
            onChangeText={setPhone}
          />
        )}
      </View>
      {register && (
        <View style={{ gap: 4 }}>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: accepted, disabled: busy }}
            disabled={busy}
            onPress={() => setAccepted(!accepted)}
            style={{ flexDirection: 'row', gap: 10, minHeight: 48, paddingVertical: 8 }}
          >
            <Check color={accepted ? colors.active : colors.muted} size={23} />
            <Copy kind="caption" style={{ flex: 1 }}>
              Autorizo a Ren tech a guardar mi correo para registrar mi uso de Rencash y enviarme una bienvenida.
            </Copy>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: details }}
            onPress={() => setDetails(!details)} style={{ paddingLeft: 33, minHeight: 48, justifyContent: 'center' }}>
            <Copy tone="active" kind="caption">{details ? 'Ocultar aviso' : 'Cómo se usan mis datos'}</Copy>
          </Pressable>
          {details && (
            <Copy selectable kind="caption" tone="muted">
              El registro central guarda el correo, la fecha y la versión del aviso.{' '}
              {managed
                ? 'Ren tech administra tu cuenta, tu celular y tus cobros. Consulta la cantidad de cobros confirmados al mes para facturar el servicio.'
                : pro
                ? 'Tu cuenta, el celular y los cobros quedan en el servidor elegido. Si Ren tech lo administra, también consulta cuántos cobros se confirmaron al mes para facturar el servicio.'
                : 'El nombre y los cobros se guardan en este teléfono. Si falla el registro, volveremos a enviar tu correo al entrar durante los siguientes siete días.'}{' '}
              Para consultar, corregir o eliminar tu correo, solicitar una copia de la autorización o retirarla, escribe a Rentechnocol2025@gmail.com.
            </Copy>
          )}
        </View>
      )}
      {register && pro && (
        <View style={{ gap: 4 }}>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: dailyReport, disabled: busy }}
            disabled={busy}
            onPress={() => setDailyReport(!dailyReport)}
            style={{ flexDirection: 'row', gap: 10, minHeight: 48, paddingVertical: 8 }}
          >
            <ReportCheck color={dailyReport ? colors.active : colors.muted} size={23} />
            <Copy kind="caption" style={{ flex: 1 }}>
              Autorizo recibir por WhatsApp el resumen de los cobros de ayer a las 8:00 a. m., hora de Colombia. Es opcional y puedo desactivarlo en Configuración. No recibiré avisos por cada venta.
            </Copy>
          </Pressable>
          {dailyReport && (
            <Copy kind="caption" tone="muted" style={{ paddingLeft: 33 }} accessibilityLiveRegion="polite">
              {confirmReport}
            </Copy>
          )}
        </View>
      )}
      <Notice>{message}</Notice>
      <View style={{ gap: 6 }}>
        <Action icon={ArrowRight} busy={busy} onPress={submit}>
          {register ? 'Crear cuenta' : 'Iniciar sesión'}
        </Action>
        <Action
          variant="plain"
          disabled={busy}
          onPress={() => {
            setRegister(!register);
            setNeedsActivation(false);
            setAccepted(false);
            setDailyReport(false);
            setDetails(false);
            setMessage('');
            setPassword('');
            setActivation('');
            setPhone('');
          }}
        >
          {register ? 'Ya tengo cuenta · Iniciar sesión' : managed ? 'Tengo un código de activación' : 'Crear una cuenta'}
        </Action>
        {managed && (
          <Action variant="plain" icon={Phone} disabled={busy}
            onPress={() => Linking.openURL(proContact).catch(() => setMessage('Escríbenos por WhatsApp al +57 313 846 7773.'))}>
            Contratar Pro por WhatsApp
          </Action>
        )}
      </View>
    </Page>
  );
}
