import { Component, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isConfigured } from "./firebase.js";
import { useCloudSync } from "./useCloudSync.js";

const STORAGE_KEY = "notes-bullets";
const SPACER = "\u2063";

const isSpacer = (text) => text === SPACER;

function getCaretOffset(element, node, offset) {
  const range = document.createRange();
  range.selectNodeContents(element);
  range.setEnd(node, offset);
  return range.toString().length;
}

function setCaretOffset(element, offset) {
  const range = document.createRange();
  const selection = window.getSelection();
  const textElement = element.querySelector(".bullet-text") ?? element;
  const walker = document.createTreeWalker(textElement, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  let remaining = offset;

  while (node) {
    if (remaining <= node.textContent.length) {
      range.setStart(node, remaining);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    remaining -= node.textContent.length;
    node = walker.nextNode();
  }

  range.selectNodeContents(textElement);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

function getTextPoint(element, offset) {
  const textElement = element.querySelector(".bullet-text") ?? element;
  const walker = document.createTreeWalker(textElement, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  let remaining = offset;

  while (node) {
    if (remaining <= node.textContent.length) {
      return { node, offset: remaining };
    }
    remaining -= node.textContent.length;
    node = walker.nextNode();
  }

  const range = document.createRange();
  range.selectNodeContents(textElement);
  range.collapse(false);
  return { node: range.startContainer, offset: range.startOffset };
}

function setSelection(anchor, focus) {
  const selection = window.getSelection();
  if (!selection) {
    return;
  }

  if (selection.setBaseAndExtent) {
    selection.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
    return;
  }

  const range = document.createRange();
  range.setStart(anchor.node, anchor.offset);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
  selection.extend(focus.node, focus.offset);
}

function getCaretAtPoint(x, y) {
  if (document.caretPositionFromPoint) {
    const position = document.caretPositionFromPoint(x, y);
    return position && { node: position.offsetNode, offset: position.offset };
  }

  const range = document.caretRangeFromPoint?.(x, y);
  return range && { node: range.startContainer, offset: range.startOffset };
}

function getBulletItem(node) {
  const element = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  return element?.closest(".bullet-item:not(.is-spacer)");
}

// Turns a DOM selection point into { index, offset } in the bullets.
// Mobile browsers can put the caret on the list itself (between bullets)
// instead of inside a bullet's text, so that case is mapped too.
function getTextPosition(list, node, offset) {
  if (node === list) {
    const children = list.children;
    if (children.length === 0) {
      return null;
    }
    const atEnd = offset > 0;
    const item = children[atEnd ? Math.min(offset, children.length) - 1 : 0];
    if (item.classList.contains("is-spacer")) {
      return null;
    }
    return { index: Number(item.dataset.index), offset: atEnd ? item.textContent.length : 0 };
  }
  const item = getBulletItem(node);
  if (!item || !list.contains(item)) {
    return null;
  }
  return { index: Number(item.dataset.index), offset: getCaretOffset(item, node, offset) };
}

// Like getTextPosition, but resolves any point in the list (including spacer
// lines and the list itself) to { index, offset } in the items array, where
// index is the child's position. `edge` says which side of a spacer to use.
function resolvePoint(list, node, offset, edge) {
  const children = Array.from(list.children);
  if (children.length === 0) {
    return null;
  }
  if (node === list) {
    if (offset < children.length) {
      return { index: offset, offset: 0 };
    }
    const last = children.length - 1;
    return { index: last, offset: textOf(children[last]).length };
  }
  const index = children.findIndex((child) => child.contains(node));
  if (index === -1) {
    return null;
  }
  const child = children[index];
  if (child.classList.contains("is-spacer")) {
    return { index, offset: edge === "start" ? 0 : SPACER.length };
  }
  return { index, offset: Math.min(getCaretOffset(child, node, offset), textOf(child).length) };
}

function textOf(child) {
  return child.classList.contains("is-spacer") ? SPACER : child.textContent;
}

// The selection as item positions, or null if it is outside the list.
function getSelectionRange(list) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed) {
    return null;
  }
  const range = selection.getRangeAt(0);
  if (!list.contains(range.startContainer) || !list.contains(range.endContainer)) {
    return null;
  }
  const start = resolvePoint(list, range.startContainer, range.startOffset, "start");
  const end = resolvePoint(list, range.endContainer, range.endOffset, "end");
  if (!start || !end) {
    return null;
  }
  const startItem = getBulletItem(range.startContainer);
  const endItem = getBulletItem(range.endContainer);
  // Within one bullet's text the browser can edit natively without
  // breaking the bullet structure.
  const withinOneBullet = startItem && startItem === endItem;
  return { start, end, withinOneBullet };
}

// True if the list's DOM no longer matches what React rendered.
function isStructureBroken(list, items) {
  const children = list.children;
  // Stray text or <br> nodes left directly in the list also count.
  if (children.length !== items.length || list.childNodes.length !== items.length) {
    return true;
  }
  return Array.from(children).some((child, index) => {
    const spacer = child.classList.contains("is-spacer");
    if (spacer !== isSpacer(items[index])) {
      return true;
    }
    return (
      !spacer &&
      (child.children.length !== 1 || !child.firstElementChild.classList.contains("bullet-text"))
    );
  });
}

function getSelectionPoint() {
  const selection = window.getSelection();
  if (!selection?.rangeCount) {
    return null;
  }
  const item = getBulletItem(selection.focusNode);
  if (!item) {
    return null;
  }
  return {
    index: Number(item.dataset.index),
    caret: getCaretOffset(item, selection.focusNode, selection.focusOffset),
  };
}

const HISTORY_LIMIT = 200;
const TYPING_GROUP_MS = 1000;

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

// Last line of defence: if the browser changed the list's DOM in a way that
// makes React throw while updating it, drop the broken DOM and render the
// list again from state instead of leaving a blank page.
class ListBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error) {
    console.error("Note list crashed, rebuilding it:", error);
    this.props.onError(error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function App() {
  const [items, setItems] = useState(() => loadNotes().split("\n"));
  const [isSaved, setIsSaved] = useState(false);
  const inputRefs = useRef([]);
  const listRef = useRef(null);
  const dragAnchor = useRef(null);
  const pendingSelection = useRef(null);
  const pendingFocus = useRef(null);
  const lastFocus = useRef(null); // where the caret was last put after an edit
  const dirty = useRef(false); // local edits not yet uploaded
  // Undo history. Each entry is a past state and the caret to restore with it.
  const history = useRef({ undo: [], redo: [], lastKind: null, lastAt: 0, breakNext: false });
  const beforeCaret = useRef(null); // caret just before the edit being recorded
  const inputInfo = useRef(null); // what the pending native input is doing
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);
  // Bumped to make React rebuild the list from scratch when the browser has
  // changed its DOM in a way React cannot reconcile.
  const [listKey, setListKey] = useState(0);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items.join("\n")));
    setIsSaved(true);
  }, [items]);

  const applyRemote = useCallback((text) => {
    setItems((current) => {
      if (current.join("\n") === text) {
        return current;
      }
      // Undoing past a change from another device would silently revert it.
      history.current.undo = [];
      history.current.redo = [];
      return text.split("\n");
    });
  }, []);

  const cloud = useCloudSync({ text: items.join("\n"), applyRemote, dirty });

  useEffect(() => {
    const stopSelecting = () => {
      dragAnchor.current = null;
    };
    window.addEventListener("pointerup", stopSelecting);
    window.addEventListener("pointercancel", stopSelecting);
    return () => {
      window.removeEventListener("pointerup", stopSelecting);
      window.removeEventListener("pointercancel", stopSelecting);
    };
  }, []);

  useLayoutEffect(() => {
    if (pendingFocus.current) {
      const { index, caret } = pendingFocus.current;
      pendingFocus.current = null;
      lastFocus.current = { index, caret };
      const item = inputRefs.current[index];
      if (item) {
        listRef.current.focus();
        setCaretOffset(item, caret);
      }
      return;
    }

    if (pendingSelection.current) {
      const { anchorIndex, anchorOffset, focusIndex, focusOffset } = pendingSelection.current;
      pendingSelection.current = null;
      const anchorItem = inputRefs.current[anchorIndex];
      const focusItem = inputRefs.current[focusIndex];
      if (anchorItem && focusItem) {
        setSelection(
          getTextPoint(anchorItem, anchorOffset),
          getTextPoint(focusItem, focusOffset),
        );
      }
    }
  }, [items]);

  // `typing` ({ kind, wordBreak }) marks edits that come from typing, so a
  // burst of keystrokes undoes as one step.
  const update = (next, focus, typing) => {
    const h = history.current;
    const now = Date.now();
    const coalesce =
      typing && h.lastKind === typing.kind && now - h.lastAt < TYPING_GROUP_MS && !h.breakNext;
    if (!coalesce) {
      h.undo.push({ items, caret: beforeCaret.current ?? getSelectionPoint() });
      if (h.undo.length > HISTORY_LIMIT) {
        h.undo.shift();
      }
    }
    h.redo = [];
    h.lastKind = typing?.kind ?? null;
    h.lastAt = now;
    h.breakNext = Boolean(typing?.wordBreak);
    beforeCaret.current = null;

    setIsSaved(false);
    dirty.current = true;
    if (focus) {
      pendingFocus.current = focus;
    }
    setItems(next);
  };

  const showToast = (message) => {
    clearTimeout(toastTimer.current);
    setToast({ message, id: Date.now() });
    toastTimer.current = setTimeout(() => setToast(null), 900);
  };

  const restore = (from, to, label) => {
    const h = history.current;
    const entry = h[from].pop();
    if (!entry) {
      showToast(`Nothing to ${label.toLowerCase()}`);
      return;
    }
    h[to].push({ items, caret: getSelectionPoint() });
    h.lastKind = null;
    beforeCaret.current = null;

    // Only move the caret if the note is being edited; focusing it on mobile
    // would pop up the keyboard.
    if (entry.caret && document.activeElement === listRef.current) {
      const index = Math.min(entry.caret.index, entry.items.length - 1);
      pendingFocus.current = { index, caret: Math.min(entry.caret.caret, entry.items[index].length) };
    }
    setIsSaved(false);
    dirty.current = true;
    setItems(entry.items);
    showToast(label);
  };

  const undo = () => restore("undo", "redo", "Undo");
  const redo = () => restore("redo", "undo", "Redo");
  const undoRef = useRef(undo);
  const redoRef = useRef(redo);
  undoRef.current = undo;
  redoRef.current = redo;

  // Replaces a selection that spans bullets (or touches spacers or the list
  // itself) with `text`. Returns false if the browser can handle it natively.
  const replaceSelection = (text) => {
    const selection = getSelectionRange(listRef.current);
    if (!selection || selection.withinOneBullet) {
      return false;
    }
    const { start, end } = selection;
    const removesWholeItems =
      text === "" && start.offset === 0 && end.offset === items[end.index].length;
    if (removesWholeItems) {
      const next = [...items.slice(0, start.index), ...items.slice(end.index + 1)];
      if (next.length === 0) {
        next.push("");
      }
      const focusIndex = Math.min(start.index, next.length - 1);
      update(next, {
        index: focusIndex,
        caret: start.index < next.length ? 0 : next[focusIndex].length,
      });
      return true;
    }
    const startText = isSpacer(items[start.index]) ? "" : items[start.index];
    const endText = isSpacer(items[end.index]) ? "" : items[end.index];
    const before = startText.slice(0, start.offset);
    const after = endText.slice(isSpacer(items[end.index]) ? 0 : end.offset);
    const parts = text.split(/\r?\n/);
    parts[0] = before + parts[0];
    parts[parts.length - 1] += after;
    update(
      [...items.slice(0, start.index), ...parts, ...items.slice(end.index + 1)],
      {
        index: start.index + parts.length - 1,
        caret: parts[parts.length - 1].length - after.length,
      },
    );
    return true;
  };
  const replaceSelectionRef = useRef(replaceSelection);
  replaceSelectionRef.current = replaceSelection;

  // Backspace in an empty first bullet has nothing to merge into, so remove
  // the bullet (and any spacer lines after it) instead of leaving it on top.
  // Returns false if that does not apply.
  const removeEmptyFirstBullet = () => {
    const selection = window.getSelection();
    const point = getSelectionPoint();
    if (!selection?.isCollapsed || !point || point.index !== 0 || items[0] !== "") {
      return false;
    }
    let first = 1;
    while (first < items.length && isSpacer(items[first])) {
      first += 1;
    }
    if (first >= items.length) {
      return false;
    }
    update(items.slice(first), { index: 0, caret: 0 });
    return true;
  };
  const removeEmptyFirstBulletRef = useRef(removeEmptyFirstBullet);
  removeEmptyFirstBulletRef.current = removeEmptyFirstBullet;

  // Native beforeinput (React's onBeforeInput only covers text insertion):
  // remember the caret before each edit, route the OS undo/redo
  // (iPad keyboard buttons, shake to undo) through our history, and take
  // over edits of selections that span bullets, which the browser would do
  // by deleting elements React owns (blanking the page).
  useEffect(() => {
    const list = listRef.current;
    const onBeforeInput = (event) => {
      if (event.inputType === "historyUndo" || event.inputType === "historyRedo") {
        event.preventDefault();
        (event.inputType === "historyUndo" ? undoRef : redoRef).current();
        return;
      }
      const type = event.inputType ?? "";
      if (
        type === "deleteContentBackward" &&
        event.cancelable &&
        removeEmptyFirstBulletRef.current()
      ) {
        event.preventDefault();
        return;
      }
      const replacement = type.startsWith("delete")
        ? ""
        : type === "insertText" || type === "insertReplacementText"
          ? event.data ?? event.dataTransfer?.getData("text/plain") ?? ""
          : type === "insertParagraph" || type === "insertLineBreak"
            ? "\n"
            : null;
      if (replacement !== null && event.cancelable) {
        beforeCaret.current = getSelectionPoint();
        if (replaceSelectionRef.current(replacement.replace(/\r/g, ""))) {
          event.preventDefault();
          return;
        }
        // Mobile keyboards often send Enter only as beforeinput (no usable
        // keydown), so split the bullet here too instead of natively.
        if (
          (type === "insertParagraph" || type === "insertLineBreak") &&
          pressEnterRef.current()
        ) {
          event.preventDefault();
          return;
        }
      }
      beforeCaret.current = getSelectionPoint();
      inputInfo.current = {
        kind: event.inputType?.startsWith("delete") ? "delete" : "insert",
        wordBreak: /\s/.test(event.data ?? ""),
      };
    };
    list.addEventListener("beforeinput", onBeforeInput);
    return () => list.removeEventListener("beforeinput", onBeforeInput);
  }, [listKey]);

  const focusItem = (index, caret) => {
    const item = inputRefs.current[index];
    if (item) {
      listRef.current.focus();
      const position = caret === "end" ? items[index].length : caret;
      setCaretOffset(item, position);
    }
  };

  // Replaces the text from (index, selectionStart) to (endIndex, selectionEnd).
  const insertText = (index, text, selectionStart, selectionEnd, endIndex = index) => {
    const before = items[index].slice(0, selectionStart);
    const after = items[endIndex].slice(selectionEnd);
    const parts = text.split(/\r?\n/);
    const lastIndex = index + parts.length - 1;
    parts[0] = before + parts[0];
    parts[parts.length - 1] += after;
    update(
      [...items.slice(0, index), ...parts, ...items.slice(endIndex + 1)],
      { index: lastIndex, caret: parts[parts.length - 1].length - after.length },
    );
  };

  // Enter inside one bullet: split it, or on an empty bullet make a break.
  // Returns false if the selection is not within one bullet.
  const pressEnter = () => {
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    const list = listRef.current;
    if (!range || !list.contains(range.startContainer)) {
      return false;
    }
    let item = getBulletItem(range.startContainer);
    if (!item && selection.isCollapsed) {
      // Mobile Chrome can put the caret in an empty bullet on the list (or a
      // spacer) next to it instead of inside it, so find that empty bullet.
      const children = Array.from(list.children);
      const at =
        range.startContainer === list
          ? range.startOffset
          : children.findIndex((child) => child.contains(range.startContainer));
      item = [children[at], children[at - 1], children[at + 1]].find(
        (child) =>
          child && !child.classList.contains("is-spacer") && items[Number(child.dataset.index)] === "",
      );
      if (!item && lastFocus.current && items[lastFocus.current.index] === "") {
        item = inputRefs.current[lastFocus.current.index];
      }
      if (!item) {
        return false;
      }
    }
    if (!item || !list.contains(item)) {
      return false;
    }
    const index = Number(item.dataset.index);
    const value = items[index];
    const inside = item.contains(range.startContainer) && item.contains(range.endContainer);
    if (!inside && value !== "") {
      return false;
    }
    const selectionStart = inside ? getCaretOffset(item, range.startContainer, range.startOffset) : 0;
    const selectionEnd = inside ? getCaretOffset(item, range.endContainer, range.endOffset) : 0;
    if (value === "" && index > 0) {
      const next = [...items];
      next[index] = SPACER;
      // Between existing bullets the empty bullet just becomes the break,
      // and the caret moves on to the bullet below it.
      let below = index + 1;
      while (below < items.length && isSpacer(items[below])) {
        below += 1;
      }
      if (below < items.length) {
        update(next, { index: below, caret: 0 });
        return true;
      }
      next.splice(index + 1, 0, "");
      update(next, { index: index + 1, caret: 0 });
      return true;
    }
    insertText(index, "\n", selectionStart, selectionEnd);
    return true;
  };
  const pressEnterRef = useRef(pressEnter);
  pressEnterRef.current = pressEnter;

  const handleKeyDown = (event) => {
    // Left over from a beforeinput that did not lead to an edit.
    beforeCaret.current = null;

    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && !event.altKey && (key === "z" || key === "y")) {
      event.preventDefault();
      if (key === "y" || event.shiftKey) {
        redo();
      } else {
        undo();
      }
      return;
    }

    const selection = window.getSelection();
    if (
      selection && !selection.isCollapsed &&
      (event.key === "Backspace" || event.key === "Delete") &&
      replaceSelection("")
    ) {
      event.preventDefault();
      return;
    }

    if (event.key === "Enter") {
      if (pressEnter()) {
        event.preventDefault();
      }
      return;
    }

    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    const anchor = selection?.anchorNode;
    const anchorElement = anchor?.nodeType === Node.ELEMENT_NODE ? anchor : anchor?.parentElement;
    const item = anchorElement?.closest(".bullet-item:not(.is-spacer)");
    if (!range || !item) {
      return;
    }

    const index = Number(item.dataset.index);
    const value = items[index];
    const selectionWithinItem =
      item.contains(range.startContainer) && item.contains(range.endContainer);
    const selectionStart = selectionWithinItem
      ? getCaretOffset(item, range.startContainer, range.startOffset)
      : 0;
    const selectionEnd = selectionWithinItem
      ? getCaretOffset(item, range.endContainer, range.endOffset)
      : value.length;
    const collapsed = selection.isCollapsed;

    if (event.key === "Backspace" && collapsed && index === 0 && removeEmptyFirstBullet()) {
      event.preventDefault();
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
      <ListBoundary
        key={listKey}
        onError={() => {
          setListKey((key) => key + 1);
          showToast("Recovered");
        }}
      >
      <section
        ref={listRef}
        className={`note-list${bulletSaved ? " is-saved" : ""}`}
        contentEditable
        suppressContentEditableWarning
        role="textbox"
        aria-label="Reminders and ideas"
        aria-multiline="true"
        onPointerDown={(event) => {
          // A tap moves the caret, so the last edit's caret no longer applies.
          lastFocus.current = null;
          // Custom drag-selection is for mouse only; on touch it fights the
          // native selection handles and prevents selecting across bullets.
          if (event.pointerType !== "mouse" || event.button !== 0) {
            return;
          }
          const caret = getCaretAtPoint(event.clientX, event.clientY);
          if (caret && listRef.current.contains(caret.node)) {
            dragAnchor.current = caret;
          }
        }}
        onPointerMove={(event) => {
          const anchor = dragAnchor.current;
          if (!anchor || event.pointerType !== "mouse" || !(event.buttons & 1)) {
            return;
          }
          const caret = getCaretAtPoint(event.clientX, event.clientY);
          const selection = window.getSelection();
          if (caret && selection && listRef.current.contains(caret.node)) {
            setSelection(anchor, caret);
          }
        }}
        onKeyDown={handleKeyDown}
        onCut={(event) => {
          const selection = window.getSelection();
          const text = selection?.toString() ?? "";
          if (replaceSelection("")) {
            event.preventDefault();
            event.clipboardData.setData("text/plain", text);
          }
        }}
        onInput={() => {
          const list = listRef.current;
          if (isStructureBroken(list, items)) {
            // The browser removed or rearranged elements React owns; letting
            // React reconcile them would crash and blank the page. Read the
            // text that is left, then rebuild the list from scratch.
            const next = Array.from(list.children).map((child) => {
              const text = child.textContent.replaceAll(SPACER, "").replace(/\r?\n/g, " ");
              return child.classList.contains("is-spacer") && text === "" ? SPACER : text;
            });
            if (next.length === 0) {
              next.push("");
            }
            const selection = window.getSelection();
            const caret = selection?.rangeCount
              ? resolvePoint(list, selection.focusNode, selection.focusOffset, "start")
              : null;
            inputInfo.current = null;
            setListKey((key) => key + 1);
            update(
              next,
              caret && !isSpacer(next[caret.index])
                ? { index: caret.index, caret: caret.offset }
                : undefined,
            );
            return;
          }
          const next = Array.from(listRef.current.children).map((item) =>
            // A spacer stays a spacer until something is typed into it.
            item.classList.contains("is-spacer") && item.textContent.replaceAll(SPACER, "") === ""
              ? SPACER
              : item.textContent.replaceAll(SPACER, "").replace(/\r?\n/g, " "),
          );
          const selection = window.getSelection();
          const anchorNode = selection?.anchorNode;
          const focusNode = selection?.focusNode;
          const anchorElement =
            anchorNode?.nodeType === Node.ELEMENT_NODE ? anchorNode : anchorNode?.parentElement;
          const focusElement =
            focusNode?.nodeType === Node.ELEMENT_NODE ? focusNode : focusNode?.parentElement;
          const anchorItem = anchorElement?.closest(".bullet-item:not(.is-spacer)");
          const focusItem = focusElement?.closest(".bullet-item:not(.is-spacer)");
          if (anchorItem && focusItem) {
            pendingSelection.current = {
              anchorIndex: Number(anchorItem.dataset.index),
              anchorOffset: getCaretOffset(anchorItem, anchorNode, selection.anchorOffset),
              focusIndex: Number(focusItem.dataset.index),
              focusOffset: getCaretOffset(focusItem, focusNode, selection.focusOffset),
            };
          }
          const typing = inputInfo.current ?? { kind: "insert" };
          inputInfo.current = null;
          update(next, undefined, typing);
        }}
        onPaste={(event) => {
          const selection = window.getSelection();
          if (!selection?.rangeCount) {
            return;
          }
          const range = selection.getRangeAt(0);
          const start = getTextPosition(listRef.current, range.startContainer, range.startOffset);
          const end = getTextPosition(listRef.current, range.endContainer, range.endOffset);
          if (!start || !end) {
            return;
          }
          // Always paste plain text ourselves: a native paste can drop rich
          // HTML into the list and break the bullets.
          event.preventDefault();
          insertText(
            start.index,
            event.clipboardData.getData("text/plain").replace(/\r/g, ""),
            start.offset,
            end.offset,
            end.index,
          );
        }}
      >
        {items.map((text, index) => (
          isSpacer(text) ? (
            // Editable (not contentEditable={false}) so mobile selection can
            // be dragged across it.
            <div className="bullet-item is-spacer" key={index} aria-hidden="true">
              <br />
            </div>
          ) : (
            <div
              className="bullet-item"
              data-index={index}
              key={index}
              ref={(element) => {
                inputRefs.current[index] = element;
              }}
            >
              <div className="bullet-text">{text}</div>
            </div>
          )
        ))}
      </section>
      </ListBoundary>
      <div className="history-buttons">
        {[
          ["Undo", undo, "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11"],
          ["Redo", redo, "m15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13"],
        ].map(([label, action, path]) => (
          <button
            key={label}
            type="button"
            className="history-button"
            aria-label={label}
            title={label}
            // Keep focus in the note so the keyboard and caret stay put.
            onPointerDown={(event) => event.preventDefault()}
            onMouseDown={(event) => event.preventDefault()}
            onClick={action}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d={path} />
            </svg>
          </button>
        ))}
      </div>
      {toast && (
        <div className="history-toast" key={toast.id} role="status">
          {toast.message}
        </div>
      )}
    </main>
  );
}

export default App;
