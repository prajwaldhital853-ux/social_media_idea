import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import PromotionEditor from '../../components/PromotionEditor';
import WalletShell, { Skels, StatusChip, useWalletToast } from '../../components/WalletShell';
import { useApp } from '../../lib/AppContext';
import { ApiError } from '../../lib/api';
import { ago } from '../../lib/feed';
import { useConfirm } from '../../lib/ConfirmHost';
import { SHIPPED_PACKAGES, fetchPackages } from '../../lib/limits';
import {
  endPromo, group, isLoaded, promoRows, shortStamp, stagePromo, usePaged, useWallet, type Promo,
} from '../../lib/wallet';

/**
 * Every campaign the seat holds, card for card from `app/wallet/promotions/page.tsx`: the
 * seven figures, the twelve facts and the four acts, with the desk's own answers where a
 * rate could not be divided. A dash sits in the place of a number the server never worked
 * out, because a 0 there reads as "nobody answered".
 */

const pct = (clicks: number, impressions: number) =>
  impressions > 0 ? `${Math.round((clicks / impressions) * 1000) / 10}%` : '-';

const num = (value?: number | null, suffix = '') =>
  value === null || value === undefined ? '-' : `${value}${suffix}`;

const cnt = (value?: number | null) => (value === null || value === undefined ? '-' : group(value));

const QUALITY: Record<string, 'qualityAbove' | 'qualityAverage' | 'qualityBelow'> = {
  above: 'qualityAbove', average: 'qualityAverage', below: 'qualityBelow',
};

const daysLeft = (ends: number) => Math.max(0, Math.ceil((ends - Date.now()) / 86400000));

const refused = (err: unknown, fallback: string) => (err instanceof ApiError ? err.detail : fallback);

export default function WalletPromotionsPage() {
  const { lang, me, theme, t } = useApp();
  const router = useRouter();
  const confirm = useConfirm();
  const { toast, say, close } = useWalletToast();
  useWallet();
  const [editing, setEditing] = useState<Promo | null>(null);
  const [packages, setPackages] = useState(SHIPPED_PACKAGES);
  const seat = String(me?.id ?? '');
  const all = promoRows();
  // A campaign card carries nineteen figures, so the page opens on five of them and the rest
  // arrive as the reader travels, rather than the whole shelf being laid out before the
  // screen is allowed to show anything.
  const { limit, pending, hasMore, onScroll } = usePaged(seat, 'promos', all.length, 5);
  const promos = all.slice(0, limit);

  useEffect(() => {
    let alive = true;
    void fetchPackages().then((rows) => { if (alive) setPackages(rows); });
    return () => { alive = false; };
  }, []);

  // The caption usually rides the post rows, which this screen never asks for, so the
  // server's own line for the advertised target is the title.
  const title = (p: Promo) => (p.targetType === 'post'
    ? (p.targetLabel || '').slice(0, 70) || t('unavailable')
    : p.targetLabel || t('unavailable'));
  const href = (p: Promo) => (p.targetType === 'post' ? `/post/${p.targetId}` : `/marketplace/${p.targetId}`);
  const pack = (p: Promo) => packages.find(x => x.id === p.packageId)?.name || p.packageId;

  /** Ending a run and withdrawing an order wear one door but say two different things. */
  const end = (p: Promo) => {
    const said = p.status === 'pending' ? t('promoCancelled') : t('promoEndedNoRefund');
    confirm.ask(t(p.status === 'pending' ? 'cancelPromoConfirm' : 'endPromoConfirm'), () => {
      void endPromo(p.id, seat)
        .then(() => say(said))
        .catch((err) => say(refused(err, 'Could not end the promotion.')));
    }, 16);
  };

  const stage = (p: Promo, action: 'pause' | 'resume') => {
    confirm.ask(t(action === 'pause' ? 'pauseConfirm' : 'resumeConfirm'), () => {
      void stagePromo(p.id, action).catch((err) => say(refused(err, 'The promotion could not be updated.')));
    }, 16);
  };

  const facts = (p: Promo) => {
    const cities = p.cities || [];
    const left = daysLeft(p.ends);
    const waiting = p.status === 'pending';
    return [
      { head: t('cpm'), body: num(p.cpm, ' coins') },
      { head: t('cpr'), body: num(p.cpr, ' coins') },
      { head: t('conversionRate'), body: num(p.conversionRate, '%') },
      { head: t('engagementRate'), body: num(p.engagementRate, '%') },
      { head: t('qualityRank'), body: t(p.quality ? QUALITY[p.quality] : 'qualitySoon') },
      { head: t('lastEdited'), body: p.editedAt ? ago(p.editedAt, lang === 'ne' ? 'ne' : 'en') : t('neverEdited') },
      { head: t('package'), body: pack(p) },
      { head: t('category'), body: p.category || '-' },
      { head: t('targetAge'), body: t('ageRange', { min: p.ageMin, max: p.ageMax }) },
      { head: t('targetLocation'), body: `${p.country || t('allLocations')}${cities.length ? ` · ${cities.join(', ')}` : ''}` },
      { head: t('started'), body: p.starts ? ago(p.starts, lang === 'ne' ? 'ne' : 'en') : t('awaitingApproval') },
      {
        head: t('endsIn'),
        body: waiting || !p.ends
          ? '-'
          : p.status === 'active' ? t('daysLeft', { n: left }) : shortStamp(p.ends),
      },
    ];
  };

  return (
    <WalletShell active="promotions" toast={toast} onToastClose={close} onScroll={onScroll}>
      <View style={[s.sec, { borderColor: theme.line, backgroundColor: theme.paper }]}>
        <View style={s.secHead}>
          <Text allowFontScaling={false} style={[s.secTitle, { color: theme.ink }]}>{t('myPromotions')}</Text>
          <Text allowFontScaling={false} style={[s.secNote, { color: theme.muted }]}>{t('promotions')}</Text>
        </View>

        {!all.length && !isLoaded('promos') ? <Skels /> : !promos.length ? (
          <Text allowFontScaling={false} style={[s.empty, { color: theme.muted }]}>{t('noPromos')}</Text>
        ) : (
          <View>
            {promos.map((p, i) => {
              const open = p.status === 'active' || p.status === 'paused';
              const waiting = p.status === 'pending';
              const cells = facts(p);
              const pairs: typeof cells[] = [];
              for (let n = 0; n < cells.length; n += 2) pairs.push(cells.slice(n, n + 2));
              return (
                <View key={p.id} style={[s.card, i ? { borderTopColor: theme.line } : s.cardFirst]}>
                  <View style={s.cardHead}>
                    <Pressable
                      accessibilityRole="link"
                      onPress={() => router.push(href(p) as never)}
                      style={s.titleWrap}
                    >
                      <Text allowFontScaling={false} numberOfLines={1} style={[s.title, { color: theme.ink }]}>
                        {title(p)}
                      </Text>
                    </Pressable>
                    <StatusChip status={p.status} />
                  </View>

                  {waiting && (
                    <Text allowFontScaling={false} style={[s.charge, { color: theme.amberInk }]}>
                      {t('chargedOnApproval')}
                    </Text>
                  )}

                  <View style={s.figures}>
                    {[
                      { value: group(p.impressions), label: t('impressions') },
                      { value: cnt(p.reach), label: t('reachCount') },
                      { value: group(p.clicks), label: t('clicks') },
                      { value: group(p.profileVisits || 0), label: t('profileVisits') },
                      { value: group(p.messages || 0), label: t('promoMessages') },
                      { value: pct(p.clicks, p.impressions), label: t('openRate') },
                      { value: String(p.coins), label: waiting ? t('notChargedYet') : t('spent') },
                    ].map(figure => (
                      <View key={figure.label} style={s.figure}>
                        <Text allowFontScaling={false} style={[s.figureNum, { color: theme.ink }]}>{figure.value}</Text>
                        <Text allowFontScaling={false} style={[s.figureLabel, { color: theme.muted }]}>
                          {figure.label.toUpperCase()}
                        </Text>
                      </View>
                    ))}
                  </View>

                  <View style={s.facts}>
                    {pairs.map((pair) => (
                      <View key={pair[0].head} style={s.factRow}>
                        {pair.map(cell => (
                          <View key={cell.head} style={s.fact}>
                            <Text allowFontScaling={false} numberOfLines={1} style={[s.factHead, { color: theme.muted }]}>
                              {cell.head}
                            </Text>
                            <Text allowFontScaling={false} style={[s.factBody, { color: theme.ink }]}>{cell.body}</Text>
                          </View>
                        ))}
                        {pair.length === 1 && <View style={s.fact} />}
                      </View>
                    ))}
                  </View>

                  {(open || waiting) && (
                    <View style={s.actions}>
                      {(open || waiting) && (
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setEditing(p)}
                          style={({ pressed }) => [s.button, {
                            borderColor: theme.line, backgroundColor: theme.paper,
                          }, pressed ? { borderColor: theme.muted } : null]}
                        >
                          <Text allowFontScaling={false} style={[s.buttonText, { color: theme.ink }]}>{t('editTargeting')}</Text>
                        </Pressable>
                      )}
                      {p.status === 'active' && (
                        <Pressable accessibilityRole="button" onPress={() => stage(p, 'pause')} style={s.quiet}>
                          <Text allowFontScaling={false} style={[s.quietText, { color: theme.muted }]}>{t('pause')}</Text>
                        </Pressable>
                      )}
                      {p.status === 'paused' && (
                        <Pressable accessibilityRole="button" onPress={() => stage(p, 'resume')} style={s.quiet}>
                          <Text allowFontScaling={false} style={[s.quietText, { color: theme.muted }]}>{t('resume')}</Text>
                        </Pressable>
                      )}
                      {open && (
                        <Pressable accessibilityRole="button" onPress={() => end(p)} style={s.quiet}>
                          <Text allowFontScaling={false} style={[s.quietText, { color: theme.red }]}>{t('endNow')}</Text>
                        </Pressable>
                      )}
                      {waiting && (
                        <Pressable accessibilityRole="button" onPress={() => end(p)} style={s.quiet}>
                          <Text allowFontScaling={false} style={[s.quietText, { color: theme.red }]}>{t('cancelPromo')}</Text>
                        </Pressable>
                      )}
                    </View>
                  )}
                </View>
              );
            })}
            {pending && hasMore && <Skels count={1} />}
          </View>
        )}
      </View>

      {!!editing && (
        <PromotionEditor promo={editing} onClose={() => setEditing(null)} onToast={say} />
      )}
    </WalletShell>
  );
}

const s = StyleSheet.create({
  sec: { borderWidth: 1, borderRadius: 10, padding: 14 },
  secHead: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, marginBottom: 12 },
  secTitle: { fontSize: 14, fontWeight: '700' },
  secNote: { fontSize: 12.5 },
  empty: { fontSize: 13.5, lineHeight: 20 },

  // .promo-card: 16 of air above and below, a hairline between cards but not over the first.
  card: { borderTopWidth: 1, paddingVertical: 16, gap: 12 },
  cardFirst: { borderTopWidth: 0, paddingTop: 0 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  titleWrap: { flex: 1, minWidth: 0 },
  title: { fontSize: 14, fontWeight: '700' },
  charge: { fontSize: 12.5, lineHeight: 18 },

  // .promo-figures at <=768px: 18 apart, the figure 17, no divider under it.
  figures: { flexDirection: 'row', flexWrap: 'wrap', gap: 18 },
  figure: { gap: 2 },
  figureNum: { fontSize: 17, fontWeight: '700', lineHeight: 21 },
  figureLabel: { fontSize: 11.5, letterSpacing: 0.58 },

  // .promo-facts at <=768px: two columns, 8 down and 18 across.
  facts: { gap: 8 },
  factRow: { flexDirection: 'row', gap: 18 },
  fact: { flex: 1, gap: 1, minWidth: 0 },
  factHead: { fontSize: 11.5 },
  factBody: { fontSize: 13, fontWeight: '600', lineHeight: 18 },

  // .promo-actions: 14 under the facts, 14 apart, allowed to wrap onto a second line.
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 14, marginTop: 2 },
  // .wallet-button
  button: { borderWidth: 1, borderRadius: 9, paddingVertical: 8, paddingHorizontal: 14 },
  buttonText: { fontSize: 13, fontWeight: '700' },
  // .wallet-quiet: bare words, no plate.
  quiet: { paddingVertical: 4 },
  quietText: { fontSize: 13, fontWeight: '600' },
});
