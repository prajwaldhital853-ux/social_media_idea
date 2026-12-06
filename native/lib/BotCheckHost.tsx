import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import { useApp } from './AppContext';
import { API_BASE } from './api';
import {
  QUIET_PATIENCE,
  mountBotCheck,
  quietTarget,
  takeHandoff,
  type QuietAsk,
  type TurnstileTrip,
} from './turnstile';

/**
 * The bot check, run inside the app.
 *
 * Turnstile is a browser thing and a native view has no browser in it, so the site's own
 * handover page is carried here instead: a view the member cannot see, holding the page the
 * widget already runs on, with the answer sent back over the bridge. Nothing leaves the app,
 * and nothing is asked of the member for a check that answers itself.
 *
 * Two things can still go wrong, and both stay inside the app. A managed check sometimes
 * decides it wants a finger on a box: the page measures its own widget and says so, and this
 * view is brought forward as a sheet the member can tick. And a page that never loads at all
 * is a page the member cannot help, so the press falls back to the browser tab it used to
 * open — the older door, kept as a safety net rather than the route.
 *
 * It is a host and not a screen because the answer is wanted by a press, not by a page: the
 * sign-in form awaits a promise while this sits beside the navigator and keeps the view alive
 * for as long as that promise is open.
 */

/** Where the page is allowed to take the main frame. The check itself is an iframe. */
const ALLOWED = [API_BASE, 'https://challenges.cloudflare.com'];

/** The box is 300 wide, and the interstitial Cloudflare sometimes swaps into wants the air. */
const BOX = { width: 340, height: 300 };

interface Held {
  asked: string;
  settle: (out: TurnstileTrip) => void;
}

export default function BotCheckHost() {
  const { theme, t } = useApp();
  const held = useRef<Held | null>(null);
  const [view, setView] = useState<{ asked: string; target: string } | null>(null);
  const [shown, setShown] = useState(false);

  const close = useCallback((out: TurnstileTrip) => {
    const press = held.current;
    held.current = null;
    setView(null);
    setShown(false);
    if (press) press.settle(out);
  }, []);

  const ask = useCallback<QuietAsk>((asked, tone) => {
    // One press at a time: a second sign-in tapped while a check is running is a press that
    // would answer into a form nobody is waiting on any more.
    if (held.current) return Promise.resolve({ kind: 'failed' });
    return new Promise<TurnstileTrip>(settle => {
      held.current = { asked, settle };
      setView({ asked, target: quietTarget(asked, tone) });
      setShown(false);
    });
  }, []);

  useEffect(() => mountBotCheck(ask), [ask]);

  // The press is over when this app is, and a promise left open is a sign-in button that
  // spins forever.
  useEffect(() => () => {
    const press = held.current;
    held.current = null;
    if (press) press.settle({ kind: 'failed' });
  }, []);

  /**
   * The unseen view waits a bounded time before it is shown.
   *
   * The page usually says sooner that it needs a tap; this is the backstop for a check that
   * went quiet without ever saying anything, where a box the member can see is the only way
   * the press can still end.
   */
  useEffect(() => {
    if (!view || shown) return undefined;
    const timer = setTimeout(() => setShown(true), QUIET_PATIENCE);
    return () => clearTimeout(timer);
  }, [view, shown]);

  const onMessage = useCallback((ev: WebViewMessageEvent) => {
    const press = held.current;
    if (!press) return;
    let row: { kind?: unknown; token?: unknown; nonce?: unknown } | null = null;
    try {
      row = JSON.parse(ev.nativeEvent.data);
    } catch {
      return;
    }
    if (!row || typeof row.kind !== 'string') return;
    if (row.kind === 'token') {
      if (row.nonce !== press.asked || typeof row.token !== 'string' || !row.token) return;
      close({ kind: 'token', token: row.token });
      return;
    }
    if (row.kind === 'none') {
      close({ kind: 'none' });
      return;
    }
    if (row.kind === 'needed') {
      setShown(true);
      return;
    }
    close({ kind: 'failed' });
  }, [close]);

  /**
   * Keeps the view on the site's own address.
   *
   * The handover link is the one exception, and it is read here rather than followed: the
   * number it carries is the one this press minted, so a link from anything else sitting
   * behind that scheme hands the app nothing.
   */
  const onLoad = useCallback((req: WebViewNavigation) => {
    const url = req.url || '';
    if (url.startsWith('exposing://')) {
      const press = held.current;
      const token = press ? takeHandoff(url, press.asked) : '';
      close(token ? { kind: 'token', token } : { kind: 'failed' });
      return false;
    }
    return ALLOWED.some(from => url.startsWith(from));
  }, [close]);

  if (!view) return null;
  return (
    <View
      pointerEvents={shown ? 'auto' : 'none'}
      style={[
        StyleSheet.absoluteFill,
        styles.layer,
        shown ? { backgroundColor: 'rgba(6, 7, 10, 0.62)' } : styles.unseen,
      ]}
    >
      {shown && (
        <Text style={[styles.line, { color: theme.ink }]}>{t('needBotCheck')}</Text>
      )}
      <View style={[styles.card, { backgroundColor: theme.paper, borderColor: theme.line }]}>
        <WebView
          source={{ uri: view.target }}
          style={styles.web}
          containerStyle={BOX}
          javaScriptEnabled
          domStorageEnabled
          cacheEnabled={false}
          originWhitelist={['*']}
          setSupportMultipleWindows={false}
          onShouldStartLoadWithRequest={onLoad}
          onMessage={onMessage}
          onError={() => close({ kind: 'failed' })}
          onHttpError={() => close({ kind: 'failed' })}
          onTerminated={() => close({ kind: 'failed' })}
        />
      </View>
      {shown && (
        <TouchableOpacity
          onPress={() => close({ kind: 'cancelled' })}
          style={[styles.cancel, { borderColor: theme.line }]}
          accessibilityRole="button"
        >
          <Text style={[styles.cancelText, { color: theme.muted }]}>{t('cancel')}</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { alignItems: 'center', justifyContent: 'center' },
  // Alpha, not size: the page has to be laid out for the widget to run, and a view given no
  // room is a view whose box has nowhere to be drawn when Cloudflare asks for a tap.
  unseen: { opacity: 0 },
  card: { borderRadius: 16, borderWidth: 1, overflow: 'hidden', padding: 4 },
  web: { flex: 1, backgroundColor: 'transparent' },
  line: { fontSize: 15, fontWeight: '700', marginBottom: 12, textAlign: 'center' },
  cancel: { marginTop: 14, paddingHorizontal: 22, paddingVertical: 10, borderRadius: 999, borderWidth: 1 },
  cancelText: { fontSize: 14, fontWeight: '600' },
});
