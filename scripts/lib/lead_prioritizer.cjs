'use strict';

const { isValidBusinessEmail } = require('../prospect_web_scraper.cjs');

/**
 * Checks whether a pipeline lead has a verified, directly emailable business email address.
 * Rejects empty strings, "No email found", placeholders (xxxx@xxxx.xxx), and directory domains.
 */
function hasVerifiedLeadEmail(lead) {
  const raw = String(lead?.email || lead?.contactEmail || '').trim();
  if (!raw) return false;
  if (/^(no email|none|n\/a|unknown|tbd|-)$/i.test(raw)) return false;
  // Support comma/semicolon-separated emails if any cell ever holds multiple
  const parts = raw.split(/[;,|\s]+/).map(s => s.trim()).filter(Boolean);
  return parts.some(part => isValidBusinessEmail(part));
}

function getPrimaryVerifiedEmail(lead) {
  const raw = String(lead?.email || lead?.contactEmail || '').trim();
  if (!raw || /^(no email|none|n\/a|unknown|tbd|-)$/i.test(raw)) return '';
  const parts = raw.split(/[;,|\s]+/).map(s => s.trim()).filter(Boolean);
  return parts.find(part => isValidBusinessEmail(part)) || '';
}

function extractReviewCount(lead) {
  const txt = String(lead?.ratingReviews || '');
  const m = txt.match(/\((\d+)\s*reviews?\)/i) || txt.match(/(\d+)\s*reviews?/i);
  return m ? parseInt(m[1], 10) : 0;
}

function matchesNicheTrade(lead, targetNiche) {
  if (!targetNiche || targetNiche.mode === 'city_sweep') return false;
  const trade = String(targetNiche?.trade || '').trim().toLowerCase();
  if (!trade || trade === 'any local business' || trade === 'local business') return false;
  const text = `${lead?.businessName || ''} ${lead?.ratingReviews || ''} ${lead?.aiPrompt || ''} ${lead?.siteIssues || ''}`.toLowerCase();
  return text.includes(trade);
}

/**
 * Ranks unbuilt qualified candidates strictly Email-First so businesses that can be
 * contacted via email are ALWAYS built before businesses without an email address.
 *
 * Priority tiers:
 *  1. Verified business email present (true before false)
 *  2. Matches today's scheduled trade niche (true before false)
 *  3. Highest badnessScore descending
 *  4. Most Google reviews descending
 *  5. Highest rowNumber (newest added) descending
 */
function rankCandidatesEmailFirst(candidates, targetNiche = null) {
  return [...(candidates || [])].sort((a, b) => {
    const emailDiff = Number(hasVerifiedLeadEmail(b)) - Number(hasVerifiedLeadEmail(a));
    if (emailDiff !== 0) return emailDiff;

    const nicheDiff = Number(matchesNicheTrade(b, targetNiche)) - Number(matchesNicheTrade(a, targetNiche));
    if (nicheDiff !== 0) return nicheDiff;

    const scoreDiff = (Number(b?.badnessScore ?? 0)) - (Number(a?.badnessScore ?? 0));
    if (scoreDiff !== 0) return scoreDiff;

    const reviewDiff = extractReviewCount(b) - extractReviewCount(a);
    if (reviewDiff !== 0) return reviewDiff;

    return (Number(b?.rowNumber ?? 0)) - (Number(a?.rowNumber ?? 0));
  });
}

module.exports = {
  hasVerifiedLeadEmail,
  getPrimaryVerifiedEmail,
  extractReviewCount,
  matchesNicheTrade,
  rankCandidatesEmailFirst
};

