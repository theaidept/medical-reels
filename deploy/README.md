# Putting the engine on AWS

`cloudformation.yml` makes one server with everything on it: the engine, its database and HTTPS. AWS copies the data disk every day, and an email tells you when the engine stops working.

It costs about $35 a month in office hours (an estimate, mostly the server). On a new account the free credit pays for it. Nothing exists, and nothing is charged, until step 1 is done.

## Set it up

1. Open CloudFormation in your region and choose **Create stack**, then **With new resources**. Upload `cloudformation.yml`.
2. Name it `medical-reels`. Fill in `AlertEmail`, or add a subscription to the stack's SNS topic later. Leave `AppAddress` empty if the Base44 app does not exist yet. Leave the rest.
3. Tick the box about IAM resources and create it. Press the link in the confirmation email from AWS, or alerts will not arrive.
4. Wait about 30 minutes: the server installs everything and downloads the speech model. An alert during this time is normal.
5. Open the **Outputs** tab. `EngineAddress` followed by `/healthz` must show `"ok":true`.
6. Open `CommandLine` and run `sudo engine test`. It makes a real reel and deletes it.

If step 5 does not work, run `sudo tail -50 /var/log/engine-setup.log` and `sudo journalctl -u engine -n 50` on the command line.

## Let your team try it before the Base44 app exists

1. On the command line: `sudo engine site on`. The engine's own website opens at the `EngineAddress` output.
2. `sudo cat /srv/engine/data/team-code` shows the code. Give the address and the code to your team. Nobody can sign up without the code, and search engines are told to stay away.
3. Each person signs up with an email and a password. Credits are free: press **Add 50 test credits** on the Credits page. There is no "forgot my password".

`sudo engine site off`, or connecting the Base44 app, closes the website. Accounts and videos stay on the disk, but they do not move to the Base44 app.

## Connect the Base44 app

1. In the app's Secrets page, save `ENGINE_URL` (the `EngineAddress` output) and `ENGINE_SECRET` (behind the `EngineSecret` output). Do not paste the secret into a chat.
2. On the command line: `sudo engine app https://YOUR-APP.base44.app`. Add the preview's address after it if you use the preview.
3. Build the app's side as described in [`docs/BASE44.md`](../docs/BASE44.md).

Until this is done the engine turns every website away.

## Look after it

| Command, after `sudo` | What it does |
| --- | --- |
| `engine update` | Fetches the newest code and starts it |
| `engine site on`, `engine site off` | Opens or closes the team's test website |
| `engine test` | Makes a real reel, then deletes it |
| `engine logs` | Shows what it is doing |
| `engine address engine.company.com` | Uses your own web address. First point an A record at the `ServerIP` output. Also change the address in the stack's health check |
| `engine backup`, `engine restore FILE` | Saves the database, or puts one back. Saved daily, the last 7 are kept in `/srv/engine/data/backups` |

- **Change settings with these commands, not by updating the stack.** Updating the stack can replace the server, or make a new `ENGINE_SECRET`.
- **If the repository becomes private**, create the stack with `GitHubToken`, or add `GITHUB_TOKEN` to the secret later.
- **To get videos back**, make a disk from one of the daily copies (EC2, Snapshots) and attach it in place of the data disk.
- **Deleted customers** disappear from the engine at once, and from the backups after the last 7 have been replaced.
- **Deleting the stack** keeps a last copy of the data disk. The daily copies also stay. Delete them under EC2, Snapshots, or they keep costing a little.

## Before real customers

- Choose an instance type with 4 cores and `OfficeHoursOnly: no`. Two cores are for testing: exports take about twice as long.
- One server does one export at a time. Move videos to online storage before adding a second one.
