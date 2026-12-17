// Reads the phase logs of the recent EAS builds so a failed archive can be diagnosed.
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
  query Probe($id: ID!) {
    builds {
      byId(buildId: $id) {
        id
        status
        platform
        gitRef
        gitCommitHash
        projectRootDirectory
        isGitWorkingTreeDirty
        cliVersion
        logFileUrls
        error { errorCode message }
      }
    }
  }
`;

(async () => {
  for (const id of process.argv.slice(2)) {
    const reply = await client.query(QUERY, { id }).toPromise();
    const b = reply.data?.builds?.byId;
    if (!b) {
      console.log(id, 'ERR', JSON.stringify(reply.error?.graphQLErrors ?? reply.error));
      continue;
    }
    console.log(
      b.id.slice(0, 8),
      b.status,
      'root=' + JSON.stringify(b.projectRootDirectory),
      'ref=' + JSON.stringify(b.gitRef),
      'dirty=' + b.isGitWorkingTreeDirty,
      'cli=' + b.cliVersion,
      'commit=' + (b.gitCommitHash || '').slice(0, 7),
    );
    for (const url of b.logFileUrls ?? []) {
      const text = await (await fetch(url)).text();
      const name = `.qa/build-${b.id.slice(0, 8)}.log`;
      fs.writeFileSync(path.join('D:/social_medial', name), text);
      console.log('   wrote', name, text.length, 'bytes');
    }
  }
})().catch((e) => console.log('ERR', e.message));
