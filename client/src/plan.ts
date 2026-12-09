

import type {
  ConflictChoice,
  ConflictInfo,
  ConflictResolution,
  ItemDiff,
  PlanAction,
  SectionId,
  SyncPlan,
} from '../../src/types.js'


export interface PlanSectionGroup {
  section: SectionId
  actions: PlanAction[]
}


export interface PlanSectionCount {
  section: SectionId
  count: number
}


export interface PlanSummary {
  
  total: number
  
  destructive: number
  
  conflicts: number
  
  unresolved: number
  
  warnings: number
  
  diffs: number
  
  requiresConfirmation: boolean
  
  hasChanges: boolean
  
  bySection: PlanSectionCount[]
  
  conflictKeys: string[]
}


export function conflictKey(conflict: Pick<ConflictInfo, 'section' | 'id'>): string {
  return `${conflict.section}:${conflict.id}`
}


export function conflictKeys(plan: SyncPlan): string[] {
  return plan.conflicts.map(conflict => conflictKey(conflict))
}


export function initialConflictChoices(): Record<string, ConflictChoice> {
  return {}
}


export function hasDestructiveAction(plan: SyncPlan): boolean {
  return plan.actions.some(action => action.destructive)
}


export function destructiveActions(plan: SyncPlan): PlanAction[] {
  return plan.actions.filter(action => action.destructive)
}


export function planNeedsConfirmation(plan: SyncPlan): boolean {
  return plan.requiresConfirmation || hasDestructiveAction(plan)
}


export function groupPlanActions(plan: SyncPlan): PlanSectionGroup[] {
  const groups: PlanSectionGroup[] = []
  for (const action of plan.actions) {
    const existing = groups.find(group => group.section === action.section)
    if (existing === undefined) groups.push({ section: action.section, actions: [action] })
    else existing.actions.push(action)
  }
  return groups
}


export function missingConflictCount(plan: SyncPlan, choices: Record<string, ConflictChoice>): number {
  let missing = 0
  for (const conflict of plan.conflicts) {
    if (choices[conflictKey(conflict)] === undefined) missing += 1
  }
  return missing
}


export function conflictResolutions(
  plan: SyncPlan,
  choices: Record<string, ConflictChoice>,
): ConflictResolution[] | undefined {
  if (plan.conflicts.length === 0) return undefined
  const resolutions: ConflictResolution[] = []
  for (const conflict of plan.conflicts) {
    const choice = choices[conflictKey(conflict)]
    if (choice === undefined) continue
    resolutions.push({ section: conflict.section, id: conflict.id, choice })
  }
  return resolutions
}


export function notableDiffs(plan: SyncPlan): ItemDiff[] {
  return plan.diffs
}


export function summarizePlan(plan: SyncPlan, choices: Record<string, ConflictChoice> = {}): PlanSummary {
  const groups = groupPlanActions(plan)
  return {
    total: plan.actions.length,
    destructive: plan.actions.filter(action => action.destructive).length,
    conflicts: plan.conflicts.length,
    unresolved: missingConflictCount(plan, choices),
    warnings: plan.warnings.length,
    diffs: plan.diffs.length,
    requiresConfirmation: planNeedsConfirmation(plan),
    hasChanges: plan.actions.length > 0 || plan.conflicts.length > 0,
    bySection: groups.map(group => ({ section: group.section, count: group.actions.length })),
    conflictKeys: conflictKeys(plan),
  }
}
