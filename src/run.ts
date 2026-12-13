import type { GitHubApi } from './api'
import type { Candidates } from './candidates'
import type { Settings } from './inputs.types'
import type { Report } from './summary'
import type { WatchResult } from './watch'

import { collectCandidates } from './candidates'
import { errorMessage } from './error-message'
import { keepAlive, workflowFileOf } from './keepalive'
import { hidePrivate, repoLabel, runFailed } from './summary'
import { checkToken } from './token'
import { watchAll } from './watch'

export interface RunEnv {
    repository?: string | undefined
    workflowRef?: string | undefined
}

const HOUR = 60 * 60 * 1000
const MARGIN = 5 * 60 * 1000

interface Window {
    since: Date
    warning: null | string
}

const windowStart = async (
    api: GitHubApi,
    settings: Settings,
    env: RunEnv,
    now: Date
): Promise<Window> => {
    const fallback = new Date(now.getTime() - settings.sinceHours * HOUR)

    if (!env.repository || !env.workflowRef) {
        return { since: fallback, warning: null }
    }

    try {
        const last = await api.lastScheduledSuccess(
            env.repository,
            workflowFileOf(env.workflowRef)
        )

        return {
            since: last
                ? new Date(new Date(last).getTime() - MARGIN)
                : fallback,
            warning: null,
        }
    } catch (error) {
        return {
            since: fallback,
            warning: `Could not read the last successful run (${errorMessage(error)}), so this run looks back since-hours instead. Add "permissions: actions: write" to the workflow.`,
        }
    }
}

export interface RunOutcome {
    failure: null | string
    log: string[]
    report: null | Report
    warnings: string[]
    watched: string[]
}

const failureOf = (result: WatchResult, rateLimited: boolean) => {
    if (runFailed(result)) {
        return 'Every watch attempt failed. See the warnings above.'
    }

    if (rateLimited) {
        return 'GitHub rate limited the run before every repo was attempted.'
    }

    return null
}

export const runAutoWatch = async (
    api: GitHubApi,
    settings: Settings,
    env: RunEnv,
    now: Date
): Promise<RunOutcome> => {
    const warnings: string[] = []

    if (env.repository && env.workflowRef && !settings.dryRun) {
        const warning = await keepAlive(
            api,
            env.repository,
            workflowFileOf(env.workflowRef)
        )

        if (warning) {
            warnings.push(warning)
        }
    }

    const stopped = (failure: string): RunOutcome => ({
        failure,
        log: [],
        report: null,
        warnings,
        watched: [],
    })

    try {
        checkToken(await api.identity())
    } catch (error) {
        return stopped(errorMessage(error))
    }

    const window = await windowStart(api, settings, env, now)

    if (window.warning) {
        warnings.push(window.warning)
    }

    let candidates: Candidates

    try {
        const listed = await collectCandidates(api, settings, window.since)

        candidates = { ...listed, warnings: [...listed.warnings, ...warnings] }
    } catch (error) {
        return stopped(`Could not list your repos: ${errorMessage(error)}`)
    }

    const result = await watchAll(api, candidates.repos, settings.dryRun)
    const rateLimited = (result.notAttempted?.length ?? 0) > 0
    const rateLimitWarning = rateLimited
        ? [
              `Stopped because GitHub rate limited the run; ${String(result.notAttempted?.length)} repos were not attempted. The run fails so the next one starts from the last complete run and retries them.`,
          ]
        : []

    candidates = {
        ...candidates,
        warnings: [...candidates.warnings, ...rateLimitWarning],
    }
    const verb = settings.dryRun ? 'Would watch' : 'Watching'
    const privateNames = new Set(
        candidates.repos.filter(repo => repo.private).map(repo => repo.fullName)
    )
    const { hidden, shown } = hidePrivate(result.watched, privateNames)

    return {
        failure: failureOf(result, rateLimited),
        log: [...shown, ...(hidden ? [hidden] : [])].map(
            name => `${verb} ${name}`
        ),
        report: { candidates, dryRun: settings.dryRun, privateNames, result },
        warnings: [
            ...candidates.warnings,
            ...result.failed.map(
                ({ fullName, reason }) =>
                    `${repoLabel(fullName, privateNames)}: ${reason}`
            ),
        ],
        watched: result.watched,
    }
}
