/**
 * A Student's Notes on Lessons, as stored. Only the owning Student's Lesson
 * page and Saved page read a Note body (docs/adr/0018).
 */
export {
  getNote,
  listNotes,
  saveNote,
  type NoteWrite,
  type SaveNoteResult,
} from "./lib/note-store";
