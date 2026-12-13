import { RequestError } from '@octokit/request-error'

import type { GitHubApi } from './api'
import type { Repo } from './api.types'

import { errorMessage } from './error-message'

export interface WatchResult {
    alreadyWatching: string[]
    failed: { fullName: string; reason: string }[]
    ignored: string[]
    notAttempted?: string[]
    watched: string[]
}

const isRateLimited = (error: unknown): boolean =>
    error instanceof RequestError &&
    (error.status === 429 ||
        (error.status === 403 &&
            (error.response?.headers['x-ratelimit-remaining'] === '0' ||
                /rate limit/i.test(error.message))))

export const watchAll = async (
    api: GitHubApi,
    repos: Repo[],
    dryRun: boolean
): Promise<WatchResult> => {
    const result: WatchResult = {
        alreadyWatching: [],
        failed: [],
        ignored: [],
        watched: [],
    }

    for (const [index, { fullName }] of repos.entries()) {
        try {
            const state = await api.subscription(fullName)

            if (state === 'watching') {
                result.alreadyWatching.push(fullName)
                continue
            }

            if (state === 'ignored') {
                result.ignored.push(fullName)
                continue
            }

            if (!dryRun) {
                await api.watch(fullName)
            }

            result.watched.push(fullName)
        } catch (error) {
            result.failed.push({ fullName, reason: errorMessage(error) })

            if (isRateLimited(error)) {
                result.notAttempted = repos
                    .slice(index + 1)
                    .map(repo => repo.fullName)
                break
            }
        }
    }

    return result
}
