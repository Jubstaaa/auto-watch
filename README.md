# auto-watch

Watch every repo you own or administer as soon as it's created, the way GitHub used to.

GitHub [removed automatic watching](https://github.blog/changelog/2025-05-23-sunset-of-automatic-watching-of-repositories-and-teams) in May 2025. Since then a repo you create isn't watched, and an unwatched repo tells you nothing when someone opens an issue or a pull request on it. No email, no inbox entry, no push. You find out when you happen to look.

This Action puts it back. It runs once an hour in your own repo's Actions, watches anything new, and stays out of the way.

## Architecture

```mermaid
flowchart LR
    schedule[Hourly schedule] --> action[auto-watch Action]
    action -->|workflow token| keep[Re-enable own workflow]
    action -->|classic token| api[GitHub REST API]
    api --> list[Your repos and admin orgs]
    list --> filter[Skip forks, archived, ignored, excluded and, without backfill, repos older than the last successful run]
    filter --> watch[Set subscription to watching]
    watch --> summary[Run summary, private repos only counted]
```

One run checks the token's scopes, lists candidate repos, watches each one with the user's token and writes the run summary. The workflow's own token only re-enables the schedule.

## Getting started

Requires Docker only.

```sh
docker compose up --watch
```

This installs the dependencies inside the container and runs the tests in watch mode; saving a file reruns them. The first run also installs the lefthook hooks, which run ESLint and Prettier on the staged files before each commit and `verify`, `audit` and alint before each push, in the container; if the hooks are missing, write them with `docker compose run --rm dev bunx lefthook install`. Run the full checks by hand with:

```sh
docker compose run --rm dev bun run verify
```

`dist/` is committed because Actions run it directly; CI and `verify` fail when it is stale, so commit the output of `docker compose run --rm dev bun run build`.

## Usage

### Setup

**1. Add the workflow** to any repo of yours. Your profile repo (`you/you`) is a good home. Private repos are only counted in its logs, never named. Save it as `.github/workflows/auto-watch.yml`:

```yaml
name: auto-watch
on:
    schedule: [{ cron: '17 * * * *' }]
    workflow_dispatch:
        inputs:
            backfill:
                description: Watch every repo, not only the ones created since the last scheduled run
                type: boolean
                default: false
            dry-run:
                description: Show what would be watched without changing anything
                type: boolean
                default: false
permissions: {}
concurrency:
    group: auto-watch
    cancel-in-progress: false
jobs:
    watch:
        # actions: write lets the run re-enable its own schedule before
        # GitHub pauses it after 60 days without commits.
        permissions:
            actions: write
            contents: read
        runs-on: ubuntu-latest
        timeout-minutes: 15
        steps:
            - uses: Jubstaaa/auto-watch@v1
              with:
                  token: ${{ secrets.AUTO_WATCH_TOKEN }}
                  backfill: ${{ inputs.backfill || false }}
                  dry-run: ${{ inputs.dry-run || false }}
```

**2. Create a classic token.** The links open GitHub's token page with the scopes already ticked. Set an expiry you're happy with and click Generate, and renew the secret before it expires: an expired token stops the hourly run.

- [Public repos only](https://github.com/settings/tokens/new?scopes=notifications,read:org&description=auto-watch) (`notifications`, `read:org`)
- [Private repos too](https://github.com/settings/tokens/new?scopes=notifications,read:org,repo&description=auto-watch) (adds `repo`)

**3. Save it** in that repo under Settings → Secrets and variables → Actions as `AUTO_WATCH_TOKEN`.

Then open the Actions tab, pick **auto-watch**, click **Run workflow** and tick **backfill** and **dry-run**. The run's summary lists every repo it would watch. If that looks right, run it again with only **backfill** ticked. Backfill watches every repo you own that isn't watched or ignored, so set a repo to **Ignore** first if you want it left alone. From then on each scheduled run looks at the repos created since the last successful scheduled run, so a skipped or failed hour is caught up by the next run, however long the gap.

### Inputs

| Input          | Default  | What it does                                                                                          |
| -------------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `token`        | required | Classic token with `notifications` (and `read:org`, `repo` as above)                                  |
| `backfill`     | `false`  | Look at every repo, not only recent ones                                                              |
| `since-hours`  | `24`     | How far back to look when there is no earlier successful scheduled run, or its runs cannot be read    |
| `include-orgs` | `true`   | Also cover repos in organizations where you're an admin                                               |
| `exclude`      |          | `owner/name` patterns to skip, comma or newline separated, `*` as wildcard: `my-org/*`, `*/scratch-*` |
| `dry-run`      | `false`  | Show what it would watch without changing anything                                                    |

Outputs: `watched` (a count) and `watched-repos` (a JSON array).

Private repos are only counted in the log and the run summary, never named, because anyone can read the Actions logs of a public repo. `watched-repos` does contain their names, so don't print it in a public repo.

Forks and archived repos are always skipped. So is any repo you set to **Ignore**.

### Questions

**Why a classic token?** GitHub only lets a classic token watch a repo. Fine-grained tokens and GitHub Apps can't call that endpoint at all, so the Action stops on the first line and tells you if you give it one.

**Where does my token go?** Nowhere else. It lives in your repo's secrets and is only used by your repo's own workflow runs. There's no server of ours in between.

**I unwatched a repo on purpose. Will it come back?** No: each repo is looked at by the first successful scheduled run after it was created, and not again, unless you run a backfill. To keep a repo quiet for good, set it to **Ignore** instead of unwatching it, or add it to `exclude`.

**Which repos does the scheduled run miss?** It goes by when a repo was created, so a repo transferred to you or a fork you detached can predate the window. Run a backfill after either. Repos created while the workflow was failing (an expired token, for example) are caught up by the first successful scheduled run, and so are hours GitHub's scheduler skipped. A manual run does not move the window, so a dry run cannot hide a repo from the next scheduled one. A run that GitHub rate limits fails, so the next one retries the repos it did not reach.

**Will the schedule stop after 60 days?** GitHub pauses scheduled workflows in a repo with no commits for 60 days. Each run re-enables its own workflow, which resets that clock. That's what `actions: write` is for.

**Can I pick issues and PRs only, like Custom watching?** Not through the API. It watches with All Activity, the same as clicking Watch.

## License

[MIT](LICENSE)
