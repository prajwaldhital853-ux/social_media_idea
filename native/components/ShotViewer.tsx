import React, { useEffect, useRef, useState } from 'react';
import {
  Dimensions, FlatList, Image, Modal, Pressable, StyleSheet, Text, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from './Icon';
import { useApp } from '../lib/AppContext';
import { holdStage } from '../lib/mediaVoice';
import { noteStep } from '../lib/ErrorGuard';

/**
 * The full picture a tap on an ad's photo opens, on the same dark plate the site's
 * lightbox paints. An ad carries up to five photos, so the plate walks: the reader
 * swipes sideways one picture at a time, and the arrows under it go the way the
 * listing page's own pill does.
 */

export interface Shot {
  src: string;
  caption?: string;
}

export default function ShotViewer({ shots, start = 0, onClose }: { shots: Shot[]; start?: number; onClose: () => void }) {
  const { t } = useApp();
  const insets = useSafeAreaInsets();
  const screen = Dimensions.get('window');
  const list = useRef<FlatList<Shot>>(null);
  const [index, setIndex] = useState(Math.max(0, Math.min(start, shots.length - 1)));

  const at = Math.min(index, shots.length - 1);
  const caption = shots[at]?.caption ?? '';

  // A process the phone ends leaves this file nothing to catch. The pair of marks around
  // the full picture is what turns a silent close while a profile photo is open into a
  // step that can be read back on the Problems page.
  //
  // The stage ask is the memory half of the same moment: a Modal is not a navigation, so
  // every clip on the page behind this one still believes it is on the glass, holds its
  // decoder and keeps asking for the shelf's voice — while the picture itself is the
  // largest bitmap in the process. They take up again on their own once it closes.
  useEffect(() => {
    noteStep(`zoom open: ${shots.length} shot${shots.length === 1 ? '' : 's'}`);
    holdStage(true);
    return () => {
      holdStage(false);
      noteStep('zoom close');
    };
  }, []);

  const step = (delta: number) => {
    const next = Math.max(0, Math.min(shots.length - 1, at + delta));
    if (next === at) return;
    setIndex(next);
    list.current?.scrollToOffset({ offset: screen.width * next, animated: true });
  };

  return (
    <Modal visible animationType="none" onRequestClose={onClose} statusBarTranslucent transparent>
      <View style={st.plate}>
        <FlatList
          ref={list}
          data={shots}
          keyExtractor={(item, i) => `${item.src}-${i}`}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={at}
          getItemLayout={(_, i) => ({ length: screen.width, offset: screen.width * i, index: i })}
          onMomentumScrollEnd={e => {
            const next = Math.max(0, Math.min(Math.round(e.nativeEvent.contentOffset.x / screen.width), shots.length - 1));
            setIndex(prev => (prev === next ? prev : next));
          }}
          contentContainerStyle={st.strip}
          renderItem={({ item, index: i }) => (
            <View
              style={[st.slide, {
                width: screen.width,
                paddingTop: insets.top + 64,
                paddingBottom: insets.bottom + (shots.length > 1 ? 92 : 58),
              }]}
            >
              <Image source={{ uri: item.src }} style={st.photo} resizeMode="contain" resizeMethod="resize" accessibilityLabel={`Photo ${i + 1} of ${shots.length}`} />
            </View>
          )}
        />

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('back')}
          onPress={onClose}
          style={({ pressed }) => [st.close, { top: insets.top + 14 }, pressed ? { opacity: 0.75 } : null]}
          hitSlop={6}
        >
          <Icon name="x" size={22} color="#FFFFFF" />
        </Pressable>

        <View style={[st.foot, { bottom: insets.bottom + 16 }]} pointerEvents="box-none">
          {!!caption && (
            <Text allowFontScaling={false} style={st.caption} numberOfLines={2}>{caption}</Text>
          )}
          {shots.length > 1 && (
            <View style={st.nav}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('back')}
                disabled={at === 0}
                onPress={() => step(-1)}
                style={({ pressed }) => [st.navBtn, at === 0 ? { opacity: 0.35 } : pressed ? { opacity: 0.7 } : null]}
              >
                <Icon name="back" size={14} color="#FFFFFF" />
              </Pressable>
              <Text allowFontScaling={false} style={st.count}>{at + 1} / {shots.length}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('next')}
                disabled={at >= shots.length - 1}
                onPress={() => step(1)}
                style={({ pressed }) => [st.navBtn, at >= shots.length - 1 ? { opacity: 0.35 } : pressed ? { opacity: 0.7 } : null]}
              >
                <Icon name="chev" size={14} color="#FFFFFF" />
              </Pressable>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  plate: { flex: 1, backgroundColor: 'rgba(8, 10, 12, 0.92)' },
  strip: { flexGrow: 1 },
  slide: { alignItems: 'center', justifyContent: 'center' },
  photo: { width: '100%', height: '100%' },
  close: {
    position: 'absolute',
    right: 18,
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  foot: { position: 'absolute', left: 24, right: 24, alignItems: 'center', gap: 12 },
  caption: { color: 'rgba(255, 255, 255, 0.82)', fontSize: 13.5, textAlign: 'center' },
  nav: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
  },
  navBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  count: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
    minWidth: 36,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
});
