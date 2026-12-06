import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useApp } from '../lib/AppContext';
import { LEGAL_DOC_IDS } from '../lib/legal';

/**
 * The strip the site paints under a profile and nowhere else: the four legal
 * pages, the contact door, the platform's line and the copyright. The labels,
 * the order and the spacing are `.site-footer`, `.footer-links`,
 * `.footer-tagline` and `.footer-copy` in globals.css.
 */

type DocId = typeof LEGAL_DOC_IDS[number];

export default function SiteFooter() {
  const { theme, t } = useApp();
  const router = useRouter();

  const links: { key: string; label: string; go: () => void }[] = [
    { key: 'privacy', label: t('privacy'), go: () => router.push({ pathname: '/legal/[doc]', params: { doc: 'privacy' as DocId } }) },
    { key: 'terms', label: t('terms'), go: () => router.push({ pathname: '/legal/[doc]', params: { doc: 'terms' as DocId } }) },
    { key: 'user-policy', label: t('userPolicy'), go: () => router.push({ pathname: '/legal/[doc]', params: { doc: 'user-policy' as DocId } }) },
    { key: 'cookies', label: t('cookies'), go: () => router.push({ pathname: '/legal/[doc]', params: { doc: 'cookies' as DocId } }) },
    { key: 'refund-policy', label: t('refundPolicy'), go: () => router.push({ pathname: '/legal/[doc]', params: { doc: 'refund-policy' as DocId } }) },
    { key: 'contact', label: t('contact'), go: () => router.push('/contact') },
  ];

  return (
    <View style={[s.footer, { borderTopColor: theme.line }]}>
      <View style={s.links}>
        {links.map(link => (
          <Pressable
            key={link.key}
            accessibilityRole="link"
            accessibilityLabel={link.label}
            onPress={link.go}
            hitSlop={6}
            style={({ pressed }) => [s.hit, pressed ? { opacity: 0.6 } : null]}
          >
            <Text allowFontScaling={false} style={[s.link, { color: theme.muted }]}>{link.label}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={[s.tagline, { color: theme.muted }]}>{t('tagline')}</Text>
      <Text style={[s.copy, { color: theme.muted }]}>© 2026 Exposing. {t('rights')}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  footer: {
    borderTopWidth: 1,
    paddingTop: 20,
    paddingHorizontal: 16,
    paddingBottom: 28,
    marginTop: 8,
    gap: 0,
  },
  links: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 6 },
  hit: { paddingVertical: 3 },
  link: { fontSize: 13 },
  tagline: { fontSize: 12, marginTop: 12, marginBottom: 6 },
  copy: { fontSize: 12 },
});
