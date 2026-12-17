// eas 27 only uploads the FCM V1 key through interactive menus, and that menu also
// holds "clear credentials", so it is not something to drive blind. These are the
// same three calls the menu makes, in order, with no choices to mis-type.
// Pass --write to actually upload and assign; without it the script only reads.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire('C:/Users/Dell/AppData/Roaming/npm/node_modules/eas-cli/package.json');
const B = 'C:/Users/Dell/AppData/Roaming/npm/node_modules/eas-cli/build';
const { createGraphqlClient } = require(path.join(B, 'commandUtils/context/contextUtils/createGraphqlClient.js'));
const { UserQuery } = require(path.join(B, 'graphql/queries/UserQuery.js'));
const cred = require(path.join(B, 'credentials/android/api/GraphqlClient.js'));
const { AndroidAppCredentialsQuery } = require(path.join(B, 'credentials/android/api/graphql/queries/AndroidAppCredentialsQuery.js'));
const { GoogleServiceAccountKeyQuery } = require(path.join(B, 'credentials/android/api/graphql/queries/GoogleServiceAccountKeyQuery.js'));
const { GoogleServiceAccountKeyMutation } = require(path.join(B, 'credentials/android/api/graphql/mutations/GoogleServiceAccountKeyMutation.js'));
const { AndroidAppCredentialsMutation } = require(path.join(B, 'credentials/android/api/graphql/mutations/AndroidAppCredentialsMutation.js'));

const OWNER = 'ipo_ipo';
const SLUG = 'exposing';
const PACKAGE = 'online.exposing';
const KEY_FILE = 'C:/Users/Dell/.config/neptech/exposing-firebase-service-account.json';
const WRITE = process.argv.includes('--write');

const state = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.expo/state.json'), 'utf8'));
const client = createGraphqlClient({ accessToken: process.env.EXPO_TOKEN ?? null, sessionSecret: state.auth.sessionSecret });

const unwrap = async op => {
  const { data, error } = await op.toPromise();
  if (error) throw new Error(error.message);
  return data;
};

const actor = await UserQuery.currentUserAsync(client);
if (!actor) throw new Error('No logged-in Expo actor.');
console.log('actor', actor.username, actor.id);

const full = `@${OWNER}/${SLUG}`;
const appCredentials = await AndroidAppCredentialsQuery.withCommonFieldsByApplicationIdentifierAsync(
  client, full, { androidApplicationIdentifier: PACKAGE, legacyOnly: false });
console.log('appCredentials', appCredentials ? appCredentials.id : 'none yet');
if (appCredentials) {
  console.log('  fcmV1 key now:', appCredentials.googleServiceAccountForFcmV1?.projectIdentifier ?? 'none');
  console.log('  legacy fcm now:', appCredentials.androidFcm?.version ?? 'none');
}

const keys = await GoogleServiceAccountKeyQuery.getAllForAccountAsync(client, actor.username);
console.log('service account keys on account:', (keys ?? []).map(k => `${k.projectIdentifier}/${k.privateKeyIdentifier}`).join(', ') || 'none');

const jsonKey = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8'));
if (!jsonKey.private_key || !jsonKey.client_email) throw new Error('Key file is not a service account key.');
console.log('file to upload:', jsonKey.project_id, jsonKey.client_email);

if (!WRITE) {
  console.log('read-only pass, nothing uploaded');
  process.exit(0);
}

// The mutation wants the account id, which is not the user id the actor query answers with.
const account = actor.accounts.find(a => a.name === OWNER);
if (!account) throw new Error(`No Expo account named ${OWNER}.`);

let live = keys?.find(k => k.projectIdentifier === jsonKey.project_id);
if (live) {
  console.log('reusing the key already on the account');
} else {
  live = await GoogleServiceAccountKeyMutation.createGoogleServiceAccountKeyAsync(client, { jsonKey }, account.id);
  console.log('uploaded key', live.id, live.projectIdentifier, live.privateKeyIdentifier);
}

const target = appCredentials ?? await cred.createOrGetExistingAndroidAppCredentialsWithBuildCredentialsAsync(client, {
  owner: { account: { name: OWNER } }, slug: SLUG, androidApplicationIdentifier: PACKAGE,
});
const updated = await AndroidAppCredentialsMutation.setGoogleServiceAccountKeyForFcmV1Async(client, target.id, live.id);
console.log('assigned for FCM V1 on', target.id, '->', updated?.googleServiceAccountForFcmV1?.projectIdentifier ?? updated?.googleServiceAccountKeyForFcmV1?.projectIdentifier ?? 'server accepted');
