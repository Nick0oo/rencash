// The default remains the server-backed installation. The edition is fixed at build time.
module.exports = ({ config }) => {
  const edition = process.env.RENCASH_EDITION || 'pro';
  if (!['pro', 'local', 'libre'].includes(edition)) throw Error('Unknown RENCASH_EDITION');
  const libre = edition === 'libre';
  const label = { pro: 'Pro', local: 'Local', libre: 'Libre' }[edition];
  const id = edition === 'pro' ? config.android.package : 'com.rencash.' + edition;
  const scheme = edition === 'pro' ? config.scheme : 'rencash-' + edition;
  const blocked = ['RECORD_AUDIO', 'READ_MEDIA_AUDIO', 'READ_MEDIA_VIDEO', 'READ_MEDIA_IMAGES',
    'READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE', 'SYSTEM_ALERT_WINDOW'];
  if (!libre) blocked.push('CAMERA', 'READ_CONTACTS', 'USE_BIOMETRIC', 'USE_FINGERPRINT',
    'BLUETOOTH_CONNECT', 'BLUETOOTH_SCAN', 'BLUETOOTH_ADVERTISE');
  return {
    ...config, name: 'Rencash ' + label, scheme,
    extra: { ...config.extra, edition },
    ios: { ...config.ios, bundleIdentifier: id },
    android: {
      ...config.android, package: id, allowBackup: false,
      blockedPermissions: blocked.map((key) => 'android.permission.' + key),
    },
    plugins: [
      ...config.plugins,
      ...(libre ? [
        ['expo-build-properties', { android: { minSdkVersion: 26 } }],
        ['expo-camera', { recordAudioAndroid: false, microphonePermission: false }],
        ['expo-image-picker', { microphonePermission: false }],
        'expo-local-authentication',
      ] : []),
    ],
  };
};
