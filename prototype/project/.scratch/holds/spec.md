# Holds

Status: ready-for-agent

## Problem Statement

A member who wants a title whose copies are all on loan has to keep asking at the desk.

## Solution

The member places a hold on the title. When a copy comes back, it is set aside for the first member in the queue, who has
three days to collect it.

## User Stories

1. As a member, I want to place a hold on a title with no copy available, so that I get the next one.
2. As a member, I want to see my place in the queue, so that I know how long it may take.
3. As a member, I want to cancel a hold, so that I do not block others.
4. As a librarian, I want a returned copy set aside for the first hold, so that nobody else borrows it.
5. As a librarian, I want an uncollected copy to go to the next hold after three days, so that it does not sit idle.
6. As a librarian, I want to list the copies set aside, so that I can find them at the desk.

## Implementation Decisions

- Holds are on a title, not on a copy, first come first served.
- A hold is refused while a copy is available, and when the member already has the title or a hold on it.
- At most three holds per member. Holds do not count towards the limit on loans.
- Expiry is worked out when the library is asked something, not by a timer.

## Testing Decisions

- One seam: the object `createLibrary` returns, with `today` passed in. Prior art: the library tests.

## Out of Scope

- Telling the member that the copy is ready. Fines.
