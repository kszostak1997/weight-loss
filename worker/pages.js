/* The pages people see before they are logged in. No script, nothing private. */
const shell = (title, body) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#F6F7F9">
<meta name="robots" content="noindex">
<title>${title}</title>
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon-192.png">
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:24px 16px;
  background:#F6F7F9;color:#16181D;font:400 15px/1.45 Roboto,'Helvetica Neue',Arial,sans-serif;-webkit-font-smoothing:antialiased}
main{width:100%;max-width:360px}
h1{font-size:26px;font-weight:700;letter-spacing:-.02em;margin:0 0 4px}
p{margin:0;color:#5C636E}
form,.box{background:#fff;border:1px solid #E5E7EC;border-radius:16px;padding:16px;margin-top:20px}
label{display:block;font-size:11px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#5C636E;margin:0 0 6px}
input{display:block;width:100%;height:48px;padding:0 14px;margin:0 0 14px;border:1px solid #E5E7EC;border-radius:12px;background:#fff;color:#16181D;font:inherit;font-size:16px}
button{display:block;width:100%;height:50px;border:0;border-radius:12px;background:#16181D;color:#fff;font:inherit;font-weight:700;cursor:pointer}
:focus-visible{outline:2px solid #16181D;outline-offset:2px}
.err{margin:0 0 14px;padding:11px 13px;border-radius:12px;background:#F8EAE8;color:#C0392C;font-weight:500}
</style>
</head>
<body><main>${body}</main></body>
</html>`;

export const loginPage = error => shell('Log in · Ledger', `
<h1>Ledger</h1><p>Log in to see your data.</p>
<form method="post" action="/login">
  ${error ? `<div class="err" role="alert">${error}</div>` : ''}
  <label for="u">Username</label>
  <input id="u" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="200" required autofocus>
  <label for="p">Password</label>
  <input id="p" name="password" type="password" autocomplete="current-password" maxlength="1000" required>
  <button>Log in</button>
</form>`);

export const messagePage = (title, text) => shell(`${title} · Ledger`, `<h1>${title}</h1><div class="box"><p>${text}</p></div>`);
