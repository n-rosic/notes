import { useEffect, useRef, useState } from "react";
import { saveNotes, signIn, signOutUser, watchNotes, watchUser } from "./firebase.js";

// Remembers which account this browser's local notes were last synced with,
// so the first sign-in on a device can ask before overwriting anything.
const LINKED_KEY = "notes-linked-uid";

/**
 * Keeps `text` in sync with Firestore for the signed-in user.
 * `dirty` is a ref the caller sets to true on every local edit.
 * Returns { user, status, signIn, signOut } where status is
 * "off" | "syncing" | "synced" | "offline" | "error".
 */
function reportError(error) {
  console.error("Notes sync error:", error.code, error.message);
}

export function useCloudSync({ text, applyRemote, dirty }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState("off");
  const textRef = useRef(text);
  textRef.current = text;
  const ready = useRef(false); // first server snapshot handled
  const timer = useRef(null);

  useEffect(() => watchUser(setUser), []);

  useEffect(() => {
    if (!user) {
      setStatus("off");
      return undefined;
    }

    ready.current = false;
    setStatus("syncing");

    const save = (value) => {
      dirty.current = false;
      saveNotes(user.uid, value).catch((error) => {
        reportError(error);
        setStatus("error");
      });
    };

    return watchNotes(
      user.uid,
      (snapshot) => {
        if (!ready.current) {
          // Wait for the server before deciding how to merge.
          if (snapshot.fromCache && !snapshot.exists) return;
          ready.current = true;

          const local = textRef.current;
          const linked = localStorage.getItem(LINKED_KEY) === user.uid;
          localStorage.setItem(LINKED_KEY, user.uid);

          if (!snapshot.exists || (dirty.current && linked)) {
            save(local);
            return;
          }
          if (!linked && local.trim() && snapshot.text !== local) {
            const useOnline = window.confirm(
              "You already have notes saved online.\n\nOK = show the online notes on this device.\nCancel = replace the online notes with this device's notes.",
            );
            if (!useOnline) {
              save(local);
              return;
            }
          }
          dirty.current = false;
          applyRemote(snapshot.text);
        } else if (!snapshot.pending && !dirty.current && snapshot.text !== textRef.current) {
          applyRemote(snapshot.text);
        }

        if (snapshot.pending || dirty.current) setStatus("syncing");
        else setStatus(snapshot.fromCache ? "offline" : "synced");
      },
      (error) => {
        reportError(error);
        setStatus("error");
      },
    );
  }, [user, applyRemote, dirty]);

  // Upload shortly after typing stops.
  useEffect(() => {
    if (!user || !ready.current || !dirty.current) return;
    setStatus("syncing");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      dirty.current = false;
      saveNotes(user.uid, textRef.current).catch((error) => {
        reportError(error);
        setStatus("error");
      });
    }, 500);
  }, [text, user, dirty]);

  return {
    user,
    status,
    signIn: async () => {
      try {
        await signIn();
      } catch (error) {
        if (!["auth/popup-closed-by-user", "auth/cancelled-popup-request"].includes(error.code)) {
          window.alert(`Sign-in failed: ${error.message}`);
        }
      }
    },
    signOut: async () => {
      if (!window.confirm("Sign out? Your notes stay on this device but stop syncing.")) return;
      // Flush any edit still waiting in the debounce before signing out.
      if (dirty.current && ready.current) {
        clearTimeout(timer.current);
        dirty.current = false;
        await saveNotes(user.uid, textRef.current).catch(() => {});
      }
      localStorage.removeItem(LINKED_KEY);
      await signOutUser();
    },
  };
}
