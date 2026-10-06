import { describe, it, expect } from 'vitest'
import { loadConfig } from '../src/config.js'

describe('loadConfig', () => {
  const validEnv = {
    DATABASE_URL:      'postgresql://kassa:kassa@localhost:5432/kassa',
    MASTER_PASSPHRASE: 'a-sufficiently-long-passphrase',
    JWT_SECRET:        'a-sufficiently-long-jwt-secret-key-here',
    PORT:              '3000',
    CORS_ORIGIN:       'http://localhost:5173',
  }

  it('akzeptiert valide Konfiguration', () => {
    const cfg = loadConfig(validEnv as NodeJS.ProcessEnv)
    expect(cfg.PORT).toBe(3000)
    expect(cfg.DATABASE_URL).toBe(validEnv.DATABASE_URL)
  })

  it('verlangt DATABASE_URL', () => {
    const env = { ...validEnv, DATABASE_URL: undefined } as unknown as NodeJS.ProcessEnv
    expect(() => loadConfig(env)).toThrow(/DATABASE_URL/)
  })

  it('verlangt MASTER_PASSPHRASE mit mindestens 16 Zeichen', () => {
    const env = { ...validEnv, MASTER_PASSPHRASE: 'zu-kurz' } as NodeJS.ProcessEnv
    expect(() => loadConfig(env)).toThrow(/MASTER_PASSPHRASE/)
  })

  it('setzt Defaults für optionale Felder', () => {
    const env: NodeJS.ProcessEnv = {
      DATABASE_URL:      validEnv.DATABASE_URL,
      MASTER_PASSPHRASE: validEnv.MASTER_PASSPHRASE,
      JWT_SECRET:        validEnv.JWT_SECRET,
    }
    const cfg = loadConfig(env)
    expect(cfg.PORT).toBe(3000)
    expect(cfg.LOG_LEVEL).toBe('info')
    expect(cfg.NODE_ENV).toBe('development')
  })

  it('lehnt ungültige Log-Level ab', () => {
    const env = { ...validEnv, LOG_LEVEL: 'ungueltig' } as NodeJS.ProcessEnv
    expect(() => loadConfig(env)).toThrow(/LOG_LEVEL/)
  })

  describe('Leitstand (LEITSTAND_*)', () => {
    it('ohne die Variablen sind alle Werte leer (Dienst aus — Standard jeder Bestandsinstallation)', () => {
      const cfg = loadConfig(validEnv as NodeJS.ProcessEnv)
      expect(cfg.LEITSTAND_URL).toBeUndefined()
      expect(cfg.LEITSTAND_TOKEN).toBeUndefined()
      expect(cfg.LEITSTAND_INTERVALL_SEKUNDEN).toBeUndefined()
      expect(cfg.LEITSTAND_INSECURE_HTTP).toBeUndefined()
    })

    it('werden unverändert als Text übernommen (auch leer, wie Compose sie ohne Wert durchreicht)', () => {
      const env = {
        ...validEnv,
        LEITSTAND_URL: 'https://leitstand.example.at/api/v1/heartbeat', LEITSTAND_TOKEN: 'geheim-1234567890',
        LEITSTAND_INTERVALL_SEKUNDEN: '45', LEITSTAND_INSECURE_HTTP: 'true', LEITSTAND_HOSTNAME: 'KASSA-PC', LEITSTAND_OS: 'windows',
      } as NodeJS.ProcessEnv
      expect(loadConfig(env)).toMatchObject({
        LEITSTAND_URL: 'https://leitstand.example.at/api/v1/heartbeat', LEITSTAND_TOKEN: 'geheim-1234567890',
        LEITSTAND_INTERVALL_SEKUNDEN: '45', LEITSTAND_INSECURE_HTTP: 'true', LEITSTAND_HOSTNAME: 'KASSA-PC', LEITSTAND_OS: 'windows',
      })
      expect(loadConfig({ ...validEnv, LEITSTAND_URL: '', LEITSTAND_TOKEN: '', LEITSTAND_INTERVALL_SEKUNDEN: '' } as NodeJS.ProcessEnv).LEITSTAND_URL).toBe('')
    })

    it('eine falsche Angabe verhindert NIE den Start der Kassa (geprüft wird erst im Dienst, der dann aus bleibt)', () => {
      const env = {
        ...validEnv,
        LEITSTAND_URL: 'kein url', LEITSTAND_TOKEN: 'x', LEITSTAND_INTERVALL_SEKUNDEN: 'bald', LEITSTAND_INSECURE_HTTP: 'vielleicht',
      } as NodeJS.ProcessEnv
      expect(() => loadConfig(env)).not.toThrow()
    })
  })
})
