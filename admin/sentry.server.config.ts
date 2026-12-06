import * as Sentry from '@sentry/nextjs';

// The console renders server components that read the API through the container's own
// proxy, so a failure there has nowhere to surface except in the staff member's browser,
// as a page that says "something went wrong". This is the half that turns that page into a
// traceback with a filename in it.
//
// SENTRY_DSN reaches this container from the deploy, where it is the console's own row and
// falls back to the member app's DSN until a project of its own exists. The fallback to the
// browser row means one row turns on both halves of a build.
const dsn = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN || '';

// Same reason as the browser: the reported URL is not allowed to keep a query, and a
// server-side traceback is the more permanent of the two, because it carries headers.
function stripQuery(value: unknown): unknown {
  return typeof value === 'string' ? value.split(/[?#]/)[0] : value;
}

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.EXPOSING_ENV || process.env.VERCEL_ENV || 'development',
    release: process.env.SENTRY_RELEASE || process.env.VERCEL_GIT_COMMIT_SHA,
    tracesSampleRate: 0,
    // A staff tab open over a restarting API is a deploy, not a bug, and the reader
    // sees the retry the moment the process comes back.
    ignoreErrors: [/Failed to fetch/, /ECONNREFUSED/, /ETIMEDOUT/, /aborting/],
    beforeSend(event) {
      if (event.request?.url) {
        event.request.url = stripQuery(event.request.url) as string;
      }
      if (event.request) {
        // The console's own session cookie, and every member credential that passes
        // through a proxied post, live in these two fields.
        delete event.request.cookies;
        delete event.request.headers;
      }
      if (event.user) {
        delete event.user.email;
        delete event.user.username;
        delete event.user.name;
      }
      return event;
    },
  });
}
