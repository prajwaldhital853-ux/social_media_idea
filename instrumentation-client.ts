import * as Sentry from '@sentry/nextjs';

// Reporting turns on with a DSN and with nothing else, so a checkout that has no
// NEXT_PUBLIC_SENTRY_DSN builds exactly the bundle it built before this file existed.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN || '';

// A password reset lands in the browser's address bar carrying its token, and Next
// puts the current URL into every event it reports. Without this, every error on the
// reset page would file a live reset token in a dashboard that outlives the incident.
function stripQuery(value: unknown): unknown {
  return typeof value === 'string' ? value.split(/[?#]/)[0] : value;
}

if (dsn) {
  Sentry.init({
    dsn,
    // Vercel names the deploy; that is what separates a preview's red from a
    // member's red, which is the first question any incident answer needs.
    environment: process.env.NEXT_PUBLIC_EXPOSING_ENV || process.env.VERCEL_ENV || 'development',
    release: process.env.NEXT_PUBLIC_SENTRY_RELEASE || process.env.VERCEL_GIT_COMMIT_SHA,
    // Spans are how an error quota gets spent on traffic instead of failures.
    tracesSampleRate: 0,
    // A session replay would record whatever a member has on screen - their own
    // profile, a payment screenshot, a message thread. Not ours to keep.
    sendDefaultPii: false,
    // Browser extensions throw into the page and read as our bug. A chunk that
    // failed to arrive is a phone on a bad connection, which the reader recovers
    // from by tapping again, and neither is something a traceback can explain.
    ignoreErrors: [
      /ResizeObserver loop/,
      /chrome-extension:\/\//,
      /moz-extension:\/\//,
      /safari-web-extension:\/\//,
      /Loading chunk/,
      /ChunkLoadError/,
      /Failed to fetch/,
      /NetworkError/,
      /Load failed/,
      /The user aborted a request/,
    ],
    beforeSend(event) {
      if (event.request?.url) {
        event.request.url = stripQuery(event.request.url) as string;
      }
      if (Array.isArray(event.breadcrumbs)) {
        event.breadcrumbs = event.breadcrumbs.map((crumb) =>
          crumb.data && 'url' in crumb.data
            ? { ...crumb, data: { ...crumb.data, url: stripQuery(crumb.data.url) } }
            : crumb,
        );
      }
      // An email typed into a form can surface inside an error message about that
      // form. The account is already in the request log if it is genuinely needed.
      if (event.user) {
        delete event.user.email;
        delete event.user.username;
        delete event.user.name;
      }
      return event;
    },
  });
}
