'use client';

import { createPortal } from 'react-dom';
import Link from 'next/link';
import Avatar from './Avatar';
import { IC } from '@/lib/icons';
import { useApp } from '@/lib/AppContext';
import { useBackClose } from '@/lib/useBackClose';
import { User } from '@/lib/types';

export interface PeopleSection {
  label: string;
  people: User[];
  /** What the list says when nobody is in it. */
  empty?: string;
  /** Whether to wear the green mark. Only the crowd that is present earns it. */
  dot?: boolean;
}

interface Props {
  title: string;
  sections: PeopleSection[];
  onClose: () => void;
}

/**
 * A named list of the people in a room, in the shape the site already uses for a
 * sheet: the crowd is asked one question at a time and answered with faces.
 *
 * Two sections is the whole reason it takes a list rather than one array. Who read
 * a line and who has not are the same crowd cut in half, and a sheet that showed
 * only one side would leave the reader guessing at the rest.
 */
export default function RoomPeopleSheet({ title, sections, onClose }: Props) {
  const { t } = useApp();
  useBackClose(true, onClose);
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="modal-overlay" data-stays-open onClick={onClose}>
      <div
        className="modal-content people-modal room-people-sheet"
        role="dialog"
        aria-label={title}
        onClick={e => e.stopPropagation()}
      >
        <div className="modal-header">
          <b>{title}</b>
          <button type="button" className="modal-close" onClick={onClose} aria-label={t('close')}>{IC.x}</button>
        </div>
        <div className="room-people-list">
          {sections.map(section => (
            <section className="room-people-section" key={section.label}>
              <h3 className="room-people-head">
                {section.label}
                <small>{section.people.length}</small>
              </h3>
              {section.people.length === 0 ? (
                <p className="feed-empty">{section.empty || t('nobodyOnline')}</p>
              ) : section.people.map(person => (
                <Link
                  className="room-people-row"
                  key={person.id}
                  href={`/u/${person.username}`}
                  onClick={onClose}
                >
                  <Avatar user={person} size={38} />
                  <span className="room-people-meta">
                    <b>{person.name}</b>
                    <small>@{person.username}</small>
                  </span>
                  {section.dot && <span className="room-people-dot" aria-hidden="true" />}
                </Link>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
