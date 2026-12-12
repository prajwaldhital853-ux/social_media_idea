import React, { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../../lib/AppContext';
import { api } from '../../lib/api';
import { LEGAL_DOCS, LEGAL_DOC_IDS, type LegalDocData, type LegalDocId } from '../../lib/legal';
import { dark as theme } from '../../lib/theme';

// The documents carry `[label](/legal/privacy)` so a rule can point at the clause
// explaining it. A path the app owns opens inside the app; everything else, which is
// a mailbox or the developer site, goes to the phone's own handler.
const LINK_MARK = /\[([^\]]+)\]\(([^)\s]+)\)/g;
const APP_TABS = ['/contact', '/settings', '/wallet', '/marketplace', '/messages'];
// The wording is editable on the admin console, so a link is now somebody's typing
// rather than ours. Anything that is not a site path, a web address or a mailbox is
// painted as plain text, because a `javascript:` href handed to Linking is a hole.
const SAFE_HREF = /^(\/(?!\/)|https?:\/\/|mailto:)/i;

const TITLE_KEYS: Record<LegalDocId, 'terms' | 'privacy' | 'userPolicy' | 'cookies' | 'refundPolicy'> = {
  terms: 'terms',
  privacy: 'privacy',
  'user-policy': 'userPolicy',
  cookies: 'cookies',
  'refund-policy': 'refundPolicy',
};

function segments(text: string) {
  const parts: { text: string; href?: string }[] = [];
  const mark = new RegExp(LINK_MARK.source, 'g');
  let cursor = 0;
  let hit = mark.exec(text);
  while (hit) {
    if (hit.index > cursor) parts.push({ text: text.slice(cursor, hit.index) });
    parts.push({ text: hit[1], href: SAFE_HREF.test(hit[2]) ? hit[2] : undefined });
    cursor = hit.index + hit[0].length;
    hit = mark.exec(text);
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) });
  return parts;
}

export default function LegalScreen() {
  const { t } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ doc?: string }>();
  const docId = (LEGAL_DOC_IDS.includes(params.doc as LegalDocId) ? params.doc : 'terms') as LegalDocId;
  // What the console published wins over what this build ships with, so a wording
  // change reaches a phone on the next open of the page instead of the next APK.
  const [stored, setStored] = useState<LegalDocData | null>(null);
  useEffect(() => {
    let live = true;
    setStored(null);
    api.get<LegalDocData>(`/api/legal/${docId}/`)
      .then((row) => {
        if (!live || !row || !Array.isArray(row.sections) || !row.sections.length) return;
        setStored({ updated: String(row.updated || ''), intro: String(row.intro || ''), sections: row.sections });
      })
      .catch(() => { /* offline, demo, or the page was never written on the desk */ });
    return () => { live = false; };
  }, [docId]);
  const doc = stored || LEGAL_DOCS[docId];
  const titleKey = TITLE_KEYS[docId];
  const others = LEGAL_DOC_IDS.filter(d => d !== docId);

  const go = (id: LegalDocId) => router.push({ pathname: '/legal/[doc]', params: { doc: id } });

  const open = (href: string) => {
    if (href.startsWith('/legal/')) {
      const id = href.slice('/legal/'.length) as LegalDocId;
      if (LEGAL_DOC_IDS.includes(id)) return go(id);
      return;
    }
    if (APP_TABS.includes(href)) return router.push(href as never);
    void Linking.openURL(href);
  };

  const rich = (text: string) =>
    segments(text).map((part, i) =>
      part.href
        ? (
          <Text
            key={`k${i}`}
            style={part.href.includes('facebook.com') ? s.inlineFacebook : s.inlineLink}
            onPress={() => open(part.href as string)}
          >
            {part.text}
          </Text>
        )
        : <Text key={`k${i}`}>{part.text}</Text>
    );

  return (
    <View style={s.screen}>
      <StatusBar barStyle="light-content" />
      <ScrollView
        contentContainerStyle={[s.scroll, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 24 }]}
      >
        <Pressable style={s.back} onPress={() => router.back()}>
          <Text style={s.backText}>{t('back')}</Text>
        </Pressable>
        <Text style={s.title}>{t(titleKey)}</Text>
        <Text style={s.updated}>{t('lastUpdated')}: {doc.updated}</Text>
        <Text style={s.intro}>{rich(doc.intro)}</Text>

        {doc.sections.map((section, i) => (
          <View key={`s${i}`} style={s.section}>
            <Text style={s.sectionTitle}>{i + 1}. {section.h}</Text>
            {(section.paras || []).map((p, at) => (
              <Text key={`p${i}-${at}`} style={s.para}>{rich(p)}</Text>
            ))}
            {(section.list || []).map((item, at) => (
              <Text key={`l${i}-${at}`} style={s.listItem}>{'•'} {rich(item)}</Text>
            ))}
          </View>
        ))}

        <View style={s.legalRow}>
          {others.map((id) => (
            <Text key={id} style={s.link} onPress={() => go(id)}>{t(TITLE_KEYS[id])}</Text>
          ))}
          <Text style={s.link} onPress={() => router.push('/contact' as never)}>{t('contact')}</Text>
        </View>
        <Text style={s.copy}>{'© 2026 Exposing · NepTech Solutions. '}{t('rights')}</Text>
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
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.paper },
  scroll: { paddingVertical: 24, paddingHorizontal: 20 },
  back: { alignSelf: 'flex-start', marginBottom: 12, paddingVertical: 4, paddingRight: 12 },
  backText: { fontSize: 14, color: theme.ink },
  title: { fontSize: 26, fontWeight: '800', color: theme.ink, marginBottom: 6 },
  updated: { fontSize: 13, color: theme.muted, marginBottom: 12 },
  intro: { fontSize: 14, color: theme.ink, lineHeight: 21, marginBottom: 20 },
  section: { marginBottom: 20 },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: theme.ink, marginBottom: 8 },
  para: { fontSize: 14, color: theme.ink, lineHeight: 21, marginBottom: 8 },
  listItem: { fontSize: 14, color: theme.ink, lineHeight: 21, marginBottom: 6, paddingLeft: 8 },
  // A link in the middle of a sentence is the same ink as the sentence, underlined,
  // so the page reads as a document rather than as a wall of buttons.
  inlineLink: { color: theme.ink, textDecorationLine: 'underline' },
  inlineFacebook: { color: theme.amber, textDecorationLine: 'underline' },
  legalRow: {
    flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 6,
    marginTop: 12, marginBottom: 10,
  },
  link: { fontSize: 13, color: theme.ink, textDecorationLine: 'underline' },
  copy: { fontSize: 12, color: theme.muted, marginBottom: 12 },
  credit: { fontSize: 12, color: theme.ink, fontWeight: '700', textAlign: 'right', marginTop: 4 },
  creditLink: { color: theme.amber, textDecorationLine: 'underline' },
});
