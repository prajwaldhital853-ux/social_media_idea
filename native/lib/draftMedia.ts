import type { Post } from './feed';
import type { Attachment } from './pickMedia';

/**
 * The clip a reel chooser already picked, held between the two screens the way
 * `lib/draftMedia.ts` holds it on the site: the chooser uploads, then hands the
 * composer a draft instead of running the reader back through the picker.
 */
export interface CreateDraft {
  media: Attachment[];
  kind: 'post' | 'reel';
}

let pending: CreateDraft | null = null;

export const setCreateDraft = (draft: CreateDraft) => { pending = draft; };

export const takeCreateDraft = (): CreateDraft | null => {
  const draft = pending;
  pending = null;
  return draft;
};

/**
 * The row the profile editor just saved, held for the page it came from the way
 * `merge()` in the site's AppContext folds a patch response into the open lists:
 * the profile paints the new values on the frame it returns to, then re-reads.
 * A picture that moved is called out separately, because the site drops every
 * cached shelf for it rather than leaving a stale banner in a post's card.
 */
export interface ProfileDraft<T> {
  username: string;
  row: Partial<T>;
  pictures: boolean;
}

let profileDraft: ProfileDraft<unknown> | null = null;

export const setProfileDraft = <T>(draft: ProfileDraft<T>) => { profileDraft = draft as ProfileDraft<unknown>; };

export const takeProfileDraft = <T>(username: string): ProfileDraft<T> | null => {
  const draft = profileDraft && profileDraft.username === username ? profileDraft : null;
  profileDraft = null;
  return draft ? { ...draft, row: draft.row as Partial<T> } : null;
};

/**
 * The row the composer just saved, with the sentence the site's composer toasts over it.
 * `merge({ posts: [mapPost(row)] })` folds a patch response into every list the page holds;
 * a phone has one visible page, so the screen that regains focus takes the row, paints it
 * in place of the card the reader was looking at, and says what was done.
 */
export interface PostDraft {
  row: Post;
  line: string;
}

let postDraft: PostDraft | null = null;

export const setPostDraft = (draft: PostDraft) => { postDraft = draft; };

export const takePostDraft = (): PostDraft | null => {
  const draft = postDraft;
  postDraft = null;
  return draft;
};
