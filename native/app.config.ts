import { existsSync } from 'fs';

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
