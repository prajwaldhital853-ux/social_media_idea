import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { NoticeRow } from '../lib/feed';

// The same unmistakable plate the site puts over a warned post: the red of a ban,
// white copy, nothing else competing with it.
export default function NoticeBanner({ notices }: { notices?: NoticeRow[] }) {
  if (!notices || !notices.length) return null;
  return (
    <View style={s.wrap} accessibilityRole="alert">
      {notices.map((notice, i) => (
        <View key={i} style={s.line}>
          <View style={s.copy}>
            <Text style={s.text}>{notice.text}</Text>
            {notice.reason ? <Text style={s.small}>{notice.reason}</Text> : null}
            {notice.by ? <Text style={s.small}>@{notice.by}</Text> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 8, marginBottom: 10 },
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: '#C62828',
  },
  copy: { gap: 3, flexShrink: 1 },
  text: { color: '#FFFFFF', fontSize: 14, lineHeight: 20, fontWeight: '500' },
  small: { color: 'rgba(255,255,255,0.85)', fontSize: 12, lineHeight: 17 },
});
