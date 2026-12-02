import React, { useId } from 'react';
import { Circle, Defs, Ellipse, G, Path, RadialGradient, Stop, Svg } from 'react-native-svg';

/**
 * The site's own drawn marks, carried over path for path from lib/icons.tsx and
 * components/ReactionIcon.tsx. Every one of them is authored on a 24 unit view box
 * except the reaction faces, which are 48, and each takes the colour it is told
 * rather than the one a font happens to ship.
 */

type Paint = (color: string) => React.ReactNode;

const ART: Record<string, Paint> = {
  home: (c) => (
    <Path fill={c} d="M12 3.4 3.8 10.2c-.3.25-.47.62-.47 1.01V20c0 .83.67 1.5 1.5 1.5H9V14.5a.5.5 0 0 1 .5-.5h5a.5.5 0 0 1 .5.5V21.5h4.17c.83 0 1.5-.67 1.5-1.5v-8.79c0-.39-.17-.76-.47-1.01L12 3.4z" />
  ),
  search: (c) => (
    <Path fill={c} d="M10.25 3.75c-3.59 0-6.5 2.91-6.5 6.5s2.91 6.5 6.5 6.5c1.8 0 3.42-.73 4.6-1.9 1.18-1.18 1.9-2.8 1.9-4.6 0-3.59-2.91-6.5-6.5-6.5zm-8.5 6.5c0-4.69 3.81-8.5 8.5-8.5s8.5 3.81 8.5 8.5c0 1.99-.68 3.82-1.82 5.26l4.78 4.78-1.41 1.42-4.78-4.78A8.47 8.47 0 0 1 10.25 18.75c-4.69 0-8.5-3.81-8.5-8.5z" />
  ),
  bell: (c) => (
    <G matrix={[1, 0, 0, 1, 2, 1.25]}>
      <Path fill={c} d="M19.99 14.47c-.02-.02-2.14-1.64-2.1-6.03.02-2.53-.81-4.78-2.35-6.33C14.16 1.56 12.3.79 10.3.78h-.01C8.28.79 6.42 1.56 5.05 2.95 3.51 4.5 2.68 6.75 2.7 9.28c.04 4.33-2.02 5.97-2.1 6.03-.26.19-.37.53-.27.84.1.31.38.51.7.51h15.99c.31 0 .59-.2.69-.5.1-.31 0-.65-.26-.85zM10 19.75c-1.66 0-3.07-.9-3.74-2.25h7.48C13.07 18.85 11.66 19.75 10 19.75z" />
    </G>
  ),
  msg: (c) => (
    <Path fill={c} d="M1.75 10c0-4.42 3.58-8 8-8h4.37c4.49 0 8.13 3.64 8.13 8.13 0 2.96-1.61 5.68-4.2 7.11l-8.05 4.46v-3.69h-.07c-4.49.1-8.18-3.51-8.18-8.01zm8-6C6.43 4 3.75 6.69 3.75 10c0 3.37 2.77 6.08 6.14 6.01l.35-.01h1.76v2.3l5.09-2.81c1.95-1.08 3.16-3.13 3.16-5.36 0-3.39-2.74-6.13-6.13-6.13H9.75z" />
  ),
  comment: (c) => (
    <Path fill={c} d="M1.75 10c0-4.42 3.58-8 8-8h4.37c4.49 0 8.13 3.64 8.13 8.13 0 2.96-1.61 5.68-4.2 7.11l-8.05 4.46v-3.69h-.07c-4.49.1-8.18-3.51-8.18-8.01zm8-6C6.43 4 3.75 6.69 3.75 10c0 3.37 2.77 6.08 6.14 6.01l.35-.01h1.76v2.3l5.09-2.81c1.95-1.08 3.16-3.13 3.16-5.36 0-3.39-2.74-6.13-6.13-6.13H9.75z" />
  ),
  user: (c) => (
    <Path fill={c} d="M5.65 19h12.7c-.34-1.8-1.02-3.21-1.95-4.19C15.32 13.65 13.84 13 12 13s-3.32.65-4.4 1.81c-.92.98-1.61 2.39-1.95 4.19zm.49-5.56C7.63 11.85 9.65 11 12 11s4.37.85 5.86 2.44c1.48 1.58 2.37 3.8 2.63 6.46l.11 1.1H3.4l.11-1.1c.27-2.66 1.16-4.88 2.63-6.46zM12 4c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0-2c-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4-1.79-4-4-4z" />
  ),
  video: (c) => (
    <Path fill={c} d="M4 5h11a3 3 0 0 1 3 3v1.2l3.4-2.3c.6-.4 1.6 0 1.6.8v8.6c0 .8-1 1.2-1.6.8L18 14.8V16a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3zm0 2a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1H4zm6 2.6v4.8c0 .4.4.6.8.4l3.6-2.4c.3-.2.3-.6 0-.8l-3.6-2.4c-.4-.2-.8 0-.8.4z" />
  ),
  store: (c) => (
    <Path fill={c} d="M4 3h16l1.6 5.2c.4 1.6-.8 3.3-2.6 3.3-1.2 0-2.2-.7-2.6-1.7-.5 1-1.5 1.7-2.7 1.7s-2.2-.7-2.7-1.7c-.5 1-1.5 1.7-2.7 1.7-1.2 0-2.2-.7-2.6-1.7C5.8 10.8 4.8 11.5 3.6 11.5 2.1 11.5.9 10 1.3 8.4L4 3zm-.5 9.9c.5.1.9.1 1.4.1V19h14.2v-6c.5 0 .9 0 1.4-.1V20a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1v-7.1z" />
  ),
  wallet: (c) => (
    <Path fill={c} d="M3 6a3 3 0 0 1 3-3h11a1 1 0 0 1 0 2H6a1 1 0 0 0-1 1v1h14a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6zm3 3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1H6zm10.5 4a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z" />
  ),
  coin: (c) => (
    <Path fill={c} d="M12 2c5.5 0 10 4.5 10 10s-4.5 10-10 10S2 17.5 2 12 6.5 2 12 2zm0 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm0 2.5c.6 0 1 .4 1 1v.6c1.2.2 2.1.8 2.6 1.7.3.5.1 1.1-.4 1.4-.5.3-1.1.1-1.4-.4-.3-.5-.9-.8-1.8-.8-1.1 0-1.8.5-1.8 1.1 0 .6.5.9 2.1 1.3 1.9.4 3.3 1.1 3.3 2.9 0 1.5-1.1 2.5-2.6 2.8v.6c0 .6-.4 1-1 1s-1-.4-1-1v-.6c-1.4-.2-2.4-.9-2.9-1.9-.3-.5-.1-1.1.4-1.4.5-.3 1.1-.1 1.4.4.3.6 1 .9 2 .9 1.2 0 1.9-.5 1.9-1.2 0-.6-.5-1-2.1-1.3-1.9-.4-3.3-1.1-3.3-2.9 0-1.4 1.1-2.4 2.6-2.7v-.6c0-.6.4-1 1-1z" />
  ),
  gear: (c) => (
    <Path fill={c} d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zm0 2a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm-1.2-8h2.4c.5 0 .9.3 1 .8l.3 1.6c.5.2 1 .4 1.4.7l1.5-.6c.4-.2.9 0 1.2.4l1.2 2.1c.2.4.2.9-.2 1.2l-1.2 1c0 .3.1.5.1.8s0 .5-.1.8l1.2 1c.4.3.4.8.2 1.2l-1.2 2.1c-.3.4-.8.6-1.2.4l-1.5-.6c-.4.3-.9.5-1.4.7l-.3 1.6c-.1.5-.5.8-1 .8h-2.4c-.5 0-.9-.3-1-.8l-.3-1.6c-.5-.2-1-.4-1.4-.7l-1.5.6c-.4.2-.9 0-1.2-.4l-1.2-2.1c-.2-.4-.2-.9.2-1.2l1.2-1c0-.3-.1-.5-.1-.8s0-.5.1-.8l-1.2-1c-.4-.3-.4-.8-.2-1.2l1.2-2.1c.3-.4.8-.6 1.2-.4l1.5.6c.4-.3.9-.5 1.4-.7l.3-1.6c.1-.5.5-.8 1-.8z" />
  ),
  shield: (c) => (
    <Path fill={c} d="M12 1.8c.4 0 .8.1 1.2.3l6.4 2.7c.8.3 1.3 1.1 1.3 1.9v4.6c0 5-3.6 9.2-8.4 10.6-.3.1-.7.1-1 0C6.7 20.5 3.1 16.3 3.1 11.3V6.7c0-.8.5-1.6 1.3-1.9l6.4-2.7c.4-.2.8-.3 1.2-.3zm0 2.1L5.6 6.6v4.7c0 4 2.8 7.4 6.4 8.6 3.6-1.2 6.4-4.6 6.4-8.6V6.6L12 3.9zm-1 10.3l-2.2-2.2-1.4 1.4 3.6 3.6 6-6-1.4-1.4-4.6 4.6z" />
  ),
  flag: (c) => (
    <Path fill={c} d="M5 3a1 1 0 0 1 1 1v.4c1.6-.8 3.2-.8 4.8-.1 1.4.6 2.6.6 4-.1l1.7-.8c.6-.3 1.5.1 1.5.9v9.4c0 .4-.2.7-.6.9l-1.7.8c-1.9.9-3.7.9-5.5.1-1.2-.5-2.3-.5-3.6.1V21a1 1 0 0 1-2 0V4a1 1 0 0 1 1-1z" />
  ),
  menu: (c) => (
    <Path stroke={c} strokeWidth={2.2} strokeLinecap="round" fill="none" d="M4 7h16M4 12h16M4 17h12" />
  ),
  moon: (c) => (
    <Path fill={c} d="M12.1 22c5.05 0 9.27-3.62 10.14-8.42a.75.75 0 0 0-1.1-.8 7.5 7.5 0 0 1-9.92-9.92.75.75 0 0 0-.8-1.1C5.62 2.73 2 6.95 2 12c0 5.52 4.48 10 10.1 10z" />
  ),
  sun: (c) => (
    <>
      <Circle cx={12} cy={12} r={4} fill={c} />
      <Path stroke={c} strokeWidth={2} strokeLinecap="round" fill="none" d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </>
  ),
  share: (c) => (
    <Path fill={c} d="M17.5 3.5a3 3 0 0 1 .2 6H17a3 3 0 0 1-2.45-1.25l-5.2 2.6a3.05 3.05 0 0 1 0 1.3l5.2 2.6A3 3 0 1 1 14 18.5a3 3 0 0 1 .05-.55l-5.2-2.6A3 3 0 1 1 8.5 9a3 3 0 0 1 .05.55l5.2-2.6A3 3 0 0 1 17.5 3.5z" />
  ),
  thumb: (c) => (
    <Path fill={c} d="M2 10h3v11H2a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zm5 0l4.2-7.4c.3-.5.9-.7 1.4-.5 1.2.4 1.9 1.6 1.7 2.9L13.8 9H19c1.4 0 2.4 1.3 2.1 2.6l-1.5 7A2.2 2.2 0 0 1 17.5 21H8a1 1 0 0 1-1-1V10z" />
  ),
  heart: (c) => (
    <Path fill={c} d="M16.7 5.5c-1.22-.06-2.68.51-3.89 2.16l-.81 1.09-.8-1.09C9.98 6.01 8.53 5.44 7.3 5.5c-1.24.07-2.35.78-2.91 1.91-.55 1.12-.63 2.78.48 4.82 1.07 1.97 3.26 4.27 7.13 6.61 3.87-2.34 6.05-4.64 7.13-6.61 1.11-2.04 1.03-3.7.48-4.82-.56-1.13-1.67-1.84-2.91-1.91z" />
  ),
  plus: (c) => (
    <Path stroke={c} strokeWidth={2.6} strokeLinecap="round" fill="none" d="M12 5v14M5 12h14" />
  ),
  x: (c) => (
    <Path stroke={c} strokeWidth={2.4} strokeLinecap="round" fill="none" d="M6 6l12 12M18 6L6 18" />
  ),
  chev: (c) => (
    <Path stroke={c} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" fill="none" d="M15 5l-7 7 7 7" />
  ),
  down: (c) => (
    <Path stroke={c} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" fill="none" d="M6 9l6 6 6-6" />
  ),
  up: (c) => (
    <Path stroke={c} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" fill="none" d="M6 15l6-6 6 6" />
  ),
  back: (c) => (
    <Path stroke={c} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" fill="none" d="M19 12H5M11 6l-6 6 6 6" />
  ),
  send: (c) => (
    <Path fill={c} d="M3.4 2.6c-.7-.3-1.5.4-1.3 1.1l1.8 6.4c.1.4.5.7.9.8l8.2 1.1-8.2 1.1c-.4.1-.8.4-.9.8l-1.8 6.4c-.2.7.6 1.4 1.3 1.1l18-8.5c.7-.3.7-1.4 0-1.7l-18-8.6z" />
  ),
  check: (c) => (
    <Path stroke={c} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" fill="none" d="M4 12.5l5 5L20 6.5" />
  ),
  edit: (c) => (
    <>
      <Path stroke={c} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" fill="none" d="M12 20h9" />
      <Path stroke={c} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" fill="none" d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
    </>
  ),
  dots: (c) => (
    <>
      <Circle cx={5} cy={12} r={1.9} fill={c} />
      <Circle cx={12} cy={12} r={1.9} fill={c} />
      <Circle cx={19} cy={12} r={1.9} fill={c} />
    </>
  ),
  bookmark: (c) => (
    <Path fill={c} d="M6 2h12a1 1 0 0 1 1 1v18.1c0 .8-.9 1.2-1.5.8L12 18.2l-5.5 3.7c-.6.4-1.5 0-1.5-.8V3a1 1 0 0 1 1-1zm1 2v15.2l4.4-3a1 1 0 0 1 1.2 0l4.4 3V4H7z" />
  ),
  bookmarkFill: (c) => (
    <Path fill={c} d="M6 2h12a1 1 0 0 1 1 1v18.1c0 .8-.9 1.2-1.5.8L12 18.2l-5.5 3.7c-.6.4-1.5 0-1.5-.8V3a1 1 0 0 1 1-1z" />
  ),
  chart: (c) => (
    <Path fill={c} d="M4 20a1 1 0 0 1-1-1V4a1 1 0 0 1 2 0v15h15a1 1 0 0 1 0 2H4zm4-3a1 1 0 0 1-1-1v-5a1 1 0 0 1 2 0v5a1 1 0 0 1-1 1zm5 0a1 1 0 0 1-1-1V8a1 1 0 0 1 2 0v8a1 1 0 0 1-1 1zm5 0a1 1 0 0 1-1-1v-3a1 1 0 0 1 2 0v3a1 1 0 0 1-1 1zm0-6a1 1 0 0 1-1-1V6a1 1 0 0 1 2 0v4a1 1 0 0 1-1 1z" />
  ),
  users: (c) => (
    <>
      <Circle cx={9} cy={8} r={3.5} stroke={c} strokeWidth={1.8} fill="none" />
      <Path stroke={c} strokeWidth={1.8} strokeLinecap="round" fill="none" d="M2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5M16 5.2a3.5 3.5 0 0 1 0 6.6M18.5 14.9c1.6.8 2.7 2.4 3 5.1" />
    </>
  ),
  smile: (c) => (
    <>
      <Circle cx={12} cy={12} r={9} stroke={c} strokeWidth={1.8} fill="none" />
      <Path stroke={c} strokeWidth={1.8} strokeLinecap="round" fill="none" d="M8.5 14.5c.9 1.2 2.1 1.8 3.5 1.8s2.6-.6 3.5-1.8" />
      <Circle cx={9} cy={9.5} r={0.9} fill={c} />
      <Circle cx={15} cy={9.5} r={0.9} fill={c} />
    </>
  ),
  globe: (c) => (
    <>
      <Circle cx={12} cy={12} r={9} stroke={c} strokeWidth={1.8} fill="none" />
      <Path stroke={c} strokeWidth={1.8} fill="none" d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
    </>
  ),
  logout: (c) => (
    <Path stroke={c} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" fill="none" d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
  ),
  lock: (c) => (
    <>
      <Path stroke={c} strokeWidth={1.8} fill="none" d="M5 13a2.5 2.5 0 0 1 2.5-2.5h9A2.5 2.5 0 0 1 19 13v4.5a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 17.5V13z" />
      <Path stroke={c} strokeWidth={1.8} fill="none" d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    </>
  ),
  play: (c) => <Path fill={c} d="M8 5.4v13.2c0 .8.9 1.3 1.6.9l10.4-6.6c.6-.4.6-1.3 0-1.7L9.6 4.5C8.9 4.1 8 4.6 8 5.4z" />,
  /** The triangle a tapped clip flashes, at the site's own sharp corners. */
  reelPlay: (c) => <Path fill={c} d="M8 5.5v13l11-6.5L8 5.5z" />,
  /** The two bars a held clip wears, from the site's AutoVideo PAUSE_SVG. */
  pause: (c) => <Path fill={c} d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z" />,
  sound: (c) => (
    <Path fill={c} d="M4 9v6h4l5 4V5L8 9H4zm11.5 3c0-1.77-1-3.29-2.5-4.03v8.06c1.5-.74 2.5-2.26 2.5-4.03zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z" />
  ),
  soundOff: (c) => (
    <Path fill={c} d="M4 9v6h4l5 4V5L8 9H4zm12.5 3l2.1-2.1 1.4 1.4L18 13.4l2 2-1.4 1.4-2.1-2.1-2.1 2.1-1.4-1.4 2.1-2-2.1-2.1 1.4-1.4 2.1 2.1z" />
  ),
  /** The twin chevrons a double tap flashes on the side it rewound or jumped. */
  seekBack: (c) => <Path fill={c} d="M11 12l8.5-6v12L11 12zm-7 0l8.5-6v12L4 12z" />,
  seekFwd: (c) => <Path fill={c} d="M4 6l8.5 6L4 18V6zm9.5 6L22 6v12l-8.5-6z" />,

  photo: (c) => (
    <>
      <Path stroke={c} strokeWidth={1.8} fill="none" d="M4 8.5A2.5 2.5 0 0 1 6.5 6h11A2.5 2.5 0 0 1 20 8.5v7a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 15.5v-7z" />
      <Circle cx={9} cy={11} r={1.6} fill={c} />
      <Path stroke={c} strokeWidth={1.8} strokeLinejoin="round" fill="none" d="M4.6 17.4l4.3-4.1 3.2 3 2.6-2.4 4.7 4.2" />
    </>
  ),
  calendar: (c) => (
    <>
      <Path stroke={c} strokeWidth={1.8} fill="none" d="M4.5 8a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v9.5a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2V8z" />
      <Path stroke={c} strokeWidth={1.8} strokeLinecap="round" fill="none" d="M4.5 11h15M8 4.5V8M16 4.5V8" />
    </>
  ),
  forward: (c) => (
    <Path stroke={c} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" fill="none" d="M9 5l7 7-7 7" />
  ),
  link: (c) => (
    <Path stroke={c} strokeWidth={1.8} strokeLinecap="round" fill="none" d="M10 13.8a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.5 1.5M14 10.2a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5" />
  ),
  phone: (c) => (
    <Path stroke={c} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" fill="none" d="M6.5 3.5h3l1.5 4-2 1.5a12 12 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.7 2 2 0 0 1 6.5 3.5z" />
  ),
  camera: (c) => (
    <>
      <Path stroke={c} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" d="M3 8a2 2 0 0 1 2-2h2l2-3h6l2 3h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8z" />
      <Circle cx={12} cy={13} r={4} stroke={c} strokeWidth={2} fill="none" />
    </>
  ),
  /** The place marker the composer's location row and a tagged post's chip carry. */
  pin: (c) => (
    <>
      <Path stroke={c} strokeWidth={1.9} strokeLinejoin="round" fill="none" d="M12 21.5S5 14 5 9.3A7 7 0 0 1 19 9.3c0 4.7-7 12.2-7 12.2z" />
      <Circle cx={12} cy={9.4} r={2.4} stroke={c} strokeWidth={1.9} fill="none" />
    </>
  ),
  /** Facebook keeps its own blue on the share row, the way the site paints it. */
  fb: () => (
    <>
      <Path fill="#1877F2" d="M24 12a12 12 0 1 0-13.9 11.9v-8.4H7.1V12h3V9.4c0-3 1.8-4.7 4.5-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9V12h3.3l-.5 3.5h-2.8v8.4A12 12 0 0 0 24 12z" />
      <Path fill="#ffffff" d="M16.7 15.5l.5-3.5h-3.3V9.8c0-1 .5-1.9 2-1.9h1.5v-3s-1.4-.2-2.7-.2c-2.7 0-4.5 1.7-4.5 4.7V12h-3v3.5h3v8.4a12 12 0 0 0 3.8 0v-8.4h2.7z" />
    </>
  ),
};

export type IconName = keyof typeof ART;

export default function Icon({
  name, size = 24, color, style,
}: {
  name: IconName;
  size?: number;
  color: string;
  style?: React.ComponentProps<typeof Svg>['style'];
}) {
  const art = ART[name];
  if (!art) return null;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" style={style} accessible={false}>
      {art(color)}
    </Svg>
  );
}

/**
 * The five faces, drawn the way the site draws them: a shaded ball, the gloss
 * across the top, the blush on a face, and the mark that says what was felt.
 */
const FACE_BASE = ['#fff3a6', '#ffd44d', '#f39a20'];
const LIKE_BASE = ['#80d4ff', '#2995ed', '#1261c3'];
const LOVE_BASE = ['#ff9aa8', '#ef4562', '#bd2448'];

export function ReactionArt({ kind, size = 24 }: { kind: string; size?: number }) {
  const raw = useId();
  const id = raw.replace(/[^a-zA-Z0-9]/g, '');
  const face = kind !== 'like' && kind !== 'love';
  const base = face ? FACE_BASE : kind === 'like' ? LIKE_BASE : LOVE_BASE;
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" accessible={false}>
      <Defs>
        <RadialGradient id={id} cx={0.35} cy={0.24} r={0.8}>
          <Stop offset={0} stopColor={base[0]} />
          <Stop offset={0.55} stopColor={base[1]} />
          <Stop offset={1} stopColor={base[2]} />
        </RadialGradient>
        {face && (
          <RadialGradient id={`${id}c`} cx={0.5} cy={0.5} r={0.5}>
            <Stop offset={0} stopColor="#ed7950" stopOpacity={0.7} />
            <Stop offset={1} stopColor="#ed7950" stopOpacity={0} />
          </RadialGradient>
        )}
      </Defs>
      <Circle cx={24} cy={24} r={22} fill={`url(#${id})`} />
      <Ellipse cx={18} cy={9} rx={10} ry={3} fill="#ffffff" opacity={0.22} />
      {face && (
        <>
          <Ellipse cx={10} cy={29} rx={6} ry={4} fill={`url(#${id}c)`} />
          <Ellipse cx={38} cy={29} rx={6} ry={4} fill={`url(#${id}c)`} />
        </>
      )}
      {kind === 'like' && (
        <Path fill="#ffffff" d="M12 22h6v16h-6zm8 15V22l6-11c1-2 4-1 4 2l-1 8h7c3 0 4 2 3 5l-3 10c0 2-2 3-4 3h-8z" />
      )}
      {kind === 'love' && (
        <Path fill="#ffffff" d="M24 37S9 28 9 19c0-8 10-11 15-4 5-7 15-4 15 4 0 9-15 18-15 18z" />
      )}
      {kind === 'haha' && (
        <>
          <Path d="m10 21 6-4 5 4m6 0 5-4 6 4" fill="none" stroke="#653817" strokeWidth={3} strokeLinecap="round" />
          <Path d="M11 27q13 5 26 0c-1 19-25 19-26 0" fill="#693321" />
          <Path d="M14 29q10 3 20 0l-2 5H16z" fill="#ffffff" />
          <Ellipse cx={24} cy={39} rx={7} ry={3} fill="#ed7778" />
        </>
      )}
      {kind === 'wow' && (
        <>
          <Ellipse cx={16} cy={21} rx={3} ry={5} fill="#653817" />
          <Ellipse cx={32} cy={21} rx={3} ry={5} fill="#653817" />
          <Ellipse cx={24} cy={34} rx={6} ry={8} fill="#693321" />
          <Path d="m11 12 8-2m10 0 8 2" stroke="#8d571c" strokeWidth={2} strokeLinecap="round" fill="none" />
        </>
      )}
      {kind === 'sad' && (
        <>
          <Path d="m11 18 8-3m10 0 8 3" stroke="#8d571c" strokeWidth={2} strokeLinecap="round" fill="none" />
          <Ellipse cx={16} cy={23} rx={2.5} ry={3.5} fill="#653817" />
          <Ellipse cx={32} cy={23} rx={2.5} ry={3.5} fill="#653817" />
          <Path d="M17 36q7-6 14 0" stroke="#653817" strokeWidth={3} fill="none" strokeLinecap="round" />
          <Path d="M36 26s-8 9-4 12c7 5 9-3 4-12" fill="#54c5f6" />
          <Path d="m35 31-1 4" stroke="#ffffff" strokeWidth={2} strokeLinecap="round" fill="none" />
        </>
      )}
    </Svg>
  );
}
