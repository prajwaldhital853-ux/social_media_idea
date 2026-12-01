import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { fmtDur, mosaicShape, type MediaCell } from '../lib/feed';

/**
 * The shelf a post's media sits on, at the sizes the phone site gives it: one
 * picture shown whole at its own shape, two side by side, up to a five-cell
 * stack, with the count of anything past the fifth painted over the last cell.
 */

const GAP = 2;
const SHELL = '#0B0F14';
const HEIGHTS = { two: 320, three: 420, four: 420, stack: 400 };

interface Props {
  media: MediaCell[];
  onOpen: (index: number) => void;
  /** A clip has no playable frame in the app yet, so its cell still draws the
   *  play button and the run time the site prints, and the tap says what is missing. */
  onOpenClip: (index: number) => void;
}

function Cell({
  item,
  index,
  width,
  height,
  cover,
  badge,
  onNat,
  onOpen,
  onOpenClip,
}: {
  item: MediaCell;
  index: number;
  width: number;
  height: number;
  cover: boolean;
  badge?: number;
  /** A picture whose shape the feed row never carried tells the card its own ratio. */
  onNat?: (ratio: number) => void;
  onOpen: (i: number) => void;
  onOpenClip: (i: number) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="View attachment"
      onPress={() => (item.kind === 'video' ? onOpenClip(index) : onOpen(index))}
      style={{ width, height, backgroundColor: SHELL, overflow: 'hidden' }}
    >
      {item.kind === 'video' ? (
        <>
          <View style={styles.play}>
            <Ionicons name="play" size={26} color="#FFFFFF" />
          </View>
          <View style={styles.hud}>
            <Text style={styles.duration}>{fmtDur(item.duration)}</Text>
          </View>
        </>
      ) : item.src ? (
        <Image
          source={{ uri: item.src }}
          style={{ width, height }}
          resizeMode={cover ? 'cover' : 'contain'}
          onLoad={onNat
            ? (e) => {
              const box = e.nativeEvent.source;
              if (box && box.width > 0 && box.height > 0) onNat(box.width / box.height);
            }
            : undefined}
        />
      ) : null}
      {badge ? (
        <View style={styles.more}>
          <Text style={styles.moreText}>+{badge}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * A lone picture is shown whole at its own shape and a lone clip at its own, so
 * the box waits for the file's ratio when the row did not carry one: a clip
 * holds a plain 4:3 and a photo a 16:10 until the bytes say otherwise, the way
 * the site's `.single` frame releases its aspect-ratio and lets the image speak.
 */
function SingleCell({
  item,
  width,
  onOpen,
  onOpenClip,
}: {
  item: MediaCell;
  width: number;
  onOpen: (i: number) => void;
  onOpenClip: (i: number) => void;
}) {
  const [nat, setNat] = useState(0);
  const known = (item.width && item.height ? item.width / item.height : nat) || 0;
  const ratio = known || (item.kind === 'video' ? 4 / 3 : 16 / 10);
  return (
    <Cell
      item={item}
      index={0}
      width={width}
      height={Math.round(width / ratio)}
      cover={item.kind === 'video'}
      onNat={item.width && item.height ? undefined : setNat}
      onOpen={onOpen}
      onOpenClip={onOpenClip}
    />
  );
}

export default function MediaMosaic({ media, onOpen, onOpenClip }: Props) {
  const shown = media.slice(0, 5);
  if (!shown.length) return null;
  const extra = media.length - shown.length;
  const shape = mosaicShape(shown.length);

  return (
    <View style={styles.wrap}>
      <Measure>
        {(w) => {
          if (shape === 'single') {
            return (
              <SingleCell
                item={shown[0]}
                width={w}
                onOpen={onOpen}
                onOpenClip={onOpenClip}
              />
            );
          }
          const h = shape === 'two' ? HEIGHTS.two : shape === 'three' ? HEIGHTS.three : shape === 'four' ? HEIGHTS.four : HEIGHTS.stack;
          if (shape === 'two') {
            const cw = (w - GAP) / 2;
            return (
              <View style={{ flexDirection: 'row', gap: GAP, height: h }}>
                {[0, 1].map(i => (
                  <Cell
                    key={shown[i].id}
                    item={shown[i]}
                    index={i}
                    width={cw}
                    height={h}
                    cover
                    badge={extra > 0 && i === 1 ? extra : undefined}
                    onOpen={onOpen}
                    onOpenClip={onOpenClip}
                  />
                ))}
              </View>
            );
          }
          if (shape === 'three') {
            const inner = w - GAP;
            const left = Math.round((inner * 1.2) / 2.2);
            const right = inner - left;
            const rh = (h - GAP) / 2;
            return (
              <View style={{ flexDirection: 'row', gap: GAP, height: h }}>
                <Cell
                  item={shown[0]}
                  index={0}
                  width={left}
                  height={h}
                  cover
                  onOpen={onOpen}
                  onOpenClip={onOpenClip}
                />
                <View style={{ width: right, gap: GAP }}>
                  {[1, 2].map(i => (
                    <Cell
                      key={shown[i].id}
                      item={shown[i]}
                      index={i}
                      width={right}
                      height={rh}
                      cover
                      badge={extra > 0 && i === 2 ? extra : undefined}
                      onOpen={onOpen}
                      onOpenClip={onOpenClip}
                    />
                  ))}
                </View>
              </View>
            );
          }
          // Four is a plain 2x2; five or more is a wide pair over a tight trio.
          const inner = w - GAP * 5;
          const col = inner / 6;
          const spans = shape === 'four' ? [3, 3, 3, 3] : [3, 3, 2, 2, 2];
          const wide = spans[0] === 3;
          const cw = (i: number) => (wide ? col * spans[i] + GAP * (spans[i] - 1) : col * spans[i] + GAP * (spans[i] - 1));
          const top = Math.round(((h - GAP) * 1.2) / 2.1);
          const bottom = h - GAP - top;
          const rowOf = (from: number, to: number, rowH: number) => {
            const cells = [];
            for (let i = from; i <= to && i < shown.length; i += 1) {
              cells.push(
                <Cell
                  key={shown[i].id}
                  item={shown[i]}
                  index={i}
                  width={cw(i)}
                  height={rowH}
                  cover
                  badge={extra > 0 && i === shown.length - 1 ? extra : undefined}
                  onOpen={onOpen}
                  onOpenClip={onOpenClip}
                />,
              );
            }
            return (
              <View style={{ flexDirection: 'row', gap: GAP, height: rowH }}>
                {cells}
              </View>
            );
          };
          return (
            <View style={{ gap: GAP, height: h }}>
              {rowOf(0, 1, top)}
              {rowOf(2, shown.length - 1, bottom)}
            </View>
          );
        }}
      </Measure>
    </View>
  );
}

/** The mosaic is full-bleed, so it only learns its own width once laid out. */
function Measure({ children }: { children: (width: number) => React.ReactNode }) {
  const [w, setW] = React.useState(0);
  return (
    <View onLayout={e => { const n = e.nativeEvent.layout.width; if (Math.abs(n - w) > 0.5) setW(n); }}>
      {w ? children(w) : <View style={{ height: 200 }} />}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: 4,
    marginBottom: 2,
    // The shelf runs the full width of the screen on a phone: the card's own
    // padding is pulled back with a negative margin, and the frame the desk gets
    // (radius, hairline) is dropped here so no stripe of page colour is left down
    // either side of a multi-photo post.
    marginHorizontal: -12,
    backgroundColor: SHELL,
    overflow: 'hidden',
  },
  play: {
    position: 'absolute',
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(15,20,25,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    top: 0,
    bottom: 0,
    zIndex: 2,
  },
  hud: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    zIndex: 2,
  },
  duration: {
    backgroundColor: 'rgba(0,0,0,0.75)',
    color: '#FFFFFF',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 4,
    fontSize: 12,
    fontWeight: '500',
  },
  more: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(10,12,16,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  moreText: { color: '#FFFFFF', fontSize: 24, fontWeight: '800', letterSpacing: 0.5 },
});
