alter table capture_calendar_events add column attendees text[] not null default '{}'
  check (cardinality(attendees) <= 200);

create index capture_calendar_events_attendees_idx on capture_calendar_events using gin (attendees);

grant update (attendees) on capture_calendar_events to mycrm_app;
