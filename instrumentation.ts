// Next 14 only runs this file when experimental.instrumentationHook is on, and
// withSentryConfig turns it on for us. v9 of the SDK initializes the server half from
// here and nowhere else: a sentry.server.config.ts sitting on its own is read by the
// browser bundler's injection, not by the node runtime, so the SSR errors this whole
// file exists to catch would go unreported.
//
// The SDK also asks for an `onRequestError` export here. That hook is Next 15's, and
// this app is pinned to 14.2, where nothing calls it, so adding one would be a function
// that never runs. Errors from nested server components go unreported until the app
// moves to Next 15.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config');
  }
}

