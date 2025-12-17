/**
 * @fileoverview Content script for scraping LinkedIn job applicant profiles.
 * Integrates with Naukri Profile Analyzer's backend-driven architecture.
 * Based on linkedin-job-expert scraper.js with overlay UI
 */
(function () {
  'use strict';

  console.log('[LinkedIn Scraper] Content script loaded');

  // Global variables
  let currentRoleId = null;
  let currentRoleName = null;
  let currentJobId = null;
  let isScrapingActive = false;
  let scrapedCount = 0;
  let errorCount = 0;
  let availableRoles = [];

  // Configuration for selectors
  const SELECTORS = {
    APPLICANT_ITEM: 'div[data-testid="applicantListCollectionRef"] > div[role="button"]',
    MAIN_PANEL: 'div[role="main"]',
    // Old UI: Direct link to resume
    RESUME_LINK: 'a[data-view-name="hiring-applicant-view-resume"]',
    // New UI: Button that opens resume modal
    RESUME_BUTTON_TEXT: 'Resume',
    // New UI: Download button inside modal (opens PDF in new tab)
    DOWNLOAD_BUTTON_TEXT: 'Download',
    // New UI: Dismiss button to close modal
    MODAL_DISMISS_BUTTON: 'button[aria-label="Dismiss"]',
    NAME_ELEMENT: 'a[href*="/in/"] > p',
    DROPDOWN_TRIGGER: 'div[data-view-name="hiring-applicant-filter-rating-dropdown"]',
    TOP_FIT: 'div[data-view-name="hiring-applicant-filter-rating-good-fit"]',
    MAYBE: 'div[data-view-name="hiring-applicant-filter-rating-maybe"]',
    NOT_A_FIT: 'div[data-view-name="hiring-applicant-filter-rating-not-a-fit"]'
  };

  // Categories to scrape
  const CATEGORIES = [
    { name: 'Top fit', selector: SELECTORS.TOP_FIT },
    { name: 'Maybe', selector: SELECTORS.MAYBE },
    { name: 'Not a fit', selector: SELECTORS.NOT_A_FIT }
  ];

  /**
   * Initialize the overlay on page load
   */
  async function initializeOverlay() {
    // Only show overlay on LinkedIn applicant pages
    // Supports multiple URL patterns:
    // Pattern 1: https://www.linkedin.com/hiring/applicants/?applicationId=...&jobId=...
    // Pattern 2: https://www.linkedin.com/hiring/jobs/{id}/applicants/...
    const pathname = window.location.pathname;
    const search = window.location.search;

    const isApplicantsPage =
      pathname.includes('/hiring/applicants') ||           // Pattern 1: Direct /hiring/applicants path
      (pathname.includes('/hiring/jobs/') && pathname.includes('/applicants')) || // Pattern 2: /hiring/jobs/{id}/applicants
      (search.includes('jobId=') && search.includes('applicationId=')); // Legacy query param check

    if (!isApplicantsPage) {
      console.log('[LinkedIn Scraper] Not on applicants page, skipping overlay');
      console.log('[LinkedIn Scraper] Current URL:', window.location.href);
      return;
    }

    console.log('[LinkedIn Scraper] ✅ Detected LinkedIn applicants page');
    console.log('[LinkedIn Scraper] Initializing overlay on applicants page');

    // Fetch roles from background
    await fetchRoles();

    // Create and inject overlay
    createOverlay();

    // Extract job ID from URL
    currentJobId = getJobIdFromUrl();

    // Validate job ID extraction
    if (!currentJobId) {
      console.error('[LinkedIn Scraper] ❌ Critical: Job ID extraction failed');
      alert('⚠️ LinkedIn Scraper Error\n\nCannot extract Job ID from the current URL.\n\nPlease ensure you are on a LinkedIn job applicants page.\n\nCheck the browser console for details.');
      return;
    }
  }

  /**
   * Fetch available roles from background script
   */
  async function fetchRoles() {
    try {
      console.log('[LinkedIn Scraper] Fetching roles from background...');
      const response = await sendToBackground({
        type: 'GET_ROLES_FOR_OVERLAY'
      });

      if (response.success && response.roles) {
        availableRoles = response.roles;
        console.log('[LinkedIn Scraper] ✅ Loaded', availableRoles.length, 'roles');

        if (availableRoles.length === 0) {
          console.warn('[LinkedIn Scraper] ⚠️ No roles found. Please create roles in the dashboard first.');
        }
      } else {
        console.error('[LinkedIn Scraper] ❌ Failed to fetch roles:', response.error);
        availableRoles = [];

        // Show error in overlay if it's created
        setTimeout(() => {
          updateOverlayStatus('❌ Failed to load roles. Check API key in dashboard.', true);
        }, 1000);
      }
    } catch (error) {
      console.error('[LinkedIn Scraper] ❌ Error fetching roles:', error);
      availableRoles = [];
    }
  }

  /**
   * Create and inject the overlay UI
   */
  function createOverlay() {
    // Remove existing overlay if any
    const existingOverlay = document.getElementById('linkedin-analyzer-overlay');
    if (existingOverlay) {
      existingOverlay.remove();
    }

    // Create overlay container
    const overlay = document.createElement('div');
    overlay.id = 'linkedin-analyzer-overlay';
    overlay.innerHTML = `
      <div style="
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        background: linear-gradient(135deg, #0077b5 0%, #00a0dc 100%);
        color: white;
        padding: 12px 24px;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
        z-index: 999999;
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      ">
        <div style="display: flex; align-items: center; gap: 16px;">
          <div style="
            background: white;
            color: #0077b5;
            font-weight: bold;
            padding: 4px 10px;
            border-radius: 6px;
            font-size: 14px;
          ">
            in
          </div>
          <span style="font-weight: 600; font-size: 15px;">LinkedIn Profile Analyzer</span>

          <select id="linkedin-role-selector" style="
            padding: 8px 12px;
            border-radius: 6px;
            border: 2px solid white;
            background: white;
            color: #0077b5;
            font-size: 14px;
            font-weight: 500;
            min-width: 200px;
            cursor: pointer;
            outline: none;
          ">
            <option value="">Select a role...</option>
            ${availableRoles.map(role =>
      `<option value="${role.id}">${role.name}</option>`
    ).join('')}
          </select>

          <button id="linkedin-start-analysis" disabled style="
            padding: 8px 20px;
            border-radius: 6px;
            border: 2px solid white;
            background: white;
            color: #0077b5;
            font-size: 14px;
            font-weight: 600;
            cursor: pointer;
            transition: all 0.3s ease;
            outline: none;
          ">
            🚀 Start Analysis
          </button>

          <span id="linkedin-status" style="
            font-size: 13px;
            color: #e0f2fe;
            font-weight: 500;
          "></span>
        </div>

        <button id="linkedin-close-overlay" style="
          background: transparent;
          border: 2px solid white;
          color: white;
          padding: 6px 12px;
          border-radius: 6px;
          cursor: pointer;
          font-size: 18px;
          font-weight: bold;
          transition: all 0.2s ease;
          outline: none;
        ">
          ✕
        </button>
      </div>
    `;

    // Inject at the top of the page
    document.body.insertBefore(overlay, document.body.firstChild);

    // Add body padding to prevent content from being hidden
    document.body.style.paddingTop = '60px';

    // Setup event listeners
    setupOverlayEventListeners();

    console.log('[LinkedIn Scraper] Overlay created successfully');
  }

  /**
   * Setup event listeners for overlay controls
   */
  function setupOverlayEventListeners() {
    const roleSelector = document.getElementById('linkedin-role-selector');
    const startButton = document.getElementById('linkedin-start-analysis');
    const closeButton = document.getElementById('linkedin-close-overlay');

    // Role selection change
    roleSelector?.addEventListener('change', (e) => {
      const selectedRoleId = e.target.value;

      if (selectedRoleId) {
        currentRoleId = parseInt(selectedRoleId);
        const selectedRole = availableRoles.find(r => r.id === currentRoleId);
        currentRoleName = selectedRole ? selectedRole.name : '';

        startButton.disabled = false;
        startButton.style.cursor = 'pointer';
        startButton.style.opacity = '1';

        console.log('[LinkedIn Scraper] Selected role:', currentRoleName);
      } else {
        currentRoleId = null;
        currentRoleName = null;
        startButton.disabled = true;
        startButton.style.cursor = 'not-allowed';
        startButton.style.opacity = '0.6';
      }
    });

    // Start analysis button
    startButton?.addEventListener('click', () => {
      if (currentRoleId && !isScrapingActive) {
        startScraping();
      }
    });

    // Close overlay button
    closeButton?.addEventListener('click', () => {
      const overlay = document.getElementById('linkedin-analyzer-overlay');
      if (overlay) {
        overlay.remove();
        document.body.style.paddingTop = '0';
      }
    });

    // Hover effects for buttons
    startButton?.addEventListener('mouseenter', () => {
      if (!startButton.disabled) {
        startButton.style.background = '#0077b5';
        startButton.style.color = 'white';
      }
    });

    startButton?.addEventListener('mouseleave', () => {
      startButton.style.background = 'white';
      startButton.style.color = '#0077b5';
    });

    closeButton?.addEventListener('mouseenter', () => {
      closeButton.style.background = 'rgba(255, 255, 255, 0.2)';
    });

    closeButton?.addEventListener('mouseleave', () => {
      closeButton.style.background = 'transparent';
    });
  }

  /**
   * Update overlay status message
   */
  function updateOverlayStatus(message, isError = false) {
    const statusElement = document.getElementById('linkedin-status');
    if (statusElement) {
      statusElement.textContent = message;
      statusElement.style.color = isError ? '#fecaca' : '#e0f2fe';
    }
  }

  /**
   * Listen for initialization message from background script (legacy support)
   */
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.type === 'INIT_LINKEDIN_SCRAPING') {
      currentRoleId = request.roleId;
      currentJobId = getJobIdFromUrl();

      console.log(`[LinkedIn Scraper] Initialized for role ${currentRoleId}, job ${currentJobId}`);

      startScraping();
      sendResponse({ success: true });
    }
    return true;
  });

  /**
   * Extract jobId from URL - supports both query parameter and path segment patterns
   * Pattern 1: Query parameter (?jobId=4323560321)
   * Pattern 2: Path segment (/hiring/jobs/4320470785/applicants)
   */
  function getJobIdFromUrl() {
    try {
      const currentUrl = window.location.href;
      let jobId = null;

      // Pattern 1: Query parameter (?jobId=4323560321)
      const urlParams = new URLSearchParams(window.location.search);
      jobId = urlParams.get('jobId');

      // Fallback: also check for 'jobPostingId' (older format)
      if (!jobId) {
        jobId = urlParams.get('jobPostingId');
      }

      // Pattern 2: Path segment (/hiring/jobs/4320470785/)
      if (!jobId) {
        const pathMatch = currentUrl.match(/\/hiring\/jobs\/(\d+)/);
        if (pathMatch && pathMatch[1]) {
          jobId = pathMatch[1];
        }
      }

      // Validation: Ensure job ID is a 10-digit number
      if (jobId) {
        const is10Digits = /^\d{10}$/.test(jobId);

        if (is10Digits) {
          console.log(`[LinkedIn Scraper] ✅ Discovered Job ID: ${jobId}`);
          return jobId;
        } else {
          console.error(`[LinkedIn Scraper] ❌ Invalid Job ID format: "${jobId}" (expected 10 digits)`);
          return null;
        }
      }

      // No job ID found
      console.error('[LinkedIn Scraper] ⚠️ No jobId found in URL');
      console.error('[LinkedIn Scraper] URL:', currentUrl);
      return null;
    } catch (error) {
      console.error('[LinkedIn Scraper] Could not extract jobId from URL:', error);
      return null;
    }
  }

  /**
   * Sleep utility for delays
   */
  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Find "Load more" button by text content
   */
  function findLoadMoreButton() {
    const buttons = document.querySelectorAll('button');
    for (const button of buttons) {
      if (button.textContent.trim().includes('Load more')) {
        return button;
      }
    }
    return null;
  }

  /**
   * Find "Show results" button inside filter dropdown
   */
  function findShowResultsButton() {
    const popovers = document.querySelectorAll('div[popover="manual"]');
    for (const popover of popovers) {
      const buttons = popover.querySelectorAll('button');
      for (const button of buttons) {
        if (button.textContent.trim().includes('Show results')) {
          return button;
        }
      }
    }
    return null;
  }

  /**
   * Convert blob to base64 string
   */
  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        // readAsDataURL returns: "data:application/pdf;base64,JVBERi0xLjQK..."
        // We need to extract only the base64 part after the comma
        const dataUrl = reader.result;
        const base64 = dataUrl.split(',')[1]; // Strip "data:application/pdf;base64," prefix
        resolve(base64);
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  /**
   * Robustly click an element using mouse events
   * Some frameworks (React, Ember) don't respond to simple .click()
   * @param {Element} element - The element to click
   */
  function robustClick(element) {
    if (!element) return;

    // Focus the element first
    if (element.focus) {
      element.focus();
    }

    // Dispatch a full mouse event sequence with proper coordinates
    // This works better with React/Ember than simple .click()
    const rect = element.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;

    const eventOptions = {
      bubbles: true,
      cancelable: true,
      view: window,
      button: 0,
      buttons: 1,
      clientX: centerX,
      clientY: centerY,
      screenX: centerX,
      screenY: centerY
    };

    // Dispatch events in proper sequence (single click, not double)
    element.dispatchEvent(new MouseEvent('mousedown', eventOptions));
    element.dispatchEvent(new MouseEvent('mouseup', eventOptions));
    element.dispatchEvent(new MouseEvent('click', eventOptions));
  }

  /**
   * Find a button element by its text content
   * @param {string} text - The text to search for
   * @param {Element} container - Container to search within (default: document)
   * @returns {Element|null} - The button element or null
   */
  function findButtonByText(text, container = document) {
    // First try to find span with exact text, then get parent button
    const spans = container.querySelectorAll('span');
    for (const span of spans) {
      if (span.textContent.trim() === text) {
        // Check if this span is inside a button
        const button = span.closest('button');
        if (button) return button;

        // Check for semantic clickable elements
        const clickableParent = span.closest('[role="button"], a');
        if (clickableParent) return clickableParent;

        // LinkedIn often uses divs with click handlers - look for any immediate interactive parent
        let parent = span.parentElement;
        let depth = 0;
        const maxDepth = 5;

        while (parent && depth < maxDepth) {
          const style = window.getComputedStyle(parent);
          const hasPointer = style.cursor === 'pointer';
          const hasOnClick = parent.onclick !== null;
          const hasTabIndex = parent.hasAttribute('tabindex');
          const hasAriaLabel = parent.hasAttribute('aria-label');

          if (hasPointer || hasOnClick || hasTabIndex || hasAriaLabel) {
            return parent;
          }

          parent = parent.parentElement;
          depth++;
        }

        // If no interactive parent found, return the span itself
        return span;
      }
    }

    // Fallback: search buttons directly
    const buttons = container.querySelectorAll('button');
    for (const button of buttons) {
      if (button.textContent.trim().includes(text)) {
        return button;
      }
    }

    return null;
  }

  /**
   * Find the Resume button in the applicant detail panel (new UI)
   * @param {Element} panel - The main panel element
   * @returns {Element|null} - The Resume button or null
   */
  function findResumeButton(panel) {
    return findButtonByText(SELECTORS.RESUME_BUTTON_TEXT, panel);
  }

  /**
   * Find the Download button in the resume modal (new UI)
   * @returns {Element|null} - The Download button or null
   */
  function findDownloadButton() {
    // The modal should be present in the document
    // Look for a button with "Download" text
    return findButtonByText(SELECTORS.DOWNLOAD_BUTTON_TEXT);
  }

  /**
   * Find PDF URL in the modal using multiple strategies
   * Focuses on the actual modal content, not stale page data
   * @returns {string|null} - The PDF URL or null if not found
   */
  function findPdfUrlInModal() {
    // URL patterns that indicate a LinkedIn PDF
    const urlPatterns = [
      'linkedin.com/dms/prv/document',
      'linkedin.com/ambry',
      'recruiter-candidate-document-pdf',
      'document-pdf-analyzed',
      'x-li-ambry-ep'
    ];

    // Helper to validate and clean URL
    function cleanUrl(url) {
      if (!url) return null;
      let cleaned = url.replace(/\\+$/, '').replace(/\\"/g, '"').replace(/\\\//g, '/');
      try {
        new URL(cleaned);
        return cleaned;
      } catch {
        return null;
      }
    }

    // Helper to check if URL matches our patterns
    function matchesPattern(url) {
      return url && urlPatterns.some(pattern => url.includes(pattern));
    }

    // Try to find the modal container first
    const modalSelectors = [
      '[role="dialog"]',
      '[aria-modal="true"]',
      '.artdeco-modal',
      '[data-test-modal]'
    ];

    let modalContainer = null;
    for (const selector of modalSelectors) {
      modalContainer = document.querySelector(selector);
      if (modalContainer) break;
    }

    const searchContainer = modalContainer || document;

    // Strategy 1: Look for anchor tags with PDF URLs
    const allLinks = searchContainer.querySelectorAll('a[href]');
    for (const link of allLinks) {
      const href = cleanUrl(link.href);
      if (matchesPattern(href)) return href;
    }

    // Strategy 2: Look for iframe with PDF
    const iframes = searchContainer.querySelectorAll('iframe[src]');
    for (const iframe of iframes) {
      const src = cleanUrl(iframe.src);
      if (matchesPattern(src)) return src;
    }

    // Strategy 3: Look for embed or object tags
    const embeds = searchContainer.querySelectorAll('embed[src], object[data]');
    for (const embed of embeds) {
      const src = cleanUrl(embed.src || embed.getAttribute('data'));
      if (matchesPattern(src)) return src;
    }

    // Strategy 4: Search data attributes
    const elementsWithData = searchContainer.querySelectorAll('[data-url], [data-href], [data-src], [data-download-url]');
    for (const el of elementsWithData) {
      const dataUrl = cleanUrl(
        el.getAttribute('data-url') || el.getAttribute('data-href') ||
        el.getAttribute('data-src') || el.getAttribute('data-download-url')
      );
      if (matchesPattern(dataUrl)) return dataUrl;
    }

    // Strategy 5: Look for the Download button's href
    const downloadButton = findDownloadButton();
    if (downloadButton) {
      if (downloadButton.tagName === 'A') {
        const href = cleanUrl(downloadButton.href);
        if (matchesPattern(href)) return href;
      }
      const parentAnchor = downloadButton.closest('a[href]');
      if (parentAnchor) {
        const href = cleanUrl(parentAnchor.href);
        if (matchesPattern(href)) return href;
      }
    }

    return null;
  }

  /**
   * Find and click the dismiss button to close the resume modal
   * @returns {boolean} - Whether the modal was closed
   */
  function closeResumeModal() {
    const dismissButton = document.querySelector(SELECTORS.MODAL_DISMISS_BUTTON);
    if (dismissButton) {
      robustClick(dismissButton);
      return true;
    }
    // Also try other common close button patterns
    const closeButtons = [
      'button[aria-label="Close"]',
      'button[aria-label="close"]',
      '[data-test-modal-close]',
      '.artdeco-modal__dismiss'
    ];
    for (const selector of closeButtons) {
      const btn = document.querySelector(selector);
      if (btn) {
        robustClick(btn);
        return true;
      }
    }
    return false;
  }

  /**
   * Fetch resume using the NEW UI flow (modal-based)
   * Flow: Click Resume -> Wait for modal -> Click Download -> Background captures new tab -> Fetch PDF -> Close modal
   * @param {Element} mainPanel - The main panel element
   * @returns {Promise<string|null>} - Base64 encoded PDF or null on failure
   */
  async function fetchResumeViaNewUI(mainPanel) {
    // Step 1: Find and click the Resume button
    const resumeButton = findResumeButton(mainPanel);
    if (!resumeButton) return null;

    robustClick(resumeButton);
    await sleep(3000); // Wait for modal

    // Step 2: Find the Download button in the modal (with retries)
    let downloadButton = null;
    let retries = 0;
    const maxRetries = 5;

    while (!downloadButton && retries < maxRetries) {
      downloadButton = findDownloadButton();
      if (!downloadButton) {
        await sleep(1000);
        retries++;
      }
    }

    if (!downloadButton) {
      closeResumeModal();
      return null;
    }

    await sleep(1500); // Wait for modal content

    // Step 3: Try to find a direct PDF link in the modal (with retries)
    let pdfUrl = null;
    let urlRetries = 0;
    const maxUrlRetries = 3;

    while (!pdfUrl && urlRetries < maxUrlRetries) {
      pdfUrl = findPdfUrlInModal();
      if (!pdfUrl) {
        await sleep(1000);
        urlRetries++;
      }
    }

    if (pdfUrl) {
      try {
        const response = await fetch(pdfUrl);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const blob = await response.blob();
        const base64 = await blobToBase64(blob);
        closeResumeModal();
        return base64;
      } catch (error) {
        console.error('[LinkedIn Scraper] Error fetching PDF:', error);
        // Continue to try tab capture method
      }
    }

    // Step 4: Tell background script to start monitoring for new tabs
    const monitorResult = await sendToBackground({
      type: 'LINKEDIN_DOWNLOAD_RESUME',
      data: {}
    });

    if (!monitorResult || !monitorResult.ready) {
      closeResumeModal();
      return null;
    }

    // Step 5: Click the download button - this will open a new tab
    robustClick(downloadButton);

    // Step 7: Wait for the new tab to open and be captured by background script
    // Increased wait time to ensure the tab has time to navigate to the PDF URL
    await sleep(3000);

    // Step 8: Ask background script for the captured PDF
    console.log('[LinkedIn Scraper] Requesting captured PDF from background...');
    const captureResult = await sendToBackground({
      type: 'LINKEDIN_CAPTURE_PDF_TAB',
      data: {}
    });

    if (captureResult && captureResult.success && captureResult.resumeBase64) {
      console.log('[LinkedIn Scraper] Successfully got PDF from background script');
      closeResumeModal();
      return captureResult.resumeBase64;
    }

    console.log('[LinkedIn Scraper] Could not capture PDF via background:', captureResult?.error);

    // Step 9: Close the modal
    closeResumeModal();

    console.log('[LinkedIn Scraper] Could not fetch resume via new UI');
    return null;
  }

  /**
   * Fetch resume using the OLD UI flow (direct link)
   * @param {Element} mainPanel - The main panel element
   * @returns {Promise<string|null>} - Base64 encoded PDF or null on failure
   */
  async function fetchResumeViaOldUI(mainPanel) {
    const resumeLinkElement = mainPanel.querySelector(SELECTORS.RESUME_LINK);

    if (!resumeLinkElement) {
      return null;
    }

    const resumeUrl = resumeLinkElement.href;
    console.log('[LinkedIn Scraper] Found resume link (old UI):', resumeUrl);

    try {
      const response = await fetch(resumeUrl);
      const blob = await response.blob();
      const base64 = await blobToBase64(blob);
      return base64;
    } catch (error) {
      console.error('[LinkedIn Scraper] Error fetching resume via old UI:', error);
      return null;
    }
  }

  /**
   * Fetch resume - tries old UI first, then new UI
   * @param {Element} mainPanel - The main panel element
   * @param {string} applicantName - Name of the applicant (for logging)
   * @returns {Promise<string|null>} - Base64 encoded PDF or null on failure
   */
  async function fetchResume(mainPanel, applicantName) {
    console.log(`[LinkedIn Scraper] Fetching resume for: ${applicantName}`);

    // Try old UI first (direct link)
    let resumeBase64 = await fetchResumeViaOldUI(mainPanel);

    if (resumeBase64) {
      console.log(`[LinkedIn Scraper] Successfully fetched resume via old UI for ${applicantName}`);
      return resumeBase64;
    }

    // Try new UI (modal-based)
    console.log(`[LinkedIn Scraper] Old UI not available, trying new UI for ${applicantName}`);
    resumeBase64 = await fetchResumeViaNewUI(mainPanel);

    if (resumeBase64) {
      console.log(`[LinkedIn Scraper] Successfully fetched resume via new UI for ${applicantName}`);
      return resumeBase64;
    }

    console.log(`[LinkedIn Scraper] Could not fetch resume for ${applicantName}`);
    return null;
  }

  /**
   * Send message to background script
   */
  function sendToBackground(message) {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage(message, resolve);
    });
  }

  /**
   * Send progress update to background/dashboard
   */
  async function sendProgressUpdate(status, data = {}) {
    await sendToBackground({
      type: 'LINKEDIN_SCRAPING_PROGRESS',
      status: status,
      data: {
        roleId: currentRoleId,
        jobId: currentJobId,
        scrapedCount: scrapedCount,
        errorCount: errorCount,
        ...data
      }
    });

    // Update overlay status
    if (status === 'started') {
      updateOverlayStatus('🔄 Scraping started...');
    } else if (status === 'processing') {
      updateOverlayStatus(`✅ Scraped ${scrapedCount} profiles | ❌ ${errorCount} errors`);
    } else if (status === 'completed') {
      updateOverlayStatus(`✅ Completed! ${scrapedCount} profiles analyzed`);
    } else if (status === 'error') {
      updateOverlayStatus(`❌ Error: ${data.error}`, true);
    }
  }

  /**
   * Main scraping orchestrator
   */
  async function startScraping() {
    if (isScrapingActive) {
      console.log('[LinkedIn Scraper] Scraping already in progress');
      return;
    }

    if (!currentRoleId) {
      console.error('[LinkedIn Scraper] No role ID provided for scraping');
      return;
    }

    isScrapingActive = true;
    scrapedCount = 0;
    errorCount = 0;

    console.log(`[LinkedIn Scraper] Starting analysis for role ID ${currentRoleId}...`);
    await sendProgressUpdate('started');

    try {
      await scrapeAllTabs();
      console.log('[LinkedIn Scraper] Analysis completed successfully');
      await sendProgressUpdate('completed', {
        message: `Successfully scraped ${scrapedCount} profiles with ${errorCount} errors`
      });
    } catch (error) {
      console.error('[LinkedIn Scraper] Scraping error:', error);
      await sendProgressUpdate('error', {
        error: error.message
      });
    } finally {
      isScrapingActive = false;
    }
  }

  /**
   * Process all applicants in the current tab/category
   */
  async function processCurrentTab() {
    console.log('[LinkedIn Scraper] Processing current applicant list...');

    let processedCount = 0;
    let loadMoreAttempts = 0;
    const maxLoadMoreAttempts = 3; // Prevent infinite loops

    while (true) {
      const allApplicants = document.querySelectorAll(SELECTORS.APPLICANT_ITEM);

      // If no applicants visible or no new applicants, try clicking "Load more" first
      if (allApplicants.length === 0 || allApplicants.length <= processedCount) {
        const loadMoreButton = findLoadMoreButton();

        if (loadMoreButton && loadMoreAttempts < maxLoadMoreAttempts) {
          console.log(`[LinkedIn Scraper] No${allApplicants.length === 0 ? '' : ' new'} applicants visible, clicking "Load more" button...`);
          robustClick(loadMoreButton);
          loadMoreAttempts++;
          await sleep(3000); // Wait for applicants to load
          continue; // Re-check applicants after loading
        }

        // No Load more button or max attempts reached
        if (allApplicants.length === 0) {
          console.log('[LinkedIn Scraper] Found 0 applicants in this category (after Load more attempts)');
        } else {
          console.log('[LinkedIn Scraper] No new applicants loaded');
        }
        break;
      }

      // Reset load more attempts counter when we find applicants
      loadMoreAttempts = 0;

      const newApplicantsCount = allApplicants.length - processedCount;
      console.log(`[LinkedIn Scraper] Found ${newApplicantsCount} new applicants. Processing...`);

      for (let i = processedCount; i < allApplicants.length; i++) {
        const applicantItem = allApplicants[i];
        console.log(`[LinkedIn Scraper] Processing applicant ${i + 1} of ${allApplicants.length}...`);

        // Click to open detail panel
        robustClick(applicantItem);
        await sleep(2500); // Wait for panel to load

        try {
          const mainPanel = document.querySelector(SELECTORS.MAIN_PANEL);
          if (!mainPanel) {
            console.error('[LinkedIn Scraper] Could not find applicant detail panel');
            errorCount++;
            continue;
          }

          // Extract applicant data
          const nameElement = mainPanel.querySelector(SELECTORS.NAME_ELEMENT);
          const applicantName = nameElement ? nameElement.textContent.trim() : 'Unknown Name';

          const profileLinkElement = nameElement ? nameElement.closest('a') : null;
          const profileUrl = profileLinkElement ? profileLinkElement.href : '';

          // Extract headline and location
          let headline = '';
          let location = '';
          if (nameElement) {
            const parentContainer = nameElement.closest('div').parentElement;
            if (parentContainer) {
              const allParagraphs = parentContainer.querySelectorAll('p');
              // Based on LinkedIn structure:
              // allParagraphs[0] = Name
              // allParagraphs[1] = Connection Degree (e.g., "· 3rd")
              // allParagraphs[2] = Headline
              // allParagraphs[3] = Location
              if (allParagraphs[2]) {
                headline = allParagraphs[2].textContent.trim();
              }
              if (allParagraphs[3]) {
                location = allParagraphs[3].textContent.trim();
              }
            }
          }

          console.log(`[LinkedIn Scraper] Extracted data for ${applicantName}:`, {
            headline: headline || 'No headline found',
            location: location || 'No location found',
            profileUrl: profileUrl || 'No profile link found'
          });

          // Fetch resume using the unified function (supports both old and new UI)
          try {
            const resumeBase64 = await fetchResume(mainPanel, applicantName);

            if (resumeBase64) {
              const profileData = {
                roleId: currentRoleId,
                jobId: currentJobId,
                name: applicantName,
                headline: headline || '',
                location: location || '',
                profileUrl: profileUrl,
                resumeBase64: resumeBase64
              };

              console.log(`[LinkedIn Scraper] Submitting profile data for ${applicantName}:`, {
                roleId: profileData.roleId,
                jobId: profileData.jobId,
                name: profileData.name,
                headline: profileData.headline,
                location: profileData.location,
                profileUrl: profileData.profileUrl,
                hasResume: !!profileData.resumeBase64,
                resumeSize: profileData.resumeBase64 ? profileData.resumeBase64.length : 0
              });

              // Submit to background script for API submission
              const result = await sendToBackground({
                type: 'LINKEDIN_PROFILE_SCRAPED',
                data: profileData
              });

              if (result && result.success) {
                console.log(`[LinkedIn Scraper] Successfully submitted ${applicantName} to analysis queue`);
                scrapedCount++;
                await sendProgressUpdate('processing');
              } else {
                console.error(`[LinkedIn Scraper] Failed to submit ${applicantName}:`, result?.error);
                errorCount++;
              }
            } else {
              console.log(`[LinkedIn Scraper] No resume found for ${applicantName} - skipping`);
              errorCount++;
            }
          } catch (resumeError) {
            console.error(`[LinkedIn Scraper] Error fetching resume for ${applicantName}:`, resumeError);
            errorCount++;
          }
        } catch (error) {
          console.error(`[LinkedIn Scraper] Error processing applicant ${i + 1}:`, error);
          errorCount++;
        }

        await sleep(1500); // Pause between each applicant
      }

      processedCount = allApplicants.length;

      // Continue the loop - "Load more" check is at the start of the loop
      // This allows the loop to check for new applicants and click "Load more" if needed
    }

    console.log('[LinkedIn Scraper] Finished processing this category.');
  }

  /**
   * Main controlling function - processes all applicant categories
   */
  async function scrapeAllTabs() {
    console.log('[LinkedIn Scraper] Processing applicant categories...');

    const dropdownTrigger = document.querySelector(SELECTORS.DROPDOWN_TRIGGER);
    if (!dropdownTrigger) {
      throw new Error('Could not find the applicant filter dropdown trigger');
    }

    // Get the currently selected category
    const defaultCategoryLabel = dropdownTrigger.querySelector('label');
    const defaultCategoryName = defaultCategoryLabel ? defaultCategoryLabel.textContent.trim() : 'Unknown';

    console.log(`[LinkedIn Scraper] Processing default loaded category: "${defaultCategoryName}"`);
    await processCurrentTab();

    // Process remaining categories
    for (const category of CATEGORIES) {
      // Skip if this is the category we just processed
      if (defaultCategoryName.startsWith(category.name)) {
        console.log(`[LinkedIn Scraper] Skipping ${category.name}, it was the default`);
        continue;
      }

      // Re-find the trigger each time (DOM may have changed)
      const dropdownTriggerButton = document.querySelector(SELECTORS.DROPDOWN_TRIGGER);
      if (!dropdownTriggerButton) {
        console.error('[LinkedIn Scraper] Could not find applicant filter dropdown. Stopping.');
        return;
      }

      console.log(`[LinkedIn Scraper] Clicking dropdown trigger to find "${category.name}"...`);
      robustClick(dropdownTriggerButton);
      await sleep(2000); // Wait for dropdown to open

      const optionButton = document.querySelector(category.selector);

      if (optionButton) {
        console.log(`[LinkedIn Scraper] Selecting category: ${category.name}`);
        robustClick(optionButton);
        await sleep(1000); // Wait for selection to register

        // Click "Show results" button
        const showResultsButton = findShowResultsButton();
        if (showResultsButton) {
          console.log('[LinkedIn Scraper] Clicking "Show results"...');
          robustClick(showResultsButton);
          await sleep(4000); // Wait for list to reload

          console.log(`[LinkedIn Scraper] Processing new category: ${category.name}`);
          await processCurrentTab();
        } else {
          console.error(`[LinkedIn Scraper] Could not find "Show results" button after selecting ${category.name}`);
          // Close the dropdown to be safe
          robustClick(dropdownTriggerButton);
          await sleep(500);
        }
      } else {
        console.log(`[LinkedIn Scraper] Could not find category option selector: ${category.selector}`);
        // Close the dropdown
        robustClick(dropdownTriggerButton);
        await sleep(500);
      }
    }

    console.log('[LinkedIn Scraper] All categories processed! Check the dashboard for analysis progress.');
  }

  // Initialize overlay when DOM is ready
  console.log('[LinkedIn Scraper] Script initialization - DOM state:', document.readyState);

  if (document.readyState === 'loading') {
    console.log('[LinkedIn Scraper] Waiting for DOMContentLoaded...');
    document.addEventListener('DOMContentLoaded', () => {
      console.log('[LinkedIn Scraper] DOMContentLoaded event fired');
      initializeOverlay();
    });
  } else {
    // DOM already loaded
    console.log('[LinkedIn Scraper] DOM already loaded, initializing immediately');
    // Use setTimeout to ensure page elements are fully rendered
    setTimeout(initializeOverlay, 500);
  }

})();
