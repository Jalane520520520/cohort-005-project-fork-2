import { MAX_NOTE_LENGTH, normaliseNoteBody } from "./note-body";

export type NoteDraftStatus = {
  /** Characters the server would store: the normalised draft. */
  length: number;
  maxLength: number;
  tooLong: boolean;
  empty: boolean;
  /** The draft differs from the saved Note, once both are normalised. */
  unsaved: boolean;
  canSave: boolean;
};

export function noteDraftStatus(
  draft: string,
  savedBody: string | null
): NoteDraftStatus {
  const normalised = normaliseNoteBody(draft);
  const length = normalised.length;
  const tooLong = length > MAX_NOTE_LENGTH;
  const empty = length === 0;
  const unsaved = normalised !== (savedBody ?? "");

  return {
    length,
    maxLength: MAX_NOTE_LENGTH,
    tooLong,
    empty,
    unsaved,
    canSave: unsaved && !empty && !tooLong,
  };
}
