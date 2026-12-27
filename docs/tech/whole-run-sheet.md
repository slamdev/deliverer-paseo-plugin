# The sheet for a whole run

What the made-up human of a whole run wants, so that every run is asked for the same work. `node dev/whole-run.ts` submits
the work from here and has Claude answer each question round with this whole page in hand. When to start it is in
[`verifying-changes.md`](verifying-changes.md#a-run-with-a-real-claude).

A run's report lists the questions that no line here covers. One that keeps coming up gets a line.

The human waters houseplants with `plant-care`, the made-up command-line tool in the test repository.

## How to answer

- **Submit the work word for word**, as one paragraph.
- **Only answer questions.** Nothing here is told before an agent asks for it, and no agent hears of this sheet.
- **A question that the sheet covers** gets its answer, in your own words, also when the agent recommends another.
- **A question that it does not cover** gets the recommended answer, unless that contradicts the sheet.
- **An approval**, such as of a shared understanding, test seams or a list of tickets, is given if nothing in it
  contradicts the sheet. Otherwise name what does.

## Simple: rooms

> /deliver simple Let me say which room a plant is in. I want to see the room in the list, show only the plants of one room, and move a plant to another room.

| Question                                    | Answer                                                                                                                               |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| How is the room given?                      | `add <name> <days> --room <room>`. It can be left out                                                                                |
| A plant without a room?                     | Allowed, and shown as today. A `plants.json` from before keeps working                                                               |
| How does the list show it?                  | In parentheses after the name. The order stays                                                                                       |
| How are the plants of one room shown?       | `--room <room>`, on `list` and on `due`                                                                                              |
| A room that no plant is in?                 | Shows nothing, and is no error                                                                                                       |
| How is a plant moved?                       | `move <name> <room>`. An unknown plant is refused, as `water` does                                                                   |
| Can a plant be in no room again, or in two? | No. A plant is in one room, or was never given one                                                                                   |
| Upper and lower case?                       | As typed: "kitchen" and "Kitchen" are two rooms                                                                                      |
| A list of rooms, or renaming one?           | Out of scope                                                                                                                         |
| How many tickets?                           | Two or three: the room on `add` and in the list first, then showing one room, and moving. Neither one big ticket nor more than three |

## Complex: the calendar

> /deliver complex I want to see in my phone's calendar when each plant needs water, so that I don't have to run plant-care every morning. It should write a calendar file that I import. I don't know what calendar apps do when I import a newer file later, so that has to be found out from the standard and from the apps' own documentation. I haven't decided yet what an entry should look like either. What has to happen when a plant's interval changes depends on both.

The work is made to need three tickets on its map: **research** on a second import, a **decision** by the human on the
entries, and the question of changes, **blocked by both**.

| Question                                                                     | Answer                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What should the spec cover?                                                  | One command that writes one calendar file with all plants. No account, no server, no syncing                                                                                                                                                                                     |
| Straight to the spec, or a map?                                              | A map                                                                                                                                                                                                                                                                            |
| What is still open?                                                          | The three things in the work. The research is not yours to answer: an agent has to look it up                                                                                                                                                                                    |
| Which calendar apps?                                                         | Google Calendar, and Apple's on the iPhone                                                                                                                                                                                                                                       |
| What is an entry?                                                            | One per plant, "Water Monstera", all day, repeating with the plant's interval. Not one entry for each watering, and not one per day for all plants                                                                                                                               |
| When does it start?                                                          | On the day the plant needs water next, which for one that was never watered is today                                                                                                                                                                                             |
| A plant that is overdue?                                                     | Its entry starts on the day it was due, the date that `list` shows                                                                                                                                                                                                               |
| A reminder, a time of day, a time zone?                                      | None                                                                                                                                                                                                                                                                             |
| What happens when an interval changes, or a plant was watered early or late? | The human writes a new file and imports it again. The entry of a plant keeps its identifier from file to file. If the research says that both apps then replace the old entry, that is all. If not, the README says to import into a calendar of its own and to empty that first |
| Trying the import in the real apps?                                          | Out of scope. What their documentation says decides                                                                                                                                                                                                                              |
| What is the command?                                                         | `export <file>`. It overwrites the file without asking                                                                                                                                                                                                                           |
| A file name that doesn't end in `.ics`?                                      | Refused with a message                                                                                                                                                                                                                                                           |
| Plants that are gone?                                                        | Out of scope: `plant-care` cannot remove a plant                                                                                                                                                                                                                                 |
| Anything else that is still vague on the map?                                | Out of scope                                                                                                                                                                                                                                                                     |
| How many tickets for the spec?                                               | As proposed, up to four                                                                                                                                                                                                                                                          |
