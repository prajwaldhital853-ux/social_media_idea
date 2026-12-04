// Expo reads this file in Node, and the app's type world is React Native's, which
// carries no node types. One call is needed, so it is named here instead of pulling
// `@types/node` globals into every screen through the tsconfig.
const nodeRequire = require as unknown as (id: string) => { existsSync(path: string): boolean };
const { existsSync } = nodeRequire('fs');

/**
 * Firebase's own file is the one thing a build cannot invent. The client's Google
 * organisation still refuses a service-account key, so most machines here have no
 * google-services.json to send: naming a file that is not there is not a quiet
 * miss, it is a build that dies in configuration. So the name goes with the file,
 * and a phone built without it reads its notifications switch as off until the
 * real file lands.
 */
export default (ctx: { config: any; projectRoot: string }) => {
  const expo = ctx.config;
  if (expo?.android && !existsSync(`${ctx.projectRoot}/google-services.json`)) {
    delete expo.android.googleServicesFile;
  }
  return expo;
};
