import { App } from "./App";

const MESSAGES: Record<string, string> = {
  cancelled: "Sign-in was cancelled.",
  invalid_request: "Your sign-in expired. Please try again.",
  provider_error: "Google did not respond. Please try again.",
  invalid_token: "We could not verify your Google sign-in.",
  email_unverified: "Your Google email address is not verified.",
  signups_closed: "Sign-ups are closed on this server. Ask your admin for an invitation link.",
  invite_invalid: "This invitation link is no longer valid. Ask your admin for a new one.",
  invite_email_mismatch: "This invitation is for a different email address. Sign in with the invited Google account.",
  unavailable: "mycrm is unavailable right now. Please try again shortly.",
};

export function SignInPage({ error }: { error: string | null }) {
  const message =
    error === null ? null : Object.hasOwn(MESSAGES, error) ? MESSAGES[error] : "Sign-in failed. Please try again.";
  return (
    <div className="page">
      <App />
      {message !== null && (
        <p className="alert" role="alert">
          {message}
        </p>
      )}
      <a className="button" href="/api/auth/google/start">
        Sign in with Google
      </a>
    </div>
  );
}
