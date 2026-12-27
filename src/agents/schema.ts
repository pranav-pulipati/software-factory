/** The JSON Schema subset the factory uses, with short constructors and a validator. */
export type Schema = {
  type: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean'
  description?: string
  enum?: string[]
  items?: Schema
  properties?: Record<string, Schema>
  required?: string[]
  additionalProperties?: boolean
}
export const str = (description?: string): Schema => ({ type: 'string', ...(description ? { description } : {}) })
export const bool = (description?: string): Schema => ({ type: 'boolean', ...(description ? { description } : {}) })
export const int = (description?: string): Schema => ({ type: 'integer', ...(description ? { description } : {}) })
export const oneOf = (values: string[], description?: string): Schema => ({
  type: 'string',
  enum: values,
  ...(description ? { description } : {}),
})
export const list = (items: Schema, description?: string): Schema => ({ type: 'array', items, ...(description ? { description } : {}) })
export const obj = (properties: Record<string, Schema>, optional: string[] = []): Schema => ({
  type: 'object',
  properties,
  required: Object.keys(properties).filter((k) => !optional.includes(k)),
  additionalProperties: false,
})

export function validate(s: Schema, v: unknown, path = 'output'): string[] {
  const kind = Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v
  const ok = s.type === 'integer' ? Number.isInteger(v) : s.type === kind
  if (!ok) return [`${path}: expected ${s.type}, got ${kind}`]
  if (s.enum && !s.enum.includes(v as string)) return [`${path}: must be one of ${s.enum.join(', ')}`]
  if (s.type === 'array' && s.items) return (v as unknown[]).flatMap((x, i) => validate(s.items!, x, `${path}[${i}]`))
  if (s.type === 'object') {
    const o = v as Record<string, unknown>
    return [
      ...(s.required ?? []).filter((k) => !(k in o)).map((k) => `${path}.${k}: missing`),
      ...Object.entries(o).flatMap(([k, x]) =>
        s.properties?.[k]
          ? validate(s.properties[k], x, `${path}.${k}`)
          : s.additionalProperties === false
            ? [`${path}.${k}: unexpected`]
            : [],
      ),
    ]
  }
  return []
}
