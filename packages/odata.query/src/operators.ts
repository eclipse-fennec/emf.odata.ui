/**
 * How filter operators and aggregate methods read — in the panel's pickers
 * and on the chips that sum a query up.
 */
import type { AggregateMethod, FilterOperator } from '../../odata.core/src/types'

export interface OperatorInfo {
  id: FilterOperator
  label: string
  /** Strings only */
  text?: boolean
  /** Needs an ordered type — not Boolean */
  ordered?: boolean
  /** Takes no value: null tests */
  noValue?: boolean
}

export const OPERATORS: OperatorInfo[] = [
  { id: 'eq', label: '=' },
  { id: 'ne', label: '≠' },
  { id: 'gt', label: '>', ordered: true },
  { id: 'ge', label: '≥', ordered: true },
  { id: 'lt', label: '<', ordered: true },
  { id: 'le', label: '≤', ordered: true },
  { id: 'contains', label: 'enthält', text: true },
  { id: 'startswith', label: 'beginnt mit', text: true },
  { id: 'endswith', label: 'endet mit', text: true },
  { id: 'null', label: 'ist leer', noValue: true },
  { id: 'notnull', label: 'ist nicht leer', noValue: true },
]

export function operatorLabel(op: FilterOperator): string {
  return OPERATORS.find((o) => o.id === op)?.label ?? op
}

export function needsValue(op: FilterOperator): boolean {
  return !OPERATORS.find((o) => o.id === op)?.noValue
}

export const METHOD_LABELS: Record<AggregateMethod, string> = {
  sum: 'Summe',
  average: 'Mittelwert',
  min: 'Minimum',
  max: 'Maximum',
  countdistinct: 'verschiedene',
}
