import { COMPANY_POLICY_BLOCKED_TAGS } from './constants/company-policy.constants';

const BLOCKED = COMPANY_POLICY_BLOCKED_TAGS.join('|');
const BLOCKED_PAIR = new RegExp(`<(${BLOCKED})\\b[\\s\\S]*?<\\/\\1\\s*>`, 'gi');
const BLOCKED_SINGLE = new RegExp(`<\\/?(${BLOCKED})\\b[^>]*>`, 'gi');
const EVENT_ATTRIBUTE = /\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;
const SCRIPT_URL = /(href|src)\s*=\s*("|')\s*(javascript|vbscript|data):[^"']*\2/gi;
const TAGS = /<[^>]*>/g;
const ENTITY_SPACE = /&nbsp;/gi;

/**
 * Cleans editor HTML before it is saved: it is shown in the app and printed in letters. Drops
 * scripts, embeds, event handlers and script links; keeps the formatting.
 */
export function cleanPolicyHtml(html: string): string {
  return html
    .replace(BLOCKED_PAIR, '')
    .replace(BLOCKED_SINGLE, '')
    .replace(EVENT_ATTRIBUTE, '')
    .replace(SCRIPT_URL, '$1="#"')
    .trim();
}

/** True when the HTML has no visible text (an empty editor gives "<p><br></p>"). */
export function isBlankHtml(html: string): boolean {
  return !html.replace(TAGS, '').replace(ENTITY_SPACE, ' ').trim();
}
