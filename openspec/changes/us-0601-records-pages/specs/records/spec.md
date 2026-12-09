## Purpose

Records are the CRM's core data: companies and their contacts, owned by a workspace, isolated by row-level security, and audited on every write. This capability delivers the two tables, their CRUD API, and the web pages that list, view, create and edit them.

## ADDED Requirements

### Requirement: REC-10 The contacts page lists, pages and reports failures
`/contacts` SHALL list the workspace's contacts in the API's order, each with its full name, email and company name, and MUST show "No contacts yet." when the list is empty. "Load more" SHALL append the next page while the API returns a cursor and hide when it does not; a failed load or load-more MUST show an error and never lose the rows already shown.

#### Scenario: REC-10 the contacts page lists contacts and shows an empty state
- **GIVEN** a member of workspace A and a records client whose list resolves two contacts, one linked to a company, and separately an empty list
- **WHEN** the member opens `/contacts`
- **THEN** the first page shows both full names, their emails and the company name, and the empty page shows "No contacts yet."

#### Scenario: REC-10 the contacts page loads more and a failed load keeps the rows
- **GIVEN** a first page of contacts with a `next` cursor, and a second page request that fails
- **WHEN** the member clicks "Load more"
- **THEN** the next page is appended and "Load more" hides when the cursor is null; when the second request fails the rows already shown stay and an inline alert is shown

#### Scenario: REC-10 a failed contacts list shows an error with retry and no rows
- **GIVEN** a records client whose list resolves an error
- **WHEN** the member opens `/contacts`
- **THEN** an alert with a Retry button is shown and no contact rows are rendered

### Requirement: REC-11 A contact can be created and edited
`/contacts/new` SHALL render a form whose required `firstName` creates a contact through the API and navigates to its detail; a rejected create MUST show the error and keep the inputs. `/contacts/:id/edit` SHALL prefill the current fields and PATCH them, then return to the detail.

#### Scenario: REC-11 creating a contact posts and opens its detail
- **GIVEN** a member on `/contacts/new` and a records client whose create resolves a contact with id `c1`
- **WHEN** they fill first name `Ana`, last name `Lee` and email `ana@acme.test` and submit
- **THEN** the create is called with those values, and the page navigates to `/contacts/c1`

#### Scenario: REC-11 a rejected contact create shows the error and keeps the inputs
- **GIVEN** a member on `/contacts/new` and a records client whose create resolves a validation error
- **WHEN** they fill the form and submit
- **THEN** the error is shown, the entered values stay in the inputs, and no navigation happened

#### Scenario: REC-11 editing a contact prefills and saves
- **GIVEN** a contact with first name `Ana` and email `ana@acme.test`
- **WHEN** the member opens `/contacts/:id/edit`, changes the last name to `Lee` and submits
- **THEN** the form shows the current fields, the update is called with the changed last name, and the page navigates back to the detail

### Requirement: REC-12 A contact's detail shows every field
`/contacts/:id` SHALL show the contact's full name, email, phone, title and company, and an edit link; a missing or malformed id MUST show "Contact not found." without a request.

#### Scenario: REC-12 the contact detail shows every field and a missing contact says not found
- **GIVEN** a contact with all fields set, and separately a records client whose get resolves not found
- **WHEN** the member opens `/contacts/:id` for each
- **THEN** the first shows the full name, email, phone, title and company with an edit link, and the second shows "Contact not found."

### Requirement: REC-13 Companies can be listed, created and edited
`/companies` SHALL list the workspace's companies, `/companies/new` SHALL create one (name required) and navigate to its detail, a duplicate name MUST show the conflict and keep the inputs, and `/companies/:id/edit` SHALL prefill and PATCH the company.

#### Scenario: REC-13 the companies page lists, creates and reports a duplicate name
- **GIVEN** a member on `/companies`, a list resolving one company, and a create that resolves a new company and then a conflict
- **WHEN** they open the page, create a company and create a duplicate name
- **THEN** the list shows the company, the first create is called and navigates to the new detail, and the duplicate shows the conflict with the name kept in the input

#### Scenario: REC-13 editing a company prefills and saves
- **GIVEN** a company named `Acme` with domain `acme.test`
- **WHEN** the member opens `/companies/:id/edit`, changes the domain to `acme.com` and submits
- **THEN** the form shows the current name and domain, the update is called with the changed domain, and the page navigates back to the detail

### Requirement: REC-14 The records pages are wired into the shell and role-gated
The shell SHALL reach the records pages through "Contacts" and "Companies" header links shown to every signed-in role. A viewer MUST see the lists and details but no create or edit form; the API role check (REC-07) remains the enforcement.

#### Scenario: REC-14 the header links and routes reach the records pages
- **GIVEN** a signed-in member
- **WHEN** the shell renders at `/` and the member opens `/contacts` and `/companies`
- **THEN** the header shows "Contacts" and "Companies" links to `/contacts` and `/companies`, and each path renders its page inside the shell

#### Scenario: REC-14 a viewer reads but sees no create or edit controls
- **GIVEN** a signed-in viewer with a records client resolving contacts
- **WHEN** they open `/contacts`, `/contacts/:id` and `/contacts/new`
- **THEN** the list and detail render without a "New" or edit control, and the create view shows no form
