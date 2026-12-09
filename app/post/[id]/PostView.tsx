'use client';

import { useMemo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import AppShell from '@/components/AppShell';
import PostCard from '@/components/PostCard';
import Comments from '@/components/Comments';
import { useApp } from '@/lib/AppContext';
import { canSeePost, privateIds } from '@/lib/utils';
import { postsFragment, useSeedCache, useServerSeed } from '@/lib/lists';
import { useRemoteRow } from '@/lib/useRemoteRow';
import { goBack } from '@/lib/navStack';
import { IC } from '@/lib/icons';

export default function PostPage({ seedRow }: { seedRow?: any }) {
  const params = useParams();
  const router = useRouter();
  const { db: cache, me, t } = useApp();
  const id = String(params.id || '');
  // The row the page was built for, read at the door. A crawler is refused at /api/, so this is
  // the only copy of the post it will ever see; the reader's own pull still runs underneath it,
  // because that answer carries their seat and this one cannot.
  const frag = useMemo(() => postsFragment(me?.id || null), [me?.id]);
  const seed = useServerSeed(seedRow ? [seedRow] : undefined, frag);
  const live = cache.posts.find(p => p.id === id);
  const db = useSeedCache(cache, seed, !live);
  const post = db.posts.find(p => p.id === id);
  const { remote, pull } = useRemoteRow('post', id, !!live);

  const available = !!post && post.status === 'live' && canSeePost(post, me?.id ?? null, db.follows, privateIds(db.users));
  const author = post ? db.users.find(u => u.id === post.uid) : undefined;

  return <AppShell paintServer>
    <div className="thread-view">
      <header className="detail-header">
        <button
          type="button"
          className="icon-btn"
          aria-label={t('back')}
          onClick={() => goBack(router, '/')}
        >
          {IC.back}
        </button>
        <h1>
          <span className="post-title-pencil" aria-hidden="true">{IC.edit}</span>
          {available && author ? `${author.name}'s post` : 'Post'}
        </h1>
        <span className="detail-header-spacer"/>
      </header>
      {available && author && post ? (
        <div className="post-page-content">
          <PostCard post={post} author={author} featured/>
          <div className="post-page-comments">
            <Comments postId={post.id}/>
          </div>
        </div>
      ) : remote === 'loading' ? (
        <div className="feed-skeleton" aria-hidden="true">
          <div className="feed-skeleton-head"><span className="sk-avatar" /><span className="sk-lines"><i /><i /></span></div>
          <div className="sk-lines wide"><i /><i /></div>
        </div>
      ) : remote === 'error' ? (
        <p className="feed-empty">
          {t('postFailed')} <button type="button" className="ghost-btn" onClick={pull}>{t('retry')}</button>
        </p>
      ) : (
        <p className="feed-empty">{t('unavailable')}</p>
      )}
    </div>
  </AppShell>;
}
