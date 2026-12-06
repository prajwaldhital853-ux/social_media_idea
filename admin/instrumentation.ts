// Next 14 only runs this file when experimental.instrumentationHook is on, and
// withSentryConfig turns it on for us. The console sits on Next 14.2 like the member app,
// so the server half of the SDK has to be initialised from here: a sentry.server.config.ts
// left on its own is picked up by the browser bundler's injection, not by the node runtime,
// and the SSR errors this file exists to catch would go unreported.
//
// The SDK also asks for an `onRequestError` export. That hook is Next 15's and nothing in
// 14.2 calls it, so adding one here would be a function that never runs.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config');
  }
}
