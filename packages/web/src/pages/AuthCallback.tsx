import { useEffect, useRef, useState } from "react";
import { Navigate } from "react-router";
import { getDefaultPkce } from "../transport/index.js";

type Outcome = { state: "working" } | { state: "failed"; reason: string } | { state: "done"; target: string };

function linkTarget(linkCode: string | undefined): string {
  return linkCode ? `/auth/link?code=${encodeURIComponent(linkCode)}` : "/";
}

/** Landing page of the sign-in redirect: exchanges the code once, then continues. */
export default function AuthCallback() {
  const [outcome, setOutcome] = useState<Outcome>({ state: "working" });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    getDefaultPkce()
      .handleCallback()
      .then(({ linkCode }) => setOutcome({ state: "done", target: linkTarget(linkCode) }))
      .catch((cause: unknown) => setOutcome({ state: "failed", reason: cause instanceof Error ? cause.message : "sign-in failed" }));
  }, []);

  if (outcome.state === "done") return <Navigate to={outcome.target} replace />;
  return (
    <div className="page narrow">
      <h1>Signing in</h1>
      {outcome.state === "failed" ? (
        <p className="notice notice-error" role="alert">
          Sign-in did not finish: {outcome.reason}. <a href="/">Start again</a>.
        </p>
      ) : (
        <p className="notice" role="status">
          Finishing sign-in…
        </p>
      )}
    </div>
  );
}
