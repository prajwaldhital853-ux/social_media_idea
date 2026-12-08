/**
 * @type {import('next').NextConfig}
 */
// On Vercel the only API is the one this platform serves itself, at api.exposing.online.
// The row EXPOSING_API_ORIGIN still names a Render service from the months this repo was
// hosted there, and a Vercel env row cannot be edited from here - so the origin is picked
// by platform: VERCEL=1 pins the live box, every other build keeps the row or the local
// default. Without this, a member opening the app through the Vercel copy talks to a
// database this box stopped owning on the day the stack moved.
const API_ORIGIN = process.env.VERCEL
  ? 'https://api.exposing.online'
  : (process.env.EXPOSING_API_ORIGIN || 'http://127.0.0.1:8001');

const nextConfig = {
  reactStrictMode: true,
  // The single-file server a container wants, and the one thing that must NOT be set
  // while Vercel still builds this app: their own output mode owns the same directory,
  // and a standalone server.js in the way of it is how a working deploy starts failing.
  // Vercel sets VERCEL=1 at build time, so the platform decides this rather than a row
  // someone has to remember to pass.
  ...(!process.env.VERCEL ? { output: 'standalone' } : {}),
  // The API is Django and wants trailing slashes; let its own slash handling
  // through instead of rewriting /api/x/ to /api/x first.
  skipTrailingSlashRedirect: true,
  // Same-origin proxy: the browser sends the auth cookies to Next, which forwards
  // them to Django, so no CORS preflight and cookies stay first-party.
  async rewrites() {
    return [
      // Paths arrive exactly as the browser sent them; Django's own middleware
      // adds the trailing slash its URL map expects.
      { source: '/api/:path*', destination: `${API_ORIGIN}/api/:path*` },
      { source: '/media/:path*', destination: `${API_ORIGIN}/media/:path*` },
      // The DM socket rides the same first-party proxy: a cross-origin
      // WebSocket handshake would carry no cookies at all.
      { source: '/ws/:path*', destination: `${API_ORIGIN}/ws/:path*` },
    ];
  },
};

// Error reporting is a separate decision from the config above, and it is only ever
// taken when the deploy says so. Without both rows the exported object is the plain
// one above: same bundle, same build steps, nothing Sentry-adjacent loaded.
//
// NEXT_PUBLIC_SENTRY_DSN turns reporting on (instrumentation-client.ts reads it, and a
// browser bundle can only ever read a NEXT_PUBLIC_ name). SENTRY_AUTH_TOKEN turns the
// build-time source-map upload on, which is the half that can fail a deploy - so an
// environment that has a DSN but no token still reports, with minified frames, rather
// than refusing to build.
const reportingOn = Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN);
const uploadToken = process.env.SENTRY_AUTH_TOKEN || '';
const commit = process.env.VERCEL_GIT_COMMIT_SHA || process.env.SENTRY_RELEASE || '';
const stage = process.env.VERCEL_ENV || process.env.EXPOSING_ENV || '';

if (!reportingOn || !uploadToken) {
  module.exports = nextConfig;
} else {
  // Both halves have to agree on which release they are: the SDK stamps events with
  // this string and the uploader files the maps under it. Vercel only guarantees the
  // sha at build, so it is inlined into the bundle rather than read at runtime.
  const inlined = {
    ...(commit ? { NEXT_PUBLIC_SENTRY_RELEASE: commit, SENTRY_RELEASE: commit } : {}),
    ...(stage ? { NEXT_PUBLIC_EXPOSING_ENV: stage, EXPOSING_ENV: stage } : {}),
  };
  const { withSentryConfig } = require('@sentry/nextjs');

  module.exports = withSentryConfig(
    {
      ...nextConfig,
      env: { ...nextConfig.env, ...inlined },
      // The SDK says it turns map generation on by itself, and on this build it did not:
      // a `--target build` image off the same layer tree holds zero .js.map files, so the
      // upload step had nothing to send and the release sat empty while events arrived.
      // Asking Next for the maps by name is the documented knob and it is the one that
      // works. The upload deletes them again, so nothing here is served to a browser.
      productionBrowserSourceMaps: true,
    },
    {
      org: process.env.SENTRY_ORG || 'exposing',
      project: process.env.SENTRY_PROJECT || 'exposing-frontend',
      authToken: uploadToken,
      release: commit ? { name: commit } : undefined,
      // An app-router build puts most of its real code in shared numbered chunks, and the
      // default upload list only covers chunks under static/chunks/app and /pages. The
      // first crash this ever reported pointed at chunks/5826-<hash>.js, which that list
      // walks straight past: widening it is the difference between a file name and a line
      // a person can read.
      widenClientFileUpload: true,
      // A build log that reads like a stack trace scares whoever is watching the
      // deploy, and the outcome is the same either way.
      // The per-file dump is 120 lines a runtime, which buries the two lines in a
      // deploy log worth reading. The SDK's own messages stay on: a muted build is how
      // an upload that never ran looks identical to one that did.
      silent: true,
      disableLogger: false,
      telemetry: false,
      sourcemaps: {
        // The maps belong in Sentry, not on a static host where any visitor can
        // read the source Next just compiled.
        deleteSourcemapsAfterUpload: true,
      },
      // What this wiring reports is an error and the trace behind it. Tracing, replay
      // and the SDK's own debug code are cut at the loader rather than left in and
      // switched off at runtime, because they are otherwise ~60 kB of gzipped
      // download on every member's first page - on a Nepali phone connection that is
      // seconds, paid for a dashboard nobody reads a span in.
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

