# Google and Microsoft sign-in setup (owner action O6)

One app registration per provider covers both sign-in (F-01) and mailbox/calendar connect (F-02).
Client IDs and secrets go in your local `.env` only (never committed, never pasted into chat or issues).

## Redirect URLs (the build uses exactly these)

| Purpose | Google | Microsoft |
|---|---|---|
| Sign-in | `http://localhost:8090/api/auth/google/callback` | `http://localhost:8090/api/auth/microsoft/callback` |
| Mailbox connect | `http://localhost:8090/api/connections/google/callback` | `http://localhost:8090/api/connections/microsoft/callback` |
| Same four on the Vite dev server | `http://localhost:5173/api/...` | `http://localhost:5173/api/...` |

`PUBLIC_URL` in `.env` (default `http://localhost:8090`) is the base the API builds these from.

## Google (Google Cloud console, about 10 minutes)

Use a personal Google account or a Workspace where you may create projects.

1. https://console.cloud.google.com/projectcreate: project `mycrm-dev`.
2. APIs & Services > Library: enable **Gmail API** and **Google Calendar API**.
3. Google Auth Platform > Branding (OAuth consent screen): app name `mycrm (dev)`, your support email; Audience: **External**, publishing status **Testing**; add yourself and the test mailbox under **Test users** (max 100).
4. Data Access > Add scopes: `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`, `.../auth/gmail.readonly`, `.../auth/calendar.readonly`.
5. Clients > Create client: type **Web application**, name `mycrm-local`; add the four Google redirect URLs above (8090 and 5173); Create.
6. Copy the client ID and secret into `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

Notes: in Testing status Google refresh tokens expire after 7 days, so a mailbox reconnects weekly until the app is verified. Gmail read is a restricted scope: fine for test users; public launch needs Google verification and a security assessment (post-build).

## Microsoft (Entra admin center, about 10 minutes)

A work tenant (for example your employer's) may block app registration or need admin consent. Use a personal Microsoft account at https://entra.microsoft.com or a tenant you administer.

1. https://entra.microsoft.com > Identity > Applications > App registrations > **New registration**.
2. Name `mycrm-local`; Supported account types: **Accounts in any organizational directory and personal Microsoft accounts**; Redirect URI: platform **Web**, `http://localhost:8090/api/auth/microsoft/callback`. Register.
3. Authentication: add the other three Microsoft redirect URLs (Web platform). Leave implicit grant off.
4. API permissions > Add > Microsoft Graph > **Delegated**: `openid`, `profile`, `email`, `offline_access`, `User.Read`, `Mail.Read`, `Calendars.Read`.
5. Certificates & secrets > New client secret, expiry 6 months. Copy the **Value** immediately.
6. `.env`: `MICROSOFT_CLIENT_ID` = Application (client) ID from Overview; `MICROSOFT_CLIENT_SECRET` = the secret value; `MICROSOFT_TENANT=common`.

## Check

```bash

```

All five names should show `<set>`. Then tick O6 in `docs/build-plan.md`.
