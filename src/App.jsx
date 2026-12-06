import { useEffect, useRef, useState } from "react";

const STORAGE_KEY = "notes-bullets";

function loadNotes() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (Array.isArray(saved) && saved.length > 0) {
      return saved.map((note) => note.text).join("\n");
    }
    if (typeof saved === "string") {
      return saved;
    }
  } catch {
    // Ignore invalid saved data and start with an empty note.
  }

  return "";
}

function App() {
  const [notes, setNotes] = useState(loadNotes);
  const textareaRef = useRef(null);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
  }, [notes]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (textarea) {
      textarea.style.height = "0";
      textarea.style.height = `${textarea.scrollHeight}px`;
    }
  }, [notes]);

  const lineCount = Math.max(1, notes.split("\n").length);

  return (
    <main className="note-page">
      <header className="note-header">
        <span className="saved-status">Saved locally</span>
      </header>

      <section className="note-list" aria-label="Reminders and ideas">
        <div className="bullet-input">
          <div className="bullet-lines" aria-hidden="true">
            {Array.from({ length: lineCount }, (_, index) => (
              <span className="bullet" key={index} />
            ))}
          </div>
          <textarea
            ref={textareaRef}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            aria-label="Notes"
            rows={1}
            autoComplete="off"
          />
        </div>
      </section>
    </main>
  );
}

export default App;
