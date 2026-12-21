import { noteDraftStatus, type NoteDraftStatus } from "./lib/note-draft";

export { EMPTY_NOTE_MESSAGE, MAX_NOTE_LENGTH } from "./lib/note-body";

export type { NoteDraftStatus };

/**
 * What the Lesson page shows about the Note being written: its length against
 * the limit, whether it differs from the saved Note, and whether Save is open.
 */
export function describeNoteDraft(
  draft: string,
  savedBody: string | null
): NoteDraftStatus {
  return noteDraftStatus(draft, savedBody);
}
