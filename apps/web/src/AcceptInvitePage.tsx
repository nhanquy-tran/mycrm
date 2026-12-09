import { useEffect } from "react";

export function AcceptInvitePage({ workspaceId, token }: { workspaceId: string; token: string }) {
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "referrer";
    meta.content = "no-referrer";
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
  const href = `/api/auth/google/start?invite=${encodeURIComponent(workspaceId)}.${encodeURIComponent(token)}`;
  return (
    <section className="page">
      <h1>You're invited to mycrm</h1>
      <p>Sign in with the Google account for the email address that was invited.</p>
      <a className="button" href={href} rel="noreferrer">
        Sign in with Google to accept
      </a>
    </section>
  );
}
