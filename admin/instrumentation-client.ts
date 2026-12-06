import * as Sentry from '@sentry/nextjs';

// The console is a staff tool, so its reports carry their own environment stamp: a crash a
// staff member hits is fixed by a different person than one a member hits, and the two read
// as each other's bug when they cannot be told apart. The deploy gives it a DSN of its own
// the day a Sentry project exists; until then it writes to the member app's project and is
// separated by that stamp. No DSN row means no init and no SDK in the bundle at all, so a
// checkout that has not switched this on is untouched.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN || '';

// Sentry files the current URL with every event, and a desk like this one accumulates
// query strings it does not read: a filter, an export id, a token somebody pastes. Cutting
// the query off the reported URL costs nothing and keeps a credential out of a dashboard
// that outlives the credential by weeks.
function stripQuery(value: unknown): unknown {
  return typeof value === 'string' ? value.split(/[?#]/)[0] : value;
}

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_EXPOSING_ENV || process.env.VERCEL_ENV || 'development',
    release: process.env.NEXT_PUBLIC_SENTRY_RELEASE || process.env.VERCEL_GIT_COMMIT_SHA,
    // A staff tab is a handful of people. Spans would spend the error quota on traffic
    // nobody is measuring, and the number that matters here is failures, not requests.
    tracesSampleRate: 0,
    // Nothing about a staff session belongs in Sentry: the seat, the account it is
    // looking at and the cookie that proves either.
    sendDefaultPii: false,
    // A console tab is left open on a desk for days. A chunk that went missing is the
    // member site redeploying underneath it, and a fetch that failed is the API being
    // restarted, both of which the staff reader recovers from by pressing reload.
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
      if (event.user) {
        delete event.user.email;
        delete event.user.username;
        delete event.user.name;
      }
      return event;
    },
  });
}
