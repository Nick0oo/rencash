import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { ArrowRight, LockKeyhole, Mail, Square, SquareCheck, Store } from 'lucide-react-native';
import { usePalette } from '@/theme/merchant';
import { usePilot } from '@/components/merchant-pilot/session';
import { Action, Copy, Field, Header, Notice, Page, messageOf } from '@/components/merchant-pilot/kit';
import { ReceiptArt } from '@/components/merchant-pilot/art';

export default function SignIn() {
  const { api, signIn, changeServer, origin } = usePilot();
  const [register, setRegister] = useState(true);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [details, setDetails] = useState(false);
  const Check = accepted ? SquareCheck : Square;
  const colors = usePalette();
  async function submit() {
    if (busy) return;
    if ((register && !name.trim()) || !/^\S+@\S+\.\S+$/.test(email.trim()) || !password)
      return setMessage('Completa los campos y revisa tu correo.');
    if (register && (password.length < 8 || password.length > 128))
      return setMessage('Usa entre 8 y 128 caracteres para tu contraseña.');
    if (register && !accepted) return setMessage('Revisa el uso de tu correo y confirma la autorización.');
    setBusy(true);
    setMessage('');
    let created = false;
    try {
      if (register) {
        const result = await api.register({ merchantName: name.trim(), email: email.trim(), password, consent: 'ren-tech-v1' });
        created = true;
        if (result.registry === 'unavailable') {
          setRegister(false);
          setMessage('Tu cuenta se creó en este servidor. El registro de bienvenida no respondió. Ya puedes iniciar sesión.');
          return;
        }
      }
      await signIn(email.trim(), password);
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (created) {
        setRegister(false);
        setMessage('Tu cuenta quedó creada. Ingresa con tu correo y contraseña.');
      } else
        setMessage(
          status === 409
            ? 'Ya hay una cuenta con este correo. Prueba iniciar sesión.'
            : status === 401
              ? 'Revisa el correo y la contraseña.'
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
          {register ? 'Crea tu cuenta' : 'Qué bueno verte'}
        </Copy>
        <Copy tone="muted">
          {register ? 'Cobra con QR y sigue cada pago de tu negocio.' : 'Ingresa para consultar tus cobros.'}
        </Copy>
      </View>
      <View style={{ gap: 15 }}>
        {register && (
          <Field
            icon={Store}
            label="Nombre del negocio"
            placeholder="Ej. Café del Parque"
            autoCapitalize="words"
            maxLength={160}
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
          value={password}
          onChangeText={setPassword}
          returnKeyType="go"
          onSubmitEditing={submit}
        />
      </View>
      {register && (
        <View style={{ gap: 4 }}>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: accepted }}
            disabled={busy}
            onPress={() => setAccepted(!accepted)}
            style={{ flexDirection: 'row', gap: 10, paddingVertical: 6 }}
          >
            <Check color={accepted ? colors.active : colors.muted} size={23} />
            <Copy kind="caption" style={{ flex: 1 }}>
              Autorizo a Ren tech a guardar mi correo para registrar mi uso de Rencash y enviarme una bienvenida, incluso si uso un servidor propio.
            </Copy>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: details }}
            onPress={() => setDetails(!details)} style={{ paddingLeft: 33, paddingVertical: 8 }}>
            <Copy tone="active" kind="caption">{details ? 'Ocultar aviso' : 'Cómo se usan mis datos'}</Copy>
          </Pressable>
          {details && (
            <Copy selectable kind="caption" tone="muted">
              El registro central guarda el correo, la fecha y la versión del aviso. Tus claves y cobros quedan en el servidor elegido. Si Ren tech lo administra, también consulta cuántos cobros se confirmaron al mes para facturar el servicio. Para consultar, corregir o eliminar tu correo, solicitar una copia de la autorización o retirarla, escribe a Rentechnocol2025@gmail.com.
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
            setAccepted(false);
            setDetails(false);
            setMessage('');
            setPassword('');
          }}
        >
          {register ? 'Ya tengo cuenta · Iniciar sesión' : 'Crear una cuenta'}
        </Action>
        {changeServer && (
          <>
            <Copy kind="caption" tone="muted" style={{ textAlign: 'center' }}>
              {origin}
            </Copy>
            <Action variant="plain" disabled={busy} onPress={changeServer}>
              Cambiar servidor
            </Action>
          </>
        )}
      </View>
    </Page>
  );
}
