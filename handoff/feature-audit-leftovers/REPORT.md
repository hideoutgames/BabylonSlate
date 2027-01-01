# What the feature audit had left

Branch `agent/feature-audit-leftovers-s13a`, cut from `85ad061578` of `agent/assets-decisions-s12g`. Checked at `3547a54f33`; only this file came after it.

**I used every feature on the list by hand in the running editor. One had a fault, which is fixed; the others work as their pages say.** There is one question for the owner.

## Fixed

| Commit | What it does |
| --- | --- |
| `5a85b0887a` | Add Node in an Animation Graph's own graphs offers only events that run there |
| `3547a54f33` | The Animation Graph reference says which those are |

**The fault.** Add Node in a transition rule's graph and in a state's graph listed 15 events, such as the UI events. None of them ever runs there, so whatever an author wired to one did nothing, without a message. Those graphs offer no events now. The Animation Object's graph offers only the events it is sent: Event Initialize Animation, Event Update Animation, its Animation Events and custom events. Paste follows the same rule. The test failed first.

## Used by hand

| Feature | What I did | Result |
| --- | --- | --- |
| Retarget and Assign Skeleton | Assigned a Skeleton, retargeted clips between Models | Works; see the question below |
| Autotile transitions | The window, painting, removing, undo | Works |
| Unbounded Tilemaps | Painted below zero, dragged the pivot, Center Pivot, switched it off with and without the question, undo | Works |
| Copying a component | Pasted onto one and onto several actors, one undo | Works |
| Set Global Color Parameter | In Play, a red box turned blue | Works |
| A state's own graph | Opened, renamed and deleted it, undo, blended, compile messages | Works after the fix |
| Extensions | New, Export to File, Delete, Import, Replace, Export to Engine Extensions | Works |

## For the owner

**Should Retarget say how many bones matched?** From the Mannequin to a knight with other bone names, 2 of 8 bones matched. Retarget finished without a word, and the new clip hardly moves, so it looks broken.

- **A. Say it (recommended):** a message after Retarget names how many bones matched, as a warning when few did.
- **B. Ask first:** the same number in the dialog, before the clip is made. It needs the match to be worked out earlier.
- **C. Leave it.**

## Noticed, not changed

- The Set Global Parameter node's **Parameter** field is blank until one is picked. Other pickers show **None**.
- A duplicated Skeleton keeps the original's **Preview Model**.

## Checks

| Check | Result |
| --- | --- |
| Unit tests around the change, with the three that always run | 23 files, 733 passed |
| Tooling | 315 passed |
| Browser specs for animation | 4 files, 5 passed |
| Types, ESLint on the changed files, public hygiene | Clean |

- **Merging:** the branch stands on commits that `main` does not hold yet, so take the two commits above on their own, or merge after `agent/assets-decisions-s12g`.
- **Browser version:** the project pins Chromium 1260; this machine has 1243.
- **Skills used:** writing-tests, wait-efficiently, editor-ui-components.
- Not run: the unfiltered unit suite, coverage and `pnpm verify`, as asked.
