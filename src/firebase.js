import { initializeApp } from "firebase/app";
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from "firebase/auth";
import {
  doc,
  initializeFirestore,
  onSnapshot,
  persistentLocalCache,
  persistentMultipleTabManager,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import { firebaseConfig } from "./firebaseConfig.js";

export const isConfigured = Boolean(firebaseConfig.apiKey);

let auth;
let db;
if (isConfigured) {
  const app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  // Keeps a local copy so notes load instantly and edits queue while offline.
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
}

export function watchUser(callback) {
  if (!isConfigured) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(auth, callback);
}

export const signIn = () => signInWithPopup(auth, new GoogleAuthProvider());

export const signOutUser = () => signOut(auth);

// Each user's notes are one document: notes/{uid} = { text, updatedAt }.
export function watchNotes(uid, onChange, onError) {
  return onSnapshot(
    doc(db, "notes", uid),
    { includeMetadataChanges: true },
    (snapshot) =>
      onChange({
        exists: snapshot.exists(),
        text: snapshot.data()?.text ?? "",
        pending: snapshot.metadata.hasPendingWrites,
        fromCache: snapshot.metadata.fromCache,
      }),
    onError,
  );
}

export const saveNotes = (uid, text) =>
  setDoc(doc(db, "notes", uid), { text, updatedAt: serverTimestamp() });
