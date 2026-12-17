// Downloads the EAS-managed keystore to a temp file, reads its certificate
// fingerprints with keytool, prints only the two fingerprints, then deletes the
// file. Passwords and keystore bytes are never printed.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const state = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.expo', 'state.json'), 'utf8'));
const auth = state.auth || {};
if (!auth.sessionSecret && !auth.accessToken) {
  console.error('no expo session on disk');
  process.exit(1);
}

const PROJECT_ID = '76277cba-149c-4fe2-86d8-f117e7afb9ab';
const PACKAGE = 'online.exposing';
const URL = 'https://api.expo.dev/graphql';
const KEYTOOL = 'C:/Program Files/Microsoft/jdk-17.0.19.10-hotspot/bin/keytool';

function gql(query, variables) {
  return fetch(URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(auth.accessToken
        ? { authorization: `Bearer ${auth.accessToken}` }
        : { 'expo-session': auth.sessionSecret }),
    },
    body: JSON.stringify({ query, variables }),
  })
    .then(r => r.json())
    .then(j => {
      if (j.errors && j.errors.length) throw new Error(JSON.stringify(j.errors));
      return j.data;
    });
}

(async () => {
  const row = await gql(
    `query($appId: String!, $identifier: String!) {
       app { byId(appId: $appId) {
         androidAppCredentials(filter: { applicationIdentifier: $identifier, legacyOnly: false }) {
           androidAppBuildCredentialsList {
             name
             isDefault
             androidKeystore {
               keystore
               keystorePassword
               keyAlias
             }
           }
         }
       } } }`,
    { appId: PROJECT_ID, identifier: PACKAGE },
  );
  const list = row.app.byId.androidAppCredentials[0]?.androidAppBuildCredentialsList || [];
  if (!list.length) throw new Error('no build credentials found');
  const bc = list[0];
  const ks = bc.androidKeystore;
  if (!ks?.keystore) throw new Error('keystore not returned');

  const tmp = path.join(os.tmpdir(), `exposing-keystore-${Date.now()}.jks`);
  try {
    fs.writeFileSync(tmp, Buffer.from(ks.keystore, 'base64'));
    const out = execFileSync(
      KEYTOOL,
      ['-list', '-v', '-keystore', tmp, '-storepass', String(ks.keystorePassword), '-alias', String(ks.keyAlias)],
      { encoding: 'utf8' },
    );
    for (const line of out.split(/\r?\n/)) {
      if (/^\s*SHA1: |^\s*SHA256: /.test(line)) console.log(line.trim());
    }
  } finally {
    fs.rmSync(tmp, { force: true });
  }
})();
