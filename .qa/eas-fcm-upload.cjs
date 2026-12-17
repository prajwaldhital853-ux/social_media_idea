// Uploads the FCM V1 service account key to the @nepse_ghar/exposing EAS project,
// using the same GraphQL operations eas-cli runs in its interactive credential manager.
// Auth comes from the CLI session on disk; nothing here prints key contents.
const fs = require('fs');
const path = require('path');
const os = require('os');

const state = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.expo', 'state.json'), 'utf8'));
const auth = state.auth || {};
if (!auth.sessionSecret && !auth.accessToken) {
  console.error('no expo session on disk');
  process.exit(1);
}

const FULL_NAME = '@nepse_ghar/exposing';
const PROJECT_ID = '76277cba-149c-4fe2-86d8-f117e7afb9ab';
const PACKAGE = 'online.exposing';
const ACCOUNT = 'nepse_ghar';
const KEY_PATH = path.join(os.homedir(), '.config', 'neptech', 'firebase-project-68b3fbf3.json');
const URL = 'https://api.expo.dev/graphql';

const keyJson = JSON.parse(fs.readFileSync(KEY_PATH, 'utf8'));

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
  const appRow = await gql(
    `query($appId: String!, $identifier: String!) {
       app { byId(appId: $appId) {
         id
         androidAppCredentials(filter: { applicationIdentifier: $identifier, legacyOnly: false }) {
           id
           googleServiceAccountKeyForFcmV1 { id }
         }
       } } }`,
    { appId: PROJECT_ID, identifier: PACKAGE },
  );
  const app = appRow.app.byId;
  if (!app) throw new Error('app not found: ' + FULL_NAME);
  let credentials = app.androidAppCredentials && app.androidAppCredentials[0];
  if (!credentials) {
    const made = await gql(
      `mutation($input: AndroidAppCredentialsInput!, $appId: ID!, $identifier: String!) {
         androidAppCredentials { createAndroidAppCredentials(
           androidAppCredentialsInput: $input
           appId: $appId
           applicationIdentifier: $identifier
         ) { id } } }`,
      { input: {}, appId: app.id, identifier: PACKAGE },
    );
    credentials = made.androidAppCredentials.createAndroidAppCredentials;
    console.log('created android app credentials', credentials.id);
  } else {
    console.log('android app credentials', credentials.id);
  }
  if (credentials.googleServiceAccountKeyForFcmV1) {
    console.log('FCM V1 key already set:', credentials.googleServiceAccountKeyForFcmV1.id);
    return;
  }

  const accountRow = await gql(
    `query($name: String!) { account { byName(accountName: $name) { id name } } }`,
    { name: ACCOUNT },
  );
  const account = accountRow.account.byName;
  if (!account) throw new Error('account not found: ' + ACCOUNT);

  const keyRow = await gql(
    `mutation($input: GoogleServiceAccountKeyInput!, $accountId: ID!) {
       googleServiceAccountKey { createGoogleServiceAccountKey(
         googleServiceAccountKeyInput: $input
         accountId: $accountId
       ) { id } } }`,
    { input: { jsonKey: keyJson }, accountId: account.id },
  );
  const key = keyRow.googleServiceAccountKey.createGoogleServiceAccountKey;
  console.log('uploaded service account key', key.id);

  const linked = await gql(
    `mutation($credentialsId: ID!, $keyId: ID!) {
       androidAppCredentials { setGoogleServiceAccountKeyForFcmV1(
         id: $credentialsId
         googleServiceAccountKeyId: $keyId
       ) { id } } }`,
    { credentialsId: credentials.id, keyId: key.id },
  );
  console.log('linked for FCM V1:', linked.androidAppCredentials.setGoogleServiceAccountKeyForFcmV1.id);
})().catch(e => { console.error(String(e && e.message || e)); process.exit(1); });
