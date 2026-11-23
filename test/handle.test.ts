import { describe, expect, it } from 'vitest'
import { handleError, handleFrom, isValidHandle } from '../shared/handle'
import { validateNewRider, validateProfile, validateUserPatch } from '../worker/lib/validate'

describe('handles', () => {
  it('accepts 3–30 lowercase letters, digits and single inner dashes', () => {
    for (const h of ['raf', 'rafi-ahmed', 'r15-rider', 'a'.repeat(30), 'x1y']) expect(isValidHandle(h), h).toBe(true)
  })
  it('rejects bad shapes and reserved words', () => {
    for (const h of ['ab', 'a'.repeat(31), 'Rafi', 'rafi_ahmed', '-rafi', 'rafi-', 'ra--fi', 'räfi', 'ra fi']) expect(isValidHandle(h), h).toBe(false)
    for (const h of ['admin', 'api', 'login', 'embed', 'img', 'sitemap', 'riders']) expect(handleError(h), h).toBe('That handle is reserved')
  })
  it('suggests a handle from a name', () => {
    expect(handleFrom('Rafi Ahmed')).toBe('rafi-ahmed')
    expect(handleFrom('  Émile & Co. ')).toBe('emile-co')
  })
  it('validators normalise case and check fields', () => {
    expect(validateNewRider({ handle: ' Rafi ', displayName: ' Rafi ' })).toEqual({ value: { handle: 'rafi', displayName: 'Rafi' } })
    expect(validateNewRider({ handle: 'admin', displayName: 'X' })).toEqual({ error: 'That handle is reserved' })
    expect(validateNewRider({ handle: 'rafi', displayName: '  ' })).toEqual({ error: 'Display name is required' })
    expect(validateProfile({ bio: 'x'.repeat(400), defaultBike: '' })).toEqual({ value: { bio: 'x'.repeat(280), defaultBike: 'Motorbike' } })
    expect(validateUserPatch({ storageQuotaBytes: -1 })).toHaveProperty('error')
    expect(validateUserPatch({ status: 'disabled', storageQuotaBytes: null })).toEqual({ value: { status: 'disabled', storageQuotaBytes: null } })
  })
})
