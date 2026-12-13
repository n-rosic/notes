import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isConfigured } from "./firebase.js";
import { useCloudSync } from "./useCloudSync.js";

const STORAGE_KEY = "notes-bullets";
const SPACER = "\u2063";

const isSpacer = (text) => text === SPACER;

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
  const [items, setItems] = useState(() => loadNotes().split("\n"));
  const [isSaved, setIsSaved] = useState(false);
  const inputRefs = useRef([]);
  const pendingFocus = useRef(null);
  const dirty = useRef(false); // local edits not yet uploaded

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items.join("\n")));
    setIsSaved(true);
  }, [items]);

  const applyRemote = useCallback((text) => {
    setItems((current) => (current.join("\n") === text ? current : text.split("\n")));
  }, []);

  const cloud = useCloudSync({ text: items.join("\n"), applyRemote, dirty });

  // Grow each bullet's textarea to fit its wrapped text.
  useLayoutEffect(() => {
    inputRefs.current.forEach((textarea) => {
      if (textarea) {
        textarea.style.height = "0";
        textarea.style.height = `${textarea.scrollHeight}px`;
      }
    });

    if (pendingFocus.current) {
      const { index, caret } = pendingFocus.current;
      pendingFocus.current = null;
      const textarea = inputRefs.current[index];
      if (textarea) {
        textarea.focus();
        textarea.setSelectionRange(caret, caret);
      }
    }
  }, [items]);

  // Re-fit heights when the window width changes wrapping.
  useEffect(() => {
    const refit = () =>
      inputRefs.current.forEach((textarea) => {
        if (textarea) {
          textarea.style.height = "0";
          textarea.style.height = `${textarea.scrollHeight}px`;
        }
      });
    window.addEventListener("resize", refit);
    return () => window.removeEventListener("resize", refit);
  }, []);

  const update = (next, focus) => {
    setIsSaved(false);
    dirty.current = true;
    if (focus) {
      pendingFocus.current = focus;
    }
    setItems(next);
  };

  const focusItem = (index, caret) => {
    const textarea = inputRefs.current[index];
    if (textarea) {
      textarea.focus();
      const position = caret === "end" ? textarea.value.length : caret;
      textarea.setSelectionRange(position, position);
    }
  };

  const insertText = (index, text) => {
    const textarea = inputRefs.current[index];
    const value = items[index];
    const before = value.slice(0, textarea.selectionStart);
    const after = value.slice(textarea.selectionEnd);
    const parts = text.split(/\r?\n/);
    const lastIndex = index + parts.length - 1;
    const lastPart = parts[parts.length - 1];
    parts[0] = before + parts[0];
    parts[parts.length - 1] = lastPart + after;
    update(
      [...items.slice(0, index), ...parts, ...items.slice(index + 1)],
      { index: lastIndex, caret: parts[parts.length - 1].length - after.length },
    );
  };

  const handleKeyDown = (event, index) => {
    const textarea = event.currentTarget;
    const { selectionStart, selectionEnd, value } = textarea;
    const collapsed = selectionStart === selectionEnd;

    if (event.key === "Enter") {
      event.preventDefault();
      if (value === "" && index > 0) {
        const next = [...items];
        next[index] = SPACER;
        next.splice(index + 1, 0, "");
        update(next, { index: index + 1, caret: 0 });
        return;
      }
      insertText(index, "\n");
      return;
    }

    if (event.key === "Backspace" && collapsed && selectionStart === 0 && index > 0) {
      event.preventDefault();
      const previous = items[index - 1];
      if (isSpacer(previous)) {
        const next = [...items];
        next.splice(index - 1, 1);
        update(next, { index: index - 1, caret: 0 });
        return;
      }
      const next = [...items];
      next.splice(index - 1, 2, previous + value);
      update(next, { index: index - 1, caret: previous.length });
      return;
    }

    if (
      event.key === "Delete" &&
      collapsed &&
      selectionEnd === value.length &&
      index < items.length - 1
    ) {
      event.preventDefault();
      if (isSpacer(items[index + 1])) {
        const next = [...items];
        next.splice(index + 1, 1);
        update(next, { index, caret: value.length });
        return;
      }
      const next = [...items];
      next.splice(index, 2, value + items[index + 1]);
      update(next, { index, caret: value.length });
      return;
    }

    if (event.key === "ArrowUp" && collapsed && selectionStart === 0 && index > 0) {
      event.preventDefault();
      let previous = index - 1;
      while (previous >= 0 && isSpacer(items[previous])) {
        previous -= 1;
      }
      if (previous >= 0) {
        focusItem(previous, "end");
      }
      return;
    }

    if (
      event.key === "ArrowDown" &&
      collapsed &&
      selectionEnd === value.length &&
      index < items.length - 1
    ) {
      event.preventDefault();
      let next = index + 1;
      while (next < items.length && isSpacer(items[next])) {
        next += 1;
      }
      if (next < items.length) {
        focusItem(next, 0);
      }
    }
  };

  inputRefs.current.length = items.length;

  const syncLabel = {
    off: "Sign in to sync",
    syncing: "Syncing…",
    synced: "Synced",
    offline: "Offline",
    error: "Sync error",
  }[cloud.status];
  const bulletSaved = cloud.user ? cloud.status === "synced" : isSaved;

  return (
    <main className="note-page">
      {isConfigured && (
        <button
          type="button"
          className={`sync-button is-${cloud.status}`}
          onClick={cloud.user ? cloud.signOut : cloud.signIn}
          title={cloud.user ? `Signed in as ${cloud.user.email}. Click to sign out.` : "Sync notes across devices"}
        >
          {syncLabel}
        </button>
      )}
      <section className="note-list" aria-label="Reminders and ideas">
        {items.map((text, index) => (
          isSpacer(text) ? (
            <div className="bullet-item is-spacer" key={index} aria-hidden="true" />
          ) : (
            <div className="bullet-item" key={index}>
              <span className="bullet-marker" aria-hidden="true">
                <span className={`bullet${bulletSaved ? " is-saved" : ""}`} />
              </span>
              <textarea
                ref={(element) => {
                  inputRefs.current[index] = element;
                }}
                value={text}
                onChange={(event) => {
                  const next = [...items];
                  next[index] = event.target.value.replace(/\r?\n/g, " ");
                  update(next);
                }}
                onKeyDown={(event) => handleKeyDown(event, index)}
                onPaste={(event) => {
                  const pasted = event.clipboardData.getData("text");
                  if (/\r?\n/.test(pasted)) {
                    event.preventDefault();
                    insertText(index, pasted);
                  }
                }}
                aria-label={`Note ${index + 1}`}
                rows={1}
                autoComplete="off"
              />
            </div>
          )
        ))}
      </section>
    </main>
  );
}

export default App;
