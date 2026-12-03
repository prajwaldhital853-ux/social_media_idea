import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import WalletShell, { Empty, Figures, Section, Skels, StatusChip, useWalletToast } from '../../components/WalletShell';
import { LedgerRows, ProofAskBanner, RequestRows } from '../../components/WalletLists';
import { useApp } from '../../lib/AppContext';
import { ago } from '../../lib/feed';
import {
  askRows, coinConfig, group, isLoaded, ledgerRows, promoRows, useWallet, type Promo,
} from '../../lib/wallet';

/**
 * The wallet's front page, section for section from `app/wallet/page.tsx`. Every list here
 * is a summary of a page that holds the whole thing, so each stops at the newest five and
 * leaves "view all" as the only way onward. The four campaign figures answer for every
 * campaign the seat has, not the five on screen: a total that moved with the scroll would
 * sit a different number over the list it came from.
 */

const PREVIEW = 5;

export default function WalletPage() {
  const { lang, theme, t } = useApp();
  const router = useRouter();
  const { toast, say, close } = useWalletToast();
  useWallet();
  const price = coinConfig().price;
  const asks = askRows();
  const ledger = ledgerRows();
  const promos = promoRows();
  // The door already filters to this seat, so the rows it handed back ARE the campaigns.
  const mine = promos;
  const shown = mine.slice(0, PREVIEW);
  const running = mine.filter(p => p.status === 'active' || p.status === 'paused');
  const reach = mine.reduce((sum, p) => sum + p.impressions, 0);
  const spent = mine.reduce((sum, p) => sum + p.coins, 0);
  const answered = mine.reduce((sum, p) => sum + (p.messages || 0), 0);
  const loaded = isLoaded('promos');

  // The caption usually rides the post rows, which this screen never asks for; the
  // server's own line for the advertised target is what stops a live campaign from being
  // introduced as something that is not available.
  const targetTitle = (p: Promo) => (p.targetType === 'post'
    ? (p.targetLabel || '').slice(0, 60) || t('unavailable')
    : p.targetLabel || t('unavailable'));

  const nav = (path: string) => { router.push(path as never); };

  return (
    <WalletShell active="overview" toast={toast} onToastClose={close}>
      <ProofAskBanner rows={asks} onOpen={(id) => nav(`/wallet/proof/${id}`)} />

      <Section title={t('addCoins')} note={t('coinRate', { n: price })}>
        <View style={s.choices}>
          {[
            { path: '/wallet/bank', head: t('bankTransfer'), sub: t('payBankSub') },
            { path: '/wallet/qr', head: t('qrPay'), sub: t('payQrSub') },
          ].map(choice => (
            <Pressable
              key={choice.path}
              accessibilityRole="button"
              accessibilityLabel={choice.head}
              onPress={() => nav(choice.path)}
              style={({ pressed }) => [s.choice, {
                borderColor: theme.line, backgroundColor: theme.surface,
              }, pressed ? { opacity: 0.9 } : null]}
            >
              <Text allowFontScaling={false} style={[s.choiceHead, { color: theme.ink }]}>{choice.head}</Text>
              <Text allowFontScaling={false} style={[s.choiceSub, { color: theme.muted }]}>{choice.sub}</Text>
              <Text allowFontScaling={false} style={[s.choiceGo, { color: theme.brand }]}>
                {`${t('addCoins')} →`}
              </Text>
            </Pressable>
          ))}
        </View>
      </Section>

      <Section
        title={t('myPromotions')}
        note={t('viewAll')}
        onNote={() => nav('/wallet/promotions')}
      >
        <Figures rows={[
          { value: String(running.length), label: t('active') },
          { value: group(reach), label: t('impressions') },
          { value: String(spent), label: t('spent') },
          { value: group(answered), label: t('promoMessages') },
        ]} />
        {mine.length === 0 ? (!loaded ? <Skels /> : <Empty text={t('noPromos')} />) : (
          <View>
            {shown.map(p => (
              <View key={p.id} style={[s.entry, { borderBottomColor: theme.line }]}>
                <View style={s.entryMain}>
                  <Text allowFontScaling={false} numberOfLines={1} style={[s.entryTitle, { color: theme.ink }]}>
                    {targetTitle(p)}
                  </Text>
                  <Text allowFontScaling={false} style={[s.entrySmall, { color: theme.muted }]}>
                    {`${ago(p.ts, lang === 'ne' ? 'ne' : 'en')} · ${t('clicks')} ${p.clicks} · ${t('promoMessages')} ${group(p.messages || 0)}`}
                  </Text>
                </View>
                <StatusChip status={p.status} />
              </View>
            ))}
          </View>
        )}
        {mine.length > PREVIEW && (
          <Pressable accessibilityRole="button" onPress={() => nav('/wallet/promotions')} style={s.more}>
            <Text allowFontScaling={false} style={[s.moreText, { color: theme.brand }]}>
              {`${t('viewAll')} · ${mine.length}`}
            </Text>
          </Pressable>
        )}
      </Section>

      <Section title={t('pendingRequests')} note={t('viewAll')} onNote={() => nav('/wallet/requests')}>
        <RequestRows
          rows={asks} limit={PREVIEW} cap={PREVIEW} fixed href="/wallet/requests"
          loaded={isLoaded('asks')} pending={false} hasMore={false}
          onNav={nav} onToast={say}
        />
      </Section>

      <Section title={t('ledger')} note={t('viewAll')} onNote={() => nav('/wallet/history')}>
        <LedgerRows
          rows={ledger} limit={PREVIEW} cap={PREVIEW} fixed href="/wallet/history"
          loaded={isLoaded('ledger')} pending={false} hasMore={false}
          onNav={nav} onToast={say}
        />
      </Section>
    </WalletShell>
  );
}

const s = StyleSheet.create({
  // .wallet-choices at <=768px: the two doors stack, since there is no room beside them.
  choices: { gap: 10 },
  choice: { borderWidth: 1, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 13, gap: 4 },
  choiceHead: { fontSize: 14, fontWeight: '700' },
  choiceSub: { fontSize: 12.5, lineHeight: 18 },
  // .wallet-choice-go
  choiceGo: { fontSize: 12.5, fontWeight: '700', marginTop: 2 },

  entry: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: 1 },
  entryMain: { flex: 1, gap: 2, minWidth: 0 },
  entryTitle: { fontSize: 13.5, fontWeight: '600' },
  entrySmall: { fontSize: 12, lineHeight: 17 },
  more: { marginTop: 10 },
  moreText: { fontSize: 12.5, fontWeight: '700' },
});
