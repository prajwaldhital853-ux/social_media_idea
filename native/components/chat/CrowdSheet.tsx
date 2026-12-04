import { useEffect, useRef } from 'react';
import { Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import ChatAvatar from './Avatar';
import Icon from '../Icon';
import { useApp } from '../../lib/AppContext';
import type { ChatPerson } from '../../lib/chat';

export interface PeopleSection {
  label: string;
  people: ChatPerson[];
  /** What the section says when it has nobody in it, since an empty half is an answer. */
  empty?: string;
  /** A face that is at their screen wears the dot the room's own list marks it with. */
  dot?: boolean;
}

interface Props {
  title: string;
  sections: PeopleSection[];
  onClose: () => void;
}

/**
 * A named crowd, rising from the foot of the screen.
 *
 * The room's head carries a number and a sender's tick carries a mark; this is the list of
 * people under either. It rises rather than framing a dialog because the same thumb that
 * opened it has to reach the names, and because forty people read as a list, not as a box.
 *
 * Nothing is read here: the caller hands over the faces it already pulled, so a sheet that
 * is opened and closed costs nothing and a failure is a toast rather than an empty panel.
 */
export default function ChatCrowdSheet({ title, sections, onClose }: Props) {
  const { theme, t } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const rise = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(rise, {
      toValue: 1,
      duration: 240,
      easing: Easing.bezier(0.2, 0.85, 0.25, 1),
      useNativeDriver: true,
    }).start();
  }, [rise]);

  const rows = sections.reduce((n, section) => n + section.people.length, 0);

  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.overlay}>
        <Pressable style={styles.shade} onPress={onClose} accessibilityLabel={t('close')} />
        <Animated.View
          style={[
            styles.sheet,
            {
              backgroundColor: theme.paper,
              paddingBottom: insets.bottom + 8,
              // A sheet with one name in it is a note, not a panel, so it keeps short.
              minHeight: rows > 4 ? '32%' : 0,
              transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [620, 0] }) }],
            },
          ]}
        >
          <View style={styles.head}>
            <Text allowFontScaling={false} numberOfLines={1} style={[styles.headText, { color: theme.ink }]}>
              {title}
            </Text>
            <Pressable onPress={onClose} style={styles.close} accessibilityRole="button" accessibilityLabel={t('close')}>
              <Icon name="x" size={19} color={theme.ink} />
            </Pressable>
          </View>
          <ScrollView style={styles.list}>
            {sections.map(section => (
              <View key={section.label} style={styles.section}>
                {!!section.people.length && (
                  <View style={[styles.sectionHead, { borderBottomColor: theme.line }]}>
                    <Text allowFontScaling={false} style={[styles.sectionLabel, { color: theme.muted }]}>
                      {section.label}
                    </Text>
                    <Text allowFontScaling={false} style={[styles.sectionCount, { color: theme.muted }]}>
                      {section.people.length}
                    </Text>
                  </View>
                )}
                {section.people.map(person => (
                  <Pressable
                    key={person.id}
                    accessibilityRole="button"
                    onPress={() => {
                      onClose();
                      if (person.username) router.push(`/u/${person.username}`);
                    }}
                    style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
                  >
                    <ChatAvatar person={person} size={40} />
                    <View style={styles.meta}>
                      <Text allowFontScaling={false} numberOfLines={1} style={[styles.name, { color: theme.ink }]}>
                        {person.name || person.username}
                        {person.verified ? ' ✓' : ''}
                      </Text>
                      <Text allowFontScaling={false} numberOfLines={1} style={[styles.handle, { color: theme.muted }]}>
                        @{person.username}
                      </Text>
                    </View>
                    {section.dot && person.online && <View style={styles.dot} />}
                  </Pressable>
                ))}
                {!!section.empty && !section.people.length && (
                  <Text allowFontScaling={false} style={[styles.none, { color: theme.muted }]}>
                    {section.empty}
                  </Text>
                )}
              </View>
            ))}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', alignItems: 'center' },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(6,8,11,0.55)' },
  sheet: {
    width: '100%', maxWidth: 560, maxHeight: '78%',
    borderTopLeftRadius: 18, borderTopRightRadius: 18, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 20, shadowOffset: { width: 0, height: -8 }, elevation: 20,
  },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 6 },
  headText: { flex: 1, fontSize: 15.5, fontWeight: '700' },
  close: { width: 34, height: 34, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  list: { flexGrow: 1, flexShrink: 1 },
  section: { paddingBottom: 6 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 1 },
  sectionLabel: { fontSize: 12, fontWeight: '800', letterSpacing: 0.3, textTransform: 'uppercase' },
  sectionCount: { fontSize: 12, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 9 },
  pressed: { backgroundColor: 'rgba(0,0,0,0.04)' },
  meta: { flex: 1, minWidth: 0, gap: 1 },
  name: { fontSize: 14.5, fontWeight: '700' },
  handle: { fontSize: 12 },
  // The site's `--green`, which is what says somebody is at their screen.
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#00A36C' },
  none: { fontSize: 13, paddingHorizontal: 16, paddingVertical: 12 },
});
