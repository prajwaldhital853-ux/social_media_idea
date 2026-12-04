import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable,
  ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ChatAvatar from './Avatar';
import ChatGroupAvatar from './GroupAvatar';
import { useApp } from '../../lib/AppContext';
import { AVATAR_EDGE, pickPicture } from '../../lib/pickMedia';
import useKeyboardBand from '../../lib/useKeyboardBand';
import { NAME_LIMIT, ON_BRAND, type ChatGroup, type ChatPerson } from '../../lib/chat';
import { createGroup, groupAdd, searchPeople, showToast } from '../../lib/chatStore';

/** A handful of names, not a directory: the sheet is there to start a room. */
const ROSTER = 24;

/** The draft room the picture row previews: a face, two faces, or the mark. */
const draft = (name: string, faces: ChatPerson[], avatar: string): ChatGroup => ({
  id: 'draft', name, admin: '', adminCard: null, mine: true,
  faces, members: faces, count: faces.length, avatar,
});

interface Props {
  /** `create` asks for a name and opens the room; `add` only puts people inside one. */
  mode: 'create' | 'add';
  /** The room being added to. Ignored by `create`, which learns its number from the answer. */
  roomId?: string;
  /** Faces already inside, and this seat's own: nobody is invited twice or invites themselves. */
  exclude: string[];
  meId: string;
  onClose: () => void;
  /** Only `create` answers it, and only once the room exists. */
  onCreated?: (groupId: string) => void;
}

/**
 * The crowd half of the messages screen, in the shape the site's composer is: one sheet
 * that asks who belongs in a room, then, for a new one, what the room is called.
 *
 * The picked faces stay visible at the foot of the sheet while the list scrolls above them,
 * because a count that leaves the screen is a count nobody trusts. Nothing is written before
 * the last button is pressed, so backing out halfway costs the room nothing.
 */
export default function ChatGroupComposer({ mode, roomId = '', exclude, meId, onClose, onCreated }: Props) {
  const { t, theme } = useApp();
  const insets = useSafeAreaInsets();
  const band = useKeyboardBand();
  const [step, setStep] = useState<'pick' | 'name'>('pick');
  const [q, setQ] = useState('');
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [people, setPeople] = useState<ChatPerson[]>([]);
  const [busy, setBusy] = useState(true);
  const [sending, setSending] = useState(false);
  const [face, setFace] = useState('');
  const [photoBusy, setPhotoBusy] = useState(false);

  // Every face this sheet has ever been shown, by id. A pick is a promise about a
  // person, and a page of search results is not the place that promise is kept.
  const seen = useRef(new Map<string, ChatPerson>());
  for (const person of people) {
    if (!seen.current.has(person.id)) seen.current.set(person.id, person);
  }

  const needle = q.trim().toLowerCase();
  // Suggested people until the field is typed into; past that the whole roster is
  // searchable, so a friend the band never offers is still reachable.
  useEffect(() => {
    let live = true;
    setBusy(true);
    const id = setTimeout(() => {
      void searchPeople(needle, ROSTER).then(rows => {
        if (!live) return;
        setPeople(rows.filter(p => !exclude.includes(p.id) && p.id !== meId));
        setBusy(false);
      });
    }, needle ? 250 : 0);
    return () => { live = false; clearTimeout(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needle]);

  const chosen = useMemo(
    () => picked.map(id => seen.current.get(id)).filter((p): p is ChatPerson => !!p),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [picked],
  );
  // The chips and the member list are read off every face this sheet has ever been
  // shown, not off the page on screen now. A search that answers with one person used
  // to throw the other two picks away, and a pick that walks out of the foot band the
  // moment the field is typed into again is a pick nobody can see they still made.
  const known = chosen;

  const toggle = (id: string) =>
    setPicked(prev => (prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id]));

  /**
   * The room's own face, shrunk on the phone before it leaves it. `pickPicture` is the
   * app's own profile-picture path: the picked photo is stepped down to the edge this disc
   * is ever drawn at and re-encoded once, and only the url that comes back from
   * /api/uploads/ is what the create body carries.
   */
  const pickPhoto = async () => {
    if (photoBusy) return;
    setPhotoBusy(true);
    try {
      const taken = await pickPicture(AVATAR_EDGE, 'group');
      if (taken) setFace(taken.url);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('groupPhotoFailed'));
    } finally {
      setPhotoBusy(false);
    }
  };

  const run = async () => {
    if (sending) return;
    setSending(true);
    if (mode === 'add') {
      const done = await groupAdd(meId, roomId, picked);
      setSending(false);
      if (done) {
        onClose();
        showToast(t('groupAddedOk'));
      }
      return;
    }
    const group = await createGroup(meId, name, picked, undefined, face);
    setSending(false);
    if (!group) return;
    onClose();
    showToast(t('groupCreated'));
    onCreated?.(group.id);
  };

  const closing = () => {
    // A name typed into a sheet that is being given up on is not worth a question.
    onClose();
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={closing} statusBarTranslucent>
      <KeyboardAvoidingView
        style={styles.avoid}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* A build whose window shrinks for the keys reports the gap it already gave up and
            lifts by nothing; one that keeps its full height takes the whole keyboard. The
            sheet answers with one number measured off its own card, so the foot band with
            the picked faces and the Next button stays above the keys on both phones. */}
        <Pressable style={[styles.overlay, { paddingBottom: band.pad }]} onPress={closing}>
          <Pressable
            accessibilityRole="menu"
            onLayout={band.onLayout}
            onPress={e => e.stopPropagation()}
            style={[styles.card, { backgroundColor: theme.paper, borderColor: theme.line }]}
          >
            <View style={[styles.head, { borderColor: theme.line }]}>
              {step === 'name' && (
                <Pressable
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={t('back')}
                  onPress={() => setStep('pick')}
                  style={styles.back}
                >
                  <Ionicons name="chevron-back" size={20} color={theme.ink} />
                </Pressable>
              )}
              <Text allowFontScaling={false} numberOfLines={1} style={[styles.headTitle, { color: theme.ink }]}>
                {step === 'pick'
                  ? (mode === 'add' ? t('addPeople') : t('createGroup'))
                  : t('groupName')}
              </Text>
              <Pressable hitSlop={10} accessibilityRole="button" accessibilityLabel={t('close')} onPress={closing} style={styles.close}>
                <Ionicons name="close" size={20} color={theme.ink} />
              </Pressable>
            </View>

            {step === 'pick' ? (
              <>
                <View style={[styles.search, { backgroundColor: theme.surface }]}>
                  <Ionicons name="search" size={15} color={theme.muted} />
                  <TextInput
                    value={q}
                    onChangeText={setQ}
                    placeholder={t('searchPeople')}
                    placeholderTextColor={theme.muted}
                    style={[styles.searchInput, { color: theme.ink }]}
                  />
                </View>
                <Text allowFontScaling={false} style={[styles.hint, { color: theme.muted }]}>{t('groupPickHint')}</Text>
                <FlatList
                  data={people}
                  keyExtractor={p => p.id}
                  style={styles.list}
                  keyboardShouldPersistTaps="always"
                  ListEmptyComponent={(
                    <Text allowFontScaling={false} style={[styles.empty, { color: theme.muted }]}>
                      {busy ? '' : t('noUser')}
                    </Text>
                  )}
                  renderItem={({ item }) => {
                    const on = picked.includes(item.id);
                    return (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => toggle(item.id)}
                        style={({ pressed }) => [
                          styles.row,
                          on ? { backgroundColor: theme.brandTint } : pressed ? { backgroundColor: theme.tint } : null,
                        ]}
                      >
                        <ChatAvatar person={item} size={44} />
                        <View style={styles.meta}>
                          <Text allowFontScaling={false} numberOfLines={1} style={[styles.rowName, { color: on ? theme.brandD : theme.ink }]}>
                            {item.name}
                            {item.verified ? ' ✓' : ''}
                          </Text>
                          <Text allowFontScaling={false} numberOfLines={1} style={[styles.rowHandle, { color: theme.muted }]}>
                            @{item.username}
                          </Text>
                        </View>
                        {on && <Ionicons name="checkmark" size={18} color={theme.brand} />}
                      </Pressable>
                    );
                  }}
                />
              </>
            ) : (
              <>
                {/* `.group-pp`: the disc is the button, so the room's face is chosen the same
                    way a member's own is, and the words beside it say what will happen. */}
                <View style={[styles.pp, { borderColor: theme.line, backgroundColor: theme.surface }]}>
                  <Pressable
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={face ? t('groupPhotoChange') : t('groupPhotoAdd')}
                    onPress={() => void pickPhoto()}
                    style={styles.ppDisc}
                  >
                    <ChatGroupAvatar group={draft(name, chosen, face)} size={62} />
                    <View style={[styles.ppCam, { backgroundColor: theme.brand }]}>
                      {photoBusy
                        ? <ActivityIndicator size="small" color={ON_BRAND} />
                        : <Ionicons name="camera" size={12} color={ON_BRAND} />}
                    </View>
                  </Pressable>
                  <View style={styles.ppCopy}>
                    <Text allowFontScaling={false} numberOfLines={1} style={[styles.ppTitle, { color: theme.ink }]}>
                      {t('groupPhoto')}
                    </Text>
                    <Text allowFontScaling={false} numberOfLines={2} style={[styles.ppHint, { color: theme.muted }]}>
                      {photoBusy ? t('groupPhotoBusy') : t('groupPhotoHint')}
                    </Text>
                  </View>
                  {!!face && !photoBusy && (
                    <Pressable
                      hitSlop={10}
                      accessibilityRole="button"
                      onPress={() => setFace('')}
                      style={styles.ppClear}
                    >
                      <Text allowFontScaling={false} style={[styles.ppClearText, { color: theme.brand }]}>
                        {t('groupPhotoRemove')}
                      </Text>
                    </Pressable>
                  )}
                </View>
                <View style={[styles.search, { backgroundColor: theme.surface }]}>
                  <TextInput
                    value={name}
                    onChangeText={v => setName(v.slice(0, NAME_LIMIT))}
                    placeholder={t('groupName')}
                    placeholderTextColor={theme.muted}
                    maxLength={NAME_LIMIT}
                    style={[styles.searchInput, { color: theme.ink }]}
                  />
                </View>
                <Text allowFontScaling={false} style={[styles.hint, { color: theme.muted }]}>{t('groupNameHint')}</Text>
                <FlatList
                  data={known}
                  keyExtractor={p => p.id}
                  style={styles.list}
                  keyboardShouldPersistTaps="always"
                  ListHeaderComponent={(
                    <Text allowFontScaling={false} style={[styles.section, { color: theme.muted }]}>
                      {t('members')} ({known.length})
                    </Text>
                  )}
                  renderItem={({ item }) => (
                    <View style={styles.row}>
                      <ChatAvatar person={item} size={44} />
                      <View style={styles.meta}>
                        <Text allowFontScaling={false} numberOfLines={1} style={[styles.rowName, { color: theme.ink }]}>
                          {item.name}
                          {item.verified ? ' ✓' : ''}
                        </Text>
                        <Text allowFontScaling={false} numberOfLines={1} style={[styles.rowHandle, { color: theme.muted }]}>
                          @{item.username}
                        </Text>
                      </View>
                      <Pressable
                        hitSlop={10}
                        accessibilityRole="button"
                        accessibilityLabel={t('remove')}
                        onPress={() => toggle(item.id)}
                        style={styles.drop}
                      >
                        <Ionicons name="close" size={17} color={theme.muted} />
                      </Pressable>
                    </View>
                  )}
                />
              </>
            )}

            {/* `.group-bar`: the chosen faces, their number, and the one button this step
                answers with — all of it held above the keys rather than scrolled away. */}
            <View style={[styles.bar, { borderTopColor: theme.line }]}>
              <View style={styles.chosen}>
                {step === 'name' || !known.length ? (
                  <Text allowFontScaling={false} numberOfLines={1} style={[styles.chosenEmpty, { color: theme.muted }]}>
                    {step === 'pick' ? t('groupPickHint') : ''}
                  </Text>
                ) : (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                    {known.map(person => (
                      <View key={person.id} style={[styles.chip, { borderColor: theme.line, backgroundColor: theme.surface }]}>
                        <ChatAvatar person={person} size={22} />
                        <Text allowFontScaling={false} numberOfLines={1} style={[styles.chipText, { color: theme.ink }]}>
                          {person.name}
                        </Text>
                      </View>
                    ))}
                  </ScrollView>
                )}
              </View>
              <View style={styles.barRight}>
                {step === 'pick' && (
                  <Text allowFontScaling={false} style={[styles.count, { color: theme.muted }]}>
                    {picked.length} {picked.length === 1 ? t('groupOneSelected') : t('groupSelected')}
                  </Text>
                )}
                {step === 'pick' && mode === 'create' ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={!picked.length}
                    onPress={() => setStep('name')}
                    style={({ pressed }) => [
                      styles.go, { backgroundColor: theme.brand },
                      !picked.length && styles.off, pressed && { transform: [{ scale: 0.97 }] },
                    ]}
                  >
                    <Text allowFontScaling={false} style={styles.goText}>{t('next')}</Text>
                  </Pressable>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    disabled={sending || photoBusy || (mode === 'create' ? !name.trim() : !picked.length)}
                    onPress={() => void run()}
                    style={({ pressed }) => [
                      styles.go, { backgroundColor: theme.brand },
                      (sending || photoBusy || (mode === 'create' ? !name.trim() : !picked.length)) && styles.off,
                      pressed && { transform: [{ scale: 0.97 }] },
                    ]}
                  >
                    {sending
                      ? <ActivityIndicator size="small" color="#FFFFFF" />
                      : <Text allowFontScaling={false} style={styles.goText}>
                        {mode === 'add' ? t('addPeople') : t('groupCreate')}
                      </Text>}
                  </Pressable>
                )}
              </View>
            </View>
            {/* The phone's own bar, and only while the keys are away: the band above is
                what keeps the foot clear of them, so a strip added on top of the lift is
                the gap that reads as the sheet floating. */}
            <View style={{ height: band.keyboard ? 0 : Math.max(0, insets.bottom - 12) }} />
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  avoid: { flex: 1 },
  overlay: { flex: 1, backgroundColor: 'rgba(91,112,131,0.4)', alignItems: 'center', justifyContent: 'center' },
  card: {
    width: '92%',
    maxWidth: 460,
    // A foot band that scrolled away with the list is a band nobody read, so the sheet
    // keeps most of the screen and lets its own middle do the moving.
    maxHeight: '84%',
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  back: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  headTitle: { fontSize: 16, fontWeight: '700', flex: 1 },
  close: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 38,
    marginHorizontal: 14,
    marginTop: 12,
    paddingHorizontal: 14,
    borderRadius: 22,
  },
  searchInput: { flex: 1, minWidth: 0, fontSize: 14, padding: 0 },
  pp: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 14,
    marginTop: 12,
    padding: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
  },
  ppDisc: { width: 62, height: 62, flexShrink: 0 },
  ppCam: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ppCopy: { flex: 1, minWidth: 0, gap: 2 },
  ppTitle: { fontSize: 13.5, fontWeight: '700' },
  ppHint: { fontSize: 12 },
  ppClear: { paddingHorizontal: 4, paddingVertical: 8, flexShrink: 0 },
  ppClearText: { fontSize: 12.5, fontWeight: '700' },
  hint: { paddingHorizontal: 16, paddingTop: 8, fontSize: 12.5 },
  section: { paddingHorizontal: 8, paddingTop: 10, paddingBottom: 4, fontSize: 11.5, fontWeight: '800', letterSpacing: 0.3, textTransform: 'uppercase' },
  // A height the sheet keeps rather than one the roster dictates. The card measures
  // its own bottom to work out how far the keys cover it, and a list that grew every
  // time a name was typed or a face was picked moved that bottom, which moved the
  // lift, which moved the card: the shake was the sheet chasing its own measurement.
  list: { flexGrow: 0, flexShrink: 1, height: 216, minHeight: 120, paddingHorizontal: 8, paddingTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8, borderRadius: 12 },
  meta: { flex: 1, minWidth: 0, gap: 1 },
  rowName: { fontSize: 14, fontWeight: '700' },
  rowHandle: { fontSize: 12 },
  drop: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  empty: { textAlign: 'center', paddingVertical: 28, fontSize: 13 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    // One height, whether the band carries two chips, twenty or none at all: the
    // button it holds must not slide when a face is chosen.
    height: 66,
    flexShrink: 0,
  },
  chosen: { flex: 1, minWidth: 0, height: 34, justifyContent: 'center', overflow: 'hidden' },
  chosenEmpty: { fontSize: 12 },
  chips: { gap: 4, alignItems: 'center' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingRight: 9,
    borderRadius: 9999,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  chipText: { fontSize: 12, fontWeight: '700', maxWidth: 110 },
  barRight: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 0 },
  count: { fontSize: 12, fontWeight: '700' },
  go: { paddingVertical: 10, paddingHorizontal: 18, borderRadius: 9999, minWidth: 84, alignItems: 'center' },
  goText: { color: '#FFFFFF', fontSize: 13.5, fontWeight: '800' },
  off: { opacity: 0.45 },
});
