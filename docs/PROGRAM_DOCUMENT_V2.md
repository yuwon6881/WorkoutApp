# Program document, version 2

The document a personal AI agent sends to create a program. The agent reads the user's PDF, spreadsheet, image or text itself, asks the user whatever the source leaves open, and sends one finished program. WorkoutApp never receives the source and does not compare the program with it.

`GET /api/personal-api/programs/guide` serves the instructions an agent follows, with an example and the values a custom exercise accepts (`api/Services/ProgramReadingGuide.cs`). This page describes the contract for people maintaining it. The published operations are in `/api/personal-api/openapi.json`.

## Routes

Every route takes a personal API token and answers `Cache-Control: no-store`. The browser and watch cannot use them. Reading the guide and matching names works with any token; the rest need a token that is allowed to create programs.

| Route | Purpose |
| --- | --- |
| `GET /api/personal-api/programs/guide` | The reading instructions |
| `GET /api/personal-api/exercises/match?name=…` | What up to 50 written names mean in this account's library, with candidates |
| `POST /api/exercises/custom` | Create an exercise the library does not have |
| `POST /api/personal-api/programs/check` | Every problem in a document at once; saves nothing |
| `POST /api/personal-api/programs` | Create the program in the library |

`check` answers 200 with `ready` true or false. `programs` answers 201 with the new program, or 422 with the same body as `check` when something still stops it. It never activates the program, and a token cannot edit, activate or delete one.

A creation needs a request ID: a GUID in `requestId`, or in the `Idempotency-Key` header for clients that can set headers. If both are sent they must agree. Repeating an ID with the same document answers 200 with the first program (`alreadyCreated`); a different document, or a program that has since been deleted, answers 409.

## Shape

The root holds `version` (2), `program`, and optional `requestId` and `keepAsWritten`. Unknown fields are refused rather than dropped, so a prescription cannot disappear silently. Fields of the retired version 1 each say what replaced them.

- **Program**: `name`, `days`, optional `sourceWeekDays` (1–14) for a cycle that is not seven days.
- **Day**: `week` or `weeks`, `name`, `exercises`, `repeatGroup` (required on training days in programs longer than a week), optional `focus`, `notes`, `block`, `phase`, `isRestDay`. `weeks` repeats an identical day. Days keep the order they are sent in; rest days have no exercises. Weeks start at 1 and have no gaps.
- **Exercise**: `sourceName`, `sets`, optional `exerciseId`, `rememberLink`, `notes`, `sequenceGroup`, `substitutions` (up to six), `restSeconds`, `demoUrl`, `demoLinks`, `repeatRole` (required on each row when a movement appears more than once on a day in a multi-week program).
- **Set**: optional `count`, `type`, `repMin`, `repMax`, `targetRpe`, `rir`, `restSeconds`, `tempo`, `loadText`, `notes`, `repsText`, `restText`. `count` repeats an identical set. A value the source does not state is left out and stays unknown.

Limits: 8 MiB, 400 days after repeats, 104 weeks, 40 exercises a day, 24 sets an exercise. All saved-program limits apply as well.

## What the server decides

- **Names.** Each written name is `linked`, `check` (the closest exercise leaves out words of the name), `ambiguous` (several exercises share it) or `none`. Anything but `linked` needs an `exerciseId`. The server never creates a program with an unlinked exercise and never picks between candidates. A plain machine name follows the equipment of the gym in use; when the gym could have either build, the reply says which one was chosen.
- **Remembered names.** `rememberLink: true` stores a link the user confirmed, so later programs that write the name use the same exercise and progress stays in one history. Two different links for one name teach nothing, and linking a name back to the library's own pick forgets the choice.
- **Set types.** Capitals, spaces, hyphens and underscores in `type` are ignored. Printed `AMRAP` reps get the AMRAP type and a printed tempo gets the tempo type, unless another type is stated. Coaching that pauses every rep makes the working sets pause sets.
- **Effort and rest.** An RPE below 6 is kept as reps in reserve, and the reply says so. A rest given only as text is read into seconds; a range gives the middle.
- **Supersets.** Consecutive exercises that share a `sequenceGroup` are one superset; `A1` and `A2` read as group A. A group with one member is an error.
- **Repeats.** `repeatGroup` says which training day a day is (required on every training day in a program longer than a week; ask the user when unsure) and `repeatRole` names each exercise's place inside that group (required when the same movement appears more than once on a day in a multi-week program). Links that cannot be told apart are dropped and reported in `notes`.

## Contradictions

A source can disagree with itself: effort that conflicts with its coaching, partial-rep segments that do not add up, or a note about a set that is not there. The server recognizes common wordings only (`api/Services/SourceContradictions.cs`), so the guide tells the agent to compare coaching with the numbers itself. Each one found is listed under `contradictions` with a `key`. The agent asks the user, then either corrects the exercise or sends the key in `keepAsWritten`. A key covers only that exact content, so a later change to the exercise asks again.

## Choices

The document holds one version of one program. When the source offers alternatives (Week 10A or 10B, three or four days a week), the agent asks the user before sending. Two versions become two programs.

## After creation

The program waits in the user's library, inactive. It is corrected there with **Edit program**, in the same editor used for every other program.
