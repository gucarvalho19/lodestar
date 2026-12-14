'use strict';

// Small JSON Schema checker for tool arguments. It covers the keywords tool
// schemas use in practice (type, properties, required, additionalProperties,
// items, enum, const, bounds, pattern, anyOf/oneOf/allOf). Unknown keywords
// are ignored. Returns a list of problems; empty means valid.
function validate(schema, value, path = '$', out = [], depth = 0) {
  if (!schema || typeof schema !== 'object' || depth > 32) return out;
  if (out.length >= 20) return out;

  if (Array.isArray(schema.allOf)) {
    for (const s of schema.allOf) validate(s, value, path, out, depth + 1);
  }
  if (Array.isArray(schema.anyOf) && !schema.anyOf.some((s) => validate(s, value, path, [], depth + 1).length === 0)) {
    out.push(`${path}: does not match any allowed shape`);
  }
  if (Array.isArray(schema.oneOf)) {
    const n = schema.oneOf.filter((s) => validate(s, value, path, [], depth + 1).length === 0).length;
    if (n !== 1) out.push(`${path}: must match exactly one allowed shape`);
  }

  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => typeMatches(t, value))) {
      out.push(`${path}: expected ${types.join(' or ')}, got ${typeName(value)}`);
      return out;
    }
  }
  if (schema.const !== undefined && !deepEqual(schema.const, value)) {
    out.push(`${path}: must be ${JSON.stringify(schema.const)}`);
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((e) => deepEqual(e, value))) {
    out.push(`${path}: must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}`);
  }

  if (typeof value === 'string') {
    if (Number.isFinite(schema.minLength) && value.length < schema.minLength) out.push(`${path}: shorter than ${schema.minLength}`);
    if (Number.isFinite(schema.maxLength) && value.length > schema.maxLength) out.push(`${path}: longer than ${schema.maxLength}`);
    if (typeof schema.pattern === 'string') {
      try {
        if (!new RegExp(schema.pattern, 'u').test(value)) out.push(`${path}: does not match ${schema.pattern}`);
      } catch {
        /* invalid pattern in the schema: not the caller's fault */
      }
    }
  }
  if (typeof value === 'number') {
    if (Number.isFinite(schema.minimum) && value < schema.minimum) out.push(`${path}: below ${schema.minimum}`);
    if (Number.isFinite(schema.maximum) && value > schema.maximum) out.push(`${path}: above ${schema.maximum}`);
    if (Number.isFinite(schema.exclusiveMinimum) && value <= schema.exclusiveMinimum) out.push(`${path}: must be > ${schema.exclusiveMinimum}`);
    if (Number.isFinite(schema.exclusiveMaximum) && value >= schema.exclusiveMaximum) out.push(`${path}: must be < ${schema.exclusiveMaximum}`);
  }
  if (Array.isArray(value)) {
    if (Number.isFinite(schema.minItems) && value.length < schema.minItems) out.push(`${path}: fewer than ${schema.minItems} items`);
    if (Number.isFinite(schema.maxItems) && value.length > schema.maxItems) out.push(`${path}: more than ${schema.maxItems} items`);
    if (schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items)) {
      value.forEach((v, i) => validate(schema.items, v, `${path}[${i}]`, out, depth + 1));
    }
  }
  if (isObject(value)) {
    const props = isObject(schema.properties) ? schema.properties : {};
    for (const key of Array.isArray(schema.required) ? schema.required : []) {
      if (!(key in value) || value[key] === undefined) out.push(`${path}.${key}: required`);
    }
    for (const [key, v] of Object.entries(value)) {
      if (key in props) validate(props[key], v, `${path}.${key}`, out, depth + 1);
      else if (schema.additionalProperties === false) out.push(`${path}.${key}: not allowed`);
      else if (isObject(schema.additionalProperties)) validate(schema.additionalProperties, v, `${path}.${key}`, out, depth + 1);
    }
  }
  return out;
}

function isObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function typeMatches(t, v) {
  switch (t) {
    case 'string':
      return typeof v === 'string';
    case 'number':
      return typeof v === 'number' && Number.isFinite(v);
    case 'integer':
      return Number.isInteger(v);
    case 'boolean':
      return typeof v === 'boolean';
    case 'null':
      return v === null;
    case 'array':
      return Array.isArray(v);
    case 'object':
      return isObject(v);
    default:
      return true;
  }
}

function typeName(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

module.exports = { validate };
