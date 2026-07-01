import { Claim, Edge } from './types';

/**
 * Shared Parsing Utilities
 *
 * Single source of truth for parsing mapping responses and concierge outputs.
 * Cleaned up to support Concise Semantic Mapper Output and Concierge signals.
 */

// ============================================================================
// CENTRALIZED JSON EXTRACTION
// ============================================================================

export function repairJson(text: string): string {
  const input = String(text ?? '');
  if (!input) return '';

  const fixInvalidStringEscapes = (src: string): string => {
    let out = '';
    let quote: '"' | "'" | null = null;
    let esc = false;

    const isHex = (c: string) => /[0-9A-Fa-f]/.test(c);
    const isAllowedEscape = (c: string, idx: number, full: string) => {
      if (c === 'u') {
        // Must be followed by exactly 4 hex digits
        for (let j = 1; j <= 4; j++) {
          const nextChar = full[idx + j];
          if (!nextChar || !isHex(nextChar)) return false;
        }
        return true;
      }
      return (
        c === '"' ||
        c === '\\' ||
        c === '/' ||
        c === 'b' ||
        c === 'f' ||
        c === 'n' ||
        c === 'r' ||
        c === 't'
      );
    };

    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      const next = i + 1 < src.length ? src[i + 1] : '';

      if (quote) {
        if (esc) {
          esc = false;
          out += ch;
          continue;
        }
        if (ch === '\\') {
          if (next && !isAllowedEscape(next, i, src)) {
            // Invalid escape (like \user or \unit) - drop the backslash
            continue;
          }
          esc = true;
          out += ch;
          continue;
        }

        // Handle literal newlines in strings
        if (ch === '\n' || ch === '\r') {
          out += '\\n';
          if (ch === '\r' && next === '\n') i++; // Consume CRLF
          continue;
        }

        out += ch;
        if (ch === quote) {
          quote = null;
        }
        continue;
      }

      out += ch;
      if (ch === '"' || ch === "'") {
        quote = ch as any;
        esc = false;
      }
    }
    return out;
  };

  const stripComments = (src: string): string => {
    let out = '';
    let quote: '"' | "'" | null = null;
    let esc = false;

    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      const next = i + 1 < src.length ? src[i + 1] : '';

      if (quote) {
        out += ch;
        if (esc) {
          esc = false;
          continue;
        }
        if (ch === '\\') {
          esc = true;
          continue;
        }
        if (ch === quote) {
          quote = null;
        }
        continue;
      }

      if (ch === '"' || ch === "'") {
        quote = ch as any;
        out += ch;
        continue;
      }

      if (ch === '/' && next === '/') {
        while (i < src.length && src[i] !== '\n') i++;
        if (i < src.length && src[i] === '\n') out += '\n';
        continue;
      }

      if (ch === '/' && next === '*') {
        i += 2;
        while (i < src.length) {
          const a = src[i];
          const b = i + 1 < src.length ? src[i + 1] : '';
          if (a === '*' && b === '/') {
            i++;
            break;
          }
          i++;
        }
        continue;
      }
      out += ch;
    }
    return out;
  };

  const removeTrailingCommas = (src: string): string => {
    let out = '';
    let quote: '"' | "'" | null = null;
    let esc = false;

    for (let i = 0; i < src.length; i++) {
      const ch = src[i];

      if (quote) {
        out += ch;
        if (esc) {
          esc = false;
          continue;
        }
        if (ch === '\\') {
          esc = true;
          continue;
        }
        if (ch === quote) {
          quote = null;
        }
        continue;
      }

      if (ch === '"' || ch === "'") {
        quote = ch as any;
        out += ch;
        continue;
      }

      if (ch === ',') {
        let j = i + 1;
        while (j < src.length && /\s/.test(src[j])) j++;
        const nextNonWs = j < src.length ? src[j] : '';
        if (nextNonWs === '}' || nextNonWs === ']') continue;
      }
      out += ch;
    }
    return out;
  };

  const quoteUnquotedKeys = (src: string): string => {
    let out = '';
    let quote: '"' | "'" | null = null;
    let esc = false;
    let expectingKey = false;

    const isKeyStart = (c: string) => /[A-Za-z_]/.test(c);
    const isKeyChar = (c: string) => /[A-Za-z0-9_]/.test(c);

    for (let i = 0; i < src.length; i++) {
      const ch = src[i];

      if (quote) {
        out += ch;
        if (esc) {
          esc = false;
          continue;
        }
        if (ch === '\\') {
          esc = true;
          continue;
        }
        if (ch === quote) {
          quote = null;
        }
        continue;
      }

      if (ch === '"' || ch === "'") {
        quote = ch as any;
        out += ch;
        expectingKey = false;
        continue;
      }

      if (ch === '{' || ch === ',') {
        expectingKey = true;
        out += ch;
        continue;
      }

      if (expectingKey) {
        if (/\s/.test(ch)) {
          out += ch;
          continue;
        }
        if (ch === '}') {
          expectingKey = false;
          out += ch;
          continue;
        }
        if (ch === '"' || ch === "'") {
          quote = ch as any;
          out += ch;
          expectingKey = false;
          continue;
        }
        if (isKeyStart(ch)) {
          let key = ch;
          let k = i + 1;
          while (k < src.length && isKeyChar(src[k])) {
            key += src[k];
            k++;
          }
          let ws = '';
          let j = k;
          while (j < src.length && /\s/.test(src[j])) {
            ws += src[j];
            j++;
          }
          if (j < src.length && src[j] === ':') {
            out += `"${key}"${ws}:`;
            i = j;
            expectingKey = false;
            continue;
          }
          out += key;
          i = k - 1;
          expectingKey = false;
          continue;
        }
        expectingKey = false;
      }
      out += ch;
    }
    return out;
  };

  // Fix model double-colon pattern: "id": "claim_8": "label text..."
  // Occurs when the model merges an id value and the next field's key onto one line.
  // Reconstructs the missing key as "label" since that is always the next claim field.
  const fixDoubleColonValues = (src: string): string => {
    return src.replace(
      /"([^"]+)"\s*:\s*"([^"]*)"\s*:\s*"/g,
      (_match, key, val1) => `"${key}": "${val1}", "label": "`
    );
  };

  const noComments = stripComments(input);
  const noDoubleColon = fixDoubleColonValues(noComments);
  const noTrailing = removeTrailingCommas(noDoubleColon);
  const quotedKeys = quoteUnquotedKeys(noTrailing);
  return fixInvalidStringEscapes(quotedKeys);
}

export function extractJsonObject(text: string): { json: any | null; path: string } {
  const raw = String(text ?? '').trim();
  if (!raw) return { json: null, path: 'none' };

  const tryParse = (candidate: string): { ok: boolean; value: any; error?: any } => {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object') return { ok: true, value: parsed };
      if (typeof parsed === 'string') {
        try {
          const parsed2 = JSON.parse(parsed);
          if (parsed2 && typeof parsed2 === 'object') return { ok: true, value: parsed2 };
        } catch (err) {
          return { ok: false, value: null, error: err };
        }
      }
    } catch (err) {
      return { ok: false, value: null, error: err };
    }
    return { ok: false, value: null };
  };

  const tryParseWithRepair = (
    candidate: string
  ): { ok: boolean; value: any; repaired: boolean } => {
    const direct = tryParse(candidate);
    if (direct.ok) return { ok: true, value: direct.value, repaired: false };

    const repairedText = repairJson(candidate);
    if (repairedText && repairedText !== candidate) {
      const repaired = tryParse(repairedText);
      if (repaired.ok) return { ok: true, value: repaired.value, repaired: true };
    }

    // Only log if even the repair failed, or if we want to surface the initial failure as a warning
    if (direct.error) {
      console.warn('[parsing-utils/extractJsonObject] parse failed (even after repair attempt):', direct.error);
    }

    return { ok: false, value: null, repaired: false };
  };

  const extractCodeBlock = (src: string): string | null => {
    const m = src.match(/```(?:json)?\s*\n?([\s\S]*?)\n?```/i);
    return m?.[1]?.trim() ? m[1].trim() : null;
  };

  const extractBalancedBraces = (src: string): string | null => {
    const startObj = src.indexOf('{');
    if (startObj === -1) return null;
    let depth = 0;
    let quote: '"' | "'" | null = null;
    let esc = false;

    for (let i = startObj; i < src.length; i++) {
      const ch = src[i];
      if (quote) {
        if (esc) {
          esc = false;
          continue;
        }
        if (ch === '\\') {
          esc = true;
          continue;
        }
        if (ch === quote) {
          quote = null;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch as any;
        continue;
      }
      if (ch === '{') depth++;
      if (ch === '}') {
        depth--;
        if (depth === 0) return src.slice(startObj, i + 1);
      }
    }
    return null;
  };

  // Proactive check for markdown code blocks to avoid noisy SyntaxErrors on backticks
  if (raw.startsWith('```')) {
    const code = extractCodeBlock(raw);
    if (code) {
      const fromCode = tryParseWithRepair(code);
      if (fromCode.ok)
        return { json: fromCode.value, path: fromCode.repaired ? 'repaired' : 'code_block' };
    }
  }

  const direct = tryParseWithRepair(raw);
  if (direct.ok) return { json: direct.value, path: direct.repaired ? 'repaired' : 'direct' };

  // Fallbacks if not direct or already handled code block
  if (!raw.startsWith('```')) {
    const code = extractCodeBlock(raw);
    if (code) {
      const fromCode = tryParseWithRepair(code);
      if (fromCode.ok)
        return { json: fromCode.value, path: fromCode.repaired ? 'repaired' : 'code_block' };
      const braceInCode = extractBalancedBraces(code);
      if (braceInCode) {
        const fromBrace = tryParseWithRepair(braceInCode);
        if (fromBrace.ok)
          return { json: fromBrace.value, path: fromBrace.repaired ? 'repaired' : 'brace_match' };
      }
    }
  }

  const brace = extractBalancedBraces(raw);
  if (brace) {
    const fromBrace = tryParseWithRepair(brace);
    if (fromBrace.ok)
      return { json: fromBrace.value, path: fromBrace.repaired ? 'repaired' : 'brace_match' };
  }

  return { json: null, path: 'none' };
}

export function extractJsonFromContent(content: string | null): any | null {
  if (!content) return null;
  const extracted = extractJsonObject(content);
  return extracted.json;
}

// ============================================================================
// SEMANTIC MAPPER OUTPUT PARSING (V4)
// ============================================================================

interface SemanticMapperParseError {
  field: string;
  issue: string;
}

export interface SemanticMapperParseResult {
  success: boolean;
  output?: {
    claims: Claim[];
    edges: Edge[];
  };
  narrative?: string;
  errors?: SemanticMapperParseError[];
  warnings?: string[];
}

/**
 * Remove the map JSON from narrative prose. Handles fenced ```json blocks and
 * bare balanced objects containing a "claims" key (untagged markdown outputs).
 */
function stripClaimsJson(text: string): string {
  const out = text.replace(/```(?:json)?[\s\S]*?```/gi, (block) =>
    /"claims"\s*:/.test(block) ? '' : block
  );
  const claimsIdx = out.search(/"claims"\s*:/);
  if (claimsIdx === -1) return out;

  // Walk backwards to the opening brace of the object containing "claims"
  let depth = 0;
  let start = -1;
  for (let i = claimsIdx; i >= 0; i--) {
    const ch = out[i];
    if (ch === '}') depth++;
    else if (ch === '{') {
      if (depth === 0) {
        start = i;
        break;
      }
      depth--;
    }
  }
  if (start === -1) return out;

  // Forward scan (string-aware) to the matching close brace
  let level = 0;
  let quote: '"' | "'" | null = null;
  let esc = false;
  for (let i = start; i < out.length; i++) {
    const ch = out[i];
    if (quote) {
      if (esc) {
        esc = false;
        continue;
      }
      if (ch === '\\') {
        esc = true;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch as any;
      continue;
    }
    if (ch === '{') level++;
    if (ch === '}') {
      level--;
      if (level === 0) return out.slice(0, start) + out.slice(i + 1);
    }
  }
  return out.slice(0, start); // unterminated object: drop the tail
}

export function parseSemanticMapperOutput(rawResponse: string): SemanticMapperParseResult {
  const warnings: string[] = [];

  const normalizedText = String(rawResponse || '')
    .replace(/\\+(?=<)/g, '')
    .replace(/\\+(?=>)/g, '');

  const mapTagPattern = /<map\b[^>]*>([\s\S]*?)<\/map\s*>/gi;
  const narrativeTagPattern = /<narrative\b[^>]*>([\s\S]*?)<\/narrative\s*>/gi;

  const mapMatches = Array.from(normalizedText.matchAll(mapTagPattern));

  let mapContent = mapMatches.length > 0 ? mapMatches[mapMatches.length - 1]?.[1] : null;

  // Unclosed <map> tag: take everything after the opening tag
  if (!mapContent) {
    const openIdx = normalizedText.search(/<map\b[^>]*>/i);
    if (openIdx !== -1) {
      const afterOpen = normalizedText.slice(openIdx);
      const tagEnd = afterOpen.indexOf('>');
      if (tagEnd !== -1) mapContent = afterOpen.slice(tagEnd + 1);
    }
  }

  // Narrative is everything that isn't the map: strip map tags, inline
  // <narrative> content, keep surrounding prose. Models that ignore the tag
  // format (markdown headings + json fence) are handled by stripClaimsJson.
  let narrative = normalizedText
    .replace(mapTagPattern, '')
    .replace(narrativeTagPattern, (_m, content) => String(content || '').trim());
  const unclosedMapIdx = narrative.search(/<map\b[^>]*>/i);
  if (unclosedMapIdx !== -1) narrative = narrative.slice(0, unclosedMapIdx);
  narrative = stripClaimsJson(narrative)
    .replace(/\n#{1,6}[^\n]*\s*$/, '') // heading left dangling once its JSON body is gone
    .replace(/\n-{3,}\s*$/, '')
    .trim();

  const parsedMap = extractJsonFromContent(
    mapContent && mapContent.trim().length > 0 ? mapContent : normalizedText
  );
  if (!parsedMap || typeof parsedMap !== 'object') {
    return {
      success: false,
      errors: [{ field: 'response', issue: 'No valid JSON found in response' }],
    };
  }

  const rawClaims = Array.isArray(parsedMap.claims) ? parsedMap.claims : [];
  const rawEdges = Array.isArray(parsedMap.edges) ? parsedMap.edges : [];

  if (rawClaims.length === 0) {
    return {
      success: false,
      errors: [{ field: 'claims', issue: 'Missing or empty claims array' }],
    };
  }

  const claimIds = new Set<string>();
  const claims: Claim[] = [];

  for (let i = 0; i < rawClaims.length; i++) {
    const c = rawClaims[i];

    if (!c || typeof c !== 'object') continue;

    const id = String(c.id || '').trim();
    const label = String(c.label || '').trim();
    const text = String(c.text || '').trim();

    if (!id) warnings.push(`claims[${i}] missing id; kept without edge references`);
    else claimIds.add(id);

    let supporters = c.supporters;
    if (!Array.isArray(supporters) || supporters.some((s) => typeof s !== 'number')) {
      supporters = [];
    }

    claims.push({
      id,
      label,
      text,
      supporters,
      stance: 'NEUTRAL',
    } as any);
  }

  const edges: Edge[] = [];

  for (let i = 0; i < rawEdges.length; i++) {
    const e = rawEdges[i];
    if (!e || typeof e !== 'object') continue;

    const from = String(e.from || '').trim();
    const to = String(e.to || '').trim();
    const rawType = String(e.type || '')
      .trim()
      .toLowerCase();

    if (!from || !to || !claimIds.has(from) || !claimIds.has(to)) {
      warnings.push(`edges[${i}] has invalid from/to references; dropped`);
      continue;
    }

    let type: Edge['type'] = 'supports';
    if (/^(conflicts?)$/.test(rawType)) type = 'conflicts';
    else if (rawType.includes('trade')) type = 'tradeoff';
    else if (rawType.includes('prerequisite')) type = 'prerequisite';

    edges.push({ from, to, type });
  }

  return {
    success: true,
    output: { claims, edges },
    narrative,
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}
