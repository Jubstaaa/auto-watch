import picomatch from 'picomatch'

import type { GitHubApi } from './api'
import type { Repo } from './api.types'
import type { Settings } from './inputs.types'

import { errorMessage } from './error-message'

export interface Candidates {
    excluded: number
    repos: Repo[]
    warnings: string[]
}

const HOUR = 60 * 60 * 1000

export const isRecent = (
    createdAt: string,
    sinceHours: number,
    now: Date
): boolean => now.getTime() - new Date(createdAt).getTime() <= sinceHours * HOUR

interface OrgRepos {
    repos: Repo[]
    warnings: string[]
}

const orgReposOf = async (api: GitHubApi): Promise<OrgRepos> => {
    let orgs: string[]
    try {
        orgs = await api.adminOrgs()
    } catch (error) {
        return {
            repos: [],
            warnings: [
                `Skipped organization repos: ${errorMessage(error)}. Add the read:org scope to cover them.`,
            ],
        }
    }

    const results = await Promise.all(
        orgs.map(async (org): Promise<OrgRepos> => {
            try {
                return { repos: await api.orgRepos(org), warnings: [] }
            } catch (error) {
                return {
                    repos: [],
                    warnings: [
                        `Skipped ${org}: ${errorMessage(error)}. If the org uses SAML SSO, authorize the token for it.`,
                    ],
                }
            }
        })
    )
    return {
        repos: results.flatMap(result => result.repos),
        warnings: results.flatMap(result => result.warnings),
    }
}

export const collectCandidates = async (
    api: GitHubApi,
    settings: Settings,
    now: Date
): Promise<Candidates> => {
    const owned = await api.ownedRepos()
    const { repos: fromOrgs, warnings } = settings.includeOrgs
        ? await orgReposOf(api)
        : { repos: [], warnings: [] }

    const unique = new Map<string, Repo>()
    for (const repo of [...owned, ...fromOrgs]) {
        const key = repo.fullName.toLowerCase()
        if (!unique.has(key)) unique.set(key, repo)
    }

    const isExcluded = picomatch(settings.exclude, { nocase: true })
    let excluded = 0
    const repos = [...unique.values()].filter(repo => {
        if (repo.fork || repo.archived) return false
        if (
            !settings.backfill &&
            !isRecent(repo.createdAt, settings.sinceHours, now)
        )
            return false
        if (isExcluded(repo.fullName)) {
            excluded += 1
            return false
        }
        return true
    })

    return { excluded, repos, warnings }
}
