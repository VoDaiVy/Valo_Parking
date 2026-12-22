const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

module.exports = (config) => withAndroidManifest(config, (mod) => {
  mod.modResults.manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
  const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
  const name = 'expo.modules.notifications.service.ExpoFirebaseMessagingService';
  app.service = (app.service || []).filter((service) => service.$['android:name'] !== name);
  // Our subclass delegates every non-service message and token event back to Expo.
  app.service.push({ $: { 'android:name': name, 'tools:node': 'remove' } });
  return mod;
});
