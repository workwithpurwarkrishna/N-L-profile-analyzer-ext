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
    RESUME_LINK: 'a[data-view-name="hiring-applicant-view-resume"]',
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
    // URL pattern: https://www.linkedin.com/hiring/applicants/?applicationId=...&jobId=...
    const isApplicantsPage = window.location.pathname.includes('/hiring/applicants') ||
      (window.location.search.includes('jobId=') && window.location.search.includes('applicationId='));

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
   * Extract jobId from URL query parameters
   */
  function getJobIdFromUrl() {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      // LinkedIn uses 'jobId' parameter in the URL
      let jobId = urlParams.get('jobId');

      // Fallback: also check for 'jobPostingId' (older format)
      if (!jobId) {
        jobId = urlParams.get('jobPostingId');
      }

      if (jobId) {
        console.log(`[LinkedIn Scraper] ✅ Discovered Job ID: ${jobId}`);
      } else {
        console.log('[LinkedIn Scraper] ⚠️ No jobId found in URL parameters');
        console.log('[LinkedIn Scraper] URL search params:', window.location.search);
      }
      return jobId;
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

    while (true) {
      const allApplicants = document.querySelectorAll(SELECTORS.APPLICANT_ITEM);

      if (allApplicants.length === 0) {
        console.log('[LinkedIn Scraper] Found 0 applicants in this category');
        break;
      }

      if (allApplicants.length <= processedCount) {
        console.log('[LinkedIn Scraper] No new applicants loaded');
        break;
      }

      const newApplicantsCount = allApplicants.length - processedCount;
      console.log(`[LinkedIn Scraper] Found ${newApplicantsCount} new applicants. Processing...`);

      for (let i = processedCount; i < allApplicants.length; i++) {
        const applicantItem = allApplicants[i];
        console.log(`[LinkedIn Scraper] Processing applicant ${i + 1} of ${allApplicants.length}...`);

        // Click to open detail panel
        applicantItem.click();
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

          // Find resume link
          const resumeLinkElement = mainPanel.querySelector(SELECTORS.RESUME_LINK);

          if (resumeLinkElement) {
            const resumeUrl = resumeLinkElement.href;
            console.log(`[LinkedIn Scraper] Fetching resume data for: ${applicantName}`);

            try {
              // Fetch resume PDF
              const response = await fetch(resumeUrl);
              const resumeBlob = await response.blob();
              const resumeBase64 = await blobToBase64(resumeBlob);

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
            } catch (resumeError) {
              console.error(`[LinkedIn Scraper] Error fetching resume for ${applicantName}:`, resumeError);
              errorCount++;
            }
          } else {
            console.log(`[LinkedIn Scraper] No resume link found for ${applicantName} - skipping`);
            errorCount++;
          }
        } catch (error) {
          console.error(`[LinkedIn Scraper] Error processing applicant ${i + 1}:`, error);
          errorCount++;
        }

        await sleep(1500); // Pause between each applicant
      }

      processedCount = allApplicants.length;

      // Check for "Load more" button
      const loadMoreButton = findLoadMoreButton();
      if (loadMoreButton) {
        console.log('[LinkedIn Scraper] Clicking "Load more" button...');
        loadMoreButton.click();
        await sleep(3000); // Wait for new applicants to load
      } else {
        console.log('[LinkedIn Scraper] No "Load more" button found. Finished with this category.');
        break;
      }
    }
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
      dropdownTriggerButton.click();
      await sleep(2000); // Wait for dropdown to open

      const optionButton = document.querySelector(category.selector);

      if (optionButton) {
        console.log(`[LinkedIn Scraper] Selecting category: ${category.name}`);
        optionButton.click();
        await sleep(1000); // Wait for selection to register

        // Click "Show results" button
        const showResultsButton = findShowResultsButton();
        if (showResultsButton) {
          console.log('[LinkedIn Scraper] Clicking "Show results"...');
          showResultsButton.click();
          await sleep(4000); // Wait for list to reload

          console.log(`[LinkedIn Scraper] Processing new category: ${category.name}`);
          await processCurrentTab();
        } else {
          console.error(`[LinkedIn Scraper] Could not find "Show results" button after selecting ${category.name}`);
          // Close the dropdown to be safe
          dropdownTriggerButton.click();
          await sleep(500);
        }
      } else {
        console.log(`[LinkedIn Scraper] Could not find category option selector: ${category.selector}`);
        // Close the dropdown
        dropdownTriggerButton.click();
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
