// One-off schema check for the AndroidAppBuildCredentials shape.
const fs = require('fs');
const path = require('path');
const os = require('os');

const state = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.expo', 'state.json'), 'utf8'));
const auth = state.auth || {};

fetch('https://api.expo.dev/graphql', {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    ...(auth.accessToken ? { authorization: `Bearer ${auth.accessToken}` } : { 'expo-session': auth.sessionSecret }),
  },
  body: JSON.stringify({
    query: `query {
      T1: __type(name: "AndroidAppBuildCredentials") { fields { name } }
      T2: __type(name: "AndroidBuildCredentials") { fields { name } }
    }`,
  }),
})
  .then(r => r.json())
  .then(j => {
    if (j.errors) { console.log(JSON.stringify(j.errors, null, 1)); return; }
    console.log('AndroidAppBuildCredentials:', j.data.T1.fields.map(f => f.name).join(', '));
    console.log('AndroidBuildCredentials:', j.data.T2 ? j.data.T2.fields.map(f => f.name).join(', ') : 'MISSING');
  });
