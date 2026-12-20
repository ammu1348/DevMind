// One shared functional test schema, used by Planner and the tester.
import { z } from 'zod'

const selector = z.string().min(1).max(120).regex(/^[#.\w\s>\[\]="':-]+$/, 'selector too complex')

const base = {
  id: z.string().min(1).max(60),
  requirement: z.string().min(1).max(300),
  resultSelector: selector,
  expectedText: z.string().min(1).max(200),
}

export const FunctionalTestSchema = z.discriminatedUnion('pattern', [
  z.object({
    ...base, pattern: z.literal('click-state'),
    clickSelector: selector,
  }),
  z.object({
    ...base, pattern: z.literal('form-validation'),
    inputSelector: selector, inputValue: z.string().max(200),
    clickSelector: selector,
  }),
  z.object({
    ...base, pattern: z.literal('list-add-remove'),
    inputSelector: selector, inputValue: z.string().min(1).max(200),
    clickSelector: selector, removeSelector: selector,
  }),
  z.object({
    ...base, pattern: z.literal('calculation'),
    inputSelector: selector, inputValue: z.string().max(50),
    secondInputSelector: selector, secondInputValue: z.string().max(50),
    clickSelector: selector,
  }),
  z.object({
    id: base.id, requirement: base.requirement,
    pattern: z.literal('unsupported'),
    expectedText: base.expectedText,
  }),
])
