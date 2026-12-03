import * as Sentry from '@sentry/nextjs';

// SENTRY_DSN on Vercel is this app's own frontend DSN. The same name on Render is the
// Django DSN: two services, two mailboxes, one conventional variable name each. The
// fallback to the public row means one row turns on both halves of a deploy.
const dsn = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN || '';

// Same reason as the browser: a reset token in a query string is not something an
// SSR traceback should file permanently, and neither is a member's email address.
function stripQuery(value: unknown): unknown {
  return typeof value === 'string' ? value.split(/[?#]/)[0] : value;
}

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.EXPOSING_ENV || process.env.VERCEL_ENV || 'development',
    release: process.env.SENTRY_RELEASE || process.env.VERCEL_GIT_COMMIT_SHA,
    tracesSampleRate: 0,
    // A server-side failure to reach a sleeping API is a cold start, not a bug, and
    // the reader sees the retry rather than a traceback.
    ignoreErrors: [/Failed to fetch/, /ECONNREFUSED/, /ETIMEDOUT/, /aborting/],
    beforeSend(event) {
      if (event.request?.url) {
        event.request.url = stripQuery(event.request.url) as string;
      }
      if (event.request) {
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
