# The owner's five answers, built

**State: answers 1 to 3 are done and can be taken. Answers 4 and 5 are to come.**

Branch: `agent/gameplay-decisions-2-s14a`, cut from `6ea34c0b7e`. It holds no report and no file under `handoff/`.

## Done

| Answer | Commit | What happens now | Its test before |
| --- | --- | --- | --- |
| 1. Volumes over Change Scene: until the game ends | `1ac0c30aa7` | Set Channel Volume and Set Global Volume stay over a Scene change, in what is heard and in what the Get nodes and the console say. A volume set just before the change holds too. The next Play starts from the Audio Mixer's | 0.5 instead of 0.05 heard, and 0.8 instead of 0.3 read. The browser test that changes Scene now sets volumes first and reads the gain of the music in Play and in a Preview Build. An export runs the same player as a Preview Build |
| 2. Move to: a new one stops the one that runs, whatever its result | `d16e32cfc2` | A Move to that fails stops a walking actor, braking as Stop Movement does. The earlier move's On Finished reports Aborted, the new one's Failed. The Behaviour Tree's task did so already and is held by the same tests. The arrival rule is untouched | The actor walked 700 units further to its first destination, in 3D and 2D and with a Dynamic Rigid Body. 12 cases for the node and the task |
| 3. A save after the level changed: skip with warnings | `53370e4cfd` | All cases of the answer load, each with one warning in one report of the load. An actor attached to a deleted one stands where it stood if the save holds that parent's place, else where the Scene has it. A saved destruction of an actor that is deleted now says nothing. Save Transform turned off since is ignored too: the component's page said so and the load refused it. Still refused, as not asked: a saved actor whose Class another asset took over, and a spawned actor whose Class was deleted | Every case refused the whole save. Five new tests and one turned around |
