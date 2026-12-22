import { useState } from 'react';
import { Alert } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import { getRandomBytes, randomUUID } from 'expo-crypto';
import { getDocumentAsync } from 'expo-document-picker';
import { shareAsync } from 'expo-sharing';
import { Action, Copy, Field, Panel, Notice } from '../merchant-pilot/kit';
import { sales } from './client';
import { limit, pack, unpack } from './archive';

export function Backup({ accountId }: { accountId: string }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function run(action: 'save' | 'share' | 'restore') {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const db = sales(accountId);
      if (action === 'restore') {
        const result = await getDocumentAsync({ copyToCacheDirectory: true });
        if (result.canceled) return;
        const file = new File(result.assets[0].uri);
        if (!file.size || file.size > limit) throw Error();
        const rows = await unpack(accountId, await file.bytes(), password);
        const ok = await new Promise<boolean>((resolve) =>
          Alert.alert(
            '¿Reemplazar todas las ventas?',
            (rows.length === 1 ? 'La copia contiene un cobro.' : 'La copia contiene ' + rows.length + ' cobros.') +
              ' Se perderán los cambios posteriores a la copia.',
            [
              { text: 'Cancelar', style: 'cancel', onPress: () => resolve(false) },
              { text: 'Reemplazar', style: 'destructive', onPress: () => resolve(true) },
            ],
            { cancelable: false },
          ),
        );
        if (!ok) return;
        db.replace(rows);
        setMessage('Ventas restauradas.');
      } else {
        const directory = action === 'save' ? await Directory.pickDirectoryAsync() : Paths.cache;
        const bytes = await pack(accountId, db.all(), password, getRandomBytes(40));
        const mimeType = 'application/octet-stream';
        const file = directory.createFile('Rencash-' + randomUUID() + '.rcl', mimeType);
        await file.write(bytes);
        if (action === 'share') await shareAsync(file.uri, { mimeType });
        else setMessage('Copia guardada en la carpeta que elegiste.');
      }
    } catch {
      setMessage(
        action === 'restore'
          ? 'No se restauró la copia. Revisa la cuenta, la contraseña y el archivo.'
          : 'No se exportó la copia. Revisa la carpeta y el espacio disponible. El límite es 32 MB.',
      );
    } finally {
      setPassword('');
      setBusy(false);
    }
  }
  const disabled = busy || password.trim().length < 10;
  return (
    <Panel>
      <Copy>Copia cifrada de ventas</Copy>
      <Copy>
        Usa al menos 10 caracteres. Guarda la contraseña para restaurar en esta misma cuenta. La
        copia excluye las credenciales de Factus.
      </Copy>
      <Field
        label="Contraseña de la copia"
        secureTextEntry
        maxLength={256}
        editable={!busy}
        value={password}
        onChangeText={setPassword}
      />
      <Action disabled={disabled} onPress={() => void run('save')}>
        Guardar en una carpeta
      </Action>
      <Action variant="soft" disabled={disabled} onPress={() => void run('share')}>
        Compartir copia
      </Action>
      <Action variant="soft" disabled={disabled} onPress={() => void run('restore')}>
        Restaurar copia
      </Action>
      {busy ? (
        <Notice info>Procesando la copia. Puede tardar unos segundos. Mantén la app abierta.</Notice>
      ) : message ? (
        <Notice info>{message}</Notice>
      ) : null}
    </Panel>
  );
}
