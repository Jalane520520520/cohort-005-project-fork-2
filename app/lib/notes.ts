export const MAX_NOTE_LENGTH = 2000;

/** The Note body as the server stores it. The client counts and compares this. */
export function normaliseNoteBody(body: string): string {
  return body.trim();
}
