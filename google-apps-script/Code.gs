/**
 * ============================================================================
 * 624 SITEWORKS - AUTOMATED LEAD & SPEC-SITE PIPELINE (Google Apps Script)
 * ============================================================================
 * Location: Appleton, WI (Fox Valley & Northeast Wisconsin)
 * Owner: Jason Woodrow - 624 Siteworks (https://624siteworks.com)
 *
 * SUPPORTED GOOGLE MAPS SCRAPERS (Gate 1):
 *   Option A (Recommended Free / No Credit Card): Serper.dev (https://serper.dev)
 *            -> 2,500 free searches on sign-up, no credit card required!
 *   Option B: Outscraper (https://outscraper.com)
 *
 * PIPELINE GATES:
 *   Gate 1: scrapeAndAuditLeadsCore(query) -> Audits sites, ranks worst first, sets "1. Scraped"
 *   (Human Review: Change Col R to "Approve Research")
 *   Gate 2: enrichApprovedLeadsCore()     -> Status: "2. Prompt Ready" (Col Q auto-builds prompt)
 *   (Human Build: Paste Col Q into Antigravity IDE, run 624deploy, paste .pages.dev URL in Col T, set Col R to "Ready to Email")
 *   Gate 4: createDraftsCore()             -> Status: "5. Draft Created" (HTML Gmail draft + inline screenshot)
 *
 * WEB APP API ENDPOINTS (Supports 624 LLC Hub at https://624llc.com/624siteworks/):
 *   doGet(e) & doPost(e) with ?action=getPipeline | runGate1 | runGate2 | runGate4 | updateLead | initialize | saveKeys
 * ============================================================================
 */

const CONFIG = {
  SHEET_NAME: 'Prospect Pipeline',
  DEFAULT_SERVICE_AREA: 'Fox Valley & Northeast Wisconsin (Appleton, Neenah, Menasha, Kaukauna, Greenville)',
  MIN_REVIEWS: 0,
  MIN_QUALIFYING_SCORE: 70,
  DEFAULT_SCRAPE_LIMIT: 40,
  GEMINI_MODEL: 'gemini-3.8-flash',
  SENDER_NAME: 'Jason Woodrow',
  SENDER_EMAIL: 'hello@624siteworks.com',
  AGENCY_NAME: '624 Siteworks',
  AGENCY_URL: 'https://624siteworks.com',
  CLAIM_BASE_URL: 'https://624siteworks.com/claim.html',
  AGENCY_PHONE: '(920) 234-5633',
  screenshotBaseUrl: 'https://image.thum.io/get/width/1200/crop/800/noanimate/'
};

/**
 * Column Index Map (1-based for Apps Script getRange)
 * Preserves 624 Siteworks Client Intake Responses (A-Q) + Pipeline Control (R-V)
 */
const COL = {
  TIMESTAMP: 1,        // Col A
  BUSINESS_NAME: 2,    // Col B
  SERVICE_AREA: 3,     // Col C
  PHONE: 4,            // Col D
  VIBE: 5,             // Col E
  SERVICE_1_NAME: 6,   // Col F
  SERVICE_1_DESC: 7,   // Col G
  SERVICE_2_NAME: 8,   // Col H
  SERVICE_2_DESC: 9,   // Col I
  SERVICE_3_NAME: 10,  // Col J
  SERVICE_3_DESC: 11,  // Col K
  LOGO_URL: 12,        // Col L
  DOMAIN_STATUS: 13,   // Col M
  EMAIL: 14,           // Col N
  HOURS: 15,           // Col O
  TRUST_FACTOR: 16,    // Col P
  AI_PROMPT: 17,       // Col Q (Formula-driven)
  LEAD_STATUS: 18,     // Col R
  RATING_REVIEWS: 19,  // Col S
  PREVIEW_URL: 20,     // Col T
  NOTES: 21,           // Col U
  SITE_ISSUES: 22      // Col V (Diagnostic report + Opportunity Score)
};

const TOTAL_COLS = 22;

const STATUS = {
  SCRAPED: '1. Scraped',
  APPROVE_RESEARCH: 'Approve Research',
  PROMPT_READY: '2. Prompt Ready',
  READY_TO_EMAIL: 'Ready to Email',
  DRAFT_CREATED: '5. Draft Created',
  DISMISSED: 'Dismissed'
};

/* ============================================================================
 * WEB APP HTTP HANDLERS (doGet / doPost) FOR 624 LLC ADMIN HUB
 * ============================================================================ */

function doGet(e) {
  return handleLeadEngineApiRequest_(e && e.parameter ? e.parameter : {});
}

function doPost(e) {
  let params = Object.assign({}, (e && e.parameter) ? e.parameter : {});
  if (e && e.postData && e.postData.contents) {
    try {
      const bodyJson = JSON.parse(e.postData.contents);
      Object.assign(params, bodyJson);
    } catch (err) {
      // Keep URL query parameters if JSON parsing fails
    }
  }
  return handleLeadEngineApiRequest_(params);
}

function handleLeadEngineApiRequest_(params) {
  const action = params.action || 'getPipeline';
  let res = { success: false, error: 'Unknown action' };

  try {
    if (action === 'getPipeline') {
      res = getPipelineLeadsCore();
    } else if (action === 'runGate1') {
      const query = params.query || '';
      if (!query) throw new Error('Search query is required for Gate 1 (e.g. "Concrete contractor, Appleton, WI")');
      res = scrapeAndAuditLeadsCore(query);
    } else if (action === 'runGate2') {
      res = enrichApprovedLeadsCore();
    } else if (action === 'runGate4') {
      res = createDraftsCore();
    } else if (action === 'updateLead') {
      const rowNum = Number(params.rowNumber);
      if (!rowNum || rowNum < 2) throw new Error('Valid rowNumber is required');
      res = updateLeadStatusCore(rowNum, params);
    } else if (action === 'initialize') {
      initializeProspectPipelineSheet();
      res = { success: true, message: 'Prospect Pipeline sheet initialized successfully' };
    } else if (action === 'researchSocials') {
      const bizName = params.bizName || '';
      const city = params.city || '';
      const domain = params.domain || '';
      const phone = params.phone || '';
      res = researchBusinessSocialsAndWeb_(bizName, city, domain, phone);
    } else if (action === 'researchCustomProspect') {
      res = researchCustomProspectCore(params);
    } else if (action === 'refreshContacts') {
      res = refreshLeadContactsCore(params);
    } else if (action === 'searchStockImages') {
      res = searchStockImagesCore_(params);
    } else if (action === 'purgeUsableWebsites') {
      res = purgeUsableWebsitesCore();
    } else if (action === 'saveKeys') {
      const props = PropertiesService.getScriptProperties();
      if (params.serperKey) props.setProperty('SERPER_API_KEY', params.serperKey.trim());
      if (params.geminiKey) props.setProperty('GEMINI_API_KEY', params.geminiKey.trim());
      if (params.serpapiKey) props.setProperty('SERPAPI_API_KEY', params.serpapiKey.trim());
      res = {
        success: true,
        hasSerpApiKey: Boolean(props.getProperty('SERPAPI_API_KEY')),
        message: 'API keys saved successfully'
      };
    } else if (action === 'ping') {
      res = { success: true, status: 'online', timestamp: new Date().toISOString() };
    }
  } catch (err) {
    res = { success: false, error: err.message || String(err) };
  }

  return ContentService.createTextOutput(JSON.stringify(res))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Reads all rows from the "Prospect Pipeline" sheet and returns clean JSON.
 */
function getPipelineLeadsCore() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) {
    sheet = initializeProspectPipelineSheet();
  }

  const lastRow = sheet.getLastRow();
  const props = PropertiesService.getScriptProperties();
  const configInfo = {
    hasSerperKey: Boolean(props.getProperty('SERPER_API_KEY') || props.getProperty('OUTSCRAPER_API_KEY')),
    hasGeminiKey: Boolean(props.getProperty('GEMINI_API_KEY')),
    hasSerpApiKey: Boolean(props.getProperty('SERPAPI_API_KEY')),
    sheetName: CONFIG.SHEET_NAME,
    spreadsheetUrl: ss.getUrl()
  };

  if (lastRow < 2) {
    return {
      success: true,
      spreadsheetUrl: ss.getUrl(),
      sheetName: CONFIG.SHEET_NAME,
      leads: [],
      stats: { total: 0, scraped: 0, approveResearch: 0, promptReady: 0, readyToEmail: 0, draftCreated: 0, dismissed: 0, skipped: 0 },
      config: configInfo
    };
  }

  // Clear Q2:Q so ARRAYFORMULA in Q1 expands cleanly
  sheet.getRange(2, COL.AI_PROMPT, lastRow - 1, 1).clearContent();
  SpreadsheetApp.flush();

  const values = sheet.getRange(2, 1, lastRow - 1, TOTAL_COLS).getValues();
  const leads = [];
  const stats = { total: 0, scraped: 0, approveResearch: 0, promptReady: 0, readyToEmail: 0, draftCreated: 0, dismissed: 0, skipped: 0 };

  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const bizName = String(row[COL.BUSINESS_NAME - 1] || '').trim();
    if (!bizName) continue;

    const rowNum = i + 2;
    const status = String(row[COL.LEAD_STATUS - 1] || STATUS.SCRAPED).trim();
    const siteIssues = String(row[COL.SITE_ISSUES - 1] || '').trim();

    let badnessScore = 50;
    const scoreMatch = siteIssues.match(/(\d+)\/100/);
    if (scoreMatch) {
      badnessScore = parseInt(scoreMatch[1], 10);
    }

    stats.total++;
    if (status === STATUS.SCRAPED) stats.scraped++;
    else if (status === STATUS.APPROVE_RESEARCH) stats.approveResearch++;
    else if (status === STATUS.PROMPT_READY) stats.promptReady++;
    else if (status === STATUS.READY_TO_EMAIL) stats.readyToEmail++;
    else if (status === STATUS.DRAFT_CREATED) stats.draftCreated++;
    else if (status === STATUS.DISMISSED || status.includes('Skip') || status.includes('Disqualif')) {
      stats.dismissed++;
      stats.skipped++;
    } else stats.skipped++;

    leads.push({
      rowNumber: rowNum,
      timestamp: row[COL.TIMESTAMP - 1] ? String(row[COL.TIMESTAMP - 1]) : '',
      businessName: bizName,
      serviceArea: String(row[COL.SERVICE_AREA - 1] || ''),
      phone: String(row[COL.PHONE - 1] || ''),
      vibe: String(row[COL.VIBE - 1] || ''),
      services: [
        { name: String(row[COL.SERVICE_1_NAME - 1] || ''), desc: String(row[COL.SERVICE_1_DESC - 1] || '') },
        { name: String(row[COL.SERVICE_2_NAME - 1] || ''), desc: String(row[COL.SERVICE_2_DESC - 1] || '') },
        { name: String(row[COL.SERVICE_3_NAME - 1] || ''), desc: String(row[COL.SERVICE_3_DESC - 1] || '') }
      ],
      logoUrl: String(row[COL.LOGO_URL - 1] || ''),
      domainStatus: String(row[COL.DOMAIN_STATUS - 1] || ''),
      email: String(row[COL.EMAIL - 1] || ''),
      hours: String(row[COL.HOURS - 1] || ''),
      trustFactor: String(row[COL.TRUST_FACTOR - 1] || ''),
      aiPrompt: String(row[COL.AI_PROMPT - 1] || ''),
      leadStatus: status,
      ratingReviews: String(row[COL.RATING_REVIEWS - 1] || ''),
      previewUrl: String(row[COL.PREVIEW_URL - 1] || ''),
      notes: String(row[COL.NOTES - 1] || ''),
      siteIssues: siteIssues,
      badnessScore: badnessScore
    });
  }

  return {
    success: true,
    spreadsheetUrl: ss.getUrl(),
    sheetName: CONFIG.SHEET_NAME,
    leads: leads,
    stats: stats,
    config: configInfo
  };
}

/**
 * Updates status, previewUrl, email, or notes for a specific row in "Prospect Pipeline".
 */
function updateLeadStatusCore(rowNumber, updates) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) throw new Error('Sheet not found');

  const statusVal = updates.status || updates.leadStatus;
  if (statusVal) {
    sheet.getRange(rowNumber, COL.LEAD_STATUS).setValue(statusVal);
  }
  if (updates.previewUrl !== undefined && updates.previewUrl !== null) {
    sheet.getRange(rowNumber, COL.PREVIEW_URL).setValue(updates.previewUrl);
  }
  if (updates.email !== undefined && updates.email !== null) {
    sheet.getRange(rowNumber, COL.EMAIL).setValue(updates.email);
  }
  if (updates.domainStatus !== undefined && updates.domainStatus !== null) {
    sheet.getRange(rowNumber, COL.DOMAIN_STATUS).setValue(updates.domainStatus);
  }
  if (updates.businessName !== undefined && updates.businessName !== null) {
    sheet.getRange(rowNumber, COL.BUSINESS_NAME).setValue(updates.businessName);
  }
  if (updates.notes !== undefined && updates.notes !== null) {
    sheet.getRange(rowNumber, COL.NOTES).setValue(updates.notes);
  }

  SpreadsheetApp.flush();
  return { success: true, rowNumber: rowNumber };
}

/* ============================================================================
 * GOOGLE SHEETS UI MENU INITIALIZATION
 * ============================================================================ */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('\uD83D\uDE80 624 Lead Engine')
    .addItem('1. Gate 1: Scrape & Audit Local Leads (Ranked Worst First)', 'promptAndScrapeLeads')
    .addItem('2. Gate 2: Enrich Approved Leads (Gemini AI)', 'enrichApprovedLeadsWithAI')
    .addItem('4. Gate 4: Create Gmail Drafts for Previews', 'createDraftsForApprovedBuilds')
    .addSeparator()
    .addItem('Initialize / Repair "Prospect Pipeline" Tab', 'initializeProspectPipelineSheet')
    .addItem('Configure API Keys (Serper & Gemini)', 'configureApiKeysPrompt')
    .addToUi();
}

function configureApiKeysPrompt() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();

  const serperResp = ui.prompt(
    'Step 1 of 2: Serper.dev API Key (FREE - No Credit Card)',
    'Sign up at https://serper.dev for 2,500 free Google Maps searches.\nPaste your Serper API Key here (leave blank to keep existing):',
    ui.ButtonSet.OK_CANCEL
  );
  if (serperResp.getSelectedButton() === ui.Button.OK && serperResp.getResponseText().trim()) {
    props.setProperty('SERPER_API_KEY', serperResp.getResponseText().trim());
    props.deleteProperty('OUTSCRAPER_API_KEY');
  }

  const geminiResp = ui.prompt(
    'Step 2 of 2: Google Gemini API Key (FREE at aistudio.google.com)',
    'Enter your Google Gemini API Key (leave blank to keep existing):',
    ui.ButtonSet.OK_CANCEL
  );
  if (geminiResp.getSelectedButton() === ui.Button.OK && geminiResp.getResponseText().trim()) {
    props.setProperty('GEMINI_API_KEY', geminiResp.getResponseText().trim());
  }

  ui.alert('API Keys saved! You can now run Gate 1.');
}

/**
 * Ensures the "Prospect Pipeline" sheet exists with headers A-V, status dropdowns,
 * and the Column Q ARRAYFORMULA.
 */
function initializeProspectPipelineSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CONFIG.SHEET_NAME);
  }
  sheet.activate();

  const headers = [
    'Timestamp',                                  // A (1)
    'Business Name',                              // B (2)
    'Target Service Area (Cities/Counties)',      // C (3)
    'Primary Phone Number',                       // D (4)
    'Brand Colors & Desired "Vibe"',              // E (5)
    'Service 1 Name',                             // F (6)
    'Service 1 Description',                      // G (7)
    'Service 2 Name',                             // H (8)
    'Service 2 Description',                      // I (9)
    'Service 3 Name',                             // J (10)
    'Service 3 Description',                      // K (11)
    'Logo & Brand Images',                        // L (12)
    'Domain Status',                              // M (13)
    'Business Email Address',                     // N (14)
    'Operating Hours',                            // O (15)
    'Primary Trust Factor',                       // P (16)
    'Generated AI Prompt',                        // Q (17)
    'Lead Status',                                // R (18)
    'Google Rating & Reviews',                    // S (19)
    'Spec Preview URL',                           // T (20)
    'Email Sent / Notes',                         // U (21)
    'Website & SEO Issues (Why They Need You)'    // V (22)
  ];

  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.getRange(1, 1, 1, headers.length)
    .setFontWeight('bold')
    .setBackground('#0f172a')
    .setFontColor('#ffffff');
  sheet.setFrozenRows(1);
  sheet.setColumnWidth(COL.SITE_ISSUES, 420);

  // Set Column Q Header ArrayFormula so rows 2+ automatically generate the Antigravity prompt immediately
  const promptArrayFormula =
    '=ARRAYFORMULA(IF(ROW(A:A)=1, "Generated AI Prompt", IF(B:B="", "", ' +
    '"Build a high-converting, blazing-fast 4-page static Tailwind CSS website (index.html, services.html, about.html, contact.html) plus llms.txt, sitemap.xml, and robots.txt for " & B:B & ". " & CHAR(10) & CHAR(10) & ' +
    '"BUSINESS PROFILE:" & CHAR(10) & ' +
    '"- Business Name: " & B:B & CHAR(10) & ' +
    '"- Target Service Area: " & C:C & CHAR(10) & ' +
    '"- Phone Number: " & D:D & CHAR(10) & ' +
    '"- Email Address: " & IF(N:N="", "info@" & LOWER(REGEXREPLACE(B:B, "[^a-zA-Z0-9]", "")) & ".com", N:N) & CHAR(10) & ' +
    '"- Operating Hours: " & O:O & CHAR(10) & ' +
    '"- Existing Domain / Reference: " & M:M & CHAR(10) & ' +
    '"- Current Web/SEO Weaknesses to Fix: " & V:V & CHAR(10) & ' +
    '"- Logo URL: " & L:L & CHAR(10) & ' +
    '"- Brand Colors & Vibe: " & IF(E:E="", "Auto-select a bold, trustworthy contractor color palette and modern industrial vibe tailored to their trade", E:E) & CHAR(10) & ' +
    '"- Primary Trust Badge / Subheadline: " & IF(P:P="", S:S & " - Trusted Local Fox Valley Contractor", P:P & " (" & S:S & ")") & CHAR(10) & CHAR(10) & ' +
    '"CORE SERVICES TO FEATURE:" & CHAR(10) & ' +
    'IF(F:F="", "Auto-generate their top 3 highest-margin core services based on their trade (" & S:S & ") with persuasive Fox Valley / Appleton local SEO copy.", ' +
    '"1. " & F:F & ": " & G:G & CHAR(10) & "2. " & H:H & ": " & I:I & CHAR(10) & "3. " & J:J & ": " & K:K) & CHAR(10) & CHAR(10) & ' +
    '"MANDATORY TECHNICAL, SEO, ACCESSIBILITY & AI/VOICE SEARCH REQUIREMENTS:" & CHAR(10) & ' +
    '"1. Mobile-First Conversion Design & Form Routing: Pure static HTML5 + Tailwind CSS via CDN, sticky header with click-to-call phone button (" & D:D & "), and accessible lead-capture forms. Copy functions/api/contact.js from F:\\\\624 SITEWORKS\\\\My Sites\\\\624siteworks.com\\\\functions\\\\api\\\\contact.js into the project\'s functions/api/contact.js folder and wire all forms to POST JSON via fetch(\'/api/contact\') so submissions deliver via Zoho Mail API to \'hello@624siteworks.com\' during the spec preview phase (with a comment to swap DEFAULT_RECIPIENT to \'" & IF(N:N="", "info@" & LOWER(REGEXREPLACE(B:B, "[^a-zA-Z0-9]", "")) & ".com", N:N) & "\' when the client claims the site)." & CHAR(10) & ' +
    '"2. Full Technical & Local SEO: Unique keyword-rich <title> and <meta name=""description""> on all 4 pages, canonical tags, Open Graph (og:*), Twitter Cards, local geo meta tags (geo.region=""US-WI"", geo.placename), sitemap.xml, robots.txt, and rich JSON-LD @graph (LocalBusiness/HomeAndConstructionBusiness, OfferCatalog/Service, BreadcrumbList)." & CHAR(10) & ' +
    '"3. WCAG 2.1 AA Accessibility Compliance: Include a Skip-to-Main-Content link, semantic HTML5 landmarks (<header>, <nav>, <main>, <footer>), explicit <label for> and aria-required on all form fields, aria-expanded/aria-controls on mobile menu buttons, visible keyboard focus rings, descriptive image alt text, and >= 4.5:1 color contrast ratios." & CHAR(10) & ' +
    '"4. AI Search (GEO/AEO) & Voice Search Optimization: Include a direct-answer summary paragraph (#ai-summary), a natural-language conversational FAQ section (#voice-faq) with matching FAQPage and SpeakableSpecification JSON-LD schema, and generate an llms.txt structured Markdown fact sheet in the root directory for AI search engines (ChatGPT, Perplexity, Google AI Overviews, Siri/Alexa)." & CHAR(10) & ' +
    '"5. 624 Siteworks Preview Banner: Copy preview-banner.js into assets/preview-banner.js and include right before </body> on every page: <script src=""assets/preview-banner.js"" data-business=""" & B:B & """ defer></script>")))';

  if (sheet.getMaxRows() >= 2) {
    sheet.getRange(2, COL.AI_PROMPT, sheet.getMaxRows() - 1, 1).clearContent();
  }
  sheet.getRange('Q1').setFormula(promptArrayFormula);

  return sheet;
}

/* ============================================================================
 * GATE 1: SCRAPE, AUDIT & RANK LOCAL LEADS BY WORST WEB / SEO PRESENCE
 * ============================================================================ */

function promptAndScrapeLeads() {
  const ui = SpreadsheetApp.getUi();
  const props = PropertiesService.getScriptProperties();
  const serperKey = props.getProperty('SERPER_API_KEY');
  const outscraperKey = props.getProperty('OUTSCRAPER_API_KEY');

  if (!serperKey && !outscraperKey) {
    ui.alert(
      'Missing Scraper API Key',
      'Please run "624 Lead Engine -> Configure API Keys" first.\n\nTip: Get a free API key with 2,500 searches (no credit card required) at https://serper.dev',
      ui.ButtonSet.OK
    );
    return;
  }

  const providerLabel = serperKey ? 'Serper.dev (Free Tier)' : 'Outscraper';
  const promptResp = ui.prompt(
    'Gate 1: Scrape & Audit Local Leads via ' + providerLabel,
    'Enter Google Maps search query (e.g., "Concrete contractor, Appleton, WI"):',
    ui.ButtonSet.OK_CANCEL
  );
  if (promptResp.getSelectedButton() !== ui.Button.OK) return;

  const query = promptResp.getResponseText().trim();
  if (!query) {
    ui.alert('Please provide a non-empty search query.');
    return;
  }

  try {
    const res = scrapeAndAuditLeadsCore(query);
    ui.alert(
      'Gate 1 Complete (' + res.provider + ')',
      'Added & audited ' + res.insertedCount + ' leads in "' + CONFIG.SHEET_NAME + '".\n' +
      'Ranked from WORST web/SEO presence (#1 at top) to best!\n' +
      'Check Column V ("Website & SEO Issues") to see exactly what is wrong with each site.\n' +
      'Website crawler also extracted ' + res.crawledEmailCount + ' email(s).',
      ui.ButtonSet.OK
    );
  } catch (err) {
    ui.alert('Scraper Error:\n' + err.message);
  }
}

/**
 * Core Gate 1 implementation: Callable both from spreadsheet UI and from Web App API.
 */
function scrapeAndAuditLeadsCore(query) {
  const props = PropertiesService.getScriptProperties();
  let serperKey = props.getProperty('SERPER_API_KEY');
  const outscraperKey = props.getProperty('OUTSCRAPER_API_KEY');

  if (!serperKey && outscraperKey && /^[a-f0-9]{32,64}$/i.test(outscraperKey.trim())) {
    serperKey = outscraperKey.trim();
    props.setProperty('SERPER_API_KEY', serperKey);
    props.deleteProperty('OUTSCRAPER_API_KEY');
  }

  if (!serperKey && !outscraperKey) {
    throw new Error('Missing Scraper API Key. Configure SERPER_API_KEY in ScriptProperties.');
  }

  const providerLabel = serperKey ? 'Serper.dev (Free Tier)' : 'Outscraper';
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEET_NAME) || initializeProspectPipelineSheet();

  if (String(sheet.getRange(1, COL.SITE_ISSUES).getValue()).trim() === '') {
    initializeProspectPipelineSheet();
  }

  const colBValues = sheet.getRange(1, COL.BUSINESS_NAME, Math.max(sheet.getLastRow(), 1), 1).getValues();
  const existingNames = new Set();
  let lastPopulatedRow = 1;
  for (let r = 1; r < colBValues.length; r++) {
    const cellVal = String(colBValues[r][0] || '').trim();
    if (cellVal) {
      existingNames.add(cellVal.toLowerCase());
      lastPopulatedRow = r + 1;
    }
  }

  let normalizedPlaces = [];
  if (serperKey) {
    normalizedPlaces = fetchLeadsFromSerper_(serperKey, query);
  } else {
    normalizedPlaces = fetchLeadsFromOutscraper_(outscraperKey, query);
  }

  if (!normalizedPlaces.length) {
    return { success: true, insertedCount: 0, crawledEmailCount: 0, leads: [], message: 'No businesses returned for query.' };
  }

  const scoredCandidates = [];
  let crawledEmailCount = 0;
  let skippedUsableCount = 0;

  // Prioritize auditing businesses with no site, Facebook/social URLs, plain HTTP, or free subdomains first
  normalizedPlaces.sort((a, b) => {
    const scorePriority = (item) => {
      const s = (item.site || '').toLowerCase();
      if (!s) return 100;
      if (/(facebook\.com|fb\.com|instagram\.com|yelp\.com|nextdoor\.com|angi\.com|homeadvisor\.com|bbb\.org|linktr\.ee|business\.site)/i.test(s)) return 95;
      if (/(wixsite\.com|godaddysites\.com|weebly\.com|wordpress\.com|blogspot\.com|angelfire\.com|tripod\.com)/i.test(s)) return 85;
      if (s.startsWith('http://')) return 75;
      return 10;
    };
    return scorePriority(b) - scorePriority(a);
  });

  const startTimeMs = new Date().getTime();

  for (let i = 0; i < normalizedPlaces.length; i++) {
    // Guard against Google Apps Script 6-minute execution limit (stop auditing after 240s)
    if (new Date().getTime() - startTimeMs > 240000) break;

    const item = normalizedPlaces[i];
    const bizName = (item.name || '').trim();
    const reviewsCount = Number(item.reviews || 0);

    if (!bizName) continue;
    // Skip national franchises, chains, banks, schools, government offices, and non-target listings
    if (isChainOrNonTargetBusiness_(bizName, item.type || '', item.site || '')) {
      skippedUsableCount++;
      continue;
    }
    if (!item.phone && !item.site && !item.facebook) continue;
    if (existingNames.has(bizName.toLowerCase())) continue;

    existingNames.add(bizName.toLowerCase());

    const siteUrl = (item.site || '').trim();
    let fbUrl = normalizeFacebookUrl_(item.facebook || '') || '';
    const itemCity = item.full_address ? extractCityFromAddress_(item.full_address, '') : '';
    const targetLocation = itemCity || query.split(',').slice(1).join(',').trim() || CONFIG.DEFAULT_SERVICE_AREA;
    let email = isValidBusinessEmail_(item.email || '') ? String(item.email).trim().toLowerCase() : '';
    const logoUrl = (item.logo || '').trim();

    const audit = auditWebsiteAndSeoPresence_({
      bizName: bizName,
      siteUrl: siteUrl,
      fbUrl: fbUrl,
      location: targetLocation,
      reviewsCount: reviewsCount,
      rating: item.rating,
      workingHours: item.working_hours,
      query: query
    });

    // STRICT FILTER: Only insert prospects that are Facebook-only, No Website, Broken/Parked, or Really Bad (score >= 70)
    if (!audit.isQualifiedProspect || audit.badnessScore < (CONFIG.MIN_QUALIFYING_SCORE || 70)) {
      skippedUsableCount++;
      continue;
    }

    if (!email && audit.email && isValidBusinessEmail_(audit.email)) {
      email = audit.email;
      crawledEmailCount++;
    }
    if (!fbUrl && audit.facebook) {
      fbUrl = audit.facebook;
    }

    // Search fallback for qualifying leads missing email or state-verified Facebook (No Website / Facebook-Only / JS sites)
    if (serperKey && (!email || !fbUrl)) {
      try {
        const searchEnrich = discoverContactAndSocials_(bizName, targetLocation, siteUrl || fbUrl, {
          serperKey: serperKey,
          serpApiKey: '', // Save AI Overview quota for Gate 2 / Custom Research / Builder unless needed
          phone: item.phone || '',
          existingEmail: email,
          existingFacebook: fbUrl,
          allowSerpApiAiOverview: false
        });
        if (!email && searchEnrich.discoveredEmail) {
          email = searchEnrich.discoveredEmail;
          crawledEmailCount++;
        }
        if (!fbUrl && searchEnrich.socials && searchEnrich.socials.facebook) {
          fbUrl = searchEnrich.socials.facebook;
        }
      } catch (enrErr) {}
    }

    const domainStatus = audit.verifiedUrl || siteUrl || fbUrl || 'No Website Listed';
    const hoursStr = formatWorkingHours_(item.working_hours);
    const ratingVal = item.rating ? Number(item.rating).toFixed(1) : '5.0';
    const rawQueryPrefix = query.split(',')[0].trim();
    const isBroadSweepQuery = /\b(local\s+business|small\s+business|service\s+business|home\s+services?|local\s+contractors?|repair\s+services?|independent\s+trades?)\b/i.test(rawQueryPrefix);
    const tradeType = (item.type && String(item.type).trim()) || (isBroadSweepQuery ? 'Local Service Business' : rawQueryPrefix);
    const ratingBadge = ratingVal + ' \u2605 (' + reviewsCount + ' reviews) - ' + tradeType;

    const row = new Array(TOTAL_COLS).fill('');
    row[COL.TIMESTAMP - 1] = new Date();
    row[COL.BUSINESS_NAME - 1] = bizName;
    row[COL.SERVICE_AREA - 1] = itemCity || CONFIG.DEFAULT_SERVICE_AREA;
    row[COL.PHONE - 1] = item.phone || '';
    row[COL.LOGO_URL - 1] = logoUrl;
    row[COL.DOMAIN_STATUS - 1] = domainStatus;
    row[COL.EMAIL - 1] = email || 'No email found';
    row[COL.HOURS - 1] = hoursStr;
    row[COL.LEAD_STATUS - 1] = STATUS.SCRAPED;
    row[COL.RATING_REVIEWS - 1] = ratingBadge;
    row[COL.SITE_ISSUES - 1] = audit.reportText;

    scoredCandidates.push({
      badnessScore: audit.badnessScore,
      row: row
    });
  }

  if (!scoredCandidates.length) {
    return {
      success: true,
      insertedCount: 0,
      skippedUsableCount: skippedUsableCount,
      crawledEmailCount: 0,
      leads: [],
      message: 'Audited ' + normalizedPlaces.length + ' businesses (' + skippedUsableCount + ' skipped because they already have usable websites).'
    };
  }

  scoredCandidates.sort((a, b) => b.badnessScore - a.badnessScore);
  const rowsToInsert = scoredCandidates.map(c => c.row);

  const startRow = lastPopulatedRow + 1;
  const leftCols = rowsToInsert.map(r => r.slice(0, 16));    // Cols A-P (1..16)
  const rightCols = rowsToInsert.map(r => r.slice(17, 22));  // Cols R-V (18..22)

  sheet.getRange(startRow, 1, rowsToInsert.length, 16).setValues(leftCols);
  sheet.getRange(startRow, 18, rowsToInsert.length, 5).setValues(rightCols);

  if (sheet.getMaxRows() >= 2) {
    sheet.getRange(2, COL.AI_PROMPT, sheet.getMaxRows() - 1, 1).clearContent();
  }

  const statusRule = SpreadsheetApp.newDataValidation()
    .requireValueInList([
      STATUS.SCRAPED,
      STATUS.APPROVE_RESEARCH,
      STATUS.PROMPT_READY,
      STATUS.READY_TO_EMAIL,
      STATUS.DRAFT_CREATED,
      'Skip / Disqualified'
    ], true)
    .setAllowInvalid(true)
    .build();
  sheet.getRange(startRow, COL.LEAD_STATUS, rowsToInsert.length, 1).setDataValidation(statusRule);

  const issueColors = scoredCandidates.map(c => {
    if (c.badnessScore >= 75) return ['#fee2e2'];
    if (c.badnessScore >= 45) return ['#fef3c7'];
    return ['#f1f5f9'];
  });
  sheet.getRange(startRow, COL.SITE_ISSUES, rowsToInsert.length, 1).setBackgrounds(issueColors);
  SpreadsheetApp.flush();

  return {
    success: true,
    provider: providerLabel,
    insertedCount: rowsToInsert.length,
    skippedUsableCount: skippedUsableCount,
    crawledEmailCount: crawledEmailCount,
    leads: scoredCandidates.map((c, idx) => ({
      rowNumber: startRow + idx,
      businessName: c.row[COL.BUSINESS_NAME - 1],
      phone: c.row[COL.PHONE - 1],
      email: c.row[COL.EMAIL - 1],
      domainStatus: c.row[COL.DOMAIN_STATUS - 1],
      ratingReviews: c.row[COL.RATING_REVIEWS - 1],
      siteIssues: c.row[COL.SITE_ISSUES - 1],
      badnessScore: c.badnessScore,
      leadStatus: c.row[COL.LEAD_STATUS - 1]
    }))
  };
}

/**
 * Audits a business's website and search engine presence.
 * STRICT QUALIFICATION GATE:
 * Only qualifies businesses that:
 *   1. Have NO website listed on Google Maps
 *   2. Are Facebook-only / Social-only / Directory-only
 *   3. Have a BROKEN, DEAD, PARKED, EXPIRED, or UNDER-CONSTRUCTION website
 *   4. Have a REALLY BAD website (HTTP-only with broken SSL, amateur free subdomain,
 *      not mobile-friendly / missing viewport, or severely outdated / empty skeleton page)
 * Businesses with working, mobile-friendly HTTPS websites are marked isQualifiedProspect: false and skipped.
 */
function auditWebsiteAndSeoPresence_(info) {
  let score = 0;
  const issues = [];
  let foundEmail = '';
  let foundFacebook = '';
  const includeFullBreakdown = Boolean(info.includeFullBreakdown);

  const rawSite = (info.siteUrl || '').trim();
  const isSocialOrDirectoryOnly = /(facebook\.com|fb\.com|instagram\.com|yelp\.com|nextdoor\.com|angi\.com|homeadvisor\.com|bbb\.org|linktr\.ee|business\.site|yellowpages\.com|manta\.com|thumbtack\.com)/i.test(rawSite)
    || isDirectoryDomain_(rawSite)
    || (!rawSite && info.fbUrl);

  const defaultMetrics = {
    responseMs: null,
    httpStatus: 0,
    httpsOk: false,
    mobileOk: false,
    clickToCall: false,
    hasH1: false,
    hasMetaDesc: false,
    hasSchema: false,
    textLength: 0,
    builderType: 'None',
    titleText: '',
    metaDescText: '',
    extractedBizName: '',
    extractedLocation: '',
    extractedPhone: ''
  };

  // 1. NO WEBSITE AT ALL
  if (!rawSite && !info.fbUrl) {
    score = 96;
    issues.push('NO WEBSITE: Zero website listed on Google Maps (relying only on word-of-mouth)');
    return finalizeAuditReport_(score, issues, foundEmail, foundFacebook, 'No Website Listed', true, defaultMetrics, includeFullBreakdown);
  }

  // 2. FACEBOOK-ONLY OR SOCIAL/DIRECTORY LINK AS WEBSITE
  if (isSocialOrDirectoryOnly) {
    score = 92;
    const socialUrl = rawSite || info.fbUrl;
    if (/facebook\.com|fb\.com/i.test(socialUrl)) {
      issues.push('FACEBOOK-ONLY: Using a Facebook page instead of a real website');
    } else if (/business\.site/i.test(socialUrl)) {
      issues.push('DEAD GOOGLE BUSINESS SITE: Using shut-down Google .business.site link');
    } else {
      issues.push('NO REAL WEBSITE: Linking to a directory/social profile (' + socialUrl.slice(0, 45) + ') instead of a website');
    }
    return finalizeAuditReport_(score, issues, foundEmail, socialUrl, socialUrl, true, Object.assign({}, defaultMetrics, { builderType: 'Social / Directory' }), includeFullBreakdown);
  }

  // Check if URL is an amateur free builder subdomain
  const isFreeSubdomain = /(wixsite\.com|godaddysites\.com|weebly\.com|wordpress\.com|blogspot\.com|mysite\.com|angelfire\.com|tripod\.com|squarespace\.com|webnode\.com|jimdofree\.com|yolasite\.com|bravesites\.com)/i.test(rawSite);

  let cleanDomain = rawSite.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const fetchHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
  };

  let baseUrl = 'https://' + cleanDomain;
  let hasWorkingHttps = false;
  let homeHtml = '';
  let homeStatus = 0;
  let isStrictHttpOnly = false;
  let responseMs = null;

  // Helper to test HTTPS on given host path
  const tryFetchUrl = (urlToTry, validateCert) => {
    return UrlFetchApp.fetch(urlToTry, {
      method: 'get',
      headers: fetchHeaders,
      muteHttpExceptions: true,
      followRedirects: true,
      validateHttpsCertificates: validateCert
    });
  };

  // 3A. Test HTTPS (try exact domain first, then www. if bare domain fails SSL)
  try {
    const t0 = new Date().getTime();
    const httpsResp = tryFetchUrl('https://' + cleanDomain, true);
    responseMs = new Date().getTime() - t0;
    const status = httpsResp.getResponseCode();
    const content = httpsResp.getContentText() || '';
    if (status >= 200 && status < 400 && content.length > 200) {
      hasWorkingHttps = true;
      homeStatus = status;
      homeHtml = content;
      baseUrl = 'https://' + cleanDomain;
    } else {
      homeStatus = status;
      homeHtml = content;
    }
  } catch (sslErr1) {
    // If bare domain failed SSL handshake, try www. prefix over HTTPS before declaring SSL broken
    if (!cleanDomain.toLowerCase().startsWith('www.')) {
      try {
        const t1 = new Date().getTime();
        const wwwResp = tryFetchUrl('https://www.' + cleanDomain, true);
        responseMs = new Date().getTime() - t1;
        const status2 = wwwResp.getResponseCode();
        const content2 = wwwResp.getContentText() || '';
        if (status2 >= 200 && status2 < 400 && content2.length > 200) {
          hasWorkingHttps = true;
          homeStatus = status2;
          homeHtml = content2;
          baseUrl = 'https://www.' + cleanDomain;
        }
      } catch (sslErr2) {
        hasWorkingHttps = false;
      }
    }
  }

  // 3B. If HTTPS failed completely, fallback to HTTP
  if (!hasWorkingHttps && homeStatus === 0) {
    try {
      const t2 = new Date().getTime();
      const httpResp = tryFetchUrl('http://' + cleanDomain, false);
      responseMs = new Date().getTime() - t2;
      homeStatus = httpResp.getResponseCode();
      homeHtml = httpResp.getContentText() || '';
      baseUrl = 'http://' + cleanDomain;
      isStrictHttpOnly = true;
    } catch (httpErr) {
      score = 94;
      issues.push('BROKEN WEBSITE: Website link on Google Maps is dead, expired, or unreachable');
      return finalizeAuditReport_(score, issues, foundEmail, foundFacebook, rawSite, true, defaultMetrics, includeFullBreakdown);
    }
  }

  // Extract contact email / Facebook from HTML if any HTML was returned
  const ignoredExtensions = /\.(png|jpe?g|gif|webp|svg|ico|css|js|woff2?|ttf|eot|mp4|pdf)$/i;
  const ignoredDomains = /(sentry\.io|wixpress\.com|example\.com|domain\.com|email\.com|yoursite\.com|wordpress\.org|w3\.org|schema\.org|googleapis\.com)/i;
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12}/g;
  const mailtoRegex = /mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12})/gi;
  const fbRegex = /https?:\/\/(?:[a-z]+\.)?facebook\.com\/[^\s"'<>()]+/gi;
  const contactExtractCtx = {
    bizName: info.bizName || '',
    websiteHost: cleanDomain.replace(/^www\./i, '').split('/')[0],
    location: info.location || info.query || CONFIG.DEFAULT_SERVICE_AREA
  };

  if (homeHtml) {
    const extractedHome = extractContactFromHtml_(homeHtml, ignoredExtensions, ignoredDomains, emailRegex, mailtoRegex, fbRegex, contactExtractCtx);
    foundEmail = extractedHome.email;
    foundFacebook = extractedHome.facebook;
  }

  // Extract HTML metadata & builder signals
  const rawTitleTag = ((homeHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const ogSiteName = ((homeHtml.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i) || [])[1] || '').trim();
  const metaDescMatch = homeHtml.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) || homeHtml.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i);
  const metaDescText = metaDescMatch && metaDescMatch[1] ? metaDescMatch[1].replace(/\s+/g, ' ').trim() : '';
  const visibleTextPre = homeHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let builderType = 'Custom / Standard';
  if (/wixsite\.com|wixstatic\.com|wix-warmup-data/i.test(rawSite + ' ' + homeHtml)) builderType = 'Wix';
  else if (/squarespace\.com|sqspcdn\.com/i.test(rawSite + ' ' + homeHtml)) builderType = 'Squarespace';
  else if (/godaddysites\.com|wsimg\.com|godaddy/i.test(rawSite + ' ' + homeHtml)) builderType = 'GoDaddy Builder';
  else if (/weebly\.com|editmysite\.com/i.test(rawSite + ' ' + homeHtml)) builderType = 'Weebly';
  else if (/wp-content|wp-includes|wordpress\.com/i.test(rawSite + ' ' + homeHtml)) builderType = 'WordPress';

  let extractedBizName = ogSiteName || '';
  if (!extractedBizName && rawTitleTag) {
    extractedBizName = rawTitleTag.split(/\s+(?:\||\u2014|\u2013|-)\s+/)[0].trim();
  }
  // Guard against bare state/region names being extracted as a business name
  if (extractedBizName && /^(?:wisconsin|wi|fox valley|northeast wisconsin|home|welcome|untitled)$/i.test(extractedBizName.trim())) {
    extractedBizName = '';
  }
  const phoneMatchHtml = homeHtml.match(/(?:href=["']tel:([^"']+)["'])|(?:\(?([2-9]\d{2})\)?[-.\s]?(\d{3})[-.\s]?(\d{4}))/i);
  let extractedPhone = '';
  if (phoneMatchHtml) {
    if (phoneMatchHtml[1]) extractedPhone = phoneMatchHtml[1].replace(/^tel:/i, '').trim();
    else if (phoneMatchHtml[2]) extractedPhone = `(${phoneMatchHtml[2]}) ${phoneMatchHtml[3]}-${phoneMatchHtml[4]}`;
  }
  const wiCityMatch = visibleTextPre.match(/\b(Appleton|Neenah|Menasha|Kaukauna|Kimberly|Little Chute|Greenville|Hortonville|Oshkosh|Green Bay|De Pere|Fond du Lac|Manitowoc|Sheboygan|[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?),\s*(WI|Wisconsin)\b/);
  const extractedLocation = wiCityMatch ? `${wiCityMatch[1].trim()}, WI` : '';

  const siteMetrics = {
    responseMs: responseMs,
    httpStatus: homeStatus,
    httpsOk: Boolean(hasWorkingHttps && !isStrictHttpOnly),
    mobileOk: /<meta[^>]+name=["']?viewport["']?/i.test(homeHtml),
    clickToCall: /href=["']tel:/i.test(homeHtml),
    hasH1: /<h1[\s>]/i.test(homeHtml),
    hasMetaDesc: metaDescText.length >= 15,
    hasSchema: /application\/ld\+json/i.test(homeHtml),
    textLength: visibleTextPre.length,
    builderType: builderType,
    titleText: rawTitleTag,
    metaDescText: metaDescText,
    extractedBizName: extractedBizName,
    extractedLocation: extractedLocation,
    extractedPhone: extractedPhone
  };

  // Guard: If HTTP 403/503 is just a Cloudflare bot challenge on a live HTTPS site, treat as a working site (skip!)
  const isCloudflareChallenge = (homeStatus === 403 || homeStatus === 503) && hasWorkingHttps && /cloudflare|cf-browser-verification|Just a moment\.\.\.|Attention Required!/i.test(homeHtml);
  if (isCloudflareChallenge) {
    return finalizeAuditReport_(includeFullBreakdown ? 20 : 10, ['USABLE WEBSITE (Cloudflare Protected)' + (includeFullBreakdown ? '' : ' - Skip')], foundEmail, foundFacebook, baseUrl, false, Object.assign({}, siteMetrics, { httpsOk: true }), includeFullBreakdown);
  }

  // 4. BROKEN HTTP STATUS OR EMPTY SITE
  if (homeStatus >= 400 || !homeHtml || homeHtml.length < 300) {
    score = 90;
    issues.push('BROKEN / EMPTY WEBSITE: Website returned HTTP ' + (homeStatus || 'Error') + ' or blank page');
    return finalizeAuditReport_(score, issues, foundEmail, foundFacebook, baseUrl, true, siteMetrics, includeFullBreakdown);
  }

  // 5. PARKED / EXPIRED / UNDER CONSTRUCTION / SUSPENDED DOMAIN DETECTION
  const visibleText = visibleTextPre;

  const titleAndH1Text = ((homeHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '') + ' ' +
    ((homeHtml.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '');

  const hardParkedRegex = /(domain is parked|parked free|courtesy of godaddy|sedoparking|hugedomains|afternic|this domain may be for sale|buy this domain|website expired|this site is currently unavailable|account suspended|cgi-sys\/suspendedpage|default web site page|future home of something quite cool|deployment not found|this wix site is not yet published)/i;
  const placeholderRegex = /(website coming soon|^coming soon$|under construction|site not found)/i;
  const isParkedOrPlaceholder = hardParkedRegex.test(homeHtml) || hardParkedRegex.test(visibleText) ||
    placeholderRegex.test(titleAndH1Text) || (visibleText.length < 1500 && placeholderRegex.test(visibleText));

  if (isParkedOrPlaceholder) {
    score = 90;
    issues.push('PARKED / EXPIRED / UNDER CONSTRUCTION: Domain shows a parked, expired, or "Coming Soon" placeholder page');
    return finalizeAuditReport_(score, issues, foundEmail, foundFacebook, baseUrl, true, siteMetrics, includeFullBreakdown);
  }

  // 6. EVALUATE GENUINELY BAD / UNUSABLE WEBSITE CRITERIA
  let hasMajorDefect = false;

  // Defect A: Insecure HTTP-Only (No working SSL certificate)
  if (isStrictHttpOnly || !hasWorkingHttps) {
    score += includeFullBreakdown ? 35 : 78;
    hasMajorDefect = true;
    issues.push('NOT SECURE (HTTP-ONLY): Missing SSL certificate (browsers show "Not Secure" warning to customers)');
  }

  // Defect B: Amateur Free Subdomain (.wixsite.com, .weebly.com, .godaddysites.com, etc.)
  if (isFreeSubdomain) {
    score += includeFullBreakdown ? 30 : 78;
    hasMajorDefect = true;
    issues.push('FREE SUBDOMAIN: Using an amateur free builder subdomain (' + cleanDomain + ') instead of a custom domain');
  }

  // Defect C: Not Mobile-Friendly (Missing viewport meta tag)
  const hasViewport = siteMetrics.mobileOk;
  if (!hasViewport) {
    score += includeFullBreakdown ? 30 : 78;
    hasMajorDefect = true;
    issues.push('NOT MOBILE-FRIENDLY: Missing mobile viewport tag (renders as broken desktop layout on phones)');
  }

  // Defect D: Severely Outdated 1990s/2000s HTML or Empty Skeleton Page (< 300 chars of real text)
  const hasObsoleteMarkup = /(<frameset|<frame\s|<marquee|ShockwaveFlash|Microsoft FrontPage|Adobe GoLive|Claris Home Page)/i.test(homeHtml);
  const isSkeletonPage = visibleText.length < 300;
  const hasAncientCopyrightOnly = /(?:copyright|\u00A9|&copy;)\s*(?:199\d|200\d|201[0-7])\b/i.test(homeHtml) && !/202[0-6]/.test(homeHtml);

  if (hasObsoleteMarkup) {
    score += includeFullBreakdown ? 30 : 78;
    hasMajorDefect = true;
    issues.push('ANCIENT HTML: Built with obsolete 1990s/2000s web markup (framesets/Flash/FrontPage)');
  } else if (isSkeletonPage) {
    score += includeFullBreakdown ? 28 : 75;
    hasMajorDefect = true;
    issues.push('EMPTY / SKELETON SITE: Homepage has almost zero text content (' + visibleText.length + ' chars)');
  } else if (hasAncientCopyrightOnly && !siteMetrics.clickToCall) {
    score += includeFullBreakdown ? 22 : 75;
    hasMajorDefect = true;
    issues.push('ABANDONED / OUTDATED SITE: Outdated pre-2018 copyright & no mobile click-to-call');
  }

  // For automated Gate 1 bulk scrape, disqualify sites with NO major defect immediately
  if (!hasMajorDefect && !includeFullBreakdown) {
    return finalizeAuditReport_(15, ['USABLE WEBSITE: Has working HTTPS, custom domain, mobile viewport, and active content (Skip)'], foundEmail, foundFacebook, baseUrl, false, siteMetrics, false);
  }

  // Detailed conversion, SEO, speed & platform breakdown
  if (includeFullBreakdown) {
    if (builderType === 'Wix' || builderType === 'Squarespace' || builderType === 'GoDaddy Builder' || builderType === 'Weebly') {
      score += 14;
      issues.push('TEMPLATE BUILDER (' + builderType + '): Slower bloated scripts and weaker local SEO control');
    } else if (builderType === 'WordPress') {
      score += 8;
      issues.push('WORDPRESS SITE: Plugin overhead and heavier maintenance footprint');
    }
    if (responseMs !== null && responseMs > 2500) {
      score += 10;
      issues.push('SLOW SERVER RESPONSE: ' + responseMs + 'ms load delay');
    } else if (responseMs !== null && responseMs > 1200) {
      score += 6;
      issues.push('MODERATE SERVER RESPONSE: ' + responseMs + 'ms latency');
    }
    if (!siteMetrics.hasMetaDesc) {
      score += 7;
      issues.push('MISSING META DESCRIPTION: Reduced Google click-through snippet optimization');
    }
    if (!siteMetrics.hasSchema) {
      score += 8;
      issues.push('NO LOCAL SCHEMA: Missing LocalBusiness structured JSON-LD markup');
    }
    if (typeof info.reviewsCount === 'number' && info.reviewsCount >= 0 && info.reviewsCount < 10) {
      score += 8;
      issues.push('LOW GOOGLE REVIEWS: Only ' + info.reviewsCount + ' Google reviews');
    }
  }

  if (!siteMetrics.clickToCall) {
    score += includeFullBreakdown ? 10 : 6;
    issues.push('NO CLICK-TO-CALL: Phone number is not tappable on mobile');
  }
  if (!siteMetrics.hasH1) {
    score += includeFullBreakdown ? 8 : 5;
    issues.push('MISSING H1 HEADING: Weak search engine structure');
  }

  if (includeFullBreakdown && !hasMajorDefect && issues.length === 0) {
    issues.push('STRONG WEBSITE: Working HTTPS, custom domain, mobile viewport, schema, and tap-to-call detected');
  } else if (includeFullBreakdown && !hasMajorDefect) {
    issues.unshift('USABLE WEBSITE (HTTPS + Mobile Ready)');
  }

  // Crawl /contact or /about pages to find email/Facebook when missing
  if (!foundEmail || !foundFacebook) {
    const subpaths = ['/contact', '/contact-us', '/about', '/about-us', '/quote', '/estimate'];
    for (let i = 0; i < subpaths.length; i++) {
      try {
        const subResp = tryFetchUrl(baseUrl + subpaths[i], false);
        if (subResp.getResponseCode() >= 200 && subResp.getResponseCode() < 300) {
          const subExtracted = extractContactFromHtml_(
            subResp.getContentText() || '',
            ignoredExtensions,
            ignoredDomains,
            emailRegex,
            mailtoRegex,
            fbRegex,
            contactExtractCtx
          );
          if (!foundEmail && subExtracted.email) {
            foundEmail = subExtracted.email;
          }
          if (!foundFacebook && subExtracted.facebook) {
            foundFacebook = subExtracted.facebook;
          }
          if (foundEmail && foundFacebook) break;
        }
      } catch (e) {}
    }
  }

  return finalizeAuditReport_(score, issues, foundEmail, foundFacebook, baseUrl, hasMajorDefect, siteMetrics, includeFullBreakdown);
}

function finalizeAuditReport_(rawScore, issues, email, facebook, verifiedUrl, isQualifiedProspect, metrics, includeFullBreakdown) {
  let cappedScore;
  let tierLabel = 'USABLE SITE - SKIP';

  if (includeFullBreakdown) {
    cappedScore = Math.max(5, Math.min(100, rawScore));
    if (cappedScore >= 75) tierLabel = 'HOT PROSPECT';
    else if (cappedScore >= 45) tierLabel = 'STRONG OPPORTUNITY';
    else if (cappedScore >= 25) tierLabel = 'MODERATE OPPORTUNITY';
    else tierLabel = 'SOLID WEBSITE';
  } else {
    cappedScore = isQualifiedProspect ? Math.max(70, Math.min(100, rawScore)) : Math.min(30, rawScore);
    if (isQualifiedProspect) {
      tierLabel = cappedScore >= 85 ? 'HOT PROSPECT' : 'QUALIFIED BAD SITE';
    }
  }

  const summary = issues.length
    ? issues.join(' | ')
    : 'Usable website (Skip)';

  return {
    isQualifiedProspect: Boolean(isQualifiedProspect),
    badnessScore: cappedScore,
    tierLabel: tierLabel,
    reportText: '[' + tierLabel + ' - ' + cappedScore + '/100] ' + summary,
    email: email,
    facebook: facebook,
    verifiedUrl: verifiedUrl || '',
    metrics: metrics || null
  };
}

/**
 * Purges / deletes unbuilt rows from "Prospect Pipeline" that already have usable websites,
 * and marks any previously drafted usable-website rows as "Skip / Disqualified".
 */
function purgeUsableWebsitesCore() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) return { success: true, removedCount: 0, message: 'Sheet not found' };

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { success: true, removedCount: 0, message: 'No rows to purge' };

  const values = sheet.getRange(2, 1, lastRow - 1, TOTAL_COLS).getValues();
  const rowsToDelete = [];
  let markedSkipCount = 0;

  // Real qualifying defect keywords
  const qualifyingDefectRegex = /(NO WEBSITE|FACEBOOK-ONLY|NO REAL WEBSITE|DEAD GOOGLE BUSINESS SITE|BROKEN|EMPTY|PARKED|EXPIRED|UNDER CONSTRUCTION|NOT SECURE|HTTP-ONLY|FREE SUBDOMAIN|NOT MOBILE-FRIENDLY|ANCIENT HTML|SKELETON SITE|ABANDONED)/i;

  for (let i = values.length - 1; i >= 0; i--) {
    const rowNum = i + 2;
    const row = values[i];
    const rowNotes = String(row[COL.NOTES - 1] || '');
    if (/custom research/i.test(rowNotes)) continue;
    const bizName = String(row[COL.BUSINESS_NAME - 1] || '').trim();
    const domainStatus = String(row[COL.DOMAIN_STATUS - 1] || '').trim();
    const siteIssues = String(row[COL.SITE_ISSUES - 1] || '').trim();
    const previewUrl = String(row[COL.PREVIEW_URL - 1] || '').trim();

    const scoreMatch = siteIssues.match(/(\d+)\/100/);
    const rowScore = scoreMatch ? parseInt(scoreMatch[1], 10) : 0;

    const isNoSiteOrFb = !domainStatus || /no website|facebook\.com|fb\.com|instagram\.com|yelp\.com|business\.site/i.test(domainStatus);
    let isQualified = isNoSiteOrFb;

    if (!isNoSiteOrFb && !previewUrl) {
      // Live re-audit custom domains on unbuilt rows so legacy http:// rows that actually redirect to working https:// sites are purged
      const reAudit = auditWebsiteAndSeoPresence_({
        bizName: bizName,
        siteUrl: domainStatus,
        fbUrl: '',
        reviewsCount: 10
      });
      isQualified = reAudit.isQualifiedProspect && reAudit.badnessScore >= 70;
    } else if (!isNoSiteOrFb && previewUrl) {
      isQualified = rowScore >= 70 && qualifyingDefectRegex.test(siteIssues) && !/WORDPRESS SITE|TEMPLATE BUILDER: Built on Squarespace|BLOATED BUILDER: Built on Wix/i.test(siteIssues);
    }

    if (!isQualified) {
      if (!previewUrl) {
        rowsToDelete.push(rowNum);
      } else {
        sheet.getRange(rowNum, COL.LEAD_STATUS).setValue('Skip / Disqualified');
        markedSkipCount++;
      }
    }
  }

  for (let j = 0; j < rowsToDelete.length; j++) {
    sheet.deleteRow(rowsToDelete[j]);
  }

  SpreadsheetApp.flush();
  return {
    success: true,
    deletedRowCount: rowsToDelete.length,
    markedSkipCount: markedSkipCount
  };
}

function extractContactFromHtml_(html, ignoredExtensions, ignoredDomains, emailRegex, mailtoRegex, fbRegex, ctx) {
  const out = { email: '', facebook: '' };
  if (!html) return out;

  const meta = ctx || {};
  const fbMatches = html.match(/https?:\/\/(?:[a-z]+\.)?facebook\.com\/[^\s"'<>()]+/gi) || [];
  let bestFb = '';
  let bestFbScore = -1;
  for (let i = 0; i < fbMatches.length; i++) {
    const scoredFb = scoreFacebookCandidate_(fbMatches[i], {
      bizName: meta.bizName || '',
      location: meta.location || CONFIG.DEFAULT_SERVICE_AREA,
      title: meta.bizName || '',
      snippet: '',
      sourceType: 'website'
    });
    if (scoredFb.url && scoredFb.score > bestFbScore) {
      bestFb = scoredFb.url;
      bestFbScore = scoredFb.score;
    }
  }
  out.facebook = bestFb;

  const emailSources = [{ text: html, sourceType: 'website' }];
  const picked = selectBestEmailFromSources_(emailSources, {
    bizName: meta.bizName || '',
    websiteHost: meta.websiteHost || '',
    location: meta.location || CONFIG.DEFAULT_SERVICE_AREA
  });
  out.email = picked ? picked.email : '';

  return out;
}

function fetchLeadsFromSerper_(apiKey, query) {
  const allPlaces = [];
  const seenTitles = new Set();

  // Fetch up to 3 pages (up to 60 local businesses) from Google Maps via Serper
  // because Page 1 is dominated by companies with good websites, while Pages 2-3
  // have the highest concentration of Facebook-only, No-Website, and Broken-Site contractors!
  for (let pageNum = 1; pageNum <= 3; pageNum++) {
    try {
      const resp = UrlFetchApp.fetch('https://google.serper.dev/maps', {
        method: 'post',
        contentType: 'application/json',
        headers: { 'X-API-KEY': apiKey },
        payload: JSON.stringify({ q: query, gl: 'us', hl: 'en', page: pageNum }),
        muteHttpExceptions: true
      });

      const code = resp.getResponseCode();
      const text = resp.getContentText();
      if (code < 200 || code >= 300) {
        if (pageNum === 1) {
          throw new Error('Serper.dev HTTP ' + code + ': ' + text.slice(0, 300));
        }
        break;
      }

      const data = JSON.parse(text);
      const places = Array.isArray(data.places) ? data.places : [];
      if (!places.length) break;

      for (let i = 0; i < places.length; i++) {
        const p = places[i];
        const titleKey = String(p.title || '').trim().toLowerCase();
        if (!titleKey || seenTitles.has(titleKey)) continue;
        seenTitles.add(titleKey);

        allPlaces.push({
          name: p.title || '',
          full_address: p.address || '',
          phone: p.phoneNumber || '',
          site: p.website || '',
          rating: p.rating || '',
          reviews: p.ratingCount || 0,
          working_hours: p.openingHours || '',
          type: p.type || (Array.isArray(p.types) ? p.types[0] : ''),
          logo: p.thumbnailUrl || '',
          email: '',
          facebook: (p.website && p.website.includes('facebook.com')) ? p.website : ''
        });
      }
    } catch (err) {
      if (pageNum === 1) throw err;
      break;
    }
  }

  return allPlaces;
}

function fetchLeadsFromOutscraper_(apiKey, query) {
  const fields = [
    'name', 'full_address', 'phone', 'site', 'rating',
    'reviews', 'working_hours', 'type', 'logo',
    'email_1', 'email_2', 'facebook'
  ].join(',');

  const endpoint = 'https://api.app.outscraper.com/maps/search-v2'
    + '?query=' + encodeURIComponent(query)
    + '&limit=' + encodeURIComponent(CONFIG.DEFAULT_SCRAPE_LIMIT)
    + '&async=false'
    + '&enrichment=domains_service'
    + '&fields=' + encodeURIComponent(fields);

  const resp = UrlFetchApp.fetch(endpoint, {
    method: 'get',
    headers: { 'X-API-KEY': apiKey },
    muteHttpExceptions: true
  });

  const code = resp.getResponseCode();
  const text = resp.getContentText();
  if (code < 200 || code >= 300) {
    throw new Error('Outscraper HTTP ' + code + ': ' + text.slice(0, 300));
  }

  const payload = JSON.parse(text);
  const results = (payload && payload.data && Array.isArray(payload.data[0])) ? payload.data[0] : [];

  return results.map(item => ({
    name: item.name || '',
    full_address: item.full_address || '',
    phone: item.phone || '',
    site: item.site || '',
    rating: item.rating || '',
    reviews: item.reviews || 0,
    working_hours: item.working_hours || '',
    type: item.type || '',
    logo: item.logo || '',
    email: item.email_1 || item.email_2 || '',
    facebook: item.facebook || ''
  }));
}

/* ============================================================================
 * GATE 2: ENRICH APPROVED LEADS WITH GEMINI AI
 * ============================================================================ */

function enrichApprovedLeadsWithAI() {
  const ui = SpreadsheetApp.getUi();
  try {
    const res = enrichApprovedLeadsCore();
    let summary = 'Gate 2 Complete: Enriched ' + res.enrichedCount + ' lead(s) to "' + STATUS.PROMPT_READY + '".\n' +
      'Column Q now contains the ready-to-paste Antigravity IDE (Gemini 4 Argon) prompt!';
    if (res.errors && res.errors.length) {
      summary += '\n\nErrors (' + res.errors.length + '):\n' + res.errors.join('\n');
    }
    ui.alert(summary);
  } catch (err) {
    ui.alert('Gate 2 Error:\n' + err.message);
  }
}

/**
 * Core Gate 2 implementation: Callable both from spreadsheet UI and from Web App API.
 */
function enrichApprovedLeadsCore() {
  const props = PropertiesService.getScriptProperties();
  const geminiKey = props.getProperty('GEMINI_API_KEY') || '';
  const serperKey = props.getProperty('SERPER_API_KEY') || props.getProperty('OUTSCRAPER_API_KEY') || '';
  const serpApiKey = props.getProperty('SERPAPI_API_KEY') || '';
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) {
    return { success: true, enrichedCount: 0, message: 'No rows in sheet' };
  }

  if (sheet.getMaxRows() >= 2) {
    sheet.getRange(2, COL.AI_PROMPT, sheet.getMaxRows() - 1, 1).clearContent();
  }

  const colB = sheet.getRange(2, COL.BUSINESS_NAME, Math.max(sheet.getLastRow() - 1, 1), 1).getValues();
  let actualNumRows = 0;
  for (let r = 0; r < colB.length; r++) {
    if (String(colB[r][0] || '').trim() !== '') {
      actualNumRows = r + 1;
    }
  }
  if (actualNumRows === 0) {
    return { success: true, enrichedCount: 0, message: 'No populated rows found' };
  }

  const values = sheet.getRange(2, 1, actualNumRows, TOTAL_COLS).getValues();
  let enrichedCount = 0;
  const errors = [];
  const enrichedBizNames = [];

  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const rowNumber = i + 2;
    const status = String(row[COL.LEAD_STATUS - 1] || '').trim();

    if (status !== STATUS.APPROVE_RESEARCH) continue;

    const bizName = String(row[COL.BUSINESS_NAME - 1] || '').trim();
    if (!bizName) continue;

    const serviceArea = String(row[COL.SERVICE_AREA - 1] || CONFIG.DEFAULT_SERVICE_AREA).trim();
    const ratingBadge = String(row[COL.RATING_REVIEWS - 1] || '').trim();
    let domainStatus = String(row[COL.DOMAIN_STATUS - 1] || '').trim();
    let existingEmail = String(row[COL.EMAIL - 1] || '').trim();

    try {
      // Enrich missing/placeholder email or missing/invalid Facebook before writing prompt fields
      const rowPhone = String(row[COL.PHONE - 1] || '').trim();
      const isMismatchedFbDomain = /facebook\.com|fb\.com/i.test(domainStatus) && !isMatchingCompanyFacebookUrl_(domainStatus, bizName, '');
      if (isMismatchedFbDomain) {
        domainStatus = 'No Website Listed';
        sheet.getRange(rowNumber, COL.DOMAIN_STATUS).setValue(domainStatus);
      }
      const existingEmailDom = (existingEmail && existingEmail.includes('@')) ? existingEmail.split('@')[1].toLowerCase() : '';
      const isCustomWrongBrandEmail = Boolean(
        existingEmailDom && !FREE_EMAIL_DOMAINS_SET_[existingEmailDom] && (!domainStatus || /no website|facebook\.com|fb\.com/i.test(domainStatus))
        && !matchesBusinessIdentity_(existingEmailDom.split('.')[0], bizName)
      );
      if (isCustomWrongBrandEmail) {
        existingEmail = 'No email found';
        sheet.getRange(rowNumber, COL.EMAIL).setValue('No email found');
      }
      const hasValidExistingEmail = isValidBusinessEmail_(existingEmail) && !isCustomWrongBrandEmail;
      const hasMissingOrBadDomain = !domainStatus || /no website|\/groups\/|facebook\.com\/share/i.test(domainStatus);
      if ((serperKey || serpApiKey) && (!hasValidExistingEmail || hasMissingOrBadDomain)) {
        const contactRes = discoverContactAndSocials_(bizName, serviceArea, domainStatus, {
          serperKey: serperKey,
          serpApiKey: serpApiKey,
          existingEmail: hasValidExistingEmail ? existingEmail : '',
          phone: rowPhone,
          allowSerpApiAiOverview: true
        });
        if (!hasValidExistingEmail && contactRes.discoveredEmail) {
          existingEmail = contactRes.discoveredEmail;
          sheet.getRange(rowNumber, COL.EMAIL).setValue(existingEmail);
        } else if (!hasValidExistingEmail) {
          existingEmail = 'No email found';
        }
        if (hasMissingOrBadDomain) {
          const betterDomain = contactRes.discoveredWebsite || (contactRes.socials && contactRes.socials.facebook) || '';
          if (betterDomain) {
            domainStatus = betterDomain;
            sheet.getRange(rowNumber, COL.DOMAIN_STATUS).setValue(domainStatus);
          } else if (/\/groups\/|facebook\.com\/share/i.test(domainStatus)) {
            domainStatus = 'No Website Listed';
            sheet.getRange(rowNumber, COL.DOMAIN_STATUS).setValue(domainStatus);
          }
        }
      }

      const aiData = callGeminiForLeadEnrichment_(geminiKey, {
        bizName: bizName,
        serviceArea: serviceArea,
        ratingBadge: ratingBadge,
        domainStatus: domainStatus
      });

      sheet.getRange(rowNumber, COL.VIBE).setValue(aiData.vibe || '');
      sheet.getRange(rowNumber, COL.SERVICE_1_NAME).setValue(aiData.service1Name || '');
      sheet.getRange(rowNumber, COL.SERVICE_1_DESC).setValue(aiData.service1Desc || '');
      sheet.getRange(rowNumber, COL.SERVICE_2_NAME).setValue(aiData.service2Name || '');
      sheet.getRange(rowNumber, COL.SERVICE_2_DESC).setValue(aiData.service2Desc || '');
      sheet.getRange(rowNumber, COL.SERVICE_3_NAME).setValue(aiData.service3Name || '');
      sheet.getRange(rowNumber, COL.SERVICE_3_DESC).setValue(aiData.service3Desc || '');

      if (!existingEmail || existingEmail === 'No email found' || !isValidBusinessEmail_(existingEmail)) {
        sheet.getRange(rowNumber, COL.EMAIL).setValue('No email found');
      }

      sheet.getRange(rowNumber, COL.TRUST_FACTOR).setValue(aiData.trustFactor || '');
      sheet.getRange(rowNumber, COL.LEAD_STATUS).setValue(STATUS.PROMPT_READY);

      enrichedCount++;
      enrichedBizNames.push(bizName);
      SpreadsheetApp.flush();
    } catch (err) {
      errors.push('Row ' + rowNumber + ' (' + bizName + '): ' + err.message);
    }
  }

  return {
    success: true,
    enrichedCount: enrichedCount,
    enrichedBizNames: enrichedBizNames,
    errors: errors
  };
}

function callGeminiForLeadEnrichment_(apiKey, context) {
  if (apiKey) {
    const systemPrompt =
      'You are a senior local-SEO conversion copywriter for 624 Siteworks in Appleton, Wisconsin.\n' +
      'Generate website intake fields for the following local service contractor:\n' +
      '- Business Name: ' + context.bizName + '\n' +
      '- Service Area: ' + context.serviceArea + '\n' +
      '- Google Rating & Trade Info: ' + context.ratingBadge + '\n' +
      '- Current Domain / Web Presence: ' + context.domainStatus + '\n\n' +
      'Return ONLY a JSON object with these exact keys:\n' +
      '{\n' +
      '  "vibe": "Specific brand color palette (hex codes with # + color names) and aesthetic vibe tailored strictly to their trade",\n' +
      '  "service1Name": "Core Service 1 Title tailored to their exact trade",\n' +
      '  "service1Desc": "Exactly 2 sentences of persuasive, local-SEO rich copy mentioning their city / Northeast Wisconsin.",\n' +
      '  "service2Name": "Core Service 2 Title tailored to their exact trade",\n' +
      '  "service2Desc": "Exactly 2 sentences tailored naturally to this specific trade (e.g. tree pruning/stump grinding for tree services, never installations/fabrication unless it fits the trade).",\n' +
      '  "service3Name": "Core Service 3 Title tailored to their exact trade",\n' +
      '  "service3Desc": "Exactly 2 sentences highlighting reliability, safety/cleanup, or free estimates.",\n' +
      '  "trustFactor": "Punchy trust subheadline highlighting their exact Google star rating, review count, and local reputation"\n' +
      '}';

    const requestBody = {
      contents: [{ parts: [{ text: systemPrompt }] }],
      generationConfig: {
        temperature: 0.4,
        responseMimeType: 'application/json'
      }
    };

    const modelsToTry = [CONFIG.GEMINI_MODEL || 'gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-2.5-flash'];
    for (let m = 0; m < modelsToTry.length; m++) {
      try {
        const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + modelsToTry[m] + ':generateContent?key=' + encodeURIComponent(apiKey);
        const resp = UrlFetchApp.fetch(url, {
          method: 'post',
          contentType: 'application/json',
          payload: JSON.stringify(requestBody),
          muteHttpExceptions: true
        });

        const code = resp.getResponseCode();
        if (code >= 200 && code < 300) {
          const parsed = JSON.parse(resp.getContentText());
          const rawJson = parsed.candidates
            && parsed.candidates[0]
            && parsed.candidates[0].content
            && parsed.candidates[0].content.parts
            && parsed.candidates[0].content.parts[0]
            && parsed.candidates[0].content.parts[0].text;
          if (rawJson) {
            return JSON.parse(rawJson);
          }
        }
      } catch (e) {}
    }
  }

  const tradePart = (context.ratingBadge.split('-')[1] || 'Local Service Contractor').trim();
  const ratingPart = (context.ratingBadge.split('-')[0] || 'Top-Rated').trim();
  const isTree = /tree|arbor|stump|forestry/i.test(tradePart);
  return {
    vibe: (isTree ? 'Evergreen & Warm Earth Arborist' : 'Bold High-Contrast Modern Service') + ' palette tailored for ' + tradePart,
    service1Name: isTree ? 'Safe Tree Removal & Hazard Clearing' : ('Primary ' + tradePart + ' Services'),
    service1Desc: isTree
      ? 'Controlled rigging and safe tree removals near homes, garages, and power lines across ' + (context.serviceArea || 'Northeast Wisconsin') + ' with full debris cleanup.'
      : 'Residential and commercial ' + tradePart.toLowerCase() + ' solutions tailored to property owners across ' + (context.serviceArea || 'Northeast Wisconsin') + '.',
    service2Name: isTree ? 'Canopy Trimming, Pruning & Storm Care' : (tradePart + ' Projects & Upgrades'),
    service2Desc: isTree
      ? 'Seasonal deadwood removal, limb clearance, and rapid post-storm cleanup handled with commercial-grade equipment and full liability coverage.'
      : 'Dependable residential and commercial ' + tradePart.toLowerCase() + ' work delivered with quality materials, clean work sites, and upfront scheduling.',
    service3Name: isTree ? 'Stump Grinding & Free Estimates' : 'Repairs, Maintenance & Free Estimates',
    service3Desc: 'Fast, responsive scheduling and transparent upfront pricing throughout Appleton, Green Bay, Neenah, Menasha, Kaukauna, and Oshkosh.',
    trustFactor: 'Rated ' + ratingPart + ' on Google by Northeast Wisconsin Homeowners & Businesses'
  };
}

/* ============================================================================
 * GATE 4: CREATE HTML GMAIL DRAFTS WITH EMBEDDED SCREENSHOTS OF .PAGES.DEV
 * ============================================================================ */

function createDraftsForApprovedBuilds() {
  const ui = SpreadsheetApp.getUi();
  try {
    const res = createDraftsCore();
    let msg = 'Gate 4 Complete: Created ' + res.draftCount + ' HTML Gmail draft(s) with embedded preview screenshots.';
    if (res.errors && res.errors.length) {
      msg += '\n\nSkipped / Errors (' + res.errors.length + '):\n' + res.errors.join('\n');
    }
    ui.alert(msg);
  } catch (err) {
    ui.alert('Gate 4 Error:\n' + err.message);
  }
}

/**
 * Core Gate 4 implementation: Callable both from spreadsheet UI and from Web App API.
 */
function createDraftsCore() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) {
    return { success: true, draftCount: 0, message: 'No rows in sheet' };
  }

  if (sheet.getMaxRows() >= 2) {
    sheet.getRange(2, COL.AI_PROMPT, sheet.getMaxRows() - 1, 1).clearContent();
  }

  const numRows = sheet.getLastRow() - 1;
  const values = sheet.getRange(2, 1, numRows, TOTAL_COLS).getValues();

  let draftCount = 0;
  const errors = [];
  const draftedLeads = [];

  for (let i = 0; i < values.length; i++) {
    const row = values[i];
    const rowNumber = i + 2;
    const status = String(row[COL.LEAD_STATUS - 1] || '').trim();
    const previewUrl = String(row[COL.PREVIEW_URL - 1] || '').trim();

    if (status !== STATUS.READY_TO_EMAIL) continue;
    if (!previewUrl || (!previewUrl.includes('.pages.dev') && !previewUrl.includes('.workers.dev'))) {
      errors.push('Row ' + rowNumber + ': Missing valid .pages.dev or .workers.dev URL in Column T.');
      continue;
    }

    const bizName = String(row[COL.BUSINESS_NAME - 1] || '').trim();
    const recipientEmail = String(row[COL.EMAIL - 1] || '').trim();
    if (!recipientEmail) {
      errors.push('Row ' + rowNumber + ' (' + bizName + '): Missing recipient email in Column N.');
      continue;
    }

    const domainStatus = String(row[COL.DOMAIN_STATUS - 1] || '').trim();
    const siteIssues = String(row[COL.SITE_ISSUES - 1] || '').trim();
    const improvements = formatFriendlyWebsiteImprovements_(siteIssues, domainStatus);

    try {
      const qrTargetUrl = previewUrl + (previewUrl.indexOf('?') === -1 ? '?src=qr' : '&src=qr');
      const emailTrackedUrl = previewUrl + (previewUrl.indexOf('?') === -1 ? '?utm_source=pitch&utm_medium=email' : '&utm_source=pitch&utm_medium=email');
      const screenshotBlob = captureSiteScreenshotBlob_(previewUrl, bizName);
      const qrBlob = captureQrCodeBlob_(qrTargetUrl, bizName);
      const claimUrl = CONFIG.CLAIM_BASE_URL + '?business=' + encodeURIComponent(bizName) + '&preview=' + encodeURIComponent(previewUrl);

      const subject = 'Quick website mockup for ' + bizName + ' (Appleton local)';
      const currentSituation = describeCurrentWebSituation_(siteIssues, domainStatus);

      const plainBody =
        'Hi ' + bizName + ' team,\n\n' +
        'I\'m Jason Woodrow—I run a small local web studio right here in Appleton (624 Siteworks), not an out-of-state marketing agency.\n\n' +
        'I came across ' + bizName + ' and saw your strong local reputation, but noticed ' + currentSituation + '. I went ahead and put together a private starting mockup so you can see what a fast, modern site could look like for you:\n' +
        previewUrl + '\n\n' +
        'WHERE THIS DRAFT STANDS RIGHT NOW:\n' +
        '• Private & unlisted: Not indexed on Google and not connected to your domain.\n' +
        '• Starting draft: Some photos and wording are placeholders just to show layout, speed, and mobile fit—if you like the direction, we swap everything for your real photos, logo, and exact services before launch.\n\n' +
        'HOW THIS HELPS ' + bizName.toUpperCase() + ':\n' +
        '• Get found first on Google: Built so local customers searching for your services can immediately see what you do, trust your reputation, and pick you instead of scrolling to the next company.\n' +
        '• More calls & quote requests from phones: Loads almost instantly on mobile with one-tap call buttons and a simple quote form—so busy customers reach you right away instead of backing out.\n' +
        '• Zero tech headaches for you: I handle the setup, security, domain connection, and any future updates—so you stay focused on jobs while your site brings in leads 24/7.\n\n' +
        'TRANSPARENT FLAT PRICING (NO CONTRACTS OR SURPRISES):\n' +
        '• Starter — $595 one-time (1-page site)\n' +
        '• Pro — $995 one-time (4-page site like this mockup — most popular)\n' +
        '• Premium — $1,695 one-time (expanded site + 6 months of hosting & care included)\n' +
        '• "Peace of Mind" Care Plan — $89/mo (or $890/yr) for hosting, SSL, domain management & up to 2 updates/month (cancel anytime).\n' +
        '• Optional On-Site Photo, Video & Drone Add-On — +$495 one-time for fresh local jobsite, crew & aerial visuals.\n' +
        'Full package details & terms: ' + claimUrl + '\n\n' +
        'WHAT HAPPENS NEXT IF YOU\'RE INTERESTED:\n' +
        '1. Take a 30-second look on your phone.\n' +
        '2. Reply here, call/text me at ' + CONFIG.AGENCY_PHONE + ', or lock in a package at the link above.\n' +
        '3. Quick 15-minute call to swap in your real photos and edits (2 revision rounds included), then I connect your domain & SSL and take it live.\n\n' +
        'If you\'re happy with your current setup or not interested, no worries at all—just let me know (or ignore this) and I\'ll take the private draft down.\n\n' +
        'Best,\nJason Woodrow\n624 Siteworks · Appleton, WI · ' + CONFIG.AGENCY_PHONE + '\n' + CONFIG.AGENCY_URL;

      const htmlBody = buildHtmlPitchEmail_({
        bizName: bizName,
        previewUrl: previewUrl,
        trackedUrl: emailTrackedUrl,
        qrTargetUrl: qrTargetUrl,
        claimUrl: claimUrl,
        currentSituation: currentSituation,
        improvements: improvements,
        hasInlineScreenshot: Boolean(screenshotBlob),
        hasInlineQr: Boolean(qrBlob)
      });

      const draftOptions = {
        htmlBody: htmlBody,
        name: (CONFIG.SENDER_NAME || 'Jason Woodrow') + ' | 624 Siteworks',
        inlineImages: {}
      };
      if (screenshotBlob) {
        draftOptions.inlineImages.sitePreview = screenshotBlob;
      }
      if (qrBlob) {
        draftOptions.inlineImages.qrPreview = qrBlob;
      }

      // Route sender from hello@624siteworks.com instead of 624films
      try {
        const aliases = GmailApp.getAliases();
        const siteworksAlias = aliases.find(function(a) {
          return a.toLowerCase().indexOf('624siteworks.com') !== -1;
        });
        if (siteworksAlias) {
          draftOptions.from = siteworksAlias;
        } else if (CONFIG.SENDER_EMAIL && aliases.indexOf(CONFIG.SENDER_EMAIL) !== -1) {
          draftOptions.from = CONFIG.SENDER_EMAIL;
        }
      } catch (aliasErr) {
        // Fallback to active session user if aliases are restricted
      }

      if (recipientEmail.toLowerCase() !== 'jsunww@gmail.com') {
        draftOptions.bcc = 'jsunww@gmail.com';
      }
      GmailApp.createDraft(recipientEmail, subject, plainBody, draftOptions);

      const timestamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
      sheet.getRange(rowNumber, COL.LEAD_STATUS).setValue(STATUS.DRAFT_CREATED);
      sheet.getRange(rowNumber, COL.NOTES).setValue('Draft created ' + timestamp + ' -> ' + recipientEmail + ' (' + previewUrl + ')');

      draftCount++;
      draftedLeads.push({ businessName: bizName, email: recipientEmail, previewUrl: previewUrl });
      SpreadsheetApp.flush();
    } catch (err) {
      errors.push('Row ' + rowNumber + ' (' + bizName + '): ' + err.message);
    }
  }

  return {
    success: true,
    draftCount: draftCount,
    draftedLeads: draftedLeads,
    errors: errors
  };
}

function captureSiteScreenshotBlob_(previewUrl, bizName) {
  const thumUrl = CONFIG.screenshotBaseUrl + previewUrl;
  const safeSlug = bizName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'preview';

  const response = UrlFetchApp.fetch(thumUrl, {
    method: 'get',
    muteHttpExceptions: true,
    followRedirects: true
  });

  if (response.getResponseCode() >= 200 && response.getResponseCode() < 300) {
    return response.getBlob().setName(safeSlug + '-preview.png');
  }
  return null;
}

function captureQrCodeBlob_(previewUrl, bizName) {
  const qrUrl = 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&data=' + encodeURIComponent(previewUrl);
  const safeSlug = bizName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'preview';
  try {
    const response = UrlFetchApp.fetch(qrUrl, {
      method: 'get',
      muteHttpExceptions: true,
      followRedirects: true
    });
    if (response.getResponseCode() >= 200 && response.getResponseCode() < 300) {
      return response.getBlob().setName(safeSlug + '-qr.png');
    }
  } catch (e) {}
  return null;
}

function describeCurrentWebSituation_(siteIssues, domainStatus) {
  const domain = String(domainStatus || '').toLowerCase();
  const issues = String(siteIssues || '').toUpperCase();
  if (!domain || domain.indexOf('no website') !== -1) {
    return 'you don\'t have a standalone website linked on Google yet';
  }
  if (domain.indexOf('facebook.com') !== -1 || domain.indexOf('fb.com') !== -1 || issues.indexOf('FACEBOOK') !== -1) {
    return 'your Google listing currently points to Facebook instead of a standalone website';
  }
  if (issues.indexOf('NOT SECURE') !== -1 || issues.indexOf('HTTP-ONLY') !== -1 || domain.indexOf('http://') === 0) {
    return 'your current site is showing a "Not Secure" warning and could use a faster mobile layout';
  }
  if (issues.indexOf('MOBILE') !== -1 || issues.indexOf('VIEWPORT') !== -1 || issues.indexOf('ANCIENT') !== -1) {
    return 'your current website is difficult to navigate on phones and could use a modern refresh';
  }
  if (issues.indexOf('BROKEN') !== -1 || issues.indexOf('PARKED') !== -1 || issues.indexOf('EXPIRED') !== -1) {
    return 'your current website link isn\'t loading properly for local customers';
  }
  return 'your current online setup could be working harder to bring in local calls and quotes';
}

function buildHtmlPitchEmail_(data) {
  const clickUrl = data.trackedUrl || data.previewUrl;
  const qrUrlTarget = data.qrTargetUrl || data.previewUrl;
  const currentSituation = data.currentSituation || 'your current online setup could be working harder to bring in local calls and quotes';
  const screenshotMarkup = data.hasInlineScreenshot
    ? '<div style="margin: 22px 0 16px 0; border-radius: 12px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 10px 25px rgba(15, 23, 42, 0.08);">' +
        '<a href="' + clickUrl + '" target="_blank" style="display: block; text-decoration: none;">' +
          '<img src="cid:sitePreview" alt="' + data.bizName + ' Website Preview" style="display: block; width: 100%; max-width: 640px; height: auto; border: 0;" />' +
        '</a>' +
      '</div>'
    : '';

  const fallbackQrUrl = 'https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&data=' + encodeURIComponent(qrUrlTarget);
  const qrImgSrc = data.hasInlineQr ? 'cid:qrPreview' : fallbackQrUrl;

  const qrCardMarkup =
    '<table cellpadding="0" cellspacing="0" border="0" style="margin: 18px 0 20px 0; background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; width: 100%; max-width: 520px;">' +
      '<tr>' +
        '<td style="padding-right: 16px; vertical-align: middle; width: 136px;">' +
          '<a href="' + clickUrl + '" target="_blank" style="display: inline-block; background: #ffffff; padding: 6px; border-radius: 10px; border: 1px solid #e2e8f0;">' +
            '<img src="' + qrImgSrc + '" width="124" height="124" alt="Scan QR Code to preview on phone" style="display: block; width: 124px; height: 124px; border: 0;" />' +
          '</a>' +
        '</td>' +
        '<td style="vertical-align: middle;">' +
          '<div style="font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: #059669; margin-bottom: 4px;">Scan With Your Phone Camera</div>' +
          '<div style="font-size: 15px; font-weight: 800; color: #0f172a; margin-bottom: 6px;">Test the Mobile View in Your Hand</div>' +
          '<div style="font-size: 13px; color: #475569; line-height: 1.45; margin-bottom: 10px;">Reading this on a computer? Point your phone camera right at this QR code to open <strong>' + data.bizName + '</strong>\'s private mobile mockup immediately.</div>' +
          '<a href="' + clickUrl + '" target="_blank" style="display: inline-block; padding: 8px 14px; background-color: #0f172a; color: #ffffff; font-size: 12px; font-weight: 700; text-decoration: none; border-radius: 6px;">Open Private Preview &rarr;</a>' +
        '</td>' +
      '</tr>' +
    '</table>';

  const draftStateMarkup =
    '<div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-left: 4px solid #0f172a; border-radius: 8px; padding: 14px 16px; margin: 16px 0;">' +
      '<p style="margin: 0 0 6px 0; font-size: 12.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; color: #0f172a;">Where This Draft Stands Right Now</p>' +
      '<ul style="margin: 0; padding-left: 18px; color: #334155; font-size: 14px; line-height: 1.55;">' +
        '<li style="margin-bottom: 5px;"><strong>Private &amp; Unlisted:</strong> This preview is not indexed on Google and not connected to your domain.</li>' +
        '<li style="margin-bottom: 0;"><strong>Starting Draft:</strong> Some photos and wording are placeholders just to show layout, speed, and mobile fit—if you like the direction, we replace everything with your real photos, logo, and exact services before launch.</li>' +
      '</ul>' +
    '</div>';

  const benefitsMarkup =
    '<div style="background-color: #eff6ff; border: 1px solid #bfdbfe; border-left: 4px solid #2563eb; border-radius: 8px; padding: 14px 16px; margin: 16px 0;">' +
      '<p style="margin: 0 0 6px 0; font-size: 12.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; color: #1e40af;">How This Helps ' + data.bizName + '</p>' +
      '<ul style="margin: 0; padding-left: 18px; color: #1e293b; font-size: 14px; line-height: 1.55;">' +
        '<li style="margin-bottom: 5px;"><strong>Get found first on Google:</strong> Built so local customers searching for your services can immediately see what you do, trust your reputation, and pick you instead of scrolling to the next company.</li>' +
        '<li style="margin-bottom: 5px;"><strong>More calls &amp; quote requests from phones:</strong> Loads almost instantly on mobile with one-tap call buttons and a simple quote form—so busy customers reach you right away instead of backing out.</li>' +
        '<li style="margin-bottom: 0;"><strong>Zero tech headaches for you:</strong> I handle the setup, security, domain connection, and any future updates—so you stay focused on jobs while your site brings in leads 24/7.</li>' +
      '</ul>' +
    '</div>';

  const pricingMarkup =
    '<div style="background-color: #f0fdf4; border: 1px solid #bbf7d0; border-left: 4px solid #059669; border-radius: 8px; padding: 14px 16px; margin: 16px 0;">' +
      '<p style="margin: 0 0 6px 0; font-size: 12.5px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.04em; color: #065f46;">Transparent Flat Pricing (No Contracts or Surprises)</p>' +
      '<ul style="margin: 0; padding-left: 18px; color: #1e293b; font-size: 14px; line-height: 1.55;">' +
        '<li style="margin-bottom: 5px;"><strong>Starter — $595 one-time:</strong> Clean 1-page website with click-to-call &amp; quote form.</li>' +
        '<li style="margin-bottom: 5px;"><strong>Pro — $995 one-time (Most Popular):</strong> Full 4-page site like this mockup (Home, Services, About, Contact) with local SEO.</li>' +
        '<li style="margin-bottom: 5px;"><strong>Premium — $1,695 one-time:</strong> Expanded custom site + <strong>6 months of hosting &amp; Peace of Mind care included</strong>.</li>' +
        '<li style="margin-bottom: 5px;"><strong>"Peace of Mind" Care Plan — $89/mo</strong> (or $890/yr): Hosting, SSL security, domain management, and up to 2 updates/month (cancel anytime).</li>' +
        '<li style="margin-bottom: 0;"><strong>Optional On-Site Photo, Video &amp; Drone Add-On — +$495 one-time:</strong> Need real jobsite, crew, or equipment visuals? I can shoot fresh local photos, video &amp; aerial drone footage for your site.</li>' +
      '</ul>' +
      '<p style="margin: 10px 0 0 0; font-size: 13.5px; color: #334155;">Full package details &amp; terms: <a href="' + data.claimUrl + '" style="color: #2563eb; font-weight: 700; text-decoration: underline;">View Packages &amp; Claim Portal &rarr;</a></p>' +
    '</div>';

  return (
    '<div style="font-family: -apple-system, BlinkMacSystemFont, \'Segoe UI\', Roboto, Helvetica, Arial, sans-serif; color: #0f172a; max-width: 620px; line-height: 1.55; font-size: 15px;">' +
      '<p style="margin-top: 0;">Hi <strong>' + data.bizName + '</strong> team,</p>' +
      '<p>I\'m Jason Woodrow—I run a small local web studio right here in Appleton (<strong>624 Siteworks</strong>), not an out-of-state marketing agency.</p>' +
      '<p>I came across <strong>' + data.bizName + '</strong> and saw your strong local reputation, but noticed ' + currentSituation + '. I went ahead and put together a private starting mockup so you can see what a fast, modern site could look like for you:</p>' +
      screenshotMarkup +
      qrCardMarkup +
      draftStateMarkup +
      benefitsMarkup +
      pricingMarkup +
      '<p style="margin: 0 0 8px 0; font-weight: 800; color: #0f172a;">What happens next if you\'re interested:</p>' +
      '<ol style="margin: 0 0 14px 0; padding-left: 20px; color: #1e293b; font-size: 14.5px; line-height: 1.6;">' +
        '<li style="margin-bottom: 4px;">Take a 30-second look on your phone and see if you like the direction.</li>' +
        '<li style="margin-bottom: 4px;">Reply to this email, call/text me directly at <a href="tel:9202345633" style="color: #2563eb; font-weight: 700;">' + CONFIG.AGENCY_PHONE + '</a>, or lock in a package at the link above.</li>' +
        '<li style="margin-bottom: 0;">We hop on a quick 15-minute call to swap in your real photos, logo, and edits (2 revision rounds included), then I connect your domain &amp; SSL and take it live—zero tech headaches on your end.</li>' +
      '</ol>' +
      '<p style="color: #52525b; font-size: 14px;">If you\'re happy with your current setup or not interested, no worries at all—just let me know (or ignore this) and I\'ll take the private draft down.</p>' +
      '<p style="margin-top: 20px; margin-bottom: 0;">' +
        'Best,<br/>' +
        '<strong>Jason Woodrow</strong><br/>' +
        '624 Siteworks · Appleton, WI · <a href="tel:9202345633" style="color: #0f172a; text-decoration: none; font-weight: 600;">' + CONFIG.AGENCY_PHONE + '</a> · <a href="' + CONFIG.AGENCY_URL + '" style="color: #2563eb; text-decoration: none;">624siteworks.com</a>' +
      '</p>' +
    '</div>'
  );
}

/**
 * Translates technical audit findings into positive, constructive improvements
 * tailored to contractors (focuses on leads, calls, speed, and trust).
 */
function formatFriendlyWebsiteImprovements_(siteIssues, domainStatus) {
  const points = [];
  const domain = String(domainStatus || '').trim();
  const issues = String(siteIssues || '').toUpperCase();

  if (!domain || domain.toLowerCase().includes('no website listed') || domain.toLowerCase().includes('facebook.com')) {
    points.push({
      title: 'Dedicated Digital Storefront',
      desc: 'Gives your business a clean, professional 24/7 web presence so homeowners finding your Google reviews can instantly see your services and photos.'
    });
    points.push({
      title: 'One-Tap Mobile Calling',
      desc: 'Prominent, tappable phone buttons and quote forms so mobile customers can call you in one tap.'
    });
    points.push({
      title: 'Local Google SEO',
      desc: 'Built-in local search markup to help your business appear directly in Fox Valley and Northeast Wisconsin business searches.'
    });
    return points;
  }

  if (issues.includes('NOT SECURE') || issues.includes('HTTP')) {
    points.push({
      title: 'Full HTTPS Security',
      desc: 'Adds modern SSL encryption so potential clients never see an alarming "Not Secure" warning in Chrome or Safari.'
    });
  }

  if (issues.includes('NOT MOBILE') || issues.includes('VIEWPORT')) {
    points.push({
      title: 'Mobile-First Responsive Layout',
      desc: 'Formats cleanly on every smartphone and tablet so customers never have to pinch or zoom to read your services.'
    });
  }

  if (issues.includes('SLOW') || issues.includes('LOAD')) {
    points.push({
      title: 'Blazing Fast Load Speed',
      desc: 'Engineered on lightweight static code that loads in under 1 second so customers don\'t leave before your page opens.'
    });
  }

  if (issues.includes('CLICK-TO-CALL') || issues.includes('NO CLICK') || issues.includes('TEL:')) {
    points.push({
      title: 'One-Tap Click-to-Call',
      desc: 'Makes your phone number instantly tappable across all mobile screens so homeowners can call your team in one tap.'
    });
  }

  if (issues.includes('SCHEMA') || issues.includes('TITLE') || issues.includes('DESCRIPTION') || issues.includes('H1')) {
    points.push({
      title: 'Local Fox Valley SEO',
      desc: 'Includes pre-configured LocalBusiness schema and geo-tags to help you rank higher in local Google and Maps searches.'
    });
  }

  if (issues.includes('WIX') || issues.includes('WORDPRESS') || issues.includes('BUILDER') || issues.includes('SUBDOMAIN')) {
    points.push({
      title: 'Lightweight, Plugin-Free Build',
      desc: 'Built without slow builder templates or bloated plugins, keeping your site fast, dependable, and maintenance-free.'
    });
  }

  if (points.length < 2) {
    if (!points.some(p => p.title.includes('Speed'))) {
      points.push({
        title: 'Instant Mobile Speed',
        desc: 'Loads in under 1 second on cell phones, giving homeowners an immediate and professional first impression.'
      });
    }
    if (!points.some(p => p.title.includes('Calling'))) {
      points.push({
        title: 'One-Tap Lead Capture',
        desc: 'Sticky phone buttons and accessible estimate forms engineered to convert visitors into phone calls.'
      });
    }
    if (!points.some(p => p.title.includes('SEO'))) {
      points.push({
        title: 'Local Search Optimization',
        desc: 'Structured metadata and geo-tags tailored specifically for homeowners searching across the Fox Valley.'
      });
    }
  }

  return points.slice(0, 3);
}

const US_STATES_MAP_ = {
  AL: 'alabama', AK: 'alaska', AZ: 'arizona', AR: 'arkansas', CA: 'california',
  CO: 'colorado', CT: 'connecticut', DE: 'delaware', FL: 'florida', GA: 'georgia',
  HI: 'hawaii', ID: 'idaho', IL: 'illinois', IN: 'indiana', IA: 'iowa',
  KS: 'kansas', KY: 'kentucky', LA: 'louisiana', ME: 'maine', MD: 'maryland',
  MA: 'massachusetts', MI: 'michigan', MN: 'minnesota', MS: 'mississippi', MO: 'missouri',
  MT: 'montana', NE: 'nebraska', NV: 'nevada', NH: 'new hampshire', NJ: 'new jersey',
  NM: 'new mexico', NY: 'new york', NC: 'north carolina', ND: 'north dakota', OH: 'ohio',
  OK: 'oklahoma', OR: 'oregon', PA: 'pennsylvania', RI: 'rhode island', SC: 'south carolina',
  SD: 'south dakota', TN: 'tennessee', TX: 'texas', UT: 'utah', VT: 'vermont',
  VA: 'virginia', WA: 'washington', WV: 'west virginia', WI: 'wisconsin', WY: 'wyoming',
  DC: 'district of columbia'
};

const WI_FOX_VALLEY_CITIES_ = [
  'appleton', 'neenah', 'menasha', 'kaukauna', 'kimberly', 'little chute', 'brillion',
  'chilton', 'oshkosh', 'green bay', 'de pere', 'depere', 'hortonville', 'greenville',
  'new london', 'seymour', 'wrightstown', 'combined locks', 'freedom', 'grand chute',
  'omro', 'winneconne', 'fond du lac', 'sherwood', 'stockbridge', 'hilbert', 'reedsville',
  'pulaski', 'suamico', 'howard', 'ashwaubenon', 'bellevue', 'allouez', 'larsen', 'shiocton'
];

const FREE_EMAIL_DOMAINS_SET_ = {
  'gmail.com': 1, 'yahoo.com': 1, 'outlook.com': 1, 'hotmail.com': 1, 'aol.com': 1,
  'icloud.com': 1, 'live.com': 1, 'msn.com': 1, 'att.net': 1, 'sbcglobal.net': 1,
  'charter.net': 1, 'spectrum.net': 1, 'comcast.net': 1, 'new.rr.com': 1,
  'centurytel.net': 1, 'tds.net': 1, 'ymail.com': 1, 'rocketmail.com': 1,
  'proton.me': 1, 'protonmail.com': 1, 'me.com': 1, 'mac.com': 1
};

const DEFAULT_IGNORED_EMAIL_EXT_ = /\.(png|jpg|jpeg|gif|svg|webp|ico|css|js|woff|woff2|ttf|eot|pdf|map|xml|json|xxx|local|internal|invalid|test)$/i;
const DEFAULT_IGNORED_EMAIL_DOM_ = /(?:\.gov|\.edu|sentry\.io|wixpress\.com|wix\.com|squarespace\.com|godaddy\.com|weebly\.com|wordpress\.com|wordpress\.org|automattic\.com|cloudflare\.com|example\.com|test\.com|domain\.com|email\.com|yoursite\.com|yourdomain\.com|companyname\.com|website\.com|mysite\.com|placeholder\.com|624siteworks\.com|bbb\.org|angi\.com|angieslist\.com|homeadvisor\.com|thumbtack\.com|yelp\.com|mapquest\.com|yellowpages\.com|manta\.com|buildzoom\.com|bizapedia\.com|zoominfo\.com|dnb\.com|nextdoor\.com|chamberofcommerce\.com|birdeye\.com|houzz\.com|porch\.com|facebook\.com|fb\.com|instagram\.com|linkedin\.com|google\.com)$/i;

const DISTINCTIVE_STOPWORDS_SET_ = {
  tree: 1, trees: 1, service: 1, services: 1, care: 1, company: 1, inc: 1, llc: 1, co: 1, corp: 1,
  ltd: 1, wisconsin: 1, wi: 1, fox: 1, valley: 1, cities: 1, appleton: 1, neenah: 1, menasha: 1,
  kaukauna: 1, kimberly: 1, little: 1, chute: 1, oshkosh: 1, green: 1, bay: 1, de: 1, pere: 1,
  brillion: 1, sherwood: 1, omro: 1, the: 1, and: 1, of: 1, mr: 1, electric: 1, electrical: 1,
  plumbing: 1, plumber: 1, heating: 1, cooling: 1, hvac: 1, refrigeration: 1, sewer: 1, drain: 1,
  concrete: 1, roofing: 1, roof: 1, fencing: 1, fence: 1, deck: 1, decks: 1, siding: 1, window: 1,
  windows: 1, door: 1, doors: 1, painting: 1, painter: 1, landscaping: 1, landscape: 1, design: 1,
  lawn: 1, paving: 1, asphalt: 1, blacktop: 1, sealcoat: 1, sealcoating: 1, waterproofing: 1,
  basement: 1, demolition: 1, excavating: 1, excavation: 1, earthwork: 1, dirt: 1, grading: 1,
  hauling: 1, trucking: 1, foundation: 1, contractor: 1, contracting: 1, construction: 1, builders: 1,
  remodeling: 1, drywall: 1, flooring: 1, masonry: 1, septic: 1, well: 1, pump: 1, stump: 1, removal: 1,
  trimming: 1, pruning: 1, snow: 1, plow: 1, plowing: 1, supply: 1, supplies: 1, mechanical: 1,
  system: 1, systems: 1, solutions: 1, expert: 1, experts: 1, specialist: 1, specialists: 1,
  concept: 1, concepts: 1, works: 1, work: 1, plus: 1, usa: 1, america: 1, american: 1, national: 1,
  united: 1, general: 1, superior: 1, badger: 1, four: 1, season: 1, seasons: 1, group: 1,
  enterprises: 1, industries: 1, associates: 1, brothers: 1, bros: 1, sons: 1, home: 1,
  residential: 1, commercial: 1, pro: 1, pros: 1, all: 1, custom: 1, quality: 1, best: 1,
  premier: 1, elite: 1, local: 1, northeast: 1, midwest: 1
};

function getDistinctiveBizTokens_(bizName) {
  const clean = String(bizName || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  const rawTokens = clean.split(/\s+/).filter(function(t) { return t.length >= 2; });
  return rawTokens.filter(function(t) { return !DISTINCTIVE_STOPWORDS_SET_[t]; });
}

function getBrandStems_(bizName) {
  const words = String(bizName || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(function(w) { return w.length >= 2 && !/^(?:the|and|of|llc|inc|co|corp|ltd)$/i.test(w); });
  const stems = [];
  if (words.length >= 2) {
    stems.push(words.join(''));
    const startsWithGeo = /^(?:fox|wisconsin|wi|green|appleton|oshkosh|neenah|menasha|kaukauna|kimberly)$/i.test(words[0]);
    if (!startsWithGeo) {
      if (words.length >= 3) stems.push(words.slice(0, 3).join(''));
      stems.push(words.slice(0, 2).join(''));
    }
  } else if (words.length === 1) {
    stems.push(words[0]);
  }
  return stems.filter(function(s, i, a) { return s.length >= 5 && a.indexOf(s) === i; });
}

function normalizePhone10_(phoneStr) {
  const digits = String(phoneStr || '').replace(/\D/g, '');
  if (digits.length === 11 && digits.charAt(0) === '1') return digits.slice(1);
  return digits.length === 10 ? digits : '';
}

function evaluateCompanyPhoneMatch_(text, expectedPhone) {
  const target10 = normalizePhone10_(expectedPhone);
  if (!target10) return 'unknown';
  const raw = String(text || '');
  const phoneMatches = raw.match(/(?:\+?1[-.\s]?)?(?:\(\s*([2-9]\d{2})\s*\)|\b([2-9]\d{2}))[-.\s]*(\d{3})[-.\s]*(\d{4})\b/g) || [];
  if (!phoneMatches.length) return 'none';
  const tollFree = { '800': 1, '888': 1, '877': 1, '866': 1, '855': 1, '844': 1, '833': 1 };
  let sawOtherLocalPhone = false;
  for (let i = 0; i < phoneMatches.length; i++) {
    const p10 = normalizePhone10_(phoneMatches[i]);
    if (!p10) continue;
    if (p10 === target10) return 'match';
    if (!tollFree[p10.slice(0, 3)]) sawOtherLocalPhone = true;
  }
  return sawOtherLocalPhone ? 'conflict' : 'none';
}

function matchesBusinessIdentity_(targetText, bizName) {
  const targetClean = String(targetText || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!targetClean) return false;
  const bizTokens = getDistinctiveBizTokens_(bizName);
  if (bizTokens.length > 0) {
    return bizTokens.some(function(t) { return targetClean.indexOf(t) !== -1; });
  }
  const stems = getBrandStems_(bizName);
  return stems.some(function(st) { return targetClean.indexOf(st) !== -1; });
}

const EXCLUDED_DIRECTORY_DOMAINS_ = [
  'facebook.com', 'fb.com', 'instagram.com', 'linkedin.com', 'bbb.org', 'yelp.com', 'yelpcdn.com',
  'yellowpages.com', 'mapquest.com', 'mapq.st', 'angi.com', 'angieslist.com', 'homeadvisor.com',
  'thumbtack.com', 'porch.com', 'houzz.com', 'nextdoor.com', 'manta.com', 'chamberofcommerce.com',
  'birdeye.com', 'superpages.com', 'buildzoom.com', 'bizapedia.com', 'zoominfo.com', 'dnb.com',
  'opencorporates.com', 'expertise.com', 'threebestrated.com', 'bestprosintown.com', 'experience.com',
  'constructiondirectory.us', 'findtreeservice.com', 'treeservice.com', 'bark.com', 'networx.com',
  'homeyou.com', 'fixr.com', 'wiseintro.com', 'wisconsin.gov', 'usa.gov', 'google.com', 'youtube.com',
  'wikipedia.org', 'whitepages.com', 'spokeo.com', 'apple.com', 'alignable.com', 'hotfrog.com',
  'brownbook.net', 'cylex.us.com', 'merchantcircle.com', 'showmelocal.com', 'citysearch.com',
  'insiderpages.com', 'ezlocal.com', 'allbiz.com', 'local.com', 'ebusinesspages.com', 'cybo.com',
  'fyple.com', 'yasabe.com', 'judysbook.com', 'townplanner.com', 'oshkoshdirect.us', 'appletondirect.us'
];

function isDirectoryDomain_(rawUrlOrHost) {
  const s = String(rawUrlOrHost || '').trim().toLowerCase();
  if (!s) return false;
  const host = normalizeHost_(s);
  if (!host) return false;
  if (/(?:^|\.)[a-z0-9-]+direct\.us$/i.test(host)) return true;
  if (/\/(?:listings|directory|businesses|profile)\//i.test(s) || /\.(?:gov|edu)$/i.test(host)) return true;
  return EXCLUDED_DIRECTORY_DOMAINS_.some(function(ex) { return host === ex || host.endsWith('.' + ex); });
}

function isTrustworthySerperImage_(imgObj, bizName, siteTarget, expectedPhone) {
  const imgUrl = String((imgObj && imgObj.imageUrl) || '').trim();
  if (!imgUrl || !/^https?:\/\//i.test(imgUrl)) return false;
  const pageLink = String((imgObj && imgObj.link) || '').trim();
  const imgSource = String((imgObj && imgObj.source) || '').trim();
  const imgTitle = String((imgObj && imgObj.title) || '').trim();
  const uLower = imgUrl.toLowerCase();
  const linkLower = pageLink.toLowerCase();
  const combinedMeta = (imgTitle + ' ' + imgSource + ' ' + linkLower + ' ' + uLower).toLowerCase();

  // Reject unfetchable crawler links, directory CDNs, Street View thumbnails, and stock watermarks
  if (/(?:lookaside\.fbsbx\.com|fbsbx\.com|yelpcdn\.com|mapq\.st|streetviewpixels-pa\.googleapis\.com|shutterstock|istockphoto|gettyimages|stock\.adobe|dreamstime|vecteezy|alamy|123rf|depositphotos|freepik|wixstatic\.com\/media\/generic)/i.test(uLower)) {
    return false;
  }
  if (/(?:site is undergoing maintenance|under construction|coming soon|404 not found|domain (?:for sale|expired)|default web site page)/i.test(imgTitle)) {
    return false;
  }
  if (/\b(?:mapquest|yelp|yellow\s*pages|manta|angi|angies\s*list|homeadvisor|thumbtack|nextdoor|porch|houzz|bbb|better business bureau|birdeye|superpages|buildzoom|chamber\s*of\s*commerce|oshkoshdirect|citydirect|direct\.us|expertise|threebestrated|bestprosintown|alignable|hotfrog|cylex|brownbook|citysearch|showmelocal)\b/i.test(imgSource + ' ' + imgTitle)) {
    return false;
  }
  if (isDirectoryDomain_(imgUrl)) return false;
  if (pageLink && isDirectoryDomain_(pageLink) && !/(?:facebook\.com|fb\.com)/i.test(pageLink)) return false;
  if (/\b(?:top\s*\d+|best\s+\d+|the\s+best\s+\d+|best\s+.+\s+near)\b/i.test(imgTitle)) return false;
  if (expectedPhone && evaluateCompanyPhoneMatch_(imgTitle + ' ' + imgSource, expectedPhone) === 'conflict') return false;

  const siteHost = (siteTarget && !isDirectoryDomain_(siteTarget) && !/no website|facebook\.com|fb\.com/i.test(siteTarget))
    ? normalizeHost_(siteTarget)
    : '';
  const imgHost = normalizeHost_(imgUrl);
  const pageHost = normalizeHost_(pageLink);

  // Check for explicit third-party trade mentions not matching this business (e.g. Vick's Lawncare on a concrete site)
  const bizLower = String(bizName || '').toLowerCase();
  const foreignTradeMatch = imgTitle.match(/\b(lawncare|lawn\s*care|landscap\w*|glass|auto\s*repair|salon|restaurant|roof\w*|tree\s*service|fenc\w*|plumb\w*|hvac|heating|cooling|electric\w*|concrete|asphalt|paving|waterproof\w*|excavat\w*)\b/i);
  if (foreignTradeMatch) {
    const mentionedTrade = foreignTradeMatch[1].toLowerCase().slice(0, 4);
    const isConstructionOrFlatwork = /construct|build|contract|conc|flat|side|patio|drive|slab|mason|found|waterproof|cement|pave/i.test(bizLower);
    const matchesBizTrade = bizLower.indexOf(mentionedTrade) !== -1
      || (isConstructionOrFlatwork && /conc|cement|pave|mason|found|water|excav|asph|roof|fenc/i.test(mentionedTrade));
    if (!matchesBizTrade && !siteHost) return false;
    if (!matchesBizTrade && siteHost && pageHost !== siteHost && imgHost !== siteHost) return false;
  }

  // Require positive ownership proof:
  // 1. Hosted on / linked from the company's own verified website
  if (siteHost && ((imgHost === siteHost || imgHost.endsWith('.' + siteHost)) || (pageHost === siteHost || pageHost.endsWith('.' + siteHost)))) {
    return true;
  }
  // 2. Google Maps Business Profile photo explicitly matching company title
  if (/googleusercontent\.com\/(?:gps-cs-s|grass-cs|p\/)|lh3\.googleusercontent\.com\/places/i.test(uLower) && matchesBusinessIdentity_(combinedMeta, bizName)) {
    return true;
  }
  // 3. Verified Facebook business page matching company slug/brand
  if (pageLink && /(?:facebook\.com|fb\.com)/i.test(pageLink) && isMatchingCompanyFacebookUrl_(pageLink, bizName, imgTitle)) {
    return !/lookaside|fbsbx\.com/i.test(uLower);
  }
  // 4. Image/page domain itself owns this business brand (not a third-party directory/blog)
  const hostClean = (pageHost || imgHost).replace(/[^a-z0-9]/g, '');
  if (hostClean && matchesBusinessIdentity_(hostClean, bizName) && matchesBusinessIdentity_(imgTitle + ' ' + pageLink, bizName)) {
    return true;
  }

  return false;
}

function extractFacebookSlugInfo_(rawUrl) {
  let u = String(rawUrl || '').trim().split('?')[0].split('#')[0];
  u = u.replace(/\/+$/, '');
  const isPostOrSubpath = /\/(?:posts|photos|videos|reel|reels|story\.php|permalink\.php)\b/i.test(rawUrl);
  const pathPart = u.replace(/^https?:\/\/(?:[a-z0-9-]+\.)?(?:facebook\.com|fb\.com)/i, '');
  let slugPart = '';
  if (/^\/profile\.php/i.test(rawUrl) || /^\/\d{6,}$/.test(pathPart)) {
    return { hasNamedSlug: false, slugClean: '', slugWords: [], isPostOrSubpath: isPostOrSubpath };
  }
  const pagesM = pathPart.match(/^\/(?:pages\/category\/[^\/]+|pages|p|people|pg)\/([^\/]+)/i);
  if (pagesM) {
    slugPart = pagesM[1];
  } else {
    slugPart = pathPart.replace(/^\//, '').split('/')[0] || '';
  }
  // Strip trailing Facebook numeric page ID suffix like "-100093400957756"
  slugPart = slugPart.replace(/-\d{6,}$/, '');
  const slugWords = slugPart.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const slugClean = slugPart.toLowerCase().replace(/[^a-z0-9]/g, '');
  const hasNamedSlug = Boolean(slugClean && !/^\d+$/.test(slugClean) && slugClean !== 'profilephp');
  return { hasNamedSlug: hasNamedSlug, slugClean: slugClean, slugWords: slugWords, isPostOrSubpath: isPostOrSubpath };
}

function isMatchingCompanyFacebookUrl_(fbUrl, bizName, extraText) {
  const norm = normalizeFacebookUrl_(fbUrl);
  if (!norm) return false;
  const slugInfo = extractFacebookSlugInfo_(norm);
  if (slugInfo.hasNamedSlug) {
    if (!matchesBusinessIdentity_(slugInfo.slugClean, bizName)) {
      return false;
    }
  }
  if (extraText) {
    const emailMatches = String(extraText).match(/[a-z0-9._%+-]+@([a-z0-9.-]+\.[a-z]{2,12})/gi) || [];
    for (let i = 0; i < emailMatches.length; i++) {
      const dom = emailMatches[i].split('@')[1].toLowerCase();
      if (!FREE_EMAIL_DOMAINS_SET_[dom]) {
        const domStem = dom.split('.')[0];
        if (!matchesBusinessIdentity_(domStem, bizName)) {
          return false;
        }
      }
    }
  }
  return true;
}

function decodeHtmlAndObfuscatedEmails_(raw) {
  let s = String(raw || '');
  if (!s) return '';

  // Decode Cloudflare email protection hex strings (data-cfemail="...")
  s = s.replace(/data-cfemail=["']([a-f0-9]{6,})["']/gi, function(_, hex) {
    try {
      const r = parseInt(hex.slice(0, 2), 16);
      let decoded = '';
      for (let i = 2; i < hex.length; i += 2) {
        decoded += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ r);
      }
      return ' ' + decoded + ' ';
    } catch (e) {
      return ' ';
    }
  });

  return s
    .replace(/&#(?:x40|0*64);|&commat;|%40/gi, '@')
    .replace(/&#(?:x2e|0*46);|&period;|%2e/gi, '.')
    .replace(/([a-zA-Z0-9._%+-]+)\s*(?:\[\s*at\s*\]|\(\s*at\s*\))\s*([a-zA-Z0-9.-]+)\s*(?:\[\s*dot\s*\]|\(\s*dot\s*\))\s*([a-zA-Z]{2,12})/gi, '$1@$2.$3')
    .replace(/([a-zA-Z0-9._%+-]+)\s*(?:\[\s*at\s*\]|\(\s*at\s*\))\s*([a-zA-Z0-9.-]+\.[a-zA-Z]{2,12})/gi, '$1@$2');
}

function isValidBusinessEmail_(email, ignoredExtensions, ignoredDomains) {
  const e = String(email || '').trim().toLowerCase();
  if (!e || e.length < 6 || e.length > 80) return false;
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,12}$/i.test(e)) return false;

  const extRe = ignoredExtensions || DEFAULT_IGNORED_EMAIL_EXT_;
  const domRe = ignoredDomains || DEFAULT_IGNORED_EMAIL_DOM_;
  if (extRe.test(e) || DEFAULT_IGNORED_EMAIL_EXT_.test(e)) return false;
  if (domRe.test(e) || DEFAULT_IGNORED_EMAIL_DOM_.test(e)) return false;

  const parts = e.split('@');
  const local = parts[0] || '';
  const dom = parts[1] || '';
  const domBase = dom.split('.')[0] || '';

  if (/^\d+x\d+/i.test(e)) return false;
  if (/^[a-f0-9]{20,}$/i.test(local) || /^[a-f0-9]{16,}$/i.test(domBase)) return false;

  // Reject placeholder / repeated character / bot trap addresses like xxxx@xxxx.xxx, your@email.com, noreply@
  if (/^([a-z0-9])\1{2,}$/i.test(local) || /^([a-z0-9])\1{2,}$/i.test(domBase)) return false;
  if (/^(?:x{2,}|y{2,}|a{3,}|z{3,}|test\d*|testing|demo\d*|sample\d*|example\d*|placeholder|name|user\d*|username|yourname|youremail|myemail|someone|somebody|nobody|noreply|no-reply|donotreply|do-not-reply|mailer-daemon|postmaster|hostmaster|abuse|privacy|security)$/i.test(local)) {
    return false;
  }
  if (/^(?:xxxx+|example|test|sample|placeholder|yourdomain|yoursite|domain|email|website|mysite|companyname|businessname)$/i.test(domBase)) {
    return false;
  }
  if (/no-?reply|do-?not-?reply/i.test(local)) return false;

  return true;
}

function parseGeoTarget_(locationStr) {
  const raw = String(locationStr || CONFIG.DEFAULT_SERVICE_AREA || 'Fox Valley, WI').trim();
  const lower = raw.toLowerCase();

  let targetStateAbbr = 'WI';
  let targetStateName = 'wisconsin';

  const abbrMatch = raw.match(/(?:,\s*|\b)([A-Z]{2})\b(?:\s+\d{5})?$/);
  if (abbrMatch && US_STATES_MAP_[abbrMatch[1]]) {
    targetStateAbbr = abbrMatch[1];
    targetStateName = US_STATES_MAP_[abbrMatch[1]];
  } else {
    const abbrList = Object.keys(US_STATES_MAP_);
    for (let i = 0; i < abbrList.length; i++) {
      const code = abbrList[i];
      const full = US_STATES_MAP_[code];
      if (new RegExp('\\b' + full.replace(/\s+/g, '\\s+') + '\\b', 'i').test(lower)) {
        targetStateAbbr = code;
        targetStateName = full;
        break;
      }
    }
  }

  const cityPart = raw
    .replace(/,\s*[A-Z]{2}\b.*$/i, '')
    .replace(/\b(?:wisconsin|fox valley|fox cities|northeast wi|northeast wisconsin|and surrounding areas)\b/gi, ' ')
    .replace(/[&/()]/g, ' ')
    .trim()
    .toLowerCase();
  const cityWords = cityPart.split(/\s+/).filter(function(w) { return w.length >= 3 && w !== 'and' && w !== 'area'; });

  return {
    targetStateAbbr: targetStateAbbr,
    targetStateName: targetStateName,
    cityPhrase: cityPart,
    cityWords: cityWords
  };
}

function detectGeoAlignment_(text, geoTarget) {
  const raw = String(text || '');
  const lower = raw.toLowerCase();
  const tgtAbbr = (geoTarget && geoTarget.targetStateAbbr) || 'WI';
  const tgtName = (geoTarget && geoTarget.targetStateName) || 'wisconsin';
  const cityWords = (geoTarget && geoTarget.cityWords) || [];

  let hasTargetCityMatch = false;
  if (geoTarget && geoTarget.cityPhrase && geoTarget.cityPhrase.length >= 4 && lower.indexOf(geoTarget.cityPhrase) !== -1) {
    hasTargetCityMatch = true;
  } else if (cityWords.length) {
    hasTargetCityMatch = cityWords.some(function(cw) { return new RegExp('\\b' + cw + '\\b', 'i').test(lower); });
  }
  if (!hasTargetCityMatch && tgtAbbr === 'WI') {
    for (let i = 0; i < WI_FOX_VALLEY_CITIES_.length; i++) {
      if (new RegExp('\\b' + WI_FOX_VALLEY_CITIES_[i] + '\\b', 'i').test(lower)) {
        hasTargetCityMatch = true;
        break;
      }
    }
  }

  let hasTargetStateMatch = false;
  if (new RegExp('\\b' + tgtName + '\\b', 'i').test(lower)) hasTargetStateMatch = true;
  if (new RegExp('(?:,\\s*|\\b)' + tgtAbbr + '\\b(?:\\s+\\d{5}|\\s|$|[.,|·)])').test(raw)) hasTargetStateMatch = true;
  if (tgtAbbr === 'WI' && /\b(?:920|715|608|414|262|534)[-\s).]?\d{3}[-\s.]?\d{4}\b/.test(raw)) hasTargetStateMatch = true;
  if (tgtAbbr === 'WI' && /\b5[34]\d{3}\b/.test(raw)) hasTargetStateMatch = true;

  const conflictingStates = [];
  const stateEntries = Object.keys(US_STATES_MAP_);
  for (let i = 0; i < stateEntries.length; i++) {
    const abbr = stateEntries[i];
    const name = US_STATES_MAP_[abbr];
    if (abbr === tgtAbbr) continue;
    // Avoid false-positives on street names ("Washington Ave") and English words ("HEATING, AIR, OR PLUMBING")
    const nameSlug = name.replace(/\s+/g, '[-\\s]+');
    const hasFullOtherState = new RegExp('\\b' + nameSlug + '\\b(?!\\s+(?:st|street|ave|avenue|rd|road|blvd|dr|drive|ct|court|ln|lane)\\b)', 'i').test(lower);
    const hasCommaAbbr = new RegExp(',\\s*' + abbr + '\\b(?=\\s+\\d{5}\\b|$|[.,|·)\\-\\/])').test(raw);
    const hasZipAbbr = new RegExp('\\b' + abbr + '\\s+\\d{5}\\b').test(raw);
    if (hasFullOtherState || hasCommaAbbr || hasZipAbbr) {
      conflictingStates.push(abbr);
    }
  }

  if (tgtAbbr === 'WI') {
    const wiCodes = { '262': 1, '414': 1, '534': 1, '608': 1, '715': 1, '920': 1 };
    const tollFree = { '800': 1, '888': 1, '877': 1, '866': 1, '855': 1, '844': 1, '833': 1 };
    const phoneAreaMatches = raw.match(/(?:\(([2-9]\d{2})\)\s*\d{3}[-.\s]\d{4}|\b([2-9]\d{2})[-.\s]\d{3}[-.\s]\d{4}\b)/g) || [];
    for (let p = 0; p < phoneAreaMatches.length; p++) {
      const codeMatch = phoneAreaMatches[p].match(/\d{3}/);
      if (codeMatch) {
        const ac = codeMatch[0];
        if (!wiCodes[ac] && !tollFree[ac] && conflictingStates.indexOf('PHONE_' + ac) === -1) {
          conflictingStates.push('PHONE_' + ac);
        }
      }
    }
  }

  const hasArea920 = tgtAbbr === 'WI' && /(?:\(\s*920\s*\)\s*|\b920[-\s.])\d{3}[-\s.]\d{4}\b/.test(raw);
  const targetIsFoxValley = tgtAbbr === 'WI' && (cityWords.length === 0 || cityWords.some(function(cw) {
    return WI_FOX_VALLEY_CITIES_.some(function(fv) { return fv.indexOf(cw) !== -1; });
  }) || /fox/i.test((geoTarget && geoTarget.cityPhrase) || ''));

  const distantWiMetros = /\b(?:plover|stevens point|cambridge|cottage grove|stoughton|waunakee|verona|madison|milwaukee|waukesha|brookfield|kenosha|racine|janesville|beloit|wausau|eau claire|la crosse|west bend|sun prairie|middleton|fitchburg|sheboygan|manitowoc|watertown|beaver dam|whitewater|pewaukee|oconomowoc|menomonee falls|mequon|cedarburg|grafton|port washington|west allis|wauwatosa|oak creek)\b/i;
  const nonFvPhone = /(?:\(\s*(?:608|414|262|715|534)\s*\)\s*|\b(?:608|414|262|715|534)[-\s.])\d{3}[-\s.]\d{4}\b/.test(raw);
  const conflictingMetro = Boolean(targetIsFoxValley && !hasArea920 && !hasTargetCityMatch && (nonFvPhone || distantWiMetros.test(lower)));

  return {
    hasTargetCityMatch: hasTargetCityMatch,
    hasTargetStateMatch: hasTargetStateMatch,
    conflictingStates: conflictingStates,
    conflictingMetro: conflictingMetro
  };
}

function normalizeFacebookUrl_(rawUrl) {
  let u = String(rawUrl || '').trim().replace(/[),.;"'\]>]+$/, '');
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  if (!/https?:\/\/(?:[a-z0-9-]+\.)?(?:facebook\.com|fb\.com)\//i.test(u)) return '';

  // Reject junk non-page paths before normalization
  if (/facebook\.com\/(?:groups|events|marketplace|watch|reel|reels|stories|gaming|login|help|policies|privacy|legal|ads|business|developers|sharer(?:\.php)?|share(?:\.php)?|plugins?|tr|dialog|hashtag|search|photo\.php|video\.php)(?:\/|$|\?)/i.test(u)) {
    return '';
  }

  // Unwrap l.facebook.com/l.php?u=... redirect links if seen
  const lMatch = u.match(/[?&]u=([^&]+)/i);
  if (/l\.facebook\.com\/l\.php/i.test(u) && lMatch) {
    try { u = decodeURIComponent(lMatch[1]); } catch (e) {}
  }

  // Standardize mobile/web subdomain to www.facebook.com
  u = u.replace(/^https?:\/\/(?:m|mbasic|mobile|touch|web)\.(facebook\.com)/i, 'https://www.$1');
  u = u.replace(/^http:\/\/(www\.)?facebook\.com/i, 'https://www.facebook.com');
  u = u.replace(/^https:\/\/facebook\.com/i, 'https://www.facebook.com');

  const pathPart = u.replace(/^https?:\/\/(?:www\.)?(?:facebook\.com|fb\.com)/i, '');
  if (!pathPart || pathPart === '/') return '';

  // Reject raw personal ID posts like /100057474249553/posts/... (wrong-state post spam source)
  if (/^\/\d{6,}\/(?:posts|photos|videos)\//i.test(pathPart)) return '';

  // Preserve /profile.php?id=... without tracking noise
  if (/^\/profile\.php/i.test(pathPart)) {
    const idMatch = pathPart.match(/[?&]id=(\d+)/i);
    return idMatch ? ('https://www.facebook.com/profile.php?id=' + idMatch[1]) : '';
  }

  // Strip query parameters on standard page paths
  let cleanPath = pathPart.split('?')[0].split('#')[0];

  // Normalize sub-tabs back to clean page root for named/pages/p URLs
  cleanPath = cleanPath.replace(/\/(?:posts|photos|videos|about|reviews|mentions|reels)\b.*$/i, '');
  cleanPath = cleanPath.replace(/\/+$/, '');
  if (!cleanPath || cleanPath === '/' || /^\/(?:pages|p|people|pg)$/i.test(cleanPath)) return '';

  return 'https://www.facebook.com' + cleanPath;
}

function scoreFacebookCandidate_(rawUrl, ctx) {
  const meta = ctx || {};
  const rawOrigUrl = String(rawUrl || '');
  const normUrl = normalizeFacebookUrl_(rawOrigUrl);
  if (!normUrl) return { url: '', score: -1000 };

  const bizName = String(meta.bizName || '').trim();
  const title = String(meta.title || '').trim();
  const snippet = String(meta.snippet || '').trim();
  const geoTarget = parseGeoTarget_(meta.location || CONFIG.DEFAULT_SERVICE_AREA);

  const bizTokens = getDistinctiveBizTokens_(bizName);
  const slugInfo = extractFacebookSlugInfo_(normUrl);
  const isPostOrig = /\/(?:posts|photos|videos|reel|reels|story\.php|permalink\.php)\b/i.test(rawOrigUrl);

  // CRITICAL: Reject cross-company Facebook links!
  // 1) If URL has a named page slug (e.g. /duelconcreteconstruction or /p/Asphalt-Paving-Experts-...), the SLUG ITSELF must match our company identity!
  // 2) Never strip a /posts/ or /photos/ URL back to a root page unless the slug actually matches our business!
  // 3) Reject if snippet/title contains a different company's custom email domain (e.g. lizzie@duelconcrete.com for Vienola Concrete)!
  if (meta.sourceType !== 'website') {
    if (slugInfo.hasNamedSlug) {
      if (!matchesBusinessIdentity_(slugInfo.slugClean, bizName)) {
        return { url: '', score: -1000 };
      }
    } else if (isPostOrig) {
      return { url: '', score: -1000 };
    } else if (!matchesBusinessIdentity_(title, bizName)) {
      return { url: '', score: -1000 };
    }
    if (!isMatchingCompanyFacebookUrl_(normUrl, bizName, title + ' ' + snippet)) {
      return { url: '', score: -1000 };
    }
  } else if (slugInfo.hasNamedSlug && bizName && !matchesBusinessIdentity_(slugInfo.slugClean, bizName)) {
    // Even on a website link, ensure it isn't linking to an unrelated Facebook page slug when distinctive tokens exist
    if (bizTokens.length > 0 && !matchesBusinessIdentity_(slugInfo.slugClean, bizName)) {
      return { url: '', score: -1000 };
    }
  }

  const titleAndSlug = (title + ' ' + slugInfo.slugClean).toLowerCase().replace(/[^a-z0-9]/g, '');
  let titleMatches = 0;
  for (let i = 0; i < bizTokens.length; i++) {
    if (titleAndSlug.indexOf(bizTokens[i]) !== -1) titleMatches++;
  }
  if (bizTokens.length === 0 && matchesBusinessIdentity_(titleAndSlug, bizName)) {
    titleMatches = 1;
  }

  // Never accept an unrelated Facebook page whose title and slug share zero tokens/identity with the business
  if (meta.sourceType !== 'website' && !matchesBusinessIdentity_(titleAndSlug, bizName)) {
    return { url: '', score: -1000 };
  }

  const combinedText = [normUrl, title, snippet].join(' ');
  const phoneMatchStatus = evaluateCompanyPhoneMatch_(combinedText, meta.phone || '');
  if (phoneMatchStatus === 'conflict') {
    return { url: '', score: -1000 };
  }
  const geoAll = detectGeoAlignment_(combinedText, geoTarget);
  const geoTitle = detectGeoAlignment_(title + ' ' + normUrl, geoTarget);

  // Reject out-of-state or wrong-WI-metro Facebook pages (e.g., Madison SD, Ohio, Texas, or 608 Cambridge vs 920 Fox Valley)
  if (geoAll.conflictingStates.length > 0 && !(geoTitle.conflictingStates.length === 0 && (geoAll.hasTargetCityMatch || geoTitle.hasTargetStateMatch))) {
    return { url: '', score: -1000 };
  }
  if (geoTitle.conflictingStates.length > 0) {
    return { url: '', score: -1000 };
  }
  if ((geoAll.conflictingMetro || geoTitle.conflictingMetro) && !geoAll.hasTargetCityMatch) {
    return { url: '', score: -1000 };
  }

  let score = meta.sourceType === 'website' ? 60 : 20;
  score += Math.min(titleMatches, 3) * 25;
  if (slugInfo.hasNamedSlug && matchesBusinessIdentity_(slugInfo.slugClean, bizName)) score += 35;
  if (phoneMatchStatus === 'match') score += 40;
  if (geoAll.hasTargetCityMatch) score += 50;
  if (geoAll.hasTargetStateMatch) score += 35;
  if (/\/profile\.php\?id=/i.test(normUrl)) score -= 15;

  // For search-discovered Facebook results, require local state/city proof
  const hasGeoProof = geoAll.hasTargetCityMatch || geoAll.hasTargetStateMatch;
  if (meta.sourceType !== 'website' && !hasGeoProof) {
    return { url: '', score: -200 };
  }

  return { url: normUrl, score: score };
}

function scoreEmailCandidate_(email, ctx) {
  const e = String(email || '').trim().toLowerCase();
  if (!isValidBusinessEmail_(e)) return -1000;

  const meta = ctx || {};
  const parts = e.split('@');
  const local = parts[0] || '';
  const dom = parts[1] || '';
  const domNoTld = dom.replace(/\.[a-z]{2,12}$/i, '').replace(/[^a-z0-9]/g, '');
  const localClean = local.replace(/[^a-z0-9]/g, '');

  const isFreeMail = Boolean(FREE_EMAIL_DOMAINS_SET_[dom]);
  const bizName = String(meta.bizName || '').trim();
  const bizTokens = getDistinctiveBizTokens_(bizName);
  const websiteHost = String(meta.websiteHost || '').toLowerCase().replace(/^www\./, '');
  const sourceType = meta.sourceType || 'organic_snippet';
  const contextText = String(meta.contextText || '');
  const titleText = String(meta.title || '');
  const linkText = String(meta.link || '');
  const geoTarget = parseGeoTarget_(meta.location || CONFIG.DEFAULT_SERVICE_AREA);

  // Detect out-of-state suffix glued directly onto custom domain (e.g., a1treeservicect.com when target is WI)
  if (!isFreeMail && bizTokens.length) {
    const domLetters = dom.split('.')[0].toLowerCase();
    const tgtLower = geoTarget.targetStateAbbr.toLowerCase();
    const otherAbbrs = Object.keys(US_STATES_MAP_);
    for (let s = 0; s < otherAbbrs.length; s++) {
      const ab = otherAbbrs[s].toLowerCase();
      if (ab === tgtLower) continue;
      if (domLetters.length > 5 && domLetters.endsWith(ab)) {
        // Check if removing the 2-letter state abbr leaves the company slug and Wisconsin wasn't explicitly confirmed in link+title
        const stem = domLetters.slice(0, -2);
        const matchesStem = bizTokens.some(function(t) { return stem.indexOf(t) !== -1; });
        const titleGeo = detectGeoAlignment_(titleText + ' ' + linkText, geoTarget);
        if (matchesStem && titleGeo.conflictingStates.indexOf(otherAbbrs[s]) !== -1) {
          return -1000;
        }
        if (matchesStem && !titleGeo.hasTargetCityMatch && !titleGeo.hasTargetStateMatch) {
          return -1000;
        }
      }
    }
  }

  let tokenHitsInEmail = 0;
  if (bizTokens.length > 0) {
    for (let i = 0; i < bizTokens.length; i++) {
      const tk = bizTokens[i];
      if (localClean.indexOf(tk) !== -1 || (!isFreeMail && domNoTld.indexOf(tk) !== -1)) {
        tokenHitsInEmail++;
      }
    }
  } else {
    // Generic/geo names (e.g. "Fox Valley Asphalt Solutions") must match multi-word brand stem, never a single trade word
    const brandStems = getBrandStems_(bizName);
    if (brandStems.some(function(st) { return localClean.indexOf(st) !== -1 || (!isFreeMail && domNoTld.indexOf(st) !== -1); })) {
      tokenHitsInEmail = 1;
    }
  }

  const matchesWebsiteHost = Boolean(websiteHost && !isFreeMail && (dom === websiteHost || dom.endsWith('.' + websiteHost) || websiteHost.endsWith('.' + dom)));

  let score = 0;
  if (sourceType === 'website') {
    score = 90;
    if (meta.isMailto) score += 25;
    if (matchesWebsiteHost) score += 25;
    if (tokenHitsInEmail > 0) score += 15;
    if (/^(?:info|contact|office|estimates?|quotes?|sales|service|support|hello|team)$/i.test(local)) score += 20;
    if (/^(?:webmaster|hostmaster|postmaster|admin)$/i.test(local)) score -= 25;
    return score;
  }

  if (meta.conflictedEmails && meta.conflictedEmails[e] && !(meta.matchedPhoneEmails && meta.matchedPhoneEmails[e]) && !matchesWebsiteHost) {
    return -1000;
  }

  // Web search sources (AI Overview, Knowledge Graph, Organic Snippets) require strict anti-competitor, phone & geo validation
  const emailPhoneStatus = evaluateCompanyPhoneMatch_(titleText + ' ' + contextText, meta.phone || '');
  if (emailPhoneStatus === 'conflict' && !matchesWebsiteHost) {
    return -1000;
  }
  const windowGeo = detectGeoAlignment_(titleText + ' ' + contextText + ' ' + linkText, geoTarget);
  if (windowGeo.conflictingStates.length > 0 && !windowGeo.hasTargetCityMatch && !matchesWebsiteHost) {
    return -1000;
  }
  if (windowGeo.conflictingMetro && !windowGeo.hasTargetCityMatch && !matchesWebsiteHost) {
    return -1000;
  }
  if (sourceType === 'organic_snippet' && !windowGeo.hasTargetCityMatch && !windowGeo.hasTargetStateMatch && !matchesWebsiteHost) {
    return -200;
  }

  const combinedMetaLower = (titleText + ' ' + contextText).toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  let bizMentionCount = 0;
  for (let i = 0; i < bizTokens.length; i++) {
    if (combinedMetaLower.indexOf(bizTokens[i]) !== -1) bizMentionCount++;
  }
  if (bizTokens.length === 0 && matchesBusinessIdentity_(combinedMetaLower, bizName)) {
    bizMentionCount = 1;
  }

  const titleLowerClean = titleText.toLowerCase().replace(/[^a-z0-9]/g, '');
  let titleBizHits = 0;
  for (let i = 0; i < bizTokens.length; i++) {
    if (titleLowerClean.indexOf(bizTokens[i]) !== -1) titleBizHits++;
  }
  if (bizTokens.length === 0 && matchesBusinessIdentity_(titleLowerClean, bizName)) {
    titleBizHits = 1;
  }

  if (sourceType === 'ai_overview' || sourceType === 'knowledge_graph' || sourceType === 'answer_box') {
    if (bizMentionCount === 0 && tokenHitsInEmail === 0 && !matchesWebsiteHost) {
      return -500;
    }
    score = 65;
  } else {
    score = 20;
  }

  if (matchesWebsiteHost) score += 60;
  if (emailPhoneStatus === 'match') score += 45;
  if (tokenHitsInEmail > 0) score += Math.min(tokenHitsInEmail, 2) * 35;
  if (titleBizHits > 0 && windowGeo.conflictingStates.length === 0) score += 30;
  if (windowGeo.hasTargetCityMatch) score += 25;
  else if (windowGeo.hasTargetStateMatch) score += 15;

  // Reject custom-domain emails from search snippets when neither domain nor prefix shares a token with bizName/websiteHost
  if (!isFreeMail && !matchesWebsiteHost && tokenHitsInEmail === 0) {
    return -200;
  }

  // For free-mail addresses (@gmail, @yahoo, @hotmail, @peoplepc) without business token inside the email address itself,
  // never trust ungrounded AI-Overview-only guesses or pure organic directory table dumps without AI Overview / KG grounding
  if (isFreeMail && tokenHitsInEmail === 0 && !matchesWebsiteHost) {
    const isGroundedInOrganic = Boolean(meta.groundedEmails && meta.groundedEmails[e]);
    if (sourceType === 'ai_overview') {
      if (!isGroundedInOrganic) return -500;
    } else if (sourceType !== 'knowledge_graph') {
      // For organic_snippet / answer_box, require explicit single-page ownership (never multi-company PDF/directory lists)
      // AND require that NO unrelated company phone/city sits closer than the target business
      if (!meta.groundedEmails || !(titleBizHits >= Math.min(bizTokens.length, 2) && titleText.toLowerCase().indexOf(bizTokens[0] || '') !== -1 && (websiteHost || contextText.toLowerCase().indexOf(bizName.toLowerCase()) !== -1))) {
        return -200;
      }
      if (/gov\.|forum|petition|memo|housing|board|minutes|pdf/i.test(titleText + ' ' + linkText + ' ' + contextText)) {
        return -500;
      }
    }
    const preWindow = contextText.slice(Math.max(0, Math.floor(contextText.length / 2) - 180), Math.ceil(contextText.length / 2) + 80).toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
    const nearBizHit = bizTokens.length > 0
      ? bizTokens.some(function(t) { return preWindow.indexOf(t) !== -1; })
      : matchesBusinessIdentity_(preWindow, bizName);
    const hasLocalGeo = windowGeo.hasTargetCityMatch || windowGeo.hasTargetStateMatch;
    if (windowGeo.conflictingStates.length > 0 || !hasLocalGeo || !nearBizHit) {
      return -200;
    }
    const dedicatedPageMatch = (sourceType === 'ai_overview' || sourceType === 'knowledge_graph')
      ? (bizMentionCount > 0)
      : (titleBizHits > 0);
    if (!dedicatedPageMatch) return -200;
  }

  if (/^(?:info|contact|office|estimates?|quotes?|sales|service|hello)$/i.test(local)) score += 15;
  if (/^(?:webmaster|hostmaster|admin)$/i.test(local)) score -= 25;

  return score;
}

function selectBestEmailFromSources_(sources, ctx) {
  const emailRegex = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12}/g;
  const mailtoRegex = /mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12})/gi;
  const bestByEmail = {};
  const groundedEmails = {};
  const conflictedEmails = {};
  const matchedPhoneEmails = {};
  const groundingPool = (sources || []).concat((ctx && Array.isArray(ctx.extraGroundingSources)) ? ctx.extraGroundingSources : []);

  // Pre-collect clean grounded emails AND phone-conflicted emails from non-AI-Overview sources
  for (let sIdx = 0; sIdx < groundingPool.length; sIdx++) {
    const src = groundingPool[sIdx];
    if (!src || !src.text || src.sourceType === 'ai_overview') continue;
    const dec = decodeHtmlAndObfuscatedEmails_(src.text);
    const srcFull = [src.title || '', src.link || '', dec].join(' ');
    const srcPhoneStatus = evaluateCompanyPhoneMatch_(srcFull, ctx && ctx.phone ? ctx.phone : '');
    const srcIdentityOk = src.sourceType === 'website' || matchesBusinessIdentity_(srcFull, ctx && ctx.bizName ? ctx.bizName : '');
    const hits = dec.match(emailRegex) || [];
    for (let h = 0; h < hits.length; h++) {
      const em = hits[h].trim().toLowerCase();
      if (srcPhoneStatus === 'conflict') {
        conflictedEmails[em] = true;
      } else if (srcPhoneStatus === 'match') {
        matchedPhoneEmails[em] = true;
      }
      if (srcPhoneStatus !== 'conflict' && srcIdentityOk) {
        groundedEmails[em] = true;
      }
    }
  }

  const enrichedCtx = Object.assign({}, ctx, {
    groundedEmails: groundedEmails,
    conflictedEmails: conflictedEmails,
    matchedPhoneEmails: matchedPhoneEmails
  });

  for (let sIdx = 0; sIdx < (sources || []).length; sIdx++) {
    const src = sources[sIdx];
    if (!src || !src.text) continue;
    const decoded = decodeHtmlAndObfuscatedEmails_(src.text);

    // Check explicit mailto: occurrences first
    mailtoRegex.lastIndex = 0;
    let mMatch;
    while ((mMatch = mailtoRegex.exec(decoded)) !== null) {
      const candidate = mMatch[1].trim().toLowerCase();
      const idx = mMatch.index;
      const winStart = Math.max(0, idx - 220);
      const winEnd = Math.min(decoded.length, idx + 220);
      const sc = scoreEmailCandidate_(candidate, Object.assign({}, enrichedCtx, {
        sourceType: src.sourceType || 'organic_snippet',
        title: src.title || '',
        link: src.link || '',
        contextText: decoded.slice(winStart, winEnd),
        isMailto: true
      }));
      if (sc >= 50 && (!bestByEmail[candidate] || sc > bestByEmail[candidate].score)) {
        bestByEmail[candidate] = { email: candidate, score: sc, sourceType: src.sourceType || 'organic_snippet' };
      }
    }

    emailRegex.lastIndex = 0;
    let match;
    while ((match = emailRegex.exec(decoded)) !== null) {
      const candidate = match[0].trim().toLowerCase();
      const idx = match.index;
      const winStart = Math.max(0, idx - 220);
      const winEnd = Math.min(decoded.length, idx + 220);
      const sc = scoreEmailCandidate_(candidate, Object.assign({}, enrichedCtx, {
        sourceType: src.sourceType || 'organic_snippet',
        title: src.title || '',
        link: src.link || '',
        contextText: decoded.slice(winStart, winEnd),
        isMailto: false
      }));
      if (sc >= 50 && (!bestByEmail[candidate] || sc > bestByEmail[candidate].score)) {
        bestByEmail[candidate] = { email: candidate, score: sc, sourceType: src.sourceType || 'organic_snippet' };
      }
    }
  }

  let winner = null;
  const keys = Object.keys(bestByEmail);
  for (let k = 0; k < keys.length; k++) {
    const item = bestByEmail[keys[k]];
    if (!winner || item.score > winner.score) {
      winner = item;
    }
  }
  return winner;
}

function extractSerpApiTextRecursive_(node, outArr) {
  if (!node) return;
  if (typeof node === 'string') {
    if (node.trim()) outArr.push(node.trim());
    return;
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) extractSerpApiTextRecursive_(node[i], outArr);
    return;
  }
  if (typeof node === 'object') {
    const priorityKeys = ['text', 'snippet', 'title', 'answer', 'markdown', 'list', 'text_blocks', 'items', 'description'];
    for (let p = 0; p < priorityKeys.length; p++) {
      if (node[priorityKeys[p]] !== undefined) {
        extractSerpApiTextRecursive_(node[priorityKeys[p]], outArr);
      }
    }
    const keys = Object.keys(node);
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      if (priorityKeys.indexOf(key) !== -1 || key === 'serpapi_link' || key === 'link' || key === 'thumbnail' || key === 'search_metadata') continue;
      extractSerpApiTextRecursive_(node[key], outArr);
    }
  }
}

function fetchSerpApiGoogleEmailAndFb_(serpApiKey, query, ctx) {
  const out = { emailSources: [], fbCandidates: [] };
  if (!serpApiKey || !query) return out;

  try {
    const endpoint = 'https://serpapi.com/search.json?engine=google&q=' + encodeURIComponent(query) + '&gl=us&hl=en&api_key=' + encodeURIComponent(serpApiKey);
    const resp = UrlFetchApp.fetch(endpoint, { method: 'get', muteHttpExceptions: true });
    if (resp.getResponseCode() < 200 || resp.getResponseCode() >= 300) return out;

    const data = JSON.parse(resp.getContentText());

    if (data.ai_overview) {
      let aio = data.ai_overview;
      if (!aio.text_blocks && aio.serpapi_link) {
        try {
          const aioUrl = aio.serpapi_link + (aio.serpapi_link.indexOf('api_key=') === -1 ? '&api_key=' + encodeURIComponent(serpApiKey) : '');
          const aioResp = UrlFetchApp.fetch(aioUrl, { method: 'get', muteHttpExceptions: true });
          if (aioResp.getResponseCode() >= 200 && aioResp.getResponseCode() < 300) {
            aio = JSON.parse(aioResp.getContentText());
          }
        } catch (e) {}
      }
      const aioChunks = [];
      extractSerpApiTextRecursive_(aio.text_blocks || aio, aioChunks);
      const aioText = aioChunks.join(' ');
      if (aioText) {
        out.emailSources.push({ text: aioText, sourceType: 'ai_overview', title: ctx.bizName || '' });
      }
    }

    if (data.answer_box) {
      const abChunks = [];
      extractSerpApiTextRecursive_(data.answer_box, abChunks);
      if (abChunks.length) {
        out.emailSources.push({ text: abChunks.join(' '), sourceType: 'answer_box', title: ctx.bizName || '' });
      }
    }

    if (data.knowledge_graph) {
      const kgChunks = [];
      extractSerpApiTextRecursive_(data.knowledge_graph, kgChunks);
      if (kgChunks.length) {
        out.emailSources.push({ text: kgChunks.join(' '), sourceType: 'knowledge_graph', title: data.knowledge_graph.title || ctx.bizName || '' });
      }
    }

    const organic = Array.isArray(data.organic_results) ? data.organic_results : [];
    for (let i = 0; i < organic.length; i++) {
      const item = organic[i];
      const link = item.link || '';
      const title = item.title || '';
      const snippet = item.snippet || '';
      if (snippet || title) {
        out.emailSources.push({ text: title + ' ' + snippet, sourceType: 'organic_snippet', title: title, link: link });
      }
      if (/facebook\.com\//i.test(link)) {
        out.fbCandidates.push({ link: link, title: title, snippet: snippet, sourceType: 'organic' });
      }
    }
  } catch (err) {}

  return out;
}

function collectSerperSearchSignals_(serperKey, searchQuery, excludeDomains, bizTokens, bizName, targetGeo, opts) {
  const signalOpts = opts || {};
  const allowWebsiteDiscovery = signalOpts.allowWebsiteDiscovery !== false;
  const collected = {
    organic: [],
    emailSources: [],
    fbCandidates: [],
    socials: { instagram: '', linkedin: '', bbb: '', yelp: '' },
    discoveredWebsite: '',
    knowledgeGraph: null,
    snippets: []
  };
  if (!serperKey || !searchQuery) return collected;

  try {
    const resp = UrlFetchApp.fetch('https://google.serper.dev/search', {
      method: 'post',
      contentType: 'application/json',
      headers: { 'X-API-KEY': serperKey },
      payload: JSON.stringify({ q: searchQuery, gl: 'us', hl: 'en', num: 10 }),
      muteHttpExceptions: true
    });
    if (resp.getResponseCode() < 200 || resp.getResponseCode() >= 300) return collected;

    const data = JSON.parse(resp.getContentText());

    const expectedPhone = signalOpts.phone || '';

    if (data.answerBox) {
      const abChunks = [];
      extractSerpApiTextRecursive_(data.answerBox, abChunks);
      if (abChunks.length) {
        const abText = abChunks.join(' ');
        if (evaluateCompanyPhoneMatch_(abText, expectedPhone) !== 'conflict') {
          collected.emailSources.push({ text: abText, sourceType: 'answer_box', title: bizName });
        }
      }
    }

    if (data.knowledgeGraph) {
      const kgChunks = [];
      extractSerpApiTextRecursive_(data.knowledgeGraph, kgChunks);
      const kgPhoneText = [data.knowledgeGraph.phoneNumber || '', kgChunks.join(' ')].join(' ');
      const kgPhoneStatus = evaluateCompanyPhoneMatch_(kgPhoneText, expectedPhone);
      if (kgPhoneStatus !== 'conflict') {
        collected.knowledgeGraph = data.knowledgeGraph;
        if (kgChunks.length) {
          collected.emailSources.push({ text: kgChunks.join(' '), sourceType: 'knowledge_graph', title: data.knowledgeGraph.title || bizName });
        }
        if (data.knowledgeGraph.website) {
          const kgHost = normalizeHost_(data.knowledgeGraph.website);
          const isDirKg = (excludeDomains || []).some(function(ex) { return kgHost === ex || kgHost.endsWith('.' + ex); });
          if (/facebook\.com\//i.test(data.knowledgeGraph.website)) {
            collected.fbCandidates.push({ link: data.knowledgeGraph.website, title: data.knowledgeGraph.title || bizName, snippet: data.knowledgeGraph.type || '', sourceType: 'knowledge_graph' });
          } else if (kgHost && !isDirKg) {
            collected.discoveredWebsite = data.knowledgeGraph.website;
          }
        }
      }
    }

    if (Array.isArray(data.peopleAlsoAsk)) {
      for (let p = 0; p < data.peopleAlsoAsk.length; p++) {
        const paa = data.peopleAlsoAsk[p];
        if (paa && paa.snippet) {
          collected.emailSources.push({ text: (paa.question || '') + ' ' + paa.snippet, sourceType: 'answer_box', title: bizName });
        }
      }
    }

    const organic = Array.isArray(data.organic) ? data.organic : [];
    collected.organic = organic;
    for (let i = 0; i < organic.length; i++) {
      const item = organic[i];
      const link = item.link || '';
      const rawTitle = item.title || '';
      const titleLower = rawTitle.toLowerCase();
      const snippet = item.snippet || '';
      if (snippet) collected.snippets.push(snippet);

      collected.emailSources.push({
        text: rawTitle + ' ' + snippet,
        sourceType: 'organic_snippet',
        title: rawTitle,
        link: link
      });

      if (/facebook\.com\//i.test(link)) {
        collected.fbCandidates.push({ link: link, title: rawTitle, snippet: snippet, sourceType: 'organic' });
      } else if (/instagram\.com\/[a-zA-Z0-9._-]+/i.test(link) && !collected.socials.instagram) {
        collected.socials.instagram = link;
      } else if (/linkedin\.com\/(?:company|in)\/[a-zA-Z0-9._-]+/i.test(link) && !collected.socials.linkedin) {
        collected.socials.linkedin = link;
      } else if (/bbb\.org\//i.test(link) && !collected.socials.bbb) {
        collected.socials.bbb = link;
      } else if (/yelp\.com\/biz\//i.test(link) && !collected.socials.yelp) {
        collected.socials.yelp = link;
      } else if (allowWebsiteDiscovery && !collected.discoveredWebsite && /^https?:\/\//i.test(link)) {
        const host = link.toLowerCase().replace(/^https?:\/\/(www\.)?/i, '').split('/')[0];
        const isDir = /\.(?:gov|edu)$/i.test(host)
          || /\/(?:listings|directory|businesses|profile)\//i.test(link)
          || (excludeDomains || []).some(function(ex) { return host === ex || host.endsWith('.' + ex); });
        const hostClean = host.replace(/[^a-z0-9]/g, '');
        const itemGeo = detectGeoAlignment_(rawTitle + ' ' + snippet, targetGeo);
        const matchesName = matchesBusinessIdentity_(hostClean, bizName);
        const itemPhoneStatus = evaluateCompanyPhoneMatch_(rawTitle + ' ' + snippet, expectedPhone);
        const hasGeoProof = itemGeo.hasTargetCityMatch || itemGeo.hasTargetStateMatch;
        const notWrongState = !(itemGeo.conflictingStates.length > 0 && !itemGeo.hasTargetCityMatch && !itemGeo.hasTargetStateMatch);
        const notWrongMetro = !(itemGeo.conflictingMetro && !itemGeo.hasTargetCityMatch);
        if (!isDir && matchesName && itemPhoneStatus !== 'conflict' && hasGeoProof && notWrongState && notWrongMetro) {
          collected.discoveredWebsite = link.split('#')[0];
        }
      }
    }
  } catch (err) {}

  return collected;
}

function discoverContactAndSocials_(bizName, cityOrArea, websiteOrDomain, opts) {
  const options = opts || {};
  const expectedPhone = options.phone || '';
  const props = PropertiesService.getScriptProperties();
  const serperKey = options.serperKey !== undefined ? options.serperKey : (props.getProperty('SERPER_API_KEY') || props.getProperty('OUTSCRAPER_API_KEY') || '');
  const serpApiKey = options.serpApiKey !== undefined ? options.serpApiKey : (props.getProperty('SERPAPI_API_KEY') || '');
  const allowSerpApiAiOverview = options.allowSerpApiAiOverview !== false;

  const excludedDirectoryDomains = EXCLUDED_DIRECTORY_DOMAINS_;

  const bizTokens = getDistinctiveBizTokens_(bizName);
  const geoTarget = parseGeoTarget_(cityOrArea || CONFIG.DEFAULT_SERVICE_AREA);
  const cleanCityLabel = (geoTarget.cityWords.length && !/fox|valley|northeast/i.test(geoTarget.cityPhrase))
    ? (geoTarget.cityPhrase.replace(/\b\w/g, function(c) { return c.toUpperCase(); }) + ', ' + geoTarget.targetStateAbbr)
    : geoTarget.targetStateName.replace(/\b\w/g, function(c) { return c.toUpperCase(); });
  const websiteHost = (websiteOrDomain && !/no website|facebook\.com|fb\.com/i.test(websiteOrDomain) && !isDirectoryDomain_(websiteOrDomain))
    ? normalizeHost_(websiteOrDomain)
    : '';

  const out = {
    discoveredWebsite: '',
    discoveredEmail: isValidBusinessEmail_(options.existingEmail || '') ? String(options.existingEmail).trim().toLowerCase() : '',
    emailSource: options.existingEmail && isValidBusinessEmail_(options.existingEmail) ? 'existing' : '',
    socials: {
      facebook: '',
      instagram: '',
      linkedin: '',
      bbb: '',
      yelp: ''
    },
    knowledgeGraph: null,
    snippets: [],
    kgImageUrl: ''
  };

  if (options.existingFacebook) {
    const scoredPreFb = scoreFacebookCandidate_(options.existingFacebook, {
      bizName: bizName,
      location: cityOrArea || CONFIG.DEFAULT_SERVICE_AREA,
      phone: expectedPhone,
      title: bizName,
      snippet: cleanCityLabel,
      sourceType: 'organic'
    });
    if (scoredPreFb.url && scoredPreFb.score >= 45) {
      out.socials.facebook = scoredPreFb.url;
    }
  }

  const emailSources = [];
  const fbCandidates = [];

  // Stage 2: Primary Serper web search
  if (serperKey && bizName) {
    const pass1 = collectSerperSearchSignals_(serperKey, '"' + bizName + '" ' + cleanCityLabel, excludedDirectoryDomains, bizTokens, bizName, geoTarget, { phone: expectedPhone });
    if (pass1.discoveredWebsite && !out.discoveredWebsite) out.discoveredWebsite = pass1.discoveredWebsite;
    if (pass1.knowledgeGraph) {
      out.knowledgeGraph = pass1.knowledgeGraph;
      if (pass1.knowledgeGraph.imageUrl) out.kgImageUrl = pass1.knowledgeGraph.imageUrl;
    }
    if (pass1.snippets.length) out.snippets.push(...pass1.snippets);
    ['instagram', 'linkedin', 'bbb', 'yelp'].forEach(function(k) {
      if (pass1.socials[k] && !out.socials[k]) out.socials[k] = pass1.socials[k];
    });
    emailSources.push(...pass1.emailSources);
    fbCandidates.push(...pass1.fbCandidates);

    const activeHost = websiteHost || normalizeHost_(out.discoveredWebsite);

    // Evaluate Stage 2 email right away before firing extra queries
    if (!out.discoveredEmail && emailSources.length) {
      const winner1 = selectBestEmailFromSources_(emailSources, { bizName: bizName, websiteHost: activeHost, location: cleanCityLabel, phone: expectedPhone });
      if (winner1 && winner1.email) {
        out.discoveredEmail = winner1.email;
        out.emailSource = 'serper_' + winner1.sourceType;
      }
    }

    // Score Stage 2 Facebook candidates right away
    let bestFbScore = -1;
    for (let i = 0; i < fbCandidates.length; i++) {
      const scored = scoreFacebookCandidate_(fbCandidates[i].link, {
        bizName: bizName,
        location: cleanCityLabel,
        phone: expectedPhone,
        title: fbCandidates[i].title,
        snippet: fbCandidates[i].snippet,
        sourceType: fbCandidates[i].sourceType
      });
      if (scored.url && scored.score > bestFbScore && scored.score >= 60) {
        bestFbScore = scored.score;
        out.socials.facebook = scored.url;
      }
    }

    // Stage 3A: Targeted unquoted Serper email search if email still missing
    if (!out.discoveredEmail) {
      const cityTokenStr = geoTarget.cityWords.length ? geoTarget.cityWords.join(' ') + ' ' + geoTarget.targetStateAbbr : geoTarget.targetStateName;
      const emailQ = activeHost
        ? (bizName + ' ' + cityTokenStr + ' email OR site:' + activeHost)
        : (bizName + ' ' + cityTokenStr + ' email');
      const passEmail = collectSerperSearchSignals_(serperKey, emailQ, excludedDirectoryDomains, bizTokens, bizName, geoTarget, { allowWebsiteDiscovery: false, phone: expectedPhone });
      if (passEmail.snippets.length) {
        passEmail.snippets.forEach(function(s) {
          if (out.snippets.indexOf(s) === -1) out.snippets.push(s);
        });
      }
      fbCandidates.push(...passEmail.fbCandidates);
      emailSources.push(...passEmail.emailSources);
      const winner2 = selectBestEmailFromSources_(emailSources, {
        bizName: bizName,
        websiteHost: websiteHost || normalizeHost_(out.discoveredWebsite),
        location: cleanCityLabel,
        phone: expectedPhone
      });
      if (winner2 && winner2.email) {
        out.discoveredEmail = winner2.email;
        out.emailSource = 'serper_email_' + winner2.sourceType;
      }
    }

    // Stage 3B: Targeted Facebook page search (state-filtered) if verified WI Facebook page still missing
    if (!out.socials.facebook) {
      const stateTitle = geoTarget.targetStateName.replace(/\b\w/g, function(c) { return c.toUpperCase(); });
      const fbQuery = 'site:facebook.com "' + bizName + '" ' + stateTitle;
      const passFb = collectSerperSearchSignals_(serperKey, fbQuery, excludedDirectoryDomains, bizTokens, bizName, geoTarget, { allowWebsiteDiscovery: false, phone: expectedPhone });
      const allFbCands = fbCandidates.concat(passFb.fbCandidates);
      for (let i = 0; i < allFbCands.length; i++) {
        const scored = scoreFacebookCandidate_(allFbCands[i].link, {
          bizName: bizName,
          location: cleanCityLabel,
          phone: expectedPhone,
          title: allFbCands[i].title,
          snippet: allFbCands[i].snippet,
          sourceType: allFbCands[i].sourceType
        });
        if (scored.url && scored.score > bestFbScore && scored.score >= 60) {
          bestFbScore = scored.score;
          out.socials.facebook = scored.url;
        }
      }
      if (passFb.emailSources.length) {
        emailSources.push(...passFb.emailSources);
      }
      if (!out.discoveredEmail && passFb.emailSources.length) {
        const winnerFbEmail = selectBestEmailFromSources_(passFb.emailSources, {
          bizName: bizName,
          websiteHost: websiteHost || normalizeHost_(out.discoveredWebsite),
          location: cleanCityLabel,
          phone: expectedPhone,
          extraGroundingSources: emailSources
        });
        if (winnerFbEmail && winnerFbEmail.email) {
          out.discoveredEmail = winnerFbEmail.email;
          out.emailSource = 'serper_fb_' + winnerFbEmail.sourceType;
        }
      }
    }
  }

  // Stage 4: Google AI Overview fallback via SerpApi (catches AI-summary-only emails when Serper found none)
  if (!out.discoveredEmail && allowSerpApiAiOverview && serpApiKey && bizName) {
    const cityTokenStr = geoTarget.cityWords.length ? geoTarget.cityWords.join(' ') + ' ' + geoTarget.targetStateAbbr : geoTarget.targetStateAbbr;
    const serpQuery = bizName + ' ' + cityTokenStr + ' email';
    const serpData = fetchSerpApiGoogleEmailAndFb_(serpApiKey, serpQuery, { bizName: bizName, location: cleanCityLabel });
    if (serpData.emailSources.length) {
      const winnerAio = selectBestEmailFromSources_(serpData.emailSources, {
        bizName: bizName,
        websiteHost: websiteHost || normalizeHost_(out.discoveredWebsite),
        location: cleanCityLabel,
        phone: expectedPhone,
        extraGroundingSources: emailSources
      });
      if (winnerAio && winnerAio.email) {
        out.discoveredEmail = winnerAio.email;
        out.emailSource = 'serpapi_' + winnerAio.sourceType;
      }
    }
    if (!out.socials.facebook && serpData.fbCandidates.length) {
      let bestFbScore = -1;
      for (let i = 0; i < serpData.fbCandidates.length; i++) {
        const scored = scoreFacebookCandidate_(serpData.fbCandidates[i].link, {
          bizName: bizName,
          location: cleanCityLabel,
          phone: expectedPhone,
          title: serpData.fbCandidates[i].title,
          snippet: serpData.fbCandidates[i].snippet,
          sourceType: serpData.fbCandidates[i].sourceType
        });
        if (scored.url && scored.score > bestFbScore && scored.score >= 60) {
          bestFbScore = scored.score;
          out.socials.facebook = scored.url;
        }
      }
    }
  }

  return out;
}

function formatWorkingHours_(workingHours) {
  if (!workingHours) return 'Mon-Fri: 7:00 AM - 5:00 PM';
  if (typeof workingHours === 'string') return workingHours;
  if (Array.isArray(workingHours)) return workingHours.join(' | ');
  if (typeof workingHours === 'object') {
    return Object.entries(workingHours)
      .map(([day, hrs]) => day + ': ' + hrs)
      .join(' | ');
  }
  return 'Mon-Fri: 7:00 AM - 5:00 PM';
}

function buildFallbackEmail_(bizName, domainStatus) {
  return 'No email found';
}

/**
 * Researches social profiles, verified email, real website images, brand colors, and company facts
 * for deep bespoke spec-site generation.
 */
function researchBusinessSocialsAndWeb_(bizName, city, domain, phone) {
  const props = PropertiesService.getScriptProperties();
  const serperKey = props.getProperty('SERPER_API_KEY') || props.getProperty('OUTSCRAPER_API_KEY') || '';
  const serpApiKey = props.getProperty('SERPAPI_API_KEY') || '';
  const expectedPhone = String(phone || '').trim();

  const result = {
    success: true,
    bizName: bizName,
    discoveredWebsite: '',
    discoveredEmail: '',
    emailSource: '',
    socials: { facebook: '', instagram: '', linkedin: '', bbb: '', yelp: '' },
    websiteImages: [],
    imageDetails: [],
    extractedColors: [],
    snippets: []
  };

  if (!bizName || /^(?:wisconsin|wi|fox valley|northeast wisconsin|home|welcome|untitled)$/i.test(String(bizName).trim())) {
    return result;
  }

  // 1. Direct Website + Subpage Scrape FIRST if a custom website domain was provided (NEVER scrape local directories!)
  const domainIsDir = domain && !/no website|facebook\.com|fb\.com/i.test(domain) && isDirectoryDomain_(domain);
  const initialScrapeTarget = (domain && !domainIsDir && !/no website|facebook\.com|fb\.com/i.test(domain)) ? domain : '';
  const cleanDomainParam = ((domain && /facebook\.com|fb\.com/i.test(domain) && !isMatchingCompanyFacebookUrl_(domain, bizName, '')) || domainIsDir)
    ? 'No Website Listed'
    : domain;
  const cleanCity = city || 'Fox Valley, WI';
  const websiteCtx = {
    bizName: bizName,
    phone: expectedPhone,
    websiteHost: initialScrapeTarget ? normalizeHost_(initialScrapeTarget) : '',
    location: cleanCity
  };

  const scrapeSiteForMediaAndContact = function(siteTargetUrl, verifyTargetGeo) {
    if (!siteTargetUrl) return;
    const baseClean = siteTargetUrl.startsWith('http') ? siteTargetUrl : 'https://' + siteTargetUrl;
    const originMatch = baseClean.match(/^(https?:\/\/[^\/]+)/i);
    const originBase = originMatch ? originMatch[1] : baseClean.replace(/\/+$/, '');
    const subpaths = ['', '/contact', '/contact-us', '/about', '/about-us', '/quote'];
    const seenImgs = new Set(result.websiteImages);
    const siteGeoTarget = parseGeoTarget_(cleanCity);

    for (let s = 0; s < subpaths.length; s++) {
      try {
        const fetchUrl = s === 0 ? baseClean : (originBase + subpaths[s]);
        const resp = UrlFetchApp.fetch(fetchUrl, {
          method: 'get',
          muteHttpExceptions: true,
          followRedirects: true,
          validateHttpsCertificates: false
        });
        if (resp.getResponseCode() < 200 || resp.getResponseCode() >= 400) continue;
        const html = resp.getContentText() || '';
        if (!html) continue;

        if (verifyTargetGeo && s === 0) {
          const visibleText = html
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ');
          const sitePhoneStatus = evaluateCompanyPhoneMatch_(visibleText, expectedPhone);
          const siteGeo = detectGeoAlignment_(visibleText, siteGeoTarget);
          const wrongState = siteGeo.conflictingStates.length > 0 && !siteGeo.hasTargetCityMatch && !siteGeo.hasTargetStateMatch;
          const wrongMetro = siteGeo.conflictingMetro && !siteGeo.hasTargetCityMatch;
          const missingGeoProof = !siteGeo.hasTargetCityMatch && !siteGeo.hasTargetStateMatch;
          if (sitePhoneStatus === 'conflict' || wrongState || wrongMetro || missingGeoProof) {
            result.discoveredWebsite = '';
            return;
          }
        }

        if (!result.discoveredEmail || !result.socials.facebook) {
          const ext = extractContactFromHtml_(html, DEFAULT_IGNORED_EMAIL_EXT_, DEFAULT_IGNORED_EMAIL_DOM_, null, null, null, websiteCtx);
          if (!result.discoveredEmail && ext.email) {
            result.discoveredEmail = ext.email;
            result.emailSource = s === 0 ? 'website_home' : 'website_' + subpaths[s].replace('/', '');
          }
          if (!result.socials.facebook && ext.facebook && isMatchingCompanyFacebookUrl_(ext.facebook, bizName, '')) {
            result.socials.facebook = ext.facebook;
          }
        }

        if (s === 0) {
          const imgRegex = /<img[^>]+src=["']([^"']+)["'][^>]*>/gi;
          let match;
          while ((match = imgRegex.exec(html)) !== null && seenImgs.size < 12) {
            let src = match[1].trim();
            if (!src || src.startsWith('data:') || src.includes('.svg') || src.includes('icon') || src.includes('pixel')) continue;
            if (src.startsWith('//')) src = 'https:' + src;
            else if (src.startsWith('/')) src = originBase + src;
            else if (!src.startsWith('http')) {
              const urlPath = baseClean.slice(originBase.length);
              const dirPath = urlPath.indexOf('/') === -1 ? '/' : urlPath.replace(/[^\/]*$/, '');
              src = originBase + (dirPath.startsWith('/') ? dirPath : '/' + dirPath) + src.replace(/^\.\//, '');
            }
            if (!seenImgs.has(src)) {
              seenImgs.add(src);
              result.websiteImages.push(src);
            }
          }

          const ogMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
          if (ogMatch && ogMatch[1] && !seenImgs.has(ogMatch[1].trim())) {
            seenImgs.add(ogMatch[1].trim());
            result.websiteImages.unshift(ogMatch[1].trim());
          }

          const themeMatch = html.match(/<meta[^>]+name=["']theme-color["'][^>]+content=["']([^"']+)["']/i);
          if (themeMatch && themeMatch[1]) result.extractedColors.push(themeMatch[1].trim());

          const colorMatches = html.match(/#(?:[0-9a-fA-F]{3}){1,2}\b/g) || [];
          const uniqueColors = [...new Set(colorMatches.map(c => c.toLowerCase()))];
          const brandHexes = uniqueColors.filter(c => !['#fff', '#ffffff', '#000', '#000000', '#eee', '#eeeeee', '#ccc', '#cccccc'].includes(c));
          result.extractedColors.push(...brandHexes.slice(0, 8));

          const igMatch = html.match(/https?:\/\/(?:www\.)?instagram\.com\/[a-zA-Z0-9._-]+/i);
          if (igMatch && !result.socials.instagram) result.socials.instagram = igMatch[0];
        }
        if (s > 0 && result.discoveredEmail && result.socials.facebook) break;
      } catch (err) {}
    }
  };

  if (initialScrapeTarget) {
    scrapeSiteForMediaAndContact(initialScrapeTarget);
  }

  // 2. Multi-stage Web, Social, Email (including AI Overview fallback) Discovery
  const contactAndSocials = discoverContactAndSocials_(bizName, cleanCity, cleanDomainParam, {
    serperKey: serperKey,
    serpApiKey: serpApiKey,
    existingEmail: result.discoveredEmail,
    existingFacebook: result.socials.facebook,
    phone: expectedPhone,
    allowSerpApiAiOverview: true
  });

  if (contactAndSocials.discoveredWebsite) result.discoveredWebsite = contactAndSocials.discoveredWebsite;
  if (!result.discoveredEmail && contactAndSocials.discoveredEmail) {
    result.discoveredEmail = contactAndSocials.discoveredEmail;
    result.emailSource = contactAndSocials.emailSource;
  }
  ['facebook', 'instagram', 'linkedin', 'bbb', 'yelp'].forEach(function(k) {
    if (contactAndSocials.socials[k] && !result.socials[k]) {
      if (k === 'instagram' && /(?:citydirect|oshkoshdirect|appletondirect|mapquest|yelp|yellowpages|bbb|angi|homeadvisor|thumbtack|manta)/i.test(contactAndSocials.socials[k])) {
        return;
      }
      result.socials[k] = contactAndSocials.socials[k];
    }
  });
  if (contactAndSocials.knowledgeGraph) {
    result.knowledgeGraph = {
      title: contactAndSocials.knowledgeGraph.title || '',
      type: contactAndSocials.knowledgeGraph.type || '',
      imageUrl: contactAndSocials.knowledgeGraph.imageUrl || '',
      description: contactAndSocials.knowledgeGraph.description || ''
    };
    if (contactAndSocials.knowledgeGraph.imageUrl
      && matchesBusinessIdentity_(contactAndSocials.knowledgeGraph.title || '', bizName)
      && !isDirectoryDomain_(contactAndSocials.knowledgeGraph.imageUrl)
      && !/streetviewpixels-pa\.googleapis\.com/i.test(contactAndSocials.knowledgeGraph.imageUrl)) {
      result.websiteImages.unshift(contactAndSocials.knowledgeGraph.imageUrl);
    }
  }
  if (contactAndSocials.snippets.length) {
    result.snippets.push(...contactAndSocials.snippets);
  }

  // If Serper discovered a website we hadn't scraped yet, verify its HTML location BEFORE adopting images/colors/email
  if (!initialScrapeTarget && result.discoveredWebsite && !isDirectoryDomain_(result.discoveredWebsite)) {
    websiteCtx.websiteHost = normalizeHost_(result.discoveredWebsite);
    scrapeSiteForMediaAndContact(result.discoveredWebsite, true);
  }

  // 3. Real Business Google Images Search (Serper Images API)
  const siteTarget = (initialScrapeTarget && !isDirectoryDomain_(initialScrapeTarget))
    ? initialScrapeTarget
    : ((result.discoveredWebsite && !isDirectoryDomain_(result.discoveredWebsite)) ? result.discoveredWebsite : '');
  if (serperKey) {
    try {
      const queriesToTry = ['"' + bizName + '" ' + cleanCity];
      if (siteTarget) {
        const cleanDomain = siteTarget.replace(/^https?:\/\//i, '').split('/')[0];
        if (cleanDomain) {
          queriesToTry.unshift('site:' + cleanDomain);
        }
      }

      for (let qIdx = 0; qIdx < queriesToTry.length; qIdx++) {
        const imgResp = UrlFetchApp.fetch('https://google.serper.dev/images', {
          method: 'post',
          contentType: 'application/json',
          headers: { 'X-API-KEY': serperKey },
          payload: JSON.stringify({ q: queriesToTry[qIdx], gl: 'us', hl: 'en', num: 10 }),
          muteHttpExceptions: true
        });

        if (imgResp.getResponseCode() >= 200 && imgResp.getResponseCode() < 300) {
          const imgData = JSON.parse(imgResp.getContentText());
          const imgs = Array.isArray(imgData.images) ? imgData.images : [];
          for (let j = 0; j < imgs.length; j++) {
            const u = imgs[j].imageUrl;
            if (u && u.startsWith('http') && !result.websiteImages.includes(u) && isTrustworthySerperImage_(imgs[j], bizName, siteTarget, expectedPhone)) {
              result.websiteImages.push(u);
              result.imageDetails.push({ url: u, title: imgs[j].title || '', source: imgs[j].source || '', link: imgs[j].link || '' });
            }
          }
        }
        if (result.websiteImages.length >= 8) break;
      }
    } catch (err) {}
  }

  return result;
}

/* ============================================================================
 * CUSTOM PROSPECT RESEARCH (Any combination of Name / Location / URL)
 * ============================================================================ */

function normalizeHost_(urlStr) {
  if (!urlStr) return '';
  const clean = String(urlStr).trim().toLowerCase();
  if (!clean || clean.includes('no website')) return '';
  return clean.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0].split('?')[0];
}

function extractCityFromAddress_(addr, fallbackCity) {
  const s = String(addr || '').trim();
  const m = s.match(/([A-Za-z][A-Za-z .'-]+),\s*([A-Z]{2})\b/);
  if (m && m[1]) {
    const cityPart = m[1].split(',').pop().trim().replace(/^\d+\s+/, '');
    if (cityPart) return cityPart + ', ' + m[2];
  }
  if (s && !/^\d+$/.test(s)) return s;
  return fallbackCity || 'Fox Valley, WI';
}

function inferTradeLabel_(bizName, titleText, metaDesc, mapsType) {
  if (mapsType && !/^contractor$/i.test(mapsType.trim())) return mapsType.trim();
  const combined = (bizName + ' ' + titleText + ' ' + metaDesc).toLowerCase();
  const rules = [
    [/electrician|electrical/i, 'Electrical Contractor'],
    [/plumb|drain|sewer/i, 'Plumbing Contractor'],
    [/hvac|heating|cooling|furnace|air cond|refrigeration/i, 'HVAC Contractor'],
    [/roof/i, 'Roofing Contractor'],
    [/tree\s*service|arborist|stump|tree care/i, 'Tree Service'],
    [/concrete|flatwork|stamped/i, 'Concrete Contractor'],
    [/fence|fencing|deck/i, 'Fencing Contractor'],
    [/landscap|lawn|hardscape|paver/i, 'Landscaping Contractor'],
    [/asphalt|paving|sealcoat/i, 'Paving Contractor'],
    [/remodel|builder|construction/i, 'General Contractor']
  ];
  for (let i = 0; i < rules.length; i++) {
    if (rules[i][0].test(combined)) return rules[i][1];
  }
  return 'Home Service Contractor';
}

function findBestMapsPlace_(places, targetName, targetHost) {
  if (!Array.isArray(places) || !places.length) return null;
  const cleanName = String(targetName || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim();
  const distinctiveTokens = getDistinctiveBizTokens_(targetName);
  const nameTokens = distinctiveTokens.length ? distinctiveTokens : cleanName.split(/\s+/).filter(t => t.length >= 2);
  let best = null;
  let bestScore = -1;

  for (let i = 0; i < places.length; i++) {
    const p = places[i];
    const pHost = normalizeHost_(p.website || '');
    if (targetHost && pHost && pHost === targetHost) {
      return { place: p, index: i };
    }
    const pName = String(p.title || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim();
    const pWords = pName.split(/\s+/).filter(Boolean);
    let matchScore = 0;
    if (cleanName && pName === cleanName) matchScore += 100;
    else if (cleanName && (pName.includes(cleanName) || cleanName.includes(pName))) matchScore += 80;
    else if (nameTokens.length) {
      let hits = 0;
      for (let t = 0; t < nameTokens.length; t++) {
        const tk = nameTokens[t];
        if (pWords.indexOf(tk) !== -1 || (tk.length >= 4 && pName.includes(tk) && !pWords.some(w => w !== tk && tk.startsWith(w)))) {
          hits++;
        }
      }
      matchScore += Math.round((hits / nameTokens.length) * 60);
    } else if (i === 0) {
      matchScore = 10;
    }
    if (matchScore > bestScore) {
      bestScore = matchScore;
      best = { place: p, index: i };
    }
  }
  if (!cleanName) return { place: places[0], index: 0 };
  return bestScore >= 40 ? best : null;
}

function fetchSerperMapsSinglePage_(apiKey, query, pageNum) {
  try {
    const resp = UrlFetchApp.fetch('https://google.serper.dev/maps', {
      method: 'post',
      contentType: 'application/json',
      headers: { 'X-API-KEY': apiKey },
      payload: JSON.stringify({ q: query, gl: 'us', hl: 'en', page: pageNum || 1 }),
      muteHttpExceptions: true
    });
    if (resp.getResponseCode() >= 200 && resp.getResponseCode() < 300) {
      const data = JSON.parse(resp.getContentText());
      return Array.isArray(data.places) ? data.places : [];
    }
  } catch (e) {}
  return [];
}

function checkLocalCompetitionRank_(serperKey, bizName, host, tradeLabel, cityStr) {
  const rankOut = {
    query: (tradeLabel + ' ' + cityStr).trim(),
    mapsRank: null,
    mapsTotal: 0,
    organicRank: null,
    organicTotal: 0,
    avgRating: null,
    avgReviews: null,
    topCompetitor: null
  };
  if (!serperKey || !cityStr) return rankOut;

  const cleanName = String(bizName || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const places = fetchSerperMapsSinglePage_(serperKey, rankOut.query, 1);
  if (places.length) {
    rankOut.mapsTotal = places.length;
    let ratingSum = 0;
    let ratingCountSum = 0;
    let ratedItems = 0;
    for (let i = 0; i < places.length; i++) {
      const p = places[i];
      if (p.rating) {
        ratingSum += Number(p.rating) || 0;
        ratedItems++;
      }
      ratingCountSum += Number(p.ratingCount) || 0;
      const pHost = normalizeHost_(p.website || '');
      const pClean = String(p.title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const nameMatch = cleanName && pClean && (pClean.includes(cleanName) || cleanName.includes(pClean));
      const hostMatch = host && pHost && host === pHost;
      if (!rankOut.mapsRank && (hostMatch || nameMatch)) {
        rankOut.mapsRank = i + 1;
      }
    }
    if (ratedItems > 0) rankOut.avgRating = Number((ratingSum / ratedItems).toFixed(1));
    rankOut.avgReviews = Math.round(ratingCountSum / places.length);
    rankOut.topCompetitor = {
      name: places[0].title || '',
      rating: places[0].rating || null,
      reviews: Number(places[0].ratingCount) || 0
    };
  }

  try {
    const sResp = UrlFetchApp.fetch('https://google.serper.dev/search', {
      method: 'post',
      contentType: 'application/json',
      headers: { 'X-API-KEY': serperKey },
      payload: JSON.stringify({ q: rankOut.query, gl: 'us', hl: 'en', num: 20 }),
      muteHttpExceptions: true
    });
    if (sResp.getResponseCode() >= 200 && sResp.getResponseCode() < 300) {
      const sData = JSON.parse(sResp.getContentText());
      const organic = Array.isArray(sData.organic) ? sData.organic : [];
      rankOut.organicTotal = organic.length;
      for (let j = 0; j < organic.length; j++) {
        const oHost = normalizeHost_(organic[j].link || '');
        const oTitle = String(organic[j].title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        if ((host && oHost && oHost === host) || (cleanName && oTitle.includes(cleanName))) {
          rankOut.organicRank = j + 1;
          break;
        }
      }
    }
  } catch (e) {}

  return rankOut;
}

function findMatchingSheetRow_(sheet, bizName, customHost) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  const rows = sheet.getRange(2, 1, lastRow - 1, COL.PREVIEW_URL).getValues();
  const targetName = String(bizName || '').trim().toLowerCase();
  const normTargetHost = normalizeHost_(customHost);

  for (let i = 0; i < rows.length; i++) {
    const rName = String(rows[i][COL.BUSINESS_NAME - 1] || '').trim().toLowerCase();
    const rHost = normalizeHost_(rows[i][COL.DOMAIN_STATUS - 1] || '');
    if ((targetName && rName === targetName) || (normTargetHost && rHost && rHost === normTargetHost && !/facebook\.com|fb\.com|yelp\.com/i.test(rHost))) {
      return i + 2;
    }
  }
  return null;
}

function upsertCustomLeadRow_(sheet, fields) {
  const existingRowNum = findMatchingSheetRow_(sheet, fields.businessName, fields.domainStatus);
  const stamp = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
  const noteTag = 'Custom research ' + stamp;

  if (existingRowNum) {
    const curValues = sheet.getRange(existingRowNum, 1, 1, TOTAL_COLS).getValues()[0];
    sheet.getRange(existingRowNum, COL.TIMESTAMP).setValue(new Date());
    if (fields.serviceArea) sheet.getRange(existingRowNum, COL.SERVICE_AREA).setValue(fields.serviceArea);
    if (fields.phone && !curValues[COL.PHONE - 1]) sheet.getRange(existingRowNum, COL.PHONE).setValue(fields.phone);
    if (fields.logoUrl && !curValues[COL.LOGO_URL - 1]) sheet.getRange(existingRowNum, COL.LOGO_URL).setValue(fields.logoUrl);
    if (fields.domainStatus) sheet.getRange(existingRowNum, COL.DOMAIN_STATUS).setValue(fields.domainStatus);
    const curEmail = String(curValues[COL.EMAIL - 1] || '').trim();
    if (fields.email && (!curEmail || curEmail === 'No email found' || !isValidBusinessEmail_(curEmail))) {
      sheet.getRange(existingRowNum, COL.EMAIL).setValue(fields.email);
    } else if (curEmail && curEmail !== 'No email found' && !isValidBusinessEmail_(curEmail)) {
      sheet.getRange(existingRowNum, COL.EMAIL).setValue('No email found');
    }
    if (fields.hours && !curValues[COL.HOURS - 1]) sheet.getRange(existingRowNum, COL.HOURS).setValue(fields.hours);
    if (fields.ratingReviews) sheet.getRange(existingRowNum, COL.RATING_REVIEWS).setValue(fields.ratingReviews);
    sheet.getRange(existingRowNum, COL.SITE_ISSUES).setValue(fields.siteIssues);

    const prevNote = String(curValues[COL.NOTES - 1] || '').trim();
    const nextNote = prevNote ? (noteTag + ' | ' + prevNote) : noteTag;
    sheet.getRange(existingRowNum, COL.NOTES).setValue(nextNote);

    const bgColor = fields.badnessScore >= 75 ? '#fee2e2' : (fields.badnessScore >= 45 ? '#fef3c7' : '#dcfce7');
    sheet.getRange(existingRowNum, COL.SITE_ISSUES).setBackground(bgColor);
    SpreadsheetApp.flush();

    return {
      rowNumber: existingRowNum,
      existingUpdated: true,
      leadStatus: String(curValues[COL.LEAD_STATUS - 1] || STATUS.SCRAPED),
      previewUrl: String(curValues[COL.PREVIEW_URL - 1] || '')
    };
  }

  const colBValues = sheet.getRange(1, COL.BUSINESS_NAME, Math.max(sheet.getLastRow(), 1), 1).getValues();
  let lastPopulatedRow = 1;
  for (let r = 1; r < colBValues.length; r++) {
    if (String(colBValues[r][0] || '').trim()) lastPopulatedRow = r + 1;
  }
  const newRowNum = lastPopulatedRow + 1;

  const row = new Array(TOTAL_COLS).fill('');
  row[COL.TIMESTAMP - 1] = new Date();
  row[COL.BUSINESS_NAME - 1] = fields.businessName;
  row[COL.SERVICE_AREA - 1] = fields.serviceArea || CONFIG.DEFAULT_SERVICE_AREA;
  row[COL.PHONE - 1] = fields.phone || '';
  row[COL.LOGO_URL - 1] = fields.logoUrl || '';
  row[COL.DOMAIN_STATUS - 1] = fields.domainStatus || 'No Website Listed';
  row[COL.EMAIL - 1] = fields.email || 'No email found';
  row[COL.HOURS - 1] = fields.hours || '';
  row[COL.LEAD_STATUS - 1] = STATUS.SCRAPED;
  row[COL.RATING_REVIEWS - 1] = fields.ratingReviews || '';
  row[COL.NOTES - 1] = noteTag;
  row[COL.SITE_ISSUES - 1] = fields.siteIssues || '';

  sheet.getRange(newRowNum, 1, 1, 16).setValues([row.slice(0, 16)]);
  sheet.getRange(newRowNum, 18, 1, 5).setValues([row.slice(17, 22)]);

  if (sheet.getMaxRows() >= 2) {
    sheet.getRange(2, COL.AI_PROMPT, sheet.getMaxRows() - 1, 1).clearContent();
  }

  const bgColor = fields.badnessScore >= 75 ? '#fee2e2' : (fields.badnessScore >= 45 ? '#fef3c7' : '#dcfce7');
  sheet.getRange(newRowNum, COL.SITE_ISSUES).setBackground(bgColor);
  SpreadsheetApp.flush();

  return {
    rowNumber: newRowNum,
    existingUpdated: false,
    leadStatus: STATUS.SCRAPED,
    previewUrl: ''
  };
}

function buildCustomResearchIssueReport_(audit, rankInfo, metrics) {
  const rankNote = rankInfo && rankInfo.mapsRank
    ? ('Maps Rank: #' + rankInfo.mapsRank + ' of ' + rankInfo.mapsTotal + ' for "' + rankInfo.query + '"')
    : (rankInfo && rankInfo.mapsTotal ? ('Not in Top ' + rankInfo.mapsTotal + ' on Google Maps for "' + rankInfo.query + '"') : '');
  const organicNote = rankInfo && rankInfo.organicRank
    ? ('Organic Rank: #' + rankInfo.organicRank)
    : '';
  const speedNote = (metrics && metrics.responseMs !== null)
    ? ('Load: ' + metrics.responseMs + 'ms')
    : '';

  const baseBody = String(audit.reportText || '').replace(/^\[.*?\]\s*/, '').trim();
  const statPrefix = [rankNote, organicNote, speedNote].filter(Boolean).join(' · ');
  const combinedBody = [statPrefix, baseBody].filter(Boolean).join(' | ');
  return '[' + (audit.tierLabel || 'CUSTOM RESEARCH') + ' - ' + audit.badnessScore + '/100] ' + combinedBody;
}

function researchCustomProspectCore(params) {
  let rawName = String(params.businessName || '').trim();
  let rawLocation = String(params.location || '').trim();
  let rawUrl = String(params.url || '').trim();
  let providedEmail = String(params.email || '').trim().toLowerCase();
  let providedPhone = String(params.phone || '').trim();

  const bareEmailRe = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12}$/i;
  if (providedEmail && !bareEmailRe.test(providedEmail)) {
    if (!providedPhone && /\d{3}.*\d{4}/.test(providedEmail)) providedPhone = providedEmail;
    providedEmail = '';
  }
  if (bareEmailRe.test(rawUrl)) {
    if (!providedEmail) providedEmail = rawUrl.toLowerCase();
    rawUrl = '';
  }
  if (bareEmailRe.test(rawName)) {
    if (!providedEmail) providedEmail = rawName.toLowerCase();
    rawName = '';
  }

  // Treat bare state/region strings mistakenly entered in Name as location if location is empty
  if (rawName && /^(?:wisconsin|wi|fox valley|northeast wisconsin)$/i.test(rawName)) {
    if (!rawLocation) rawLocation = rawName;
    rawName = '';
  }

  const props = PropertiesService.getScriptProperties();
  const serperKey = props.getProperty('SERPER_API_KEY') || props.getProperty('OUTSCRAPER_API_KEY') || '';
  const serpApiKey = props.getProperty('SERPAPI_API_KEY') || '';

  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.SHEET_NAME) || initializeProspectPipelineSheet();
  if (String(sheet.getRange(1, COL.SITE_ISSUES).getValue()).trim() === '') {
    initializeProspectPipelineSheet();
  }

  // If only an email was provided (no businessName and no url), derive a lookup name/site from the email
  if (providedEmail && !rawName && !rawUrl) {
    const emailDom = providedEmail.split('@')[1] || '';
    const emailLocal = (providedEmail.split('@')[0] || '').replace(/\d{3,}$/g, '');
    if (emailDom && !FREE_EMAIL_DOMAINS_SET_[emailDom]) {
      rawUrl = 'https://' + emailDom;
    } else if (emailLocal.length >= 3) {
      rawName = emailLocal.replace(/[._-]+/g, ' ').replace(/\b\w/g, function(c) { return c.toUpperCase(); });
    }
  }

  // BRANCH B: No businessName and no url (Location-only or completely blank -> discover & rank top local prospects)
  if (!rawName && !rawUrl) {
    if (!serperKey) {
      throw new Error('Missing SERPER_API_KEY in ScriptProperties to run discovery without a URL.');
    }
    const locQuery = rawLocation || 'Fox Valley, WI';
    const hasTradeKeyword = /(plumb|electr|hvac|heat|cool|roof|concrete|fenc|tree|landscap|paving|asphalt|contract|remodel|build|paint|siding|window|auto|repair)/i.test(locQuery);
    const discoveryQuery = hasTradeKeyword ? locQuery : ('home service contractors ' + locQuery);
    const places = fetchSerperMapsSinglePage_(serperKey, discoveryQuery, 1);

    if (!places.length) {
      return {
        success: true,
        mode: 'discovery',
        query: discoveryQuery,
        insertedCount: 0,
        updatedCount: 0,
        results: [],
        message: 'No businesses found on Google Maps for "' + discoveryQuery + '".'
      };
    }

    const auditedItems = [];
    let insertedCount = 0;
    let updatedCount = 0;
    let aioCallsUsed = 0;
    const limit = Math.min(places.length, 8);

    for (let i = 0; i < limit; i++) {
      const p = places[i];
      const bizName = String(p.title || '').trim();
      if (!bizName) continue;

      const serviceArea = extractCityFromAddress_(p.address || rawLocation, rawLocation || 'Fox Valley, WI');
      const siteUrl = String(p.website || '').trim();
      let fbUrl = /facebook\.com|fb\.com/i.test(siteUrl) ? (normalizeFacebookUrl_(siteUrl) || siteUrl) : '';
      const reviewsCount = Number(p.ratingCount || 0);
      const audit = auditWebsiteAndSeoPresence_({
        bizName: bizName,
        siteUrl: siteUrl,
        fbUrl: fbUrl,
        location: serviceArea,
        reviewsCount: reviewsCount,
        rating: p.rating,
        includeFullBreakdown: true
      });

      let email = isValidBusinessEmail_(audit.email || '') ? audit.email : '';
      if (!fbUrl && audit.facebook) fbUrl = audit.facebook;

      if (!email || !fbUrl) {
        try {
          const allowAio = !email && aioCallsUsed < 3 && Boolean(serpApiKey);
          if (allowAio) aioCallsUsed++;
          const enr = discoverContactAndSocials_(bizName, serviceArea, siteUrl || fbUrl, {
            serperKey: serperKey,
            serpApiKey: serpApiKey,
            existingEmail: email,
            existingFacebook: fbUrl,
            phone: p.phoneNumber || (audit.metrics && audit.metrics.extractedPhone) || '',
            allowSerpApiAiOverview: allowAio
          });
          if (!email && enr.discoveredEmail) email = enr.discoveredEmail;
          if (!fbUrl && enr.socials && enr.socials.facebook) fbUrl = enr.socials.facebook;
        } catch (e) {}
      }

      const finalEmail = email || 'No email found';
      const domainStatus = audit.verifiedUrl || siteUrl || fbUrl || 'No Website Listed';
      const ratingVal = p.rating ? Number(p.rating).toFixed(1) : null;
      const tradeType = p.type || (hasTradeKeyword ? discoveryQuery.split(',')[0].trim() : 'Home Service Contractor');
      const ratingBadge = (ratingVal ? (ratingVal + ' \u2605 (' + reviewsCount + ' reviews)') : ('No reviews listed')) + ' - ' + tradeType;
      const rankInfo = { query: discoveryQuery, mapsRank: i + 1, mapsTotal: places.length, organicRank: null };
      const reportText = buildCustomResearchIssueReport_(audit, rankInfo, audit.metrics);

      const upsertRes = upsertCustomLeadRow_(sheet, {
        businessName: bizName,
        serviceArea: serviceArea,
        phone: p.phoneNumber || (audit.metrics && audit.metrics.extractedPhone) || '',
        logoUrl: p.thumbnailUrl || '',
        domainStatus: domainStatus,
        email: finalEmail,
        hours: formatWorkingHours_(p.openingHours),
        ratingReviews: ratingBadge,
        siteIssues: reportText,
        badnessScore: audit.badnessScore
      });

      if (upsertRes.existingUpdated) updatedCount++;
      else insertedCount++;

      auditedItems.push({
        rowNumber: upsertRes.rowNumber,
        existingUpdated: upsertRes.existingUpdated,
        businessName: bizName,
        serviceArea: serviceArea,
        phone: p.phoneNumber || (audit.metrics && audit.metrics.extractedPhone) || '',
        email: finalEmail,
        domainStatus: domainStatus,
        facebookUrl: fbUrl || '',
        ratingReviews: ratingBadge,
        previewUrl: upsertRes.previewUrl,
        leadStatus: upsertRes.leadStatus,
        badnessScore: audit.badnessScore,
        tierLabel: audit.tierLabel,
        siteIssues: reportText,
        metrics: Object.assign({}, audit.metrics || {}, {
          mapsRank: i + 1,
          mapsTotal: places.length,
          rating: ratingVal ? Number(ratingVal) : null,
          reviews: reviewsCount
        })
      });
    }

    auditedItems.sort((a, b) => (b.badnessScore || 0) - (a.badnessScore || 0));

    return {
      success: true,
      mode: 'discovery',
      query: discoveryQuery,
      insertedCount: insertedCount,
      updatedCount: updatedCount,
      results: auditedItems,
      message: 'Researched ' + auditedItems.length + ' businesses for "' + discoveryQuery + '" (' + insertedCount + ' added, ' + updatedCount + ' updated).'
    };
  }

  // BRANCH A: Specific Business Research (Business Name and/or Website URL provided)
  let preAudit = null;
  let initialHost = normalizeHost_(rawUrl);
  const inputIsSocial = /facebook\.com|fb\.com|instagram\.com|yelp\.com/i.test(rawUrl);

  if (rawUrl) {
    preAudit = auditWebsiteAndSeoPresence_({
      bizName: rawName,
      siteUrl: rawUrl,
      fbUrl: inputIsSocial ? (normalizeFacebookUrl_(rawUrl) || rawUrl) : '',
      location: rawLocation || 'Fox Valley, WI',
      includeFullBreakdown: true
    });
    if (preAudit.verifiedUrl && !initialHost) {
      initialHost = normalizeHost_(preAudit.verifiedUrl);
    }
  }

  let resolvedBizName = rawName;
  if (!resolvedBizName && preAudit && preAudit.metrics && preAudit.metrics.extractedBizName) {
    const extName = String(preAudit.metrics.extractedBizName).trim();
    if (!/^(?:wisconsin|wi|fox valley|northeast wisconsin|home|welcome)$/i.test(extName)) {
      resolvedBizName = extName;
    }
  }
  if (!resolvedBizName && initialHost) {
    resolvedBizName = initialHost.split('.')[0].replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  }
  if (!resolvedBizName) resolvedBizName = 'Custom Prospect';

  let resolvedLocation = rawLocation || (preAudit && preAudit.metrics && preAudit.metrics.extractedLocation) || '';

  // Lookup business on Google Maps for rating, reviews, phone, address, hours, and official site
  let matchedPlace = null;
  if (serperKey && (resolvedBizName || providedEmail)) {
    const mapsQueries = [];
    if (resolvedLocation) mapsQueries.push(resolvedBizName + ' ' + resolvedLocation);
    else mapsQueries.push(resolvedBizName + ' Wisconsin', resolvedBizName);
    if (providedEmail) mapsQueries.push(providedEmail);

    for (let q = 0; q < mapsQueries.length; q++) {
      const candidates = fetchSerperMapsSinglePage_(serperKey, mapsQueries[q], 1);
      const hit = findBestMapsPlace_(candidates, resolvedBizName, initialHost);
      if (hit && hit.place) {
        matchedPlace = hit.place;
        break;
      }
    }
  }

  if (matchedPlace && !rawName && matchedPlace.title) {
    resolvedBizName = matchedPlace.title.trim();
  }
  if (!resolvedLocation && matchedPlace && matchedPlace.address) {
    resolvedLocation = extractCityFromAddress_(matchedPlace.address, 'Fox Valley, WI');
  }
  if (!resolvedLocation) {
    resolvedLocation = 'Fox Valley, WI';
  }

  const mapsSiteUrl = matchedPlace ? String(matchedPlace.website || '').trim() : '';
  let effectiveUrl = rawUrl || mapsSiteUrl;

  // Web & Social Discovery (finds website + state-verified FB/IG/BBB/Yelp + email including AI Overview fallback)
  const researchCityForWeb = extractCityFromAddress_(resolvedLocation, resolvedLocation);
  const phoneHint = (matchedPlace && matchedPlace.phoneNumber) || (preAudit && preAudit.metrics && preAudit.metrics.extractedPhone) || '';
  const researchData = researchBusinessSocialsAndWeb_(resolvedBizName, researchCityForWeb, effectiveUrl || '', phoneHint);
  if (!effectiveUrl && researchData.discoveredWebsite) {
    effectiveUrl = researchData.discoveredWebsite;
  }

  const effectiveHost = normalizeHost_(effectiveUrl);
  let effectiveFbUrl = '';
  if (matchedPlace && /facebook\.com|fb\.com/i.test(mapsSiteUrl)) {
    effectiveFbUrl = normalizeFacebookUrl_(mapsSiteUrl) || mapsSiteUrl;
  } else if (researchData.socials && researchData.socials.facebook) {
    effectiveFbUrl = researchData.socials.facebook;
  } else if (inputIsSocial) {
    effectiveFbUrl = normalizeFacebookUrl_(rawUrl) || rawUrl;
  }

  const reviewsCount = matchedPlace ? Number(matchedPlace.ratingCount || 0) : null;
  const ratingNum = (matchedPlace && matchedPlace.rating) ? Number(matchedPlace.rating) : null;

  // Perform full audit on final effectiveUrl (reusing preAudit if URL didn't change and no reviewsCount adjustment needed)
  let audit;
  if (preAudit && (!effectiveUrl || normalizeHost_(effectiveUrl) === initialHost) && reviewsCount === null) {
    audit = preAudit;
  } else {
    audit = auditWebsiteAndSeoPresence_({
      bizName: resolvedBizName,
      siteUrl: effectiveUrl || '',
      fbUrl: effectiveFbUrl || '',
      location: researchCityForWeb || resolvedLocation,
      reviewsCount: reviewsCount,
      rating: ratingNum,
      includeFullBreakdown: true
    });
  }

  const siteMetrics = audit.metrics || {};
  const tradeType = inferTradeLabel_(
    resolvedBizName,
    siteMetrics.titleText || '',
    siteMetrics.metaDescText || '',
    matchedPlace ? matchedPlace.type : ''
  );

  // Check local competitive Google Maps + Organic ranking for this trade in their city
  const rankCity = extractCityFromAddress_(matchedPlace && matchedPlace.address ? matchedPlace.address : resolvedLocation, resolvedLocation);
  const rankInfo = checkLocalCompetitionRank_(serperKey, resolvedBizName, effectiveHost, tradeType, rankCity);

  // Factor local rank prominence gently if score is still moderate
  if (rankInfo.mapsTotal > 0 && !rankInfo.mapsRank && audit.badnessScore < 90) {
    audit.badnessScore = Math.min(100, audit.badnessScore + 6);
    if (audit.badnessScore >= 75) audit.tierLabel = 'HOT PROSPECT';
    else if (audit.badnessScore >= 45) audit.tierLabel = 'STRONG OPPORTUNITY';
  }

  const phone = (matchedPlace && matchedPlace.phoneNumber) || siteMetrics.extractedPhone || providedPhone || '';
  const email = (isValidBusinessEmail_(providedEmail) ? providedEmail : '')
    || (isValidBusinessEmail_(audit.email || '') ? audit.email : '')
    || (isValidBusinessEmail_(researchData.discoveredEmail || '') ? researchData.discoveredEmail : '')
    || 'No email found';
  const domainStatus = audit.verifiedUrl || effectiveUrl || effectiveFbUrl || 'No Website Listed';
  const ratingBadge = (ratingNum !== null
    ? (ratingNum.toFixed(1) + ' \u2605 (' + (reviewsCount || 0) + ' reviews)')
    : 'Custom Research Lead') + ' - ' + tradeType;
  const hoursStr = formatWorkingHours_(matchedPlace ? matchedPlace.openingHours : '');
  const logoUrl = (matchedPlace && matchedPlace.thumbnailUrl) || '';
  const reportText = buildCustomResearchIssueReport_(audit, rankInfo, siteMetrics);

  const upsertRes = upsertCustomLeadRow_(sheet, {
    businessName: resolvedBizName,
    serviceArea: rankCity || resolvedLocation,
    phone: phone,
    logoUrl: logoUrl,
    domainStatus: domainStatus,
    email: email,
    hours: hoursStr,
    ratingReviews: ratingBadge,
    siteIssues: reportText,
    badnessScore: audit.badnessScore
  });

  const resultLead = {
    rowNumber: upsertRes.rowNumber,
    existingUpdated: upsertRes.existingUpdated,
    timestamp: new Date().toISOString(),
    businessName: resolvedBizName,
    serviceArea: rankCity || resolvedLocation,
    phone: phone,
    email: email,
    domainStatus: domainStatus,
    facebookUrl: effectiveFbUrl || audit.facebook || '',
    logoUrl: logoUrl,
    hours: hoursStr,
    ratingReviews: ratingBadge,
    previewUrl: upsertRes.previewUrl,
    leadStatus: upsertRes.leadStatus,
    badnessScore: audit.badnessScore,
    tierLabel: audit.tierLabel,
    siteIssues: reportText
  };

  const fullMetrics = Object.assign({}, siteMetrics, {
    badnessScore: audit.badnessScore,
    tierLabel: audit.tierLabel,
    tradeType: tradeType,
    rating: ratingNum,
    reviews: reviewsCount,
    mapsRank: rankInfo.mapsRank,
    mapsTotal: rankInfo.mapsTotal,
    organicRank: rankInfo.organicRank,
    organicTotal: rankInfo.organicTotal,
    rankQuery: rankInfo.query,
    localAvgRating: rankInfo.avgRating,
    localAvgReviews: rankInfo.avgReviews,
    topCompetitor: rankInfo.topCompetitor
  });

  return {
    success: true,
    mode: 'single',
    existingUpdated: upsertRes.existingUpdated,
    lead: resultLead,
    metrics: fullMetrics,
    researchData: researchData,
    results: [Object.assign({}, resultLead, { metrics: fullMetrics })],
    message: (upsertRes.existingUpdated ? 'Updated row #' : 'Added row #') + upsertRes.rowNumber + ' for "' + resolvedBizName + '" (' + audit.badnessScore + '/100).'
  };
}

/**
 * Re-scans existing sheet rows missing valid emails or holding invalid/out-of-state Facebook links.
 * Accepts optional params.rowNumber or params.limit (defaults to 12 per pass).
 */
function refreshLeadContactsCore(params) {
  const opts = params || {};
  const props = PropertiesService.getScriptProperties();
  const serperKey = props.getProperty('SERPER_API_KEY') || props.getProperty('OUTSCRAPER_API_KEY') || '';
  const serpApiKey = props.getProperty('SERPAPI_API_KEY') || '';

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) {
    return { success: true, processedCount: 0, updatedEmailCount: 0, updatedDomainCount: 0, updates: [] };
  }

  const targetRowNum = opts.rowNumber ? Number(opts.rowNumber) : null;
  const startRow = opts.startRow ? Number(opts.startRow) : 2;
  const maxBatch = Math.min(Number(opts.limit || 12), 25);
  const startTimeMs = new Date().getTime();
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, TOTAL_COLS).getValues();

  const updates = [];
  let processedCount = 0;
  let updatedEmailCount = 0;
  let updatedDomainCount = 0;
  let nextStartRow = null;

  for (let i = 0; i < values.length; i++) {
    const rowNum = i + 2;
    if (targetRowNum && rowNum !== targetRowNum) continue;
    if (!targetRowNum && rowNum < startRow) continue;
    if (processedCount >= maxBatch || new Date().getTime() - startTimeMs > 160000) {
      nextStartRow = rowNum;
      break;
    }

    const row = values[i];
    const bizName = String(row[COL.BUSINESS_NAME - 1] || '').trim();
    const status = String(row[COL.LEAD_STATUS - 1] || '').trim();
    if (!bizName) continue;
    if (!targetRowNum && /skip|disqualified/i.test(status)) continue;

    const serviceArea = String(row[COL.SERVICE_AREA - 1] || CONFIG.DEFAULT_SERVICE_AREA).trim();
    let curDomain = String(row[COL.DOMAIN_STATUS - 1] || '').trim();
    const curEmail = String(row[COL.EMAIL - 1] || '').trim();

    // Fix rows where an email was mistakenly stored in domainStatus (e.g. Row 34)
    if (curDomain && /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12}$/i.test(curDomain)) {
      const recoveredEmail = curDomain.toLowerCase();
      if (isValidBusinessEmail_(recoveredEmail) && (!curEmail || curEmail === 'No email found' || !isValidBusinessEmail_(curEmail))) {
        sheet.getRange(rowNum, COL.EMAIL).setValue(recoveredEmail);
        updatedEmailCount++;
      }
      sheet.getRange(rowNum, COL.DOMAIN_STATUS).setValue('No Website Listed');
      curDomain = 'No Website Listed';
      updatedDomainCount++;
    }

    const curEmailDom = (curEmail && curEmail.includes('@')) ? curEmail.split('@')[1].toLowerCase() : '';
    const isCustomWrongBrandEmail = Boolean(
      curEmailDom && !FREE_EMAIL_DOMAINS_SET_[curEmailDom] && curDomain
      && (/no website|facebook\.com|fb\.com/i.test(curDomain))
      && !matchesBusinessIdentity_(curEmailDom.split('.')[0], bizName)
    );
    const emailIsMissingOrInvalid = !curEmail || curEmail === 'No email found' || !isValidBusinessEmail_(curEmail) || isCustomWrongBrandEmail;
    const isMismatchedFbDomain = /facebook\.com|fb\.com/i.test(curDomain) && !isMatchingCompanyFacebookUrl_(curDomain, bizName, '');
    const isDirectoryDomainUrl = Boolean(curDomain && !/no website|facebook\.com|fb\.com/i.test(curDomain) && isDirectoryDomain_(curDomain));
    const domainNeedsCheck = !curDomain
      || /no website/i.test(curDomain)
      || isDirectoryDomainUrl
      || isMismatchedFbDomain
      || (/facebook\.com|fb\.com/i.test(curDomain) && !normalizeFacebookUrl_(curDomain))
      || (/facebook\.com|fb\.com/i.test(curDomain) && !/^https:\/\/www\.facebook\.com\//i.test(curDomain));

    // Also scrub explicitly invalid placeholder email or mismatched wrong-brand domain email / Facebook / directory URL
    if ((curEmail && curEmail !== 'No email found' && !isValidBusinessEmail_(curEmail)) || isCustomWrongBrandEmail) {
      sheet.getRange(rowNum, COL.EMAIL).setValue('No email found');
    }
    if (isMismatchedFbDomain || isDirectoryDomainUrl) {
      sheet.getRange(rowNum, COL.DOMAIN_STATUS).setValue('No Website Listed');
      curDomain = 'No Website Listed';
      updatedDomainCount++;
    }

    if (!targetRowNum && !emailIsMissingOrInvalid && !domainNeedsCheck) continue;

    processedCount++;
    const rowChanges = { rowNumber: rowNum, businessName: bizName, prevEmail: curEmail, prevDomain: curDomain };

    // Use Google Maps lookup to get exact city/website/phone when row only had regional label or bare state name
    let lookupName = bizName;
    let lookupCity = serviceArea;
    let rowPhone = String(row[COL.PHONE - 1] || '').trim();
    if (/^(?:wisconsin|wi)$/i.test(lookupName)) {
      const effectiveCurEmail = String(sheet.getRange(rowNum, COL.EMAIL).getValue() || curEmail || '').trim();
      const emailLocal = (effectiveCurEmail && effectiveCurEmail.includes('@') && isValidBusinessEmail_(effectiveCurEmail))
        ? effectiveCurEmail.split('@')[0].replace(/\d+$/, '')
        : '';
      if (emailLocal) {
        lookupName = emailLocal.replace(/construction$/i, ' Construction').replace(/[._-]+/g, ' ').trim();
        lookupName = lookupName.replace(/\b\w/g, function(c) { return c.toUpperCase(); });
        sheet.getRange(rowNum, COL.BUSINESS_NAME).setValue(lookupName);
      }
    }

    if (serperKey && (/fox valley|northeast wisconsin/i.test(lookupCity) || lookupName !== bizName || /no website/i.test(curDomain))) {
      try {
        const mapsCandidates = fetchSerperMapsSinglePage_(serperKey, lookupName + ' Wisconsin', 1);
        const hit = findBestMapsPlace_(mapsCandidates, lookupName, normalizeHost_(curDomain));
        if (hit && hit.place) {
          if (hit.place.address) {
            const c = extractCityFromAddress_(hit.place.address, '');
            if (c) lookupCity = c;
          }
          if (/^(?:wisconsin|wi)$/i.test(bizName) && hit.place.title) {
            lookupName = hit.place.title.trim();
            sheet.getRange(rowNum, COL.BUSINESS_NAME).setValue(lookupName);
          }
          if ((!curDomain || /no website/i.test(curDomain)) && hit.place.website) {
            curDomain = hit.place.website.trim();
            sheet.getRange(rowNum, COL.DOMAIN_STATUS).setValue(curDomain);
            updatedDomainCount++;
            rowChanges.newDomain = curDomain;
          }
          if (!rowPhone && hit.place.phoneNumber) {
            rowPhone = String(hit.place.phoneNumber).trim();
            sheet.getRange(rowNum, COL.PHONE).setValue(rowPhone);
          }
        }
      } catch (e) {}
    }

    const res = researchBusinessSocialsAndWeb_(lookupName, lookupCity, curDomain, rowPhone);
    if (emailIsMissingOrInvalid && res.discoveredEmail && isValidBusinessEmail_(res.discoveredEmail)) {
      sheet.getRange(rowNum, COL.EMAIL).setValue(res.discoveredEmail);
      updatedEmailCount++;
      rowChanges.newEmail = res.discoveredEmail;
      rowChanges.emailSource = res.emailSource || '';
    }

    const curDomainAfter = String(sheet.getRange(rowNum, COL.DOMAIN_STATUS).getValue() || '').trim();
    if (!curDomainAfter || /no website/i.test(curDomainAfter) || /\/groups\/|facebook\.com\/share/i.test(curDomainAfter)) {
      const betterSite = res.discoveredWebsite || (res.socials && res.socials.facebook) || '';
      if (betterSite) {
        sheet.getRange(rowNum, COL.DOMAIN_STATUS).setValue(betterSite);
        updatedDomainCount++;
        rowChanges.newDomain = betterSite;
      } else if (/\/groups\/|facebook\.com\/share/i.test(curDomainAfter)) {
        sheet.getRange(rowNum, COL.DOMAIN_STATUS).setValue('No Website Listed');
        updatedDomainCount++;
        rowChanges.newDomain = 'No Website Listed';
      }
    } else if (/facebook\.com|fb\.com/i.test(curDomainAfter)) {
      const norm = normalizeFacebookUrl_(curDomainAfter);
      if (!isMatchingCompanyFacebookUrl_(norm || curDomainAfter, lookupName, '')) {
        sheet.getRange(rowNum, COL.DOMAIN_STATUS).setValue('No Website Listed');
        updatedDomainCount++;
        rowChanges.newDomain = 'No Website Listed';
      } else if (norm && norm !== curDomainAfter) {
        sheet.getRange(rowNum, COL.DOMAIN_STATUS).setValue(norm);
        updatedDomainCount++;
        rowChanges.newDomain = norm;
      }
    }

    updates.push(rowChanges);
  }

  SpreadsheetApp.flush();
  return {
    success: true,
    processedCount: processedCount,
    updatedEmailCount: updatedEmailCount,
    updatedDomainCount: updatedDomainCount,
    nextStartRow: nextStartRow,
    updates: updates,
    message: 'Refreshed ' + processedCount + ' lead(s): ' + updatedEmailCount + ' email(s) recovered, ' + updatedDomainCount + ' domain/FB link(s) improved.'
  };
}

/**
 * Filters out national chains, big-box retail, banks, government offices, schools,
 * and non-target categories during broad niche-agnostic city sweeps.
 */
function isChainOrNonTargetBusiness_(bizName, placeType, siteUrl) {
  const name = String(bizName || '').toLowerCase();
  const pType = String(placeType || '').toLowerCase();
  const site = String(siteUrl || '').toLowerCase();

  const nonTargetCategoryRx = /\b(atm|bank|credit union|post office|government office|city hall|courthouse|police|fire station|public library|school|elementary school|high school|university|college|church|synagogue|mosque|hospital|emergency room|pharmacy|gas station|convenience store|supermarket|grocery store|department store|shopping mall|fast food|parking lot|park|cemetery|airport|transit station|bus stop|motel|hotel chain)\b/i;
  if (nonTargetCategoryRx.test(pType)) return true;

  const chainNameRx = /\b(walmart|target|menards|home depot|lowe'?s|ace hardware|true value|do it best|fleet farm|blain'?s farm|tractor supply|harbor freight|costco|sam'?s club|aldi|pick 'n save|meijer|festival foods|kwik trip|shell|bp gas|exxon|mobil|speedway|casey'?s|mcdonald'?s|burger king|wendy'?s|taco bell|subway|starbucks|dunkin|culver'?s|domino'?s|pizza hut|panera|chipotle|kfc|arby'?s|dairy queen|walgreens|cvs|dollar general|dollar tree|family dollar|autozone|o'?reilly auto|advance auto|napa auto|jiffy lube|valvoline|midas|meineke|mavis|pep boys|maaco|car-x|discount tire|les schwab|firestone|goodyear|safelite|u-haul|enterprise rent|budget rent|hertz|fedex|ups store|usps|chase bank|wells fargo|us bank|bank of america|associated bank|bmo harris|h&r block|jackson hewitt|state farm|american family|allstate|geico|roto-rooter|mr\.?\s*rooter|mr\.?\s*handyman|mr\.?\s*electric|servicemaster|servpro|stanley steemer|terminix|orkin|trugreen|culligan|leafguard|leaf filter|bath fitter|renewal by andersen|window world|tuff shed|public storage|extra space storage|cube smart|planet fitness|anytime fitness|great clips|sport clips|supercuts|petsmart|petco)\b/i;
  if (chainNameRx.test(name)) return true;

  const chainDomainRx = /(walmart\.com|target\.com|menards\.com|homedepot\.com|lowes\.com|acehardware\.com|truevalue\.com|tractorsupply\.com|harborfreight\.com|kwiktrip\.com|mcdonalds\.com|subway\.com|starbucks\.com|walgreens\.com|cvs\.com|autozone\.com|oreillyauto\.com|rotorooter\.com|servpro\.com|servicemaster\.com|culligan\.com|trugreen\.com|orkin\.com|terminix\.com|uhaul\.com|fedex\.com|ups\.com|usps\.com|\.gov(?:\/|$)|\.edu(?:\/|$))/i;
  if (site && chainDomainRx.test(site)) return true;

  return false;
}

/**
 * Searches clean editorial stock/commercial photography via Serper Images
 * for newly encountered industries (used by the auto-expanding stock cache + Gemini Vision verifier).
 */
function searchStockImagesCore_(params) {
  const props = PropertiesService.getScriptProperties();
  const serperKey = props.getProperty('SERPER_API_KEY');
  if (!serperKey) {
    return { success: false, error: 'SERPER_API_KEY not configured in Apps Script.' };
  }

  const rawQuery = String(params.query || params.q || '').trim();
  if (!rawQuery) {
    return { success: false, error: 'Missing required query parameter.' };
  }

  const limit = Math.min(20, Math.max(4, Number(params.limit || 12)));
  const cleanQuery = rawQuery + ' -shutterstock -istock -gettyimages -alamy -dreamstime -123rf -depositphotos -vecteezy -watermark -logo -clipart';

  const resp = UrlFetchApp.fetch('https://google.serper.dev/images', {
    method: 'post',
    contentType: 'application/json',
    headers: { 'X-API-KEY': serperKey },
    payload: JSON.stringify({ q: cleanQuery, gl: 'us', hl: 'en', num: 20 }),
    muteHttpExceptions: true
  });

  const code = resp.getResponseCode();
  const body = resp.getContentText();
  if (code < 200 || code >= 300) {
    return { success: false, error: 'Serper Images HTTP ' + code + ': ' + body.slice(0, 200) };
  }

  const parsed = JSON.parse(body);
  const rawImages = Array.isArray(parsed.images) ? parsed.images : [];
  const blockedHostsRx = /(shutterstock|istockphoto|gettyimages|alamy|dreamstime|123rf|depositphotos|vecteezy|stock\.adobe|freepik|canva|pinterest|facebook\.com|fbsbx\.com|instagram\.com|tiktok\.com|youtube\.com|ytimg\.com|yelpcdn\.com|amazon\.com|walmart\.com|ebay\.com|homedepot\.com|lowes\.com|menards\.com|aliexpress|temu|etsy\.com|svg|wikimedia\.org\/.*diagram)/i;

  const candidates = [];
  const seen = new Set();

  for (let i = 0; i < rawImages.length; i++) {
    const img = rawImages[i] || {};
    const u = String(img.imageUrl || '').trim();
    if (!u || !/^https?:\/\//i.test(u)) continue;
    if (seen.has(u)) continue;
    if (blockedHostsRx.test(u.toLowerCase())) continue;
    if (/\.(svg|gif|ico)(?:\?|$)/i.test(u)) continue;

    const w = Number(img.imageWidth || 0);
    const h = Number(img.imageHeight || 0);
    // Prefer landscape / clean editorial dimensions when reported
    if (w > 0 && h > 0) {
      if (w < 500 || h < 300) continue;
      if (h > w * 1.35) continue; // skip tall portrait pins
    }

    seen.add(u);
    candidates.push({
      url: u,
      title: String(img.title || ''),
      source: String(img.source || ''),
      width: w,
      height: h
    });
    if (candidates.length >= limit) break;
  }

  return {
    success: true,
    query: rawQuery,
    count: candidates.length,
    images: candidates
  };
}
