# ADR-0002: Business Source License 1.1

Status: accepted (owner, 2026-12-09)

## Decision
mycrm is source-available under BSL 1.1: development, testing and evaluation are free; production use needs a commercial licence. Each version converts to Apache 2.0 four years after publication. The repository is private for now.

## Consequences
- Dependencies must allow this: no AGPL, SSPL or GPL code in the product. The dependency review in CI checks licences.
- Changing the grant later is the owner's call; Margince's three licence changes in five weeks are the cautionary example: decide once, announce, keep it.
