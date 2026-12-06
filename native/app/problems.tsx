import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Toast } from '../components/Chrome';
import { brief, clearErrors, recentErrors, whenNote, type ErrorNote } from '../lib/ErrorGuard';
import { useApp } from '../lib/AppContext';
import type { Theme } from '../lib/theme';

/**
 * What the app wrote down about itself.
 *
 * A release build used to end the process on any uncaught error, so the only thing a member
 * could report was "it closed". The guard in `lib/ErrorGuard` keeps the app open now, and
 * this page is the half that makes the surviving error useful: the last twelve, each with
 * the page it happened on and the line that threw, held on the phone and copied out in one
 * tap. Nothing here leaves the phone unless the reader sends it.
 */
export default function ProblemsScreen() {
  const { theme, t } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [toast, setToast] = useState('');
  const [rows, setRows] = useState<ErrorNote[] | null>(null);
  const [open, setOpen] = useState<string>('');

  const showToast = useCallback((message: string) => {
    if (timer.current) clearTimeout(timer.current);
    setToast(message);
    timer.current = setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => {
    let live = true;
    void recentErrors().then(next => { if (live) setRows(next); });
    return () => {
      live = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const copy = async () => {
    const text = (rows || []).map(row => `${whenNote(row.at)}  ${row.route || '-'}\n${row.message}\n${row.stack}`).join('\n\n');
    try {
      await Clipboard.setStringAsync(text || 'No problems recorded.');
      showToast(t('problemCopied'));
    } catch {
      showToast(t('copyFailed'));
    }
  };

  const st = styles(theme);
  const newest = (rows || []).slice().reverse();

  return (
    <View style={st.screen}>
      <StatusBar style={theme.paper === '#000000' ? 'light' : 'dark'} />
      <ScrollView
        contentContainerStyle={[st.scroll, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 34 }]}
      >
        <Pressable style={st.back} onPress={() => router.back()}>
          <Text style={st.backText}>{t('back')}</Text>
        </Pressable>
        <Text style={st.title}>{t('crashLog')}</Text>
        <Text style={st.intro}>{t('crashLogHint')}</Text>

        {rows === null ? (
          <Text style={st.hint}>{t('loading')}</Text>
        ) : newest.length === 0 ? (
          <Text style={st.hint}>{t('crashNone')}</Text>
        ) : (
          <View>
            {newest.map((row, i) => {
              const key = `${row.at}-${i}`;
              return (
                <Pressable
                  key={key}
                  accessibilityRole="button"
                  onPress={() => setOpen(open === key ? '' : key)}
                  style={st.row}
                >
                  <Text style={st.when}>{whenNote(row.at)}{row.route ? `  ${row.route}` : ''}</Text>
                  <Text style={st.message}>{brief(row)}</Text>
                  <Text style={st.stack} numberOfLines={open === key ? undefined : 2}>
                    {row.stack}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}

        {!!newest.length && (
          <View style={st.actions}>
            <Pressable
              accessibilityRole="button"
              onPress={() => void copy()}
              style={({ pressed }) => [st.copy, { backgroundColor: pressed ? theme.brandD : theme.brand }]}
            >
              <Text style={st.copyText}>{t('copyProblem')}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={() => void clearErrors().then(() => setRows([]))}
              style={({ pressed }) => [st.wipe, { borderColor: theme.line, backgroundColor: pressed ? theme.tint : 'transparent' }]}
            >
              <Text style={st.wipeText}>{t('crashClear')}</Text>
            </Pressable>
          </View>
        )}
      </ScrollView>
      <Toast message={toast} floor={0} onClose={() => setToast('')} />
    </View>
  );
}

const styles = (theme: Theme) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.paper },
  scroll: { paddingHorizontal: 18, gap: 10 },
  back: { alignSelf: 'flex-start', paddingVertical: 6 },
  backText: { color: theme.muted, fontSize: 14 },
  title: { color: theme.ink, fontSize: 22, fontWeight: '700' },
  intro: { color: theme.muted, fontSize: 14, lineHeight: 21, marginBottom: 6 },
  hint: { color: theme.muted, fontSize: 14, lineHeight: 20 },
  row: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.line, paddingVertical: 12, gap: 4 },
  when: { color: theme.muted, fontSize: 12 },
  message: { color: theme.ink, fontSize: 14, fontWeight: '600' },
  stack: { color: theme.muted, fontSize: 11, lineHeight: 16 },
  actions: { marginTop: 14, gap: 10 },
  copy: { borderRadius: 10, paddingVertical: 13, alignItems: 'center' },
  copyText: { color: theme.onBrand, fontSize: 15, fontWeight: '700' },
  wipe: { borderWidth: 1, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  wipeText: { color: theme.red, fontSize: 14, fontWeight: '600' },
});
