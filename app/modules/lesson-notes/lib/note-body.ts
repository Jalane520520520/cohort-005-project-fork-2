export const MAX_NOTE_LENGTH = 2000;

export const EMPTY_NOTE_MESSAGE = "Write something before saving your note.";

/** The Note body as the server stores it. The client counts and compares this. */
export function normaliseNoteBody(body: string): string {
  return body.trim();
}
