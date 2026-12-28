import type { Category, CategoryRules } from './types'

/** Category by the file name's ending, compared without regard to case. */
export function categoryFor(fileName: string, rules: CategoryRules): Category {
  const dot = fileName.lastIndexOf('.')
  if (dot < 0) return 'other'
  const ending = fileName.slice(dot + 1).toLowerCase()
  for (const category of Object.keys(rules) as (keyof CategoryRules)[]) {
    if (rules[category].includes(ending)) return category
  }
  return 'other'
}
