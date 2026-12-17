// Waits for one EAS build to finish, polling gently, and prints the outcome.
// Used by the build-wait protocol: a background watcher doing cheap reads,
// never a foreground sleep loop.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require2 = createRequire(import.meta.url);
const B = 'C:/Users/Dell/AppData/Roaming/npm/node_modules/eas-cli/build';
const { createGraphqlClient } = require2(path.join(B, 'commandUtils/context/contextUtils/createGraphqlClient.js'));
const state = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.expo/state.json'), 'utf8'));
const client = createGraphqlClient({
  accessToken: process.env.EXPO_TOKEN ?? null,
  sessionSecret: state.auth.sessionSecret,
});

const QUERY = `
  query Watch($id: ID!) {
    builds {
      byId(buildId: $id) {
        id
        status
        error { errorCode message }
        logFileUrls
      }
    }
  }
`;

const id = process.argv[2];
const MAX_MINUTES = 150;
const seen = new Set();
const start = Date.now();

for (;;) {
  let status = '?';
  let err = '';
  try {
    const reply = await client.query(QUERY, { id }).toPromise();
    const b = reply.data?.builds?.byId;
    if (b) {
      status = b.status;
      err = b.error?.message || b.error?.errorCode || '';
    } else {
      status = 'NO_ROW ' + JSON.stringify(reply.error?.graphQLErrors ?? reply.error ?? '').slice(0, 120);
    }
  } catch (e) {
    status = 'QUERY_FAIL ' + e.message;
  }
  if (!seen.has(status)) {
    seen.add(status);
    console.log(new Date().toISOString(), status, err);
  }
  if (['FINISHED', 'ERRORED', 'CANCELED'].includes(status) || status.startsWith('NO_ROW')) {
    console.log('RESULT', status, err);
    break;
  }
  if ((Date.now() - start) / 60000 > MAX_MINUTES) {
    console.log('RESULT GAVE_UP after', MAX_MINUTES, 'minutes, last status', status);
    break;
  }
  await new Promise(r => setTimeout(r, 90000));
}
