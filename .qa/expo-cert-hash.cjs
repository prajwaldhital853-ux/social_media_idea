// Second, independent read of the EAS keystore certificate: keytool exports the DER
// and sha1sum/sha256sum hash the file, which is the definition of the fingerprints.
// Nothing but the two hashes is printed.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const state = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.expo', 'state.json'), 'utf8'));
const auth = state.auth || {};

const PROJECT_ID = '76277cba-149c-4fe2-86d8-f117e7afb9ab';
const PACKAGE = 'online.exposing';
const KEYTOOL = 'C:/Program Files/Microsoft/jdk-17.0.19.10-hotspot/bin/keytool';

fetch('https://api.expo.dev/graphql', {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    ...(auth.accessToken ? { authorization: `Bearer ${auth.accessToken}` } : { 'expo-session': auth.sessionSecret }),
  },
  body: JSON.stringify({
    query: `query($appId: String!, $identifier: String!) {
      app { byId(appId: $appId) {
        androidAppCredentials(filter: { applicationIdentifier: $identifier, legacyOnly: false }) {
          androidAppBuildCredentialsList { isDefault androidKeystore { keystore keystorePassword keyAlias } }
        }
      } } }`,
    variables: { appId: PROJECT_ID, identifier: PACKAGE },
  }),
})
  .then(r => r.json())
  .then(j => {
    const list = j.data.app.byId.androidAppCredentials[0].androidAppBuildCredentialsList;
    const ks = list.find(b => b.isDefault) || list[0];
    const jks = path.join(os.tmpdir(), 'exposing-vk.jks');
    const cer = path.join(os.tmpdir(), 'exposing-vk.cer');
    fs.writeFileSync(jks, Buffer.from(ks.androidKeystore.keystore, 'base64'));
    try {
      execFileSync(KEYTOOL, ['-exportcert', '-keystore', jks, '-storepass', String(ks.androidKeystore.keystorePassword), '-alias', String(ks.androidKeystore.keyAlias), '-file', cer]);
      for (const alg of ['sha1sum', 'sha256sum']) {
        console.log(alg.replace('sum', '').toUpperCase(), execFileSync(alg, [cer]).toString().trim().split(/\s+/)[0]);
      }
    } finally {
      fs.rmSync(jks, { force: true });
      fs.rmSync(cer, { force: true });
    }
  });
