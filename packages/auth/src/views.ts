const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>body{font:16px system-ui,sans-serif;max-width:26rem;margin:4rem auto;padding:0 1rem}
label{display:block;margin:.75rem 0 .25rem}input{width:100%;padding:.5rem;box-sizing:border-box}
button{margin:1rem .5rem 0 0;padding:.5rem 1rem}.err{color:#b00020}code{word-break:break-all}</style>
</head><body><h1>${escapeHtml(title)}</h1>${body}</body></html>`;
}

export interface LoginViewInput {
  uid: string;
  clientLabel: string;
  error?: string;
}

export function renderLogin(input: LoginViewInput): string {
  const error = input.error === undefined ? "" : `<p class="err" role="alert">${escapeHtml(input.error)}</p>`;
  return page(
    "Sign in",
    `<p>Sign in to continue to <strong>${escapeHtml(input.clientLabel)}</strong>.</p>${error}
<form method="post" action="/interaction/${encodeURIComponent(input.uid)}/login" autocomplete="off">
<label for="username">Username</label><input id="username" name="username" required autofocus>
<label for="password">Password</label><input id="password" name="password" type="password" required>
<button type="submit">Sign in</button></form>`,
  );
}

export interface ConsentViewInput {
  uid: string;
  clientLabel: string;
  scopes: string[];
  resources: string[];
}

function listItems(values: string[]): string {
  return values.map((value) => `<li><code>${escapeHtml(value)}</code></li>`).join("");
}

export function renderConsent(input: ConsentViewInput): string {
  const base = `/interaction/${encodeURIComponent(input.uid)}`;
  const resources = input.resources.length > 0 ? `<p>Access to:</p><ul>${listItems(input.resources)}</ul>` : "";
  return page(
    "Authorize",
    `<p><strong>${escapeHtml(input.clientLabel)}</strong> requests access to your account.</p>
<p>Scopes:</p><ul>${listItems(input.scopes)}</ul>${resources}
<form method="post" action="${base}/confirm" style="display:inline"><button type="submit">Allow</button></form>
<form method="post" action="${base}/abort" style="display:inline"><button type="submit">Deny</button></form>`,
  );
}

export function renderError(message: string): string {
  return page("Error", `<p class="err">${escapeHtml(message)}</p>`);
}
