import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { completeLinkLogin, getDefaultPkce } from "../transport/index.js";

type LinkStatus = "working" | "done" | "missing" | "failed";

const MESSAGES: Record<LinkStatus, string> = {
  working: "Signing you in…",
  done: "You are signed in. Go back to Claude: the view there continues on its own. You can close this tab.",
  missing: "This link has no code. Open the link from the Claude view again.",
  failed: "Sign-in could not be handed to Claude. The link may have expired: open it again from the view.",
};

/** Browser side of link login: sign in at top level, then bind the token to the code. */
export default function AuthLink() {
  const [params] = useSearchParams();
  const code = params.get("code");
  const [status, setStatus] = useState<LinkStatus>(code ? "working" : "missing");
  const started = useRef(false);

  useEffect(() => {
    if (!code || started.current) return;
    started.current = true;
    const auth = getDefaultPkce();
    if (!auth.hasSession()) {
      auth.login(code).catch(() => setStatus("failed"));
      return;
    }
    completeLinkLogin(code)
      .then(() => setStatus("done"))
      .catch(() => setStatus("failed"));
  }, [code]);

  const isProblem = status === "failed" || status === "missing";
  return (
    <div className="page narrow">
      <h1>Sign in for Claude</h1>
      <p className={isProblem ? "notice notice-error" : "notice"} role="status">
        {MESSAGES[status]}
      </p>
    </div>
  );
}
