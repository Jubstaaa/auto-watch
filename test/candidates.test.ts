import { describe, expect, it } from 'vitest'

import type { Repo } from '../src/api.types'
import type { Settings } from '../src/inputs.types'

import { collectCandidates, isRecent } from '../src/candidates'
import { FakeApi } from './fake-api'

const SINCE = new Date('2026-10-11T12:00:00Z')

const repo = (fullName: string, extra: Partial<Repo> = {}): Repo => ({
    archived: false,
    createdAt: '2026-10-12T10:00:00Z',
    fork: false,
    fullName,
    private: false,
    ...extra,
})

const settings = (extra: Partial<Settings> = {}): Settings => ({
    backfill: false,
    dryRun: false,
    exclude: [],
    includeOrgs: true,
    sinceHours: 24,
    token: 't',
    workflowToken: 'job',
    ...extra,
})

const names = (repos: Repo[]) => repos.map(r => r.fullName)

describe('isRecent', () => {
    it('keeps repos created since the window start and drops older ones', () => {
        expect(isRecent('2026-10-11T13:00:00Z', SINCE)).toBe(true)
        expect(isRecent('2026-10-11T11:00:00Z', SINCE)).toBe(false)
    })
})

describe('collectCandidates', () => {
    it('drops forks, archived repos and old repos unless backfilling', async () => {
        const api = new FakeApi()

        api.repos = [
            repo('me/new'),
            repo('me/fork', { fork: true }),
            repo('me/archived', { archived: true }),
            repo('me/old', { createdAt: '2025-06-01T00:00:00Z' }),
        ]

        expect(
            names((await collectCandidates(api, settings(), SINCE)).repos)
        ).toEqual(['me/new'])
        expect(
            names(
                (
                    await collectCandidates(
                        api,
                        settings({ backfill: true }),
                        SINCE
                    )
                ).repos
            )
        ).toEqual(['me/new', 'me/old'])
    })

    it('includes admin org repos unless include-orgs is off', async () => {
        const api = new FakeApi()

        api.repos = [repo('me/a')]
        api.orgs = { acme: [repo('acme/api')] }

        expect(
            names((await collectCandidates(api, settings(), SINCE)).repos)
        ).toEqual(['me/a', 'acme/api'])
        expect(
            names(
                (
                    await collectCandidates(
                        api,
                        settings({ includeOrgs: false }),
                        SINCE
                    )
                ).repos
            )
        ).toEqual(['me/a'])
    })

    it('counts excluded repos and skips them', async () => {
        const api = new FakeApi()

        api.repos = [repo('me/a'), repo('me/app2'), repo('me/Scratch-1')]
        api.orgs = { acme: [repo('acme/api')] }

        const result = await collectCandidates(
            api,
            settings({ exclude: ['*/scratch-*', 'ACME/*', 'me/app'] }),
            SINCE
        )

        expect(names(result.repos)).toEqual(['me/a', 'me/app2'])
        expect(result.excluded).toBe(2)
    })

    it('lists a repo once even if the API returns it twice', async () => {
        const api = new FakeApi()

        api.repos = [repo('me/a'), repo('Me/A')]
        expect(
            (await collectCandidates(api, settings(), SINCE)).repos
        ).toHaveLength(1)
    })

    it('keeps going with personal repos when the org lookup fails', async () => {
        const api = new FakeApi()

        api.repos = [repo('me/a')]
        api.failOrgs = true

        const result = await collectCandidates(api, settings(), SINCE)

        expect(names(result.repos)).toEqual(['me/a'])
        expect(result.warnings[0]).toContain('read:org')
    })

    it('keeps the other orgs when one org fails, and names the one that did', async () => {
        const api = new FakeApi()

        api.orgs = { acme: [repo('acme/api')], sso: [repo('sso/app')] }
        api.failOrgRepos.add('sso')

        const result = await collectCandidates(api, settings(), SINCE)

        expect(names(result.repos)).toEqual(['acme/api'])
        expect(result.warnings).toHaveLength(1)
        expect(result.warnings[0]).toContain('sso')
        expect(result.warnings[0]).not.toContain('read:org')
    })

    it('reports every failing org, in the order the orgs were listed', async () => {
        const api = new FakeApi()

        api.orgs = { alpha: [], beta: [], gamma: [repo('gamma/app')] }
        api.failOrgRepos.add('alpha').add('beta')

        const result = await collectCandidates(api, settings(), SINCE)

        expect(names(result.repos)).toEqual(['gamma/app'])
        expect(result.warnings).toHaveLength(2)
        expect(result.warnings[0]).toContain('alpha')
        expect(result.warnings[1]).toContain('beta')
    })
})
