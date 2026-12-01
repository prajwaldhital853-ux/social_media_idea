import React from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

/**
 * A menu that belongs to a row. The site hangs these off the button with `position:
 * absolute`, which works there because a page is one long stack of paintable boxes.
 * A list row is its own native cell, and anything a cell reaches past is either cut
 * off or buried under the next card, so the popover is lifted into a transparent
 * window and laid at the coordinates the button reported.
 */

export interface Anchor {
  x: number;
  y: number;
  w: number;
  h: number;
}

export default function Popover({
  anchor,
  width = 170,
  align = 'right',
  placement = 'below',
  gap = 6,
  screen,
  onClose,
  children,
}: {
  anchor: Anchor;
  width?: number;
  /** The menu's right edge lines up with the button's; "left" hangs off its start. */
  align?: 'right' | 'left';
  /** A menu under a header button opens downward; one on a row's foot opens upward. */
  placement?: 'below' | 'above';
  gap?: number;
  screen: { width: number; height: number };
  onClose: () => void;
  children: React.ReactNode;
}) {
  const rawLeft = align === 'right' ? anchor.x + anchor.w - width : anchor.x;
  const left = Math.max(8, Math.min(rawLeft, screen.width - width - 8));
  // A menu that opens upward is pinned by its own bottom edge: nothing here knows the
  // menu's height before it is laid out. The clamp keeps its head inside the window.
  const place = placement === 'above'
    ? { bottom: Math.min(screen.height - anchor.y + gap, screen.height - 72) }
    : { top: Math.min(anchor.y + anchor.h + gap, Math.max(8, screen.height - 12)) };
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={StyleSheet.absoluteFill}>
        <Pressable accessibilityLabel="Close" onPress={onClose} style={StyleSheet.absoluteFill} />
        <View pointerEvents="box-none" style={[s.box, { left, width }, place]}>
          {children}
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  box: { position: 'absolute' },
});
