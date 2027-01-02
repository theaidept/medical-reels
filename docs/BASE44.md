# Connecting the Base44 app

Base44 runs the app: pages, sign-in, payments and emails. This engine holds the videos, the editing and the credit balance. With `APP_URL` set, the engine has no website, sign-up, passwords or payments of its own.

## Settings on each side

| Engine | What it is |
| --- | --- |
| `APP_URL` | The app's address, such as `https://your-app.base44.app`. Share and invitation links point there |
| `APP_ORIGINS` | Other addresses of the same app, separated by commas, such as its preview |
| `ENGINE_SECRET` | At least 32 random characters. Signs everything between the two. It is never sent |
| `EVENTS_URL` | Where "reel ready" and "reel failed" go, such as `https://your-app.base44.app/functions/engineEvents` |
| `PUBLIC_URL` | The engine's own address |

In Base44, save `ENGINE_URL` and `ENGINE_SECRET` in the Secrets page. Copy [`engine.js`](engine.js) to `base44/shared/engine.js`. Only server functions may import it.

## 1. The pass

A server function gives a signed-in customer a pass, and the browser sends it to the engine.

```js
import { createClientFromRequest } from "npm:@base44/sdk@0.8.54";
import { secrets } from "base44:runtime";
import { makePass } from "../../shared/engine.js";
export default async function (req) {
  const user = await createClientFromRequest(req).auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
  if (!user) return Response.json({ error: "Please sign in." }, { status: 401 });
  return Response.json({ url: secrets.get("ENGINE_URL"), pass: await makePass(secrets.get("ENGINE_SECRET"), user) });
}
```

- The browser sends `Authorization: Bearer PASS` with every request to `/api/...`. Nothing else is needed, and no cookies.
- It lasts 15 minutes. Get a new one before it ends, or when the engine answers 401 `signed_out`. An upload only needs it to be valid when the upload starts.
- The customer is made on their first request, with their trial credits. They are known by Base44 user id. The email is only kept to show to teammates and to put in messages.
- `GET /api/me` gives the balance as `credits`. Do not store it in Base44.

Videos go straight from the browser: `POST /api/projects` as a form with `permission` set to `yes`, `team` if it belongs to one, and **the file last**.

Every video address in an answer is complete, signed, and works for 6 to 7 hours without a pass. Ask again for a fresh one. The finished file is in `export.download` of `GET /api/edits/ID`: open it as a normal link.

Sounds for the editor preview are at `ENGINE_URL/sounds/`, and template previews at `ENGINE_URL/templates/ID.mp4` and `.jpg`.

## 2. Private calls, from server functions only

| Call | Data | Answer |
| --- | --- | --- |
| `/api/private/credits` | `customerId`, `email`, `credits`, `paymentId` | `added` (false if this payment was already counted) and the new balance in `credits` |
| `/api/private/customers/delete` | `customerId` | `ok`, also when there is nothing left to delete |

```js
await callEngine(secrets.get("ENGINE_URL"), secrets.get("ENGINE_SECRET"), "/api/private/credits", { customerId, email, credits: 50, paymentId: session.id });
```

Both can safely be sent again. Use the Stripe checkout session id for a pack, and the invoice id for each month of a plan, so every renewal counts once.

| Code | Meaning |
| --- | --- |
| 401 `bad_signature` | The secrets differ, or a clock is more than 5 minutes wrong |
| 409 `payment_used` | This payment id was already used for another customer or amount |
| 409 `owns_team` | They own a team with members and must hand it over first. Nothing was deleted |
| 410 `account_closed` | This customer was deleted. They cannot come back under the same id |

## 3. Messages from the engine

The engine sends `reel.ready` when the first finished video of a reel can be downloaded, and `reel.failed` after the credits were returned.

```json
{ "id": "…", "type": "reel.ready", "createdAt": "…", "customer": { "id": "BASE44 USER ID", "email": "…" },
  "reel": { "id": "…", "title": "…", "templateId": "explainer", "url": "https://your-app.base44.app/edit/…", "failure": null } }
```

```js
const body = await req.text();
const event = await readEvent(secrets.get("ENGINE_SECRET"), body, req.headers.get("x-engine-signature"));
if (!event) return Response.json({ error: "Bad signature" }, { status: 401 });
```

- Save `event.id`, and do nothing when it is already saved.
- Answer 200 when it is handled, and also for a customer id you do not know: the engine's own test makes one.
- Any other answer is tried again, after 30 seconds at first and then less and less often, for about three days.
- Each try has a new time and signature but the same `id`.
