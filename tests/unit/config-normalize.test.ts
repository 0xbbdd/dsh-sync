
import { describe, expect, it } from 'vitest'
import { createDeviceInfo, defaultConfig, normalizeConfig, normalizeEnvName } from '../../src/state/store.js'

describe('normalizeEnvName', () => {
  it('keeps a valid POSIX identifier', () => {
    expect(normalizeEnvName('DSH_SYNC_PASSPHRASE', 'FALLBACK')).toBe('DSH_SYNC_PASSPHRASE')
    expect(normalizeEnvName('  _MY_KEY_2 ', 'FALLBACK')).toBe('_MY_KEY_2')
  })

  it('rejects values that cannot be a shell variable name', () => {
    expect(normalizeEnvName('my passphrase', 'FALLBACK')).toBe('FALLBACK')
    expect(normalizeEnvName('sk-abc123', 'FALLBACK')).toBe('FALLBACK')
    expect(normalizeEnvName('"quoted"', 'FALLBACK')).toBe('FALLBACK')
    expect(normalizeEnvName('', 'FALLBACK')).toBe('FALLBACK')
    expect(normalizeEnvName(42, 'FALLBACK')).toBe('FALLBACK')
  })

  it('cannot tell an identifier-shaped secret from a name', () => {
    
    
    expect(normalizeEnvName('alfred130211', 'FALLBACK')).toBe('alfred130211')
  })
})

describe('normalizeConfig', () => {
  it('drops a value that is not a variable name', () => {
    const config = normalizeConfig({ passphraseEnvVar: 'not a var name' }, 'desktop', ['desktop'])
    expect(config.passphraseEnvVar).toBe(defaultConfig('desktop', ['desktop']).passphraseEnvVar)
  })

  it('keeps an explicitly configured variable name', () => {
    const config = normalizeConfig({ passphraseEnvVar: 'MY_SYNC_PASSPHRASE' }, 'desktop', ['desktop'])
    expect(config.passphraseEnvVar).toBe('MY_SYNC_PASSPHRASE')
  })
})

describe('createDeviceInfo', () => {
  it('falls back to a host-derived name when the configured name is blank', () => {
    const device = createDeviceInfo({ existing: null, name: '   ', dshVersion: '1', pluginVersion: '2' })
    expect(device.name.trim()).not.toBe('')
  })

  it('keeps the stable device id and trims the name', () => {
    const device = createDeviceInfo({
      existing: { id: 'dev_abc', name: 'old', platform: 'x', arch: 'y', dshVersion: '1', pluginVersion: '2' },
      name: '  Workstation  ',
      dshVersion: '1',
      pluginVersion: '2',
    })
    expect(device.id).toBe('dev_abc')
    expect(device.name).toBe('Workstation')
  })
})

describe('profile selection', () => {
  it('drops profile names other than the running profile', () => {
    const config = normalizeConfig({ profiles: ['desktop', 'work'] }, 'desktop', ['desktop', 'work'])
    expect(config.profiles).toEqual(['desktop'])
  })
})
