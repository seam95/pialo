# BTW panel

## Ownership

This module owns the `/btw` side tab on web and desktop, the mobile peek panel,
and the parent-scoped live identity. The tab (`BtwTabView`) has its own
composer for the empty draft and hands the established fork to the fixed
session view. Session creation, cancellation, promotion and deletion belong to
`@/lib/btw`; transient panel state belongs to `useBtwStore`.

## Invariants

- Web and desktop put `/btw` in the context panel's chat zone. The main
  composer always stays with the main session; only the tab's composer sees
  the pending/fork identity. Mobile keeps the old peek panel because it has no
  context panel.
- An empty tab mounts `ChatInput` with `BtwComposerOwnerContext` set to that
  parent. The side scope owns that input whether or not a fork exists, so a
  submit never falls back to the parent session. Its first send creates the
  fork through the existing submission path and moves the draft to the fork
  identity. While creating, the input is disabled and a second submit cannot
  start another fork. Reopening the tab never clears that creation state.
- Until the parent's session record is loaded the tab shows a loading state,
  not an empty draft, so a missing record cannot start a second fork. The
  floating peek panel stays with the main composer; a side tab never mounts it
  a second time.
- Panel identity comes from the parent's authoritative metadata and requires the linked fork to exist in the live stores. Deletion from another client or the sidebar removes the panel without separate deletion tracking. The fork's directory can be server-canonicalized.
- A btw prompt carries the boundary instruction to the model, but the user message shows only the text the user typed: the send passes `displayText`, and the projection strips the instruction from older records that predate it.
- The fork steers and queues like any session. While the fork runs, a send from the btw composer steers or queues the fork under the configured follow-up behaviour; the queue row shows the fork's queue. A queued question reaches the model with the boundary instruction in front of it, and its row shows the question alone. The parent's queue and turn are never touched.
- Live data uses the fork's identity, and the transcript shows only messages after its inherited-history boundary. Closing the tab is a destruction action: the last confirmed step removes the fork; a failed delete keeps the tab and its parent link for a retry. Empty drafts are cleared directly. Closing during creation cancels that operation; the create path deletes the fork it made and never sends the first question after cancellation. Closing while replacing an existing fork waits for the cancelled replacement to restore the parent link, then destroys the remaining fork before closing the tab.
- Submitting `/btw <question>` from the main composer when a fork already exists replaces that fork from the parent's latest safe fork point. The panel enters a replacing draft state, creates the new fork, switches the parent's `btwSessionID` link, sends the first question, and deletes the previous fork only after the send succeeds. A failed or cancelled replacement restores the previous link and keeps the old fork intact. Opening with bare `/btw` or quoting via Ask in btw routes into the existing fork's composer without replacing it.
- Repeated closes share one delete per runtime and parent. Promotion and destruction do not overlap in one client. The delete happens before the parent link is removed. An unconfirmed delete, or a confirmed delete whose unlink fails, keeps the tab, the known fork ID and a visible retry; only a completed unlink clears the panel.
- Promotion makes the fork a normal session and switches the main chat to it. Destruction leaves the parent conversation untouched. Both layouts offer promotion as one header icon (`chat-check`); the side tab closes with it, because clearing the btw state alone would leave the tab open as an empty draft. A promoted fork drops the btw marker but keeps `originalSessionID` next to `btwPromoted`, so its origin stays on record; nothing reads it yet, and `getBtwOriginalSessionID` answers only for a live btw, so the session stays a root in the sidebar.
- A collapsed mobile panel yields the dock to a parent permission or question so the parent cannot wait on an invisible request.
- Composer and popup Escape handlers have priority. The panel owner decides whether exiting cancels or collapses.
- The working indicator keeps its row reserved to prevent a line-height layout shift. Its clock pauses while the row is invisible because the mounted clock otherwise continues stepping.
- The session error notice remains available when a turn fails before producing an assistant reply, so a lone question still has a visible failure explanation.

## Decisions

### Why primitive subscriptions and memoization and not whole-session updates

Live session readers return primitives, and the panel-state object keeps its identity until a field changes. Status and timestamp updates arrive throughout a turn without changing the BTW link; the memoized panel also avoids rerendering for composer keystrokes because it does not depend on draft text.

### Why the last conversation message and not the last record

Plumbing roles can trail an assistant message. Working-state completion follows the last conversation message so those records cannot hide an incomplete assistant turn.

### Why content observation and not message-count effects

Streaming grows an existing message without changing the record count, so tail following observes content size. Observation attaches when content becomes ready because the empty state has no message-list refs and stable refs alone do not rerun the effect.

### Why measured mobile room and not a viewport-height cap

The on-screen keyboard raises the composer anchor, so a viewport-height cap can push the panel under the app header. The scroll body uses the measured room above the anchor and reserves space for the frame header and bottom spacer.

### Why create-swap-delete and not delete-then-create for `/btw <question>` replacement

Creating the fresh fork, swapping the parent's `btwSessionID` link, sending the first question, and deleting the replaced fork afterward keeps the existing fork intact whenever forking, linking, or the initial send fails or is cancelled. Deleting first would destroy the user's previous side thread before the replacement is known to succeed.

### Why separate keyed panels and not one changing frame

Separate keyed stages and collapsed/expanded panels allow cross-fades. Exit propagation lets the whole sheet's exit reach whichever panel is visible.
