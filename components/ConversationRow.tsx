'use client';

import { useState } from 'react';
import Avatar from './Avatar';
import VerifiedBadge from './VerifiedBadge';
import { useApp } from '@/lib/AppContext';
import { ago } from '@/lib/utils';
import { Conversation } from '@/lib/useInbox';
import { Group, User } from '@/lib/types';
import { IC } from '@/lib/icons';

interface ConversationRowProps {
  c: Conversation;
  active?: boolean;
  avatarSize?: number;
  onOpen: (c: Conversation) => void;
}

/**
 * The picture a room keeps: its own face when whoever opened it gave it one, otherwise the
 * first two members the server picked to stand for the crowd, so a family group reads as the
 * family rather than as a stranger's face wearing the group's name. A room nobody is left in
 * falls back to the mark.
 */
export function GroupAvatar({ group, size }: { group: Group; size: number }) {
  const faces = (group.faces || []).filter((u: User) => !!u).slice(0, 2);
  const half = Math.round(size * 0.62);
  return (
    <span className="inbox-row-group-avatar" style={{ width: size, height: size }} aria-hidden="true">
      {group.avatar
        ? <img className="inbox-row-group-photo" src={group.avatar} alt="" width={size} height={size} />
        : faces.length ? faces.map(u => (
          <span className="inbox-row-group-face" key={u.id}><Avatar user={u} size={half} /></span>
        )) : <span className="inbox-row-group-mark">{IC.users}</span>}
    </span>
  );
}

/**
 * One inbox thread, used by the messages column and the top-bar popover, so the
 * unread badge and the "You:" preview are worded and counted the same way. The
 * ⋮ beside the row holds the thread's own action — delete — which is why it is
 * a sibling of the row button, not a child of it.
 *
 * A room's row is drawn from its own record: named after the group, fronted by
 * two of its members, and its preview says who spoke, because in a crowd "You:"
 * aside, a name is the only thing that tells two rows of words apart.
 */
export default function ConversationRow({ c, active, avatarSize = 52, onOpen }: ConversationRowProps) {
  const { db, me, t, deleteConversation, groupHide, showToast } = useApp();
  const [menuOpen, setMenuOpen] = useState(false);
  const last = c.last;
  const receipt = last && !c.group && last.from === me?.id ? last.status || (last.read ? 'read' : 'delivered') : null;
  // Who said the last word of a room. The row's own message carries the server's
  // title for the sender, and the cache is the fallback for a row that landed on
  // a live frame before the member list was ever read.
  const speaker = c.group && last && last.from !== me?.id
    ? last.senderName || (db.users.find(u => u.id === last.from)?.name ?? '')
    : '';

  return (
    <div className={`inbox-row-wrap ${active ? 'active' : ''}`}>
      <button
        type="button"
        className={`inbox-row ${c.unread ? 'unread' : ''} ${active ? 'active' : ''}`}
        aria-current={active ? 'true' : undefined}
        onClick={() => onOpen(c)}
      >
        {c.group ? <GroupAvatar group={c.group} size={avatarSize} /> : c.other && <Avatar user={c.other} size={avatarSize} />}
        <span className="inbox-row-main">
          <span className="inbox-row-top">
            <b>{c.title}{!c.group && c.other?.verified && <VerifiedBadge />}</b>
            {c.last && <span className="inbox-row-time">{ago(c.last.ts, db.lang)}</span>}
          </span>
          <span className={`inbox-row-preview ${c.last ? '' : 'hint'}`}>
            {c.last
              ? c.last.deleted
                ? t('messageDeleted')
                : `${speaker ? `${speaker}: ` : c.last.from === me?.id ? `${t('you')}: ` : ''}${c.last.text}`
              : c.group ? t('groupEmpty') : t('mutualHint')}
            {receipt && <span className={`chat-receipt ${receipt}`}>{receipt === 'sent' ? '✓' : '✓✓'}</span>}
          </span>
        </span>
        {c.unread > 0 && <span className="inbox-badge">{c.unread}</span>}
      </button>
      {me && !c.suggested && (!!c.group || !!c.other) && (
        <div className="inbox-row-menu-wrap">
          <button
            type="button"
            className="icon-btn inbox-row-menu-btn"
            aria-label={t('delChat')}
            onClick={e => { e.stopPropagation(); setMenuOpen(v => !v); }}
          >
            {IC.dots}
          </button>
          {menuOpen && (
            <div className="post-menu inbox-row-menu" onClick={e => e.stopPropagation()}>
              <button
                type="button"
                className="post-menu-item danger"
                onClick={e => {
                  e.stopPropagation();
                  setMenuOpen(false);
                  // A room's delete is this column's door only — the crowd keeps their
                  // rows and a word said inside brings it back — so it asks a different
                  // door than a pair's thread does.
                  const done = c.group
                    ? groupHide(c.group.id)
                    : deleteConversation(c.other!.id);
                  void done.then(ok => { if (ok) showToast(t('chatDeleted')); });
                }}
              >
                {t('delChat')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
