import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { Dimensions, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { ImageManipulator, SaveFormat, type ImageManipulatorContext, type ImageRef } from 'expo-image-manipulator';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from './Icon';
import Svg, { Circle, Defs, Mask, Rect } from 'react-native-svg';
import { useApp } from '../lib/AppContext';
import type { Still } from '../lib/pickMedia';

/**
 * `components/ImageCropper.tsx` in the app: the same stage, the same frame maths,
 * the same four-times ceiling and the same two buttons. A profile picture is
 * framed into a 1:1 circle and a banner into the picture's own shape, and what
 * leaves the phone is the framed piece at the web's own edge, never the whole file.
 */

const MAX_ZOOM = 4;
const STEP = 1.3;

const clamp = (v: number, lo: number, hi: number) => (hi < lo ? lo : Math.min(hi, Math.max(lo, v)));

export interface CropAsk extends Still {
  /** Width over height of the frame. Left out, the frame takes the picture's own shape. */
  ratio?: number;
  /** A circular preview, which is what a profile picture gets. */
  round?: boolean;
  /** Longest edge of the exported picture, in pixels. */
  max: number;
}

export interface CropSheetHandle {
  /** Frames a picture the picker just handed over. Null means the reader backed out. */
  crop: (ask: CropAsk) => Promise<Still | null>;
}

interface View3 { zoom: number; x: number; y: number }
const FLAT: View3 = { zoom: 1, x: 0, y: 0 };

const CropSheet = forwardRef<CropSheetHandle>(function CropSheet(_props, ref) {
  const { theme, t } = useApp();
  const insets = useSafeAreaInsets();
  const win = Dimensions.get('window');
  const [ask, setAsk] = useState<CropAsk | null>(null);
  const [view, setView] = useState<View3>(FLAT);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const resolver = useRef<((still: Still | null) => void) | null>(null);
  const touch = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  const drag = useRef({ x: 0, y: 0, view: FLAT });
  // The gesture reads where the picture stands right now, not what the last render
  // said: a run of moves lands before the sheet repaints.
  const live = useRef<View3>(FLAT);
  const put = (next: View3) => { live.current = next; setView(next); };

  const settle = (still: Still | null) => {
    const done = resolver.current;
    resolver.current = null;
    setAsk(null);
    live.current = FLAT;
    setView(FLAT);
    setBusy(false);
    setFailed('');
    done?.(still);
  };

  useImperativeHandle(ref, () => ({
    crop: (next: CropAsk) => new Promise<Still | null>((resolve) => {
      resolver.current = resolve;
      live.current = FLAT;
      setView(FLAT);
      setBusy(false);
      setFailed('');
      setAsk(next);
    }),
  }));

  // The sheet's own room, then the frame inside it, exactly as the site measures
  // them: a free crop shrinks the stage to the picture instead of letterboxing it.
  const card = Math.min(400, win.width * 0.84);
  const boxW = card - 36;
  const boxH = Math.min(win.height * 0.52, 360) - 28;
  const nat = { w: ask?.width || 0, h: ask?.height || 0 };
  const ar = ask ? (ask.ratio || (nat.w && nat.h ? nat.w / nat.h : 0)) : 0;
  let fw = boxW;
  let fh = ar ? boxW / ar : boxH;
  if (fh > boxH) {
    fh = boxH;
    fw = fh * ar;
  }
  const size = { w: Math.max(0, Math.round(fw)), h: Math.max(0, Math.round(fh)) };
  const stageH = ask && !ask.ratio ? size.h + 28 : Math.min(win.height * 0.52, 360);

  /** The scale, the picture's size at it, and how far it may be pushed around. */
  const geom = (cur: View3) => {
    const base = nat.w && size.w ? Math.max(size.w / nat.w, size.h / nat.h) : 1;
    const scale = base * cur.zoom;
    const dispW = nat.w * scale;
    const dispH = nat.h * scale;
    const limit = { x: Math.max(0, (dispW - size.w) / 2), y: Math.max(0, (dispH - size.h) / 2) };
    const px = clamp(cur.x, -limit.x, limit.x);
    const py = clamp(cur.y, -limit.y, limit.y);
    return { scale, dispW, dispH, limit, px, py, left: (size.w - dispW) / 2 + px, top: (size.h - dispH) / 2 + py };
  };

  const zoomTo = (next: number) => {
    const z = clamp(next, 1, MAX_ZOOM);
    // Whatever sits under the middle of the frame stays there while the picture grows.
    const cur = live.current;
    if (z === cur.zoom) return;
    const g = geom(cur);
    const k = z / cur.zoom;
    put({ zoom: z, x: clamp(g.px * k, -g.limit.x * k, g.limit.x * k), y: clamp(g.py * k, -g.limit.y * k, g.limit.y * k) });
  };

  const spread = () => {
    const pts = Array.from(touch.current.values());
    return pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0;
  };

  // The screen's own numbers, the way the site reads clientX: one origin for every
  // finger and every move, so a picture that shifts under the finger cannot drag its
  // own coordinates along with it.
  type Touch = { identifier: number; pageX: number; pageY: number };
  const touchesOf = (e: { nativeEvent: { touches: readonly unknown[] } }): Touch[] =>
    (e.nativeEvent.touches as Touch[]).map(x => ({ identifier: x.identifier, pageX: x.pageX, pageY: x.pageY }));

  const remember = (list: Touch[]) => {
    touch.current = new Map(list.map(p => [p.identifier, { x: p.pageX, y: p.pageY }]));
  };

  /** The drag starts from the picture's clamped seat, so a pull off a wall answers at once. */
  const anchor = (p: Touch) => {
    const g = geom(live.current);
    drag.current = { x: p.pageX, y: p.pageY, view: { ...live.current, x: g.px, y: g.py } };
  };

  const onGrant = (e: { nativeEvent: { touches: readonly unknown[] } }) => {
    const list = touchesOf(e);
    remember(list);
    if (list.length === 1) anchor(list[0]);
    else pinch.current = spread();
    setFailed('');
  };

  const onMove = (e: { nativeEvent: { touches: readonly unknown[] } }) => {
    const list = touchesOf(e);
    if (!list.length) return;
    remember(list);
    if (list.length >= 2) {
      const d = spread();
      // A second finger does not always get its own grant, so the first two-finger
      // move is the one that measures the spread the pinch grows from.
      if (pinch.current <= 0) { pinch.current = d; return; }
      if (d > 0) {
        zoomTo(live.current.zoom * (d / pinch.current));
        pinch.current = d;
      }
      return;
    }
    const g0 = drag.current;
    const g = geom(live.current);
    put({
      ...live.current,
      x: clamp(g0.view.x + list[0].pageX - g0.x, -g.limit.x, g.limit.x),
      y: clamp(g0.view.y + list[0].pageY - g0.y, -g.limit.y, g.limit.y),
    });
  };

  const onEnd = (e: { nativeEvent: { touches: readonly unknown[] } }) => {
    const left = touchesOf(e);
    remember(left);
    pinch.current = 0;
    if (left.length === 1) anchor(left[0]);
  };

  const apply = async () => {
    if (!ask || !nat.w || !size.w || busy) return;
    setBusy(true);
    setFailed('');
    const g = geom(view);
    const sx = Math.round(clamp(-g.left / g.scale, 0, Math.max(0, nat.w - 1)));
    const sy = Math.round(clamp(-g.top / g.scale, 0, Math.max(0, nat.h - 1)));
    const sw = Math.max(1, Math.min(Math.round(size.w / g.scale), nat.w - sx));
    const sh = Math.max(1, Math.min(Math.round(size.h / g.scale), nat.h - sy));
    const shrink = Math.min(1, ask.max / Math.max(sw, sh));
    const out = { width: Math.max(1, Math.round(sw * shrink)), height: Math.max(1, Math.round(sh * shrink)) };
    // The picture is decoded capped before anything is cut out of it. Cutting a camera
    // file used to build the whole hundred-megapixel bitmap in the app's own heap first,
    // and a phone does not hand that back as a JavaScript error for a boundary to catch:
    // it ends the process. The crop rectangle is then moved into the space the decoder
    // actually delivered, so the piece which comes out is the piece the reader framed.
    const ceiling = Math.max(1200, ask.max * 2);
    const loaded = ImageManipulator.manipulate(ask.uri, { maxWidth: ceiling, maxHeight: ceiling });
    let base: ImageRef | null = null;
    let cut: ImageManipulatorContext | null = null;
    let made: ImageRef | null = null;
    try {
      base = await loaded.renderAsync();
      const k = base.width > 0 && nat.w > 0 ? base.width / nat.w : 1;
      const ox = Math.round(sx * k);
      const oy = Math.round(sy * k);
      cut = ImageManipulator.manipulate(base);
      made = await cut
        .crop({
          originX: ox,
          originY: oy,
          width: Math.max(1, Math.min(Math.round(sw * k), Math.round((base.width || nat.w) - ox))),
          height: Math.max(1, Math.min(Math.round(sh * k), Math.round((base.height || nat.h) - oy))),
        })
        .resize(out)
        .renderAsync();
      const saved = await made.saveAsync({ compress: 0.94, format: SaveFormat.JPEG });
      settle({ uri: saved.uri, width: saved.width, height: saved.height });
    } catch {
      setFailed('This photo could not be cropped. Try another one.');
      setBusy(false);
    } finally {
      // Each of these holds a bitmap, and the sheet hands out another one on the very next
      // tap. Waiting for the collector is how the second crop used to be the one that died.
      made?.release();
      cut?.release();
      base?.release();
      loaded.release();
    }
  };

  if (!ask) return null;
  const g = geom(view);

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => settle(null)}>
      <View style={[st.layer, { backgroundColor: 'rgba(91, 112, 131, 0.4)' }]}>
        <Pressable accessibilityLabel={t('close')} onPress={() => settle(null)} style={StyleSheet.absoluteFill} />
        <View style={[st.card, { width: card, backgroundColor: theme.paper, marginBottom: 14 + insets.bottom }]}>
          <View style={st.head}>
            <Text allowFontScaling={false} style={[st.title, { color: theme.ink }]}>{t('cropTitle')}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t('close')} onPress={() => settle(null)} hitSlop={8} style={st.close}>
              <Icon name="x" size={20} color={theme.ink} />
            </Pressable>
          </View>

          <View style={[st.stage, { height: stageH }]}>
            <View
              accessible
              accessibilityLabel={t('cropZoom')}
              onStartShouldSetResponder={() => true}
              onMoveShouldSetResponder={() => true}
              onResponderTerminationRequest={() => false}
              onResponderGrant={onGrant}
              onResponderMove={onMove}
              onResponderRelease={onEnd}
              onResponderTerminate={onEnd}
              style={[st.frame, { width: size.w, height: size.h }, ask.round ? st.round : null]}
            >
              {!!nat.w && (
                <Image
                  source={{ uri: ask.uri }}
                  style={{ width: g.dispW, height: g.dispH, position: 'absolute', left: g.left, top: g.top }}
                  resizeMode="stretch"
                  resizeMethod="resize"
                  accessible={false}
                />
              )}
              {ask.round && size.w > 0 && (
                <Svg width={size.w} height={size.h} style={StyleSheet.absoluteFill} pointerEvents="none">
                  <Defs>
                    <Mask id="crop-hole">
                      <Rect width={size.w} height={size.h} fill="#fff" />
                      <Circle cx={size.w / 2} cy={size.h / 2} r={size.w / 2} fill="#000" />
                    </Mask>
                  </Defs>
                  <Rect width={size.w} height={size.h} fill="rgba(8, 9, 12, 0.5)" mask="url(#crop-hole)" />
                </Svg>
              )}
            </View>
          </View>

          <Text allowFontScaling={false} style={[st.hint, { color: theme.muted }]}>{t('cropHint')}</Text>

          <View style={st.zoomRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('cropZoomOut')}
              disabled={view.zoom <= 1 || busy}
              onPress={() => zoomTo(view.zoom / STEP)}
              style={({ pressed }) => [st.zoomBtn, { borderColor: theme.line }, view.zoom <= 1 ? st.off : null, pressed ? st.pressed : null]}
            >
              <Text allowFontScaling={false} style={[st.zoomSign, { color: theme.ink }]}>{'−'}</Text>
            </Pressable>
            <Text allowFontScaling={false} style={[st.zoomLevel, { color: theme.muted }]}>{`${Math.round(view.zoom * 100)}%`}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('cropZoomIn')}
              disabled={view.zoom >= MAX_ZOOM || busy}
              onPress={() => zoomTo(view.zoom * STEP)}
              style={({ pressed }) => [st.zoomBtn, { borderColor: theme.line }, view.zoom >= MAX_ZOOM ? st.off : null, pressed ? st.pressed : null]}
            >
              <Text allowFontScaling={false} style={[st.zoomSign, { color: theme.ink }]}>+</Text>
            </Pressable>
          </View>

          {!!failed && (
            <Text allowFontScaling={false} style={[st.error, { color: theme.red }]}>{failed}</Text>
          )}

          <View style={st.actions}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => settle(null)}
              style={({ pressed }) => [st.ghost, { borderColor: theme.line }, pressed ? st.pressed : null, busy ? st.off : null]}
            >
              <Text allowFontScaling={false} style={[st.ghostText, { color: theme.ink }]}>{t('cancel')}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy || !nat.w}
              onPress={() => { void apply(); }}
              style={({ pressed }) => [st.apply, { backgroundColor: theme.brand }, pressed ? st.pressed : null, busy || !nat.w ? st.off : null]}
            >
              <Text allowFontScaling={false} style={[st.applyText, { color: theme.onBrand }]}>{busy ? '…' : t('cropApply')}</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
});

const st = StyleSheet.create({
  layer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 14,
    gap: 12,
    shadowColor: '#000000',
    shadowOpacity: 0.35,
    shadowRadius: 25,
    shadowOffset: { width: 0, height: 18 },
    elevation: 24,
  },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 15, fontWeight: '800' },
  close: { padding: 2 },
  // The stage is the black the picture is framed in, at the sheet's own height.
  stage: {
    backgroundColor: '#12151a',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  frame: { overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.45)' },
  round: { borderRadius: 999 },
  hint: { fontSize: 12.5, textAlign: 'center' },
  zoomRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14 },
  zoomBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomSign: { fontSize: 20, lineHeight: 22 },
  zoomLevel: { minWidth: 46, textAlign: 'center', fontSize: 12.5, fontWeight: '600' },
  error: { fontSize: 12.5, textAlign: 'center' },
  actions: { flexDirection: 'row', gap: 10 },
  ghost: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostText: { fontSize: 13.5, fontWeight: '700' },
  apply: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyText: { fontSize: 13.5, fontWeight: '800' },
  pressed: { opacity: 0.86 },
  off: { opacity: 0.38 },
});

export default CropSheet;
