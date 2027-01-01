# The owner's five answers, built

**State: answer 1 is done and can be taken. Answers 2 to 5 are to come.**

Branch: `agent/gameplay-decisions-2-s14a`, cut from `6ea34c0b7e`. It holds no report and no file under `handoff/`.

## Done

| Answer | Commit | What happens now | Its test before |
| --- | --- | --- | --- |
| 1. Volumes over Change Scene: until the game ends | `1ac0c30aa7` | Set Channel Volume and Set Global Volume stay over a Scene change, in what is heard and in what the Get nodes and the console say. A volume set just before the change holds too. The next Play starts from the Audio Mixer's | 0.5 instead of 0.05 heard, and 0.8 instead of 0.3 read. The browser test that changes Scene now sets volumes first and reads the gain of the music in Play and in a Preview Build. An export runs the same player as a Preview Build |
