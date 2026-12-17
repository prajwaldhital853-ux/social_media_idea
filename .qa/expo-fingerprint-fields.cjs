// Reads the EAS-managed Android signing credentials for @nepse_ghar/exposing and
// prints only the fingerprints the Firebase console needs. Nothing here prints the
// keystore bytes or passwords.
const fs = require('fs');
const path = require('path');
const os = require('os');

const state = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.expo', 'state.json'), 'utf8'));
const auth = state.auth || {};
if (!auth.sessionSecret && !auth.accessToken) {
  console.error('no expo session on disk');
  process.exit(1);
}

const PROJECT_ID = '76277cba-149c-4fe2-86d8-f117e7afb9ab';
const PACKAGE = 'online.exposing';
const URL = 'https://api.expo.dev/graphql';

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
  const intro = await gql(
    `query {
       AndroidKeystore: __type(name: "AndroidKeystore") { fields { name } }
       AndroidStoreCredentials: __type(name: "AndroidStoreCredentials") { fields { name } }
       AndroidAppCredentials: __type(name: "AndroidAppCredentials") { fields { name } }
     }`,
  );
  const pick = (key) => (intro[key] ? intro[key].fields.map(f => f.name).join(', ') : 'MISSING');
  console.log('AndroidKeystore:', pick('AndroidKeystore'));
  console.log('AndroidStoreCredentials:', pick('AndroidStoreCredentials'));
  console.log('AndroidAppCredentials:', pick('AndroidAppCredentials'));
})();
