import React, { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { Empty, Skels, StatusChip } from './WalletShell';
import { useApp } from '../lib/AppContext';
import { ago } from '../lib/feed';
import { dayStamp, reRead, type Ask, type Entry } from '../lib/wallet';
import RefundForm from './RefundForm';

/**
 * The two money lists, with every rule the site hangs off a row. The desk decides what a
 * purchase may still do, and this only reads the flags it sent (`refundable`,
 * `locked_coins`, `refund_*`). A door that is closed still gets its button, because a
 * member who cannot ask has no way to learn the rule exists — the tap answers with the
 * reason instead of opening.
 */

interface RowsProps {
  /** How much of the list the page shows right now. */
  limit: number;
  cap?: number;
  fixed?: boolean;
  href?: string;
  loaded: boolean;
  pending: boolean;
  hasMore: boolean;
  onNav: (path: string) => void;
  onToast: (message: string) => void;
}

/** `.wallet-more`: the exit that belongs to the list it sits under. */
function More({ href, count, onNav }: { href: string; count: number; onNav: (p: string) => void }) {
  const { theme, t } = useApp();
  return (
    <Pressable accessibilityRole="button" onPress={() => onNav(href)} style={st.more}>
      <Text allowFontScaling={false} style={[st.moreText, { color: theme.brand }]}>
        {`${t('viewAll')} · ${count}`}
      </Text>
    </Pressable>
  );
}

export function LedgerRows({ rows, limit, cap, fixed, href, loaded, pending, hasMore, onNav }:
  RowsProps & { rows: Entry[] }) {
  const { theme, t } = useApp();
  const shown = fixed && cap ? rows.slice(0, cap) : rows.slice(0, limit);
  if (!shown.length) return loaded ? <Empty text={t('noLedger')} /> : <Skels />;
  return (
    <>
      <View>
        {shown.map(l => (
          <View key={l.id} style={[st.entry, { borderBottomColor: theme.line }]}>
            <Text allowFontScaling={false} style={[st.day, { color: theme.muted }]}>{dayStamp(l.ts)}</Text>
            <View style={st.main}>
              <Text allowFontScaling={false} numberOfLines={1} style={[st.title, { color: theme.ink }]}>
                {l.note}
              </Text>
              <Text allowFontScaling={false} style={[st.small, { color: theme.muted }]}>{l.kind}</Text>
            </View>
            <Text
              allowFontScaling={false}
              style={[st.num, { color: l.delta >= 0 ? theme.green : theme.red }]}
            >
              {`${l.delta >= 0 ? '+' : '−'}${Math.abs(l.delta)}`}
            </Text>
          </View>
        ))}
      </View>
      {!fixed && pending && hasMore && <Skels />}
      {!!cap && !!href && rows.length > cap && <More href={href} count={rows.length} onNav={onNav} />}
    </>
  );
}

export function RequestRows({ rows, limit, cap, fixed, href, loaded, pending, hasMore, onNav, onToast }:
  RowsProps & { rows: Ask[] }) {
  const { lang, me, theme, t } = useApp();
  const [refund, setRefund] = useState<Ask | null>(null);
  // A decision the desk makes while this screen is open should turn the badge over on its
  // own, so while a row still waits the list is quietly re-read every seven seconds — the
  // site's own timer, held while the phone is in someone else's pocket.
  const waitingOnDesk = rows.some(r => r.status === 'pending'
    || (r.refundRequested && !r.refunded && !r.refundRefused));
  useEffect(() => {
    if (!me || !waitingOnDesk) return undefined;
    const seat = String(me.id);
    const timer = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      reRead('asks', seat);
    }, 7000);
    return () => clearInterval(timer);
  }, [me, waitingOnDesk]);

  const shown = fixed && cap ? rows.slice(0, cap) : rows.slice(0, limit);
  // One ask is the whole queue.
  const queueOpen = rows.some(x => x.refundRequested && !x.refunded && !x.refundRefused);

  if (!shown.length) return loaded ? <Empty text={t('noRequests')} /> : <Skels />;

  return (
    <>
      <View>
        {shown.map(r => {
          const settled = r.refunded || r.refundRefused;
          const askable = (r.refundable ?? (r.status === 'approved' && !r.refundRequested && !settled))
            && !queueOpen;
          // The desk answers whether an ask fits those coins, but the button stays on every
          // approved purchase and names the reason when it is turned away.
          const closable = r.status === 'approved' && !r.refundRequested && !settled;
          const shut = r.refundPromoPending ? t('refundPromoPending')
            : (r.refundOtherOpen ?? queueOpen) ? t('refundOneAtATime')
            : r.refundSpent ? t('refundSpent') : t('refundClosed');
          const owed = r.refundRequested && !settled;
          return (
            <View key={r.id} style={[st.entry, { borderBottomColor: theme.line }]}>
              <Text allowFontScaling={false} style={[st.day, { color: theme.muted }]}>{dayStamp(r.ts)}</Text>
              <View style={st.main}>
                <Text allowFontScaling={false} numberOfLines={1} style={[st.title, { color: theme.ink }]}>
                  {`${r.coins} ${t('coins')} · NPR ${r.amount}`}
                </Text>
                <Text allowFontScaling={false} numberOfLines={1} style={[st.small, { color: theme.muted }]}>
                  {(r.method === 'bank' ? t('bankTransfer') : t('qrPay'))
                    + ` · ${r.reference} · ${ago(r.ts, lang === 'ne' ? 'ne' : 'en')}`}
                </Text>
                {!!r.note && (
                  <Text allowFontScaling={false} style={[st.small, st.plain, { color: theme.red }]}>{r.note}</Text>
                )}
                {r.status === 'pending' && (
                  <Text allowFontScaling={false} style={[st.small, st.hint, { color: theme.muted }]}>
                    {t('coinOneAtATime')}
                  </Text>
                )}
                {r.status === 'pending' && (
                  <Text allowFontScaling={false} style={[st.small, st.hint, { color: theme.muted }]}>
                    {t('refundNotice')}
                  </Text>
                )}
                {owed && !!r.locked && (
                  <Text allowFontScaling={false} style={[st.small, st.lock, { color: theme.amberInk }]}>
                    {t('refundLocked', { n: r.locked })}
                  </Text>
                )}
                {r.refundSpent && (
                  <Text allowFontScaling={false} style={[st.small, { color: theme.muted }]}>{t('refundSpent')}</Text>
                )}
                {r.refundPromoPending && (
                  <Text allowFontScaling={false} style={[st.small, { color: theme.muted }]}>
                    {t('refundPromoPending')}
                  </Text>
                )}
                {/* A row still open for an ask has untouched coins, so it gets the rule rather
                    than a refusal that would read as already true. */}
                {askable && (
                  <Text allowFontScaling={false} style={[st.small, st.hint, { color: theme.red }]}>
                    {t('refundSpendWarn')}
                  </Text>
                )}
                {r.refundRefused && (
                  <Text allowFontScaling={false} style={[st.small, { color: theme.muted }]}>
                    {t('refundRefusedNote')}
                  </Text>
                )}
              </View>
              <View style={st.side}>
                <StatusChip status={r.refundRefused && r.status === 'approved' ? 'refund_refused' : r.status} />
                {/* The purchase keeps its own badge and the ask is read beside it: what the
                    desk has to answer is a different fact from what the money already did. */}
                {owed && (
                  <View style={st.chip}>
                    <View style={[st.chipDot, { backgroundColor: theme.amber }]} />
                    <Text allowFontScaling={false} numberOfLines={1} style={[st.chipText, { color: theme.amberInk }]}>
                      {t('refundRequestedBadge').toUpperCase()}
                    </Text>
                  </View>
                )}
                {r.resubmitted && r.status === 'pending' && (
                  <StatusChip status="resubmitted" label={t('resubmitted')} />
                )}
                {closable && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => { if (askable) setRefund(r); else onToast(shut); }}
                    style={({ pressed }) => [
                      st.ask,
                      { borderColor: askable ? theme.brand : theme.line },
                      pressed && askable ? { backgroundColor: theme.brandTint } : null,
                    ]}
                  >
                    <Text allowFontScaling={false} style={[st.askText, { color: askable ? theme.brand : theme.muted }]}>
                      {t('refundRequest').toUpperCase()}
                    </Text>
                  </Pressable>
                )}
              </View>
            </View>
          );
        })}
      </View>
      {!fixed && pending && hasMore && <Skels />}
      {!!cap && !!href && rows.length > cap && <More href={href} count={rows.length} onNav={onNav} />}
      {!!refund && <RefundForm request={refund} onClose={() => setRefund(null)} onToast={onToast} />}
    </>
  );
}

/**
 * The sentence the wallet has to say before anything else: the desk looked at a payment and
 * could not credit it. The server decides whether an ask is still outstanding, so answering
 * one closes this and a second ask re-opens it.
 */
export function ProofAskBanner({ rows, onOpen }: { rows: Ask[]; onOpen: (id: string) => void }) {
  const { t } = useApp();
  const open = rows.filter(r => r.proofAsked).sort((a, b) => b.ts - a.ts)[0];
  if (!open) return null;
  return (
    <View style={st.banner} accessibilityRole="alert">
      <View style={st.bannerCopy}>
        <Text allowFontScaling={false} style={st.bannerText}>{t('proofNeeded')}</Text>
        {!!open.proofReason && (
          <Text allowFontScaling={false} style={st.bannerReason}>{open.proofReason}</Text>
        )}
      </View>
      <Pressable accessibilityRole="button" onPress={() => onOpen(open.id)} hitSlop={6} style={st.bannerGo}>
        <Text allowFontScaling={false} style={st.bannerLink}>{t('uploadProof')}</Text>
      </Pressable>
    </View>
  );
}

const st = StyleSheet.create({
  // .wallet-entry at <=768px: the row wraps, and the date is only as wide as its own words.
  entry: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: 1, flexWrap: 'wrap' },
  day: { fontSize: 12 },
  main: { flex: 1, gap: 2, minWidth: 0 },
  side: { alignItems: 'flex-end', gap: 6, flexShrink: 0 },
  title: { fontSize: 13.5, fontWeight: '600' },
  small: { fontSize: 12, lineHeight: 17 },
  hint: { fontStyle: 'italic' },
  plain: { fontStyle: 'normal' },
  lock: { fontWeight: '700' },
  num: { fontSize: 14, fontWeight: '700' },
  more: { marginTop: 10 },
  moreText: { fontSize: 12.5, fontWeight: '700' },
  // .wallet-status, for the ask read beside a purchase rather than in place of its badge.
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  chipDot: { width: 7, height: 7, borderRadius: 4 },
  chipText: { fontSize: 11.5, fontWeight: '700', letterSpacing: 0.58 },
  // .refund-ask
  ask: { paddingVertical: 6, paddingHorizontal: 11, borderRadius: 9, borderWidth: 1 },
  askText: { fontSize: 11.5, fontWeight: '700', letterSpacing: 0.46 },
  // .notice-banner
  banner: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16,
    paddingVertical: 13, paddingHorizontal: 16, borderRadius: 12, backgroundColor: '#C62828',
  },
  bannerCopy: { flex: 1, gap: 3 },
  bannerGo: { flexShrink: 0 },
  bannerText: { color: '#FFFFFF', fontSize: 14, lineHeight: 20, fontWeight: '500' },
  bannerReason: { color: 'rgba(255,255,255,0.85)', fontSize: 12, lineHeight: 17 },
  bannerLink: { color: '#FFFFFF', fontSize: 14, fontWeight: '700', textDecorationLine: 'underline' },
});
