import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Dimensions, Easing, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Bubble from './Bubble';
import Icon from './Icon';
import { useApp } from '../lib/AppContext';
import { SHIPPED } from '../lib/limits';
import { setCreateDraft } from '../lib/draftMedia';
import { PICK_LINES, pickClips } from '../lib/pickMedia';

/**
 * The two doors the Post button opens, lifted from `components/CreateChooser.tsx`:
 * the compact card, 308 wide, sitting at the foot of the window and fading in over
 * 160ms exactly as `.chooser-card.compact` does. A reel's clips are picked and
 * uploaded here, then handed to the composer through the same one-slot draft the
 * site uses, so the reader never runs back through the file box.
 */
interface Props {
  visible: boolean;
  onClose: () => void;
  onToast: (message: string) => void;
}

export default function CreateChooser({ visible, onClose, onToast }: Props) {
  const { theme, featureLock } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const fade = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(visible);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const videoOff = featureLock('video');
  const width = Math.min(308, Dimensions.get('window').width - 24);

  /**
   * The window is opened before the fade starts, one frame later, so the first
   * frames of the animation are not spent laying out the modal.
   */
  useEffect(() => {
    if (!visible) {
      Animated.timing(fade, { toValue: 0, duration: 150, easing: Easing.out(Easing.quad), useNativeDriver: true })
        .start(({ finished }) => { if (finished) setShown(false); });
      return undefined;
    }
    setShown(true);
    const frame = requestAnimationFrame(() => {
      Animated.timing(fade, { toValue: 1, duration: 180, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
    });
    return () => cancelAnimationFrame(frame);
  }, [visible, fade]);

  const openPost = useCallback(() => {
    onClose();
    router.push('/create');
  }, [onClose, router]);

  const pickReel = async () => {
    // A closed video door answers with its own sentence instead of opening a box.
    if (videoOff) { onToast(videoOff.msg); return; }
    if (busy) return;
    setBusy(true);
    setPct(0);
    try {
      const media = await pickClips(SHIPPED.videoMb, 0, setPct);
      if (!media.length) return;
      setCreateDraft({ media, kind: 'reel' });
      onClose();
      router.push('/create');
    } catch (err) {
      onToast(err instanceof Error && err.message ? err.message : PICK_LINES.unreadable);
    } finally {
      setBusy(false);
      setPct(0);
    }
  };

  if (!shown) return null;

  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose}>
      <Animated.View style={[st.layer, { opacity: fade }]}>
        <Pressable accessibilityLabel="Close" onPress={onClose} style={StyleSheet.absoluteFill} />
        <View
          style={[st.card, {
            width,
            marginBottom: 14 + insets.bottom,
            backgroundColor: theme.paper,
            borderColor: theme.line,
          }]}
        >
          <View style={st.options}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Post"
              disabled={busy}
              onPress={openPost}
              style={({ pressed }) => [st.tile, {
                borderColor: theme.line,
                backgroundColor: pressed ? theme.brandTint : theme.surface,
              }, busy ? st.dim : null]}
            >
              <Bubble size={34} radius={11} id="chooser-post" from="#2f8f5b" to="#1f6f43">
                <Icon name="photo" size={18} color="#FFFFFF" />
              </Bubble>
              <Text allowFontScaling={false} style={[st.tileLabel, { color: theme.ink }]}>Post</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Reel"
              disabled={busy}
              onPress={() => { void pickReel(); }}
              style={({ pressed }) => [st.tile, {
                borderColor: theme.line,
                backgroundColor: pressed && !videoOff ? theme.brandTint : theme.surface,
              }, busy || videoOff ? st.dim : null]}
            >
              <Bubble size={34} radius={11} id="chooser-reel" from={theme.brand} to="#8f2831">
                <Icon name="video" size={18} color="#FFFFFF" />
              </Bubble>
              <Text allowFontScaling={false} style={[st.tileLabel, { color: theme.ink }]}>Reel</Text>
            </Pressable>
          </View>
          {busy && (
            <Text allowFontScaling={false} style={[st.busy, { color: theme.muted }]}>
              {pct ? `Uploading your clip… ${pct}%` : 'Reading your clip…'}
            </Text>
          )}
          <Pressable accessibilityRole="button" onPress={onClose} style={st.cancel}>
            <Text allowFontScaling={false} style={[st.cancelText, { color: theme.muted }]}>Cancel</Text>
          </Pressable>
        </View>
      </Animated.View>
    </Modal>
  );
}

const st = StyleSheet.create({
  layer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  card: {
    padding: 10,
    borderRadius: 18,
    borderWidth: 1,
    shadowColor: '#000000',
    shadowOpacity: 0.35,
    shadowRadius: 25,
    shadowOffset: { width: 0, height: 18 },
    elevation: 24,
  },
  options: { flexDirection: 'row', gap: 8 },
  tile: {
    flex: 1,
    alignItems: 'center',
    gap: 7,
    paddingVertical: 12,
    paddingHorizontal: 8,
    paddingBottom: 11,
    borderRadius: 14,
    borderWidth: 1,
  },
  tileLabel: { fontSize: 13, fontWeight: '700' },
  dim: { opacity: 0.55 },
  busy: { marginTop: 8, marginBottom: 2, textAlign: 'center', fontSize: 12, fontWeight: '600' },
  cancel: { marginTop: 6, paddingVertical: 7, borderRadius: 10, alignItems: 'center' },
  cancelText: { fontSize: 12, fontWeight: '700' },
});
