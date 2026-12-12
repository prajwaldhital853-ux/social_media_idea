import React, { useCallback, useRef, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Toast } from '../components/Chrome';
import Icon from '../components/Icon';
import { useApp } from '../lib/AppContext';
import { type TranslationKey } from '../lib/i18n';
import type { Theme } from '../lib/theme';

/**
 * The site's /contact page, drawn inside the app instead of handed to a browser. Nothing
 * here sends anything: the three boxes are addresses, and a tap opens the mail app the
 * phone already has with the subject line written.
 */
const MAIL = {
  complaints: 'complaints@exposing.online',
  info: 'info@exposing.online',
  contact: 'contact@exposing.online',
};
const COMPLAINTS = MAIL.complaints;
const MAILTO = `mailto:${COMPLAINTS}?subject=${encodeURIComponent('Complaint about Exposing')}`;

const ADDRESSES = [
  { fits: 'A complaint or a report', addr: MAIL.complaints, subject: 'Complaint about Exposing',
    p: 'Something posted about you, a post, comment or listing that breaks the rules, an account you want looked at, or a moderator decision you want appealed.' },
  { fits: 'Coins, purchases and promotions', addr: MAIL.info, subject: 'A coin purchase on Exposing',
    p: 'A purchase that has not been credited, a promotion order, a refund you are asking for, or a question about what your wallet and account hold.' },
  { fits: 'Everything else', addr: MAIL.contact, subject: 'A question about Exposing',
    p: 'A question about these policies, a data request, a press or business enquiry, or you cannot tell which of the two boxes above fits. This one always reaches someone.' },
];

const INCLUDE = [
  'Your Exposing username, written the way it appears on your profile.',
  'A link to the post, comment, listing or profile the complaint is about.',
  'What happened, and roughly when it happened.',
  'About a coin purchase: the bank transfer number you wrote on the request and how many coins you bought.',
  'What you want done. A clear ask is answered faster than a long description.',
];

const NEXT = [
  'Every one of these addresses reaches the Exposing admin desk, which is the same desk that reads reports filed inside the app.',
  'A complaint that names a post, a comment, a listing or an account can be found and acted on. One that names nothing usually cannot, so the username matters more than the wording.',
  'There is no automatic reply. If a person needs the screenshot or the link again, they write back to the address you sent it from, so use one you can read.',
  'Nepali or English, either is fine.',
];

const FASTER = [
  { h: 'Report a post or a comment', p: 'Open the ••• menu on it and report. That reaches the desk with the content already attached, so nothing has to be described from memory.' },
  { h: 'Stop someone from reaching you', p: 'Block them from their profile. They cannot see your account or message you afterwards, and Settings lists everyone you blocked.' },
  { h: 'A purchase that has not been credited', p: 'Wallet → Requests keeps the receipt and the answer on the request itself. The desk reads that page first, so mail about it is usually answered there faster.' },
  { h: 'Lockout or account trouble', p: 'Sign-in problems go through the reset link on the login page. Deleting your own account is under Settings.' },
];

const LEGAL_LINKS: { doc: 'privacy' | 'terms' | 'user-policy' | 'cookies'; key: TranslationKey }[] = [
  { doc: 'privacy', key: 'privacy' },
  { doc: 'terms', key: 'terms' },
  { doc: 'user-policy', key: 'userPolicy' },
  { doc: 'cookies', key: 'cookies' },
];

export default function ContactScreen() {
  const { theme, t } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [toast, setToast] = useState('');

  const showToast = useCallback((message: string) => {
    if (timer.current) clearTimeout(timer.current);
    setToast(message);
    timer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  const write = (addr: string, subject: string) => {
    Linking.openURL(`mailto:${addr}?subject=${encodeURIComponent(subject)}`)
      .catch(() => showToast(addr));
  };

  const copy = async () => {
    try {
      await Clipboard.setStringAsync(COMPLAINTS);
      showToast(t('addressCopied'));
    } catch {
      showToast(COMPLAINTS);
    }
  };

  const s = styles(theme);

  return (
    <View style={s.screen}>
      <StatusBar style={theme.paper === '#000000' ? 'light' : 'dark'} />
      <ScrollView
        contentContainerStyle={[s.scroll, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 34 }]}
      >
        <Pressable style={s.back} onPress={() => router.back()}>
          <Text style={s.backText}>{t('back')}</Text>
        </Pressable>
        <Text style={s.title}>{t('contact')}</Text>
        <Text style={s.intro}>
          Something posted about you, a payment that never arrived, an account you cannot open, a
          decision you think was wrong. Each of those has a box of its own below. Write it out and
          send it to the one that fits.
        </Text>

        <View style={[s.card, { backgroundColor: theme.surface, borderColor: theme.line }]}>
          <Text style={s.cardLabel}>{t('complaintEmail')}</Text>
          {/* The address is written out as well as tappable, because a complaint is often
              started on a phone that would rather paste it into a mail app. */}
          <Pressable accessibilityRole="link" onPress={() => write(COMPLAINTS, 'Complaint about Exposing')}>
            <Text style={s.cardMail}>{COMPLAINTS}</Text>
          </Pressable>
          <View style={s.cardRow}>
            <Pressable
              accessibilityRole="button"
              onPress={() => write(COMPLAINTS, 'Complaint about Exposing')}
              style={[s.send, { backgroundColor: theme.brand }]}
            >
              <Icon name="send" size={15} color={theme.onBrand} />
              <Text style={s.sendText}>{t('writeComplaint')}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void copy()}
              style={[s.ghost, { borderColor: theme.line }]}
            >
              <Icon name="link" size={15} color={theme.ink} />
              <Text style={[s.ghostText, { color: theme.ink }]}>{t('copyAddress')}</Text>
            </Pressable>
          </View>
          <Text style={s.hint}>{t('subjectHint')}</Text>
        </View>

        <View style={s.section}>
          <Text style={s.sectionTitle}><Text style={s.num}>1</Text>{t('whichAddress')}</Text>
          {ADDRESSES.map(row => (
            <View key={row.addr} style={[s.way, { borderColor: theme.line }]}>
              <Text style={s.wayHead}>{row.fits}</Text>
              <Pressable accessibilityRole="link" onPress={() => write(row.addr, row.subject)} style={s.wayMail}>
                <Text style={s.wayAddr}>{row.addr}</Text>
              </Pressable>
              <Text style={s.para}>{row.p}</Text>
            </View>
          ))}
        </View>

        <View style={s.section}>
          <Text style={s.sectionTitle}><Text style={s.num}>2</Text>{t('whatToInclude')}</Text>
          {INCLUDE.map(line => (
            <Text key={line.slice(0, 24)} style={s.listItem}>• {line}</Text>
          ))}
        </View>

        <View style={s.section}>
          <Text style={s.sectionTitle}><Text style={s.num}>3</Text>{t('whatHappensNext')}</Text>
          {NEXT.map(line => (
            <Text key={line.slice(0, 24)} style={s.listItem}>• {line}</Text>
          ))}
        </View>

        <View style={s.section}>
          <Text style={s.sectionTitle}><Text style={s.num}>4</Text>{t('fasterInApp')}</Text>
          {FASTER.map(way => (
            <View key={way.h} style={[s.way, { borderColor: theme.line }]}>
              <Text style={s.wayHead}>{way.h}</Text>
              <Text style={s.para}>{way.p}</Text>
            </View>
          ))}
        </View>

        <View style={s.legalRow}>
          {LEGAL_LINKS.map(({ doc, key }) => (
            <Text
              key={doc}
              style={s.link}
              onPress={() => router.push({ pathname: '/legal/[doc]', params: { doc } })}
            >{t(key)}</Text>
          ))}
        </View>
        <Text style={s.copy}>© 2026 Exposing. {t('rights')}</Text>
        <Text style={s.credit}>
          {'Designed and developed by '}
          <Text
            style={s.creditLink}
            onPress={() => void Linking.openURL('https://www.facebook.com/profile.php?id=61589607377897')}
          >
            NepTech Solutions
          </Text>
        </Text>
      </ScrollView>
      <Toast message={toast} floor={insets.bottom} onClose={() => setToast('')} />
    </View>
  );
}

const styles = (theme: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.paper },
  scroll: { paddingHorizontal: 20 },
  back: { alignSelf: 'flex-start', marginBottom: 12, paddingVertical: 4, paddingRight: 12 },
  backText: { fontSize: 14, color: theme.brand },
  title: { fontSize: 26, fontWeight: '800', color: theme.ink, marginBottom: 6 },
  intro: { fontSize: 14, color: theme.ink, lineHeight: 21, marginBottom: 16 },
  card: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 14,
    gap: 8,
    marginBottom: 22,
  },
  cardLabel: { fontSize: 12, fontWeight: '800', color: theme.muted },
  cardMail: { fontSize: 16, fontWeight: '700', color: theme.brand },
  cardRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 2 },
  send: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 9,
    paddingHorizontal: 13,
    borderRadius: 10,
  },
  sendText: { fontSize: 13.5, fontWeight: '700', color: theme.onBrand },
  ghost: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: 1,
    paddingVertical: 9,
    paddingHorizontal: 13,
    borderRadius: 10,
  },
  ghostText: { fontSize: 13.5, fontWeight: '600' },
  hint: { fontSize: 12, color: theme.muted, lineHeight: 17 },
  section: { marginBottom: 20 },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: theme.ink, marginBottom: 10 },
  num: { color: theme.brand, marginRight: 7 },
  way: { borderTopWidth: 1, paddingVertical: 11, gap: 4 },
  wayHead: { fontSize: 14, fontWeight: '800', color: theme.ink },
  wayMail: { alignSelf: 'flex-start', paddingVertical: 2 },
  wayAddr: { fontSize: 13.5, color: theme.brand },
  para: { fontSize: 14, color: theme.ink, lineHeight: 21 },
  listItem: { fontSize: 14, color: theme.ink, lineHeight: 21, marginBottom: 6, paddingLeft: 8 },
  legalRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 6, marginTop: 6, marginBottom: 10 },
  link: { fontSize: 13, color: theme.brand },
  copy: { fontSize: 12, color: theme.muted },
  credit: { fontSize: 12, color: theme.ink, fontWeight: '700', textAlign: 'right', marginTop: 4 },
  creditLink: { color: theme.amber, textDecorationLine: 'underline' },
});
