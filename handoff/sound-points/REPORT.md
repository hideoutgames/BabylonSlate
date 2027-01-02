# The second review's points on sound

| Branch | Code head | On `main` |
| --- | --- | --- |
| `agent/audio-input-answers-s15ab` | `9576cd8e9b` | `93c5fb3b24` merged in |

F1 to F3 and the small points are closed. The earlier report commit is off that branch, so it holds code alone; it was force-pushed with lease for that. Its code commits up to `f937f8df19` are the same.

| Commit | Point |
| --- | --- |
| `1ad943cf5b` | F1 |
| `5ca88d4da9` | F2 |
| `8f2cd4a17a` | F3 |
| `6f05a761fe` | The small ones |
| `9576cd8e9b` | A test that came with `main` still used the old Play Sound |

- **F1:** the test plays its random asset with Play Sound 2D. All unit tests of `apps/editor`: 12,220 passed, 14 skipped, in 822 files. That run was at `6f05a761fe`, before the last merge of `main`.
- **F2:** the play command that was sent is used all the way and never copied, and its place is read as the voice is made, after the clip is decoded. Unit tests hold the three waits (the asset, its bytes, its decoding), each with and without a bone.
- **F2, found by the four hosts test:** that was not enough. An actor that moves and is destroyed before the page draws again was never seen at its last place, so its sound still started where it was played. The `despawn` command now says where the actor left its sounds. The test plays a car that is gone before the first tap, and a truck whose clip the test holds back until it has driven off. Both are heard on the side they drove to, in all four hosts.
- **F3:** the facing alone decides, from 0.001 (a twentieth of a degree off Z), and the distance has a limit of its own. Tested near and at 900 units.
- **Small:** Diagnostics names a value that must be wired or typed. Triggers stand beside sticks on the Input, Input Axis and rebinding pages. "All three return a Handle". A search for "spawn sound attached" finds the node. The comment on the handle names the three nodes.

## One thing seen, not changed

While one clip is being decoded, later sound commands wait behind it: volumes, pitches and stops of other sounds too. This is older than the branch. A long clip that decodes slowly can hold a fade for that time. Each voice could have a queue of its own; say if that is wanted.

## Checks

At `9576cd8e9b`, or at the merge below it where the last commit changes one test only.

- Runtime, audio, engine play, nodes, scripting, bridge and input: 7,013 passed, 32 skipped, and one failed, which is the test that `9576cd8e9b` repairs (its file: 8 passed).
- Docs, the Feature Test gate, boundaries, display names and Code API: 916 passed. Tooling: 316 passed.
- Type checks of the changed packages, the player and the editor, lint, public hygiene and the docs build are clean.
- Browser: the sound nodes in four hosts, audio output, audio and the saved stream specs: 7 passed.
