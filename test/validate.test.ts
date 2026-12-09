import { describe, expect, it } from 'vitest'
import { isCalendarDate, validateRidePatch } from '../worker/lib/validate'

describe('ride date validation', () => {
  it('accepts real days, including leap days', () => {
    expect(isCalendarDate('2026-11-21')).toBe(true)
    expect(isCalendarDate('2028-02-29')).toBe(true)
  })
  it('rejects impossible days that Date.parse would roll over', () => {
    for (const d of ['2026-02-29', '2026-02-31', '2026-04-31', '2026-13-01', '2026-00-10', '2026-01-00', '2026-1-01', 'nope']) {
      expect(isCalendarDate(d), d).toBe(false)
    }
  })
  it('validateRidePatch reports a bad date instead of storing it', () => {
    expect(validateRidePatch({ title: 'Mawa', date: '2026-02-31' }, true)).toEqual({ error: 'Date must be YYYY-MM-DD' })
    expect(validateRidePatch({ title: 'Mawa', date: '2026-02-28' }, true)).toEqual({ value: { title: 'Mawa', date: '2026-02-28' } })
  })
  it('rejects dates with trailing content and still accepts surrounding whitespace', () => {
    expect(validateRidePatch({ date: '2026-11-21 extra' })).toEqual({ error: 'Date must be YYYY-MM-DD' })
    expect(validateRidePatch({ date: ' 2026-11-21 ' })).toEqual({ value: { date: '2026-11-21' } })
  })
})
