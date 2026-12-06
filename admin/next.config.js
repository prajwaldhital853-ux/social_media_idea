/** @type {import('next').NextConfig} */
// The console is its own app so the two agents working in the site never have to
// merge around these files. It speaks to the same Django API through the same
// trick: a first-party proxy, so the auth cookies stay on this origin.
//
// EXPOSING_API_ORIGIN is set per environment. Locally, point it at whichever API
// process carries the adminpanel routes, the console needs 8003 if the shared
// 8001 has not been restarted since those endpoints landed.
const API_ORIGIN = process.env.EXPOSING_API_ORIGIN || 'http://127.0.0.1:8001';

const nextConfig = {
  reactStrictMode: true,
  // Same rule as the member app: the container wants a standalone server, Vercel must
  // not get one. Vercel sets VERCEL=1 at build, so the platform decides.
  ...(!process.env.VERCEL ? { output: 'standalone' } : {}),
  skipTrailingSlashRedirect: true,
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${API_ORIGIN}/api/:path*` },
      { source: '/media/:path*', destination: `${API_ORIGIN}/media/:path*` },
    ];
  },
};

module.exports = reporting(nextConfig);

// Same shape as the member app's config: reporting is a separate decision, taken only
// when the deploy hands the build both a DSN and a token. Without them the exported
// object is the plain config above, with nothing Sentry-adjacent loaded or bundled.
function reporting(nextConfig) {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN || '';
  const uploadToken = process.env.SENTRY_AUTH_TOKEN || '';
  const commit = process.env.VERCEL_GIT_COMMIT_SHA || process.env.SENTRY_RELEASE || '';
  const stage = process.env.VERCEL_ENV || process.env.EXPOSING_ENV || '';
  if (!dsn || !uploadToken) return nextConfig;

  // The token never reaches this file as a build argument: the image mounts it for the
  // build step alone, so it cannot be read back out of the image. Only the release and
  // the environment are inlined, because a browser bundle can read a NEXT_PUBLIC_ name
  // and nothing else, and both stamps have to agree with what the uploader files.
  const inlined = {
    ...(commit ? { NEXT_PUBLIC_SENTRY_RELEASE: commit, SENTRY_RELEASE: commit } : {}),
    ...(stage ? { NEXT_PUBLIC_EXPOSING_ENV: stage, EXPOSING_ENV: stage } : {}),
  };
  const { withSentryConfig } = require('@sentry/nextjs');

  return withSentryConfig(
    {
      ...nextConfig,
      env: { ...nextConfig.env, ...inlined },
      // The SDK claims to turn map generation on by itself and, on the member app's
      // 14.2 build, did not: the image held no .js.map files, the upload had nothing to
      // send, and the release sat empty while events arrived. Asking Next by name is the
      // documented knob and the one that works. The upload deletes them again.
      productionBrowserSourceMaps: true,
    },
    {
      org: process.env.SENTRY_ORG || 'exposing',
      // The upload target has to be the project the DSN above actually writes to, or the
      // build fails looking for a release that will never be filed there. Today the
      // console shares the member app's project and is told apart by its environment
      // stamp (`vps-console`); when a project of its own exists, both rows move together.
      project: process.env.SENTRY_PROJECT_CONSOLE || 'exposing-frontend',
      authToken: uploadToken,
      release: commit ? { name: commit } : undefined,
      // An app-router build puts most of its real code in shared numbered chunks, and the
      // default upload list only walks static/chunks/app and /pages. Widening it is the
      // difference between a file name and a line a person can read.
      widenClientFileUpload: true,
      // A build log that reads like a stack trace scares whoever is watching the deploy,
      // and the outcome is the same either way. The SDK's own messages stay on: a muted
      // build is how an upload that never ran looks like one that did.
      silent: true,
      disableLogger: false,
      telemetry: false,
      sourcemaps: {
        // The maps belong in Sentry, not on a host a member could read.
        deleteSourcemapsAfterUpload: true,
      },
      // What gets reported is an error and its trace. Tracing, replay and the SDK's debug
      // code are cut at the loader rather than left in and switched off at runtime: a
      // staff console is loaded on the same Nepali connections as the site, and a few
      // dozen kilobytes paid for a dashboard nobody reads a span in is still a few dozen.
      bundleSizeOptimizations: {
        excludeTracing: true,
        excludeDebugStatements: true,
        excludeReplayIframe: true,
        excludeReplayShadowDom: true,
        excludeReplayWorker: true,
      },
    },
  );
}
