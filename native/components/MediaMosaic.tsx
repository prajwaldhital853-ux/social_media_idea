import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Icon from './Icon';
import ClipTile from './ClipTile';
import { fmtDur, mosaicShape, type MediaCell } from '../lib/feed';

/**
 * The shelf a post's media sits on, at the sizes the phone site gives it: one
 * picture shown whole at its own shape, two side by side, up to a five-cell
 * stack, with the count of anything past the fifth painted over the last cell.
 *
 * A lone clip is the one cell that plays: the site's card runs it in place, muted,
 * from the moment it is on screen, and hands the tap to the reel. Cells inside a
 * multi-media shelf stay the poster tile the site's `.post-video.preview` is, and
 * their tap opens the gallery.
 */

const GAP = 2;
const SHELL = '#0B0F14';
const HEIGHTS = { two: 320, three: 420, four: 420, stack: 400 };

/**
 * The shape a picture turns out to have, kept past the row that read it. A list
 * recycles its cells, and a lone picture whose ratio is re-discovered on every mount
 * grows the card by a hundred points the frame it loads — the jump a reverse scroll
 * used to shake with.
 */
const ratios = new Map<number, number>();
/** The last width the shelf was laid out at, so a recycled row is measured before it shows. */
let shelf = 0;

interface Props {
  media: MediaCell[];
  onOpen: (index: number) => void;
  /** A tap on a clip: the lone one goes to the reel, a tiled one to the gallery. */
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
          {/* The site's `.post-video.preview` is a `<video preload="metadata">`: the tile
              paints the clip's first picture and stops, and the play chip and the run time
              sit over it. A tile with nothing painted under the overlays is what read as a
              dead black column beside a live photo. */}
          {item.src ? (
            <ClipTile
              src={item.src}
              duration={item.duration}
              poster
              fit="cover"
              onOpen={() => onOpenClip(index)}
            />
          ) : null}
          <View style={styles.play}>
            <Icon name="play" size={22} color="#FFFFFF" />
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
          resizeMethod="resize"
          onLoad={(e) => {
            const box = e.nativeEvent.source;
            if (!box || !(box.width > 0 && box.height > 0)) return;
            const ratio = box.width / box.height;
            ratios.set(item.id, ratio);
            onNat?.(ratio);
          }}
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
  const [seen, setSeen] = useState(item.id);
  const [nat, setNat] = useState(() => ratios.get(item.id) || 0);
  if (seen !== item.id) {
    setSeen(item.id);
    setNat(ratios.get(item.id) || 0);
  }
  const known = (item.width && item.height ? item.width / item.height : nat) || 0;
  const ratio = known || (item.kind === 'video' ? 4 / 3 : 16 / 10);
  const height = Math.round(width / ratio);
  if (item.kind === 'video' && item.src) {
    return (
      <View style={{ width, height, backgroundColor: '#000000' }}>
        <ClipTile src={item.src} duration={item.duration} onOpen={() => onOpenClip(0)} />
      </View>
    );
  }
  return (
    <Cell
      item={item}
      index={0}
      width={width}
      height={height}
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
  // Every shelf on the screen is the same width, so the answer the last one measured
  // is good enough to build the next from: no blank 200 points on a recycled row.
  const [w, setW] = React.useState(() => shelf);
  return (
    <View
      onLayout={e => {
        const n = e.nativeEvent.layout.width;
        if (Math.abs(n - w) > 0.5) setW(n);
        shelf = n;
      }}
    >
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
  // `.post-video.preview .video-play`: the chip is centred in the tile, 52 points.
  play: {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: 52,
    height: 52,
    marginLeft: -26,
    marginTop: -26,
    borderRadius: 26,
    backgroundColor: 'rgba(15,20,25,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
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
