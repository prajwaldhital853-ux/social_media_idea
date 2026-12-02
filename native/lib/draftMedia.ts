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
