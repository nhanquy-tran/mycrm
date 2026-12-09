## Docs to update

- `docs/architecture.md`: add one line under capabilities: "customisation: no-code custom field definitions and values on contacts, companies and deals".
- The feature map row for US-1003 moves to `done` at the completion review.
- `docs/architecture.md`, under the records/entity-resolution merge note if any: "an accepted contact merge moves the dropped contact's custom values through customisation's `moveCustomValues`; the kept contact's value wins".

## Lead fixes after architect review (PR #197)

- Contact merge now moves custom values (CUS-08) instead of losing them to the record-delete trigger.
- Custom values go through the #118 allow-list and person-edit lock (CUS-05, CUS-06, EVD-71 modified).
- Web surface is #185; design has a Wiring section saying so.
