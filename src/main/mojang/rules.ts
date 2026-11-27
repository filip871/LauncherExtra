import os from 'node:os'
import type { Rule } from '../../shared/types'

export type OsName = 'windows' | 'osx' | 'linux'

export function osName(): OsName {
  if (process.platform === 'win32') return 'windows'
  if (process.platform === 'darwin') return 'osx'
  return 'linux'
}

export function archBits(): '32' | '64' {
  return process.arch === 'x64' || process.arch === 'arm64' ? '64' : '32'
}

function ruleMatches(rule: Rule, features: Record<string, boolean>): boolean {
  if (rule.os) {
    if (rule.os.name && rule.os.name !== osName()) return false
    if (rule.os.arch) {
      const arch = process.arch === 'ia32' ? 'x86' : process.arch
      if (rule.os.arch !== arch && !(rule.os.arch === 'x86' && process.arch === 'x64')) return false
    }
    if (rule.os.version) {
      try {
        if (!new RegExp(rule.os.version).test(os.release())) return false
      } catch {
        return false
      }
    }
  }
  if (rule.features) {
    for (const [key, value] of Object.entries(rule.features)) {
      if (Boolean(features[key]) !== value) return false
    }
  }
  return true
}

export function isAllowed(rules: Rule[] | undefined, features: Record<string, boolean> = {}): boolean {
  if (!rules || rules.length === 0) return true
  let allowed = false
  for (const rule of rules) {
    if (ruleMatches(rule, features)) allowed = rule.action === 'allow'
  }
  return allowed
}

export function defaultFeatures(settings?: { width?: number; height?: number }): Record<string, boolean> {
  return {
    is_demo_user: false,
    has_custom_resolution: Boolean(settings?.width && settings?.height),
    has_quick_plays_support: false,
    is_quick_play_singleplayer: false,
    is_quick_play_multiplayer: false,
    is_quick_play_realms: false
  }
}
