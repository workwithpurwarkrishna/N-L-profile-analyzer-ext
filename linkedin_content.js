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

  // ============================================================================
  // PHASE 2: API-BASED SCRAPING FUNCTIONS
  // ============================================================================

  /**
   * Extract CSRF token from JSESSIONID cookie
   * @returns {string|null} - The CSRF token or null if not found
   */
  function getCsrfToken() {
    const match = document.cookie.match(/JSESSIONID="([^"]+)"/);
    const token = match ? match[1] : null;

    if (!token) {
      console.error('[LinkedIn Scraper] Failed to extract CSRF token - user may not be logged in');
    }

    return token;
  }

  /**
   * Fetch all applicant URNs for a job using LinkedIn's GraphQL API
   * @param {string} jobId - The LinkedIn job ID
   * @param {string} csrfToken - The CSRF token for authentication
   * @returns {Promise<Array<string>>} - Array of applicant URNs
   */
  async function fetchAllApplicantUrns(jobId, csrfToken) {
    console.log('[LinkedIn Scraper] Fetching all applicant URNs...');

    const QUERY_ID_APPLICANTS = 'voyagerHiringDashJobApplications.5d1b267aefd65d434242bcbd94dcbf7e';
    const COMMON_HEADERS = {
      'accept': 'application/vnd.linkedin.normalized+json+2.1',
      'csrf-token': csrfToken,
      'x-li-lang': 'en_US',
      'x-restli-protocol-version': '2.0.0'
    };

    let allUrns = [];
    let start = 0;
    const count = 40;
    let hasMore = true;

    while (hasMore) {
      const jobUrn = `urn:li:fsd_jobPosting:${jobId}`;
      const variables = `(start:${start},count:${count},jobPosting:${encodeURIComponent(jobUrn)},sortType:APPLIED_DATE,sortOrder:DESCENDING,ratings:List(UNRATED,GOOD_FIT,MAYBE,NOT_A_FIT))`;
      const url = `https://www.linkedin.com/voyager/api/graphql?variables=${variables}&queryId=${QUERY_ID_APPLICANTS}`;

      try {
        const response = await fetch(url, { headers: COMMON_HEADERS });

        if (!response.ok) {
          console.error(`[LinkedIn Scraper] HTTP ${response.status} error fetching applicants`);
          throw new Error(`HTTP ${response.status}`);
        }

        const json = await response.json();
        const criteriaData = json.data?.data?.hiringDashJobApplicationsByCriteria;
        const elements = criteriaData?.['*elements'] || [];

        if (elements.length === 0) {
          hasMore = false;
        } else {
          allUrns.push(...elements);
          start += count;
          await sleep(1000);
        }
      } catch (err) {
        console.error('[LinkedIn Scraper] Error fetching applicants:', err);
        hasMore = false;
      }
    }

    console.log(`[LinkedIn Scraper] Found ${allUrns.length} total applicants`);
    return allUrns;
  }

  /**
   * Fetch applicant details and resumes in batches with virus scan retry logic
   * @param {Array<string>} applicantUrns - Array of applicant URNs
   * @param {string} jobId - The LinkedIn job ID
   * @param {string} csrfToken - The CSRF token for authentication
   * @returns {Promise<Array<Object>>} - Array of applicant data objects
   */
  async function fetchApplicantDetails(applicantUrns, jobId, csrfToken) {
    console.log('[LinkedIn Scraper] Fetching applicant details and resumes...');

    const QUERY_ID_RESUME = 'voyagerHiringDashJobApplications.2728b3cc3eafcf1202869d5fb1d488e3';
    const MAX_SCAN_RETRIES = 10;
    const BATCH_SIZE = 10;
    const COMMON_HEADERS = {
      'accept': 'application/vnd.linkedin.normalized+json+2.1',
      'csrf-token': csrfToken,
      'x-li-lang': 'en_US',
      'x-restli-protocol-version': '2.0.0'
    };

    let finalResults = [];
    const totalBatches = Math.ceil(applicantUrns.length / BATCH_SIZE);

    for (let i = 0; i < applicantUrns.length; i += BATCH_SIZE) {
      const batchNumber = Math.floor(i / BATCH_SIZE) + 1;

      let pendingUrns = applicantUrns.slice(i, i + BATCH_SIZE);
      let attempt = 0;

      while (pendingUrns.length > 0 && attempt < MAX_SCAN_RETRIES) {
        const encodedBatch = pendingUrns.map(urn => encodeURIComponent(urn));
        const listStr = `List(${encodedBatch.join(',')})`;
        const variables = `(jobApplicationUrns:${listStr})`;
        const url = `https://www.linkedin.com/voyager/api/graphql?variables=${variables}&queryId=${QUERY_ID_RESUME}`;

        try {
          const response = await fetch(url, { headers: COMMON_HEADERS });

          if (!response.ok) {
            console.error(`[LinkedIn Scraper] Batch ${batchNumber} failed: HTTP ${response.status}`);
            break;
          }

          const json = await response.json();

          // Create lookup map for quick access
          const includedMap = new Map();
          (json.included || []).forEach(item => {
            if (item.entityUrn) includedMap.set(item.entityUrn, item);
          });

          let nextRoundUrns = [];

          // Process each URN in the batch
          for (const appUrn of pendingUrns) {
            const appObj = includedMap.get(appUrn);

            // Default values
            let data = {
              jobId: jobId,
              applicantUrn: appUrn,
              name: 'Unknown',
              headline: '',
              location: '',
              profileUrl: '',
              email: '', // Extracted but not sent to backend yet
              phone: '', // Extracted but not sent to backend yet
              resumeStatus: 'NO_RESUME_FOUND',
              downloadUrl: null
            };

            let isScanning = false;

            if (appObj) {
              // Extract contact info (for future use)
              if (appObj.contactEmail) data.email = appObj.contactEmail;
              if (appObj.contactPhoneNumber?.number) data.phone = appObj.contactPhoneNumber.number;

              // Extract profile info
              const profileUrn = appObj['*applicantProfile'];
              if (profileUrn) {
                const profileObj = includedMap.get(profileUrn);
                if (profileObj) {
                  data.name = `${profileObj.firstName || ''} ${profileObj.lastName || ''}`.trim() || 'Unknown';
                  data.headline = profileObj.headline || '';

                  if (profileObj.publicIdentifier) {
                    data.profileUrl = `https://www.linkedin.com/in/${profileObj.publicIdentifier}`;
                  }

                  // Extract location
                  const geoUrn = profileObj.geoLocation?.['*geo'];
                  if (geoUrn) {
                    const geoObj = includedMap.get(geoUrn);
                    if (geoObj) data.location = geoObj.defaultLocalizedName || '';
                  }
                }
              }

              // Extract resume info
              const resumeUrn = appObj.jobApplicationResume?.['*elements']?.[0];
              if (resumeUrn) {
                const resumeObj = includedMap.get(resumeUrn);
                if (resumeObj) {
                  data.resumeStatus = resumeObj.virusScanStatus || 'UNKNOWN';

                  if (resumeObj.downloadUrl) {
                    data.downloadUrl = resumeObj.downloadUrl;
                    data.resumeStatus = 'RESUME_READY';
                  } else if (data.resumeStatus === 'RESUME_VIRUS_SCAN_IN_PROGRESS' || data.resumeStatus === 'SCANNING') {
                    isScanning = true;
                  }
                }
              }
            }

            if (isScanning) {
              nextRoundUrns.push(appUrn);
            } else {
              finalResults.push(data);
            }
          }

          pendingUrns = nextRoundUrns;

          if (pendingUrns.length > 0) {
            attempt++;
            console.log(`[LinkedIn Scraper] Waiting for virus scan on ${pendingUrns.length} files (attempt ${attempt}/${MAX_SCAN_RETRIES})...`);
            await sleep(4000);
          }

        } catch (err) {
          console.error(`[LinkedIn Scraper] Error in batch ${batchNumber}:`, err);
          break;
        }
      }

      // Handle stuck files
      if (pendingUrns.length > 0) {
        console.warn(`[LinkedIn Scraper] ${pendingUrns.length} files stuck in scanning - skipping`);
        pendingUrns.forEach(u => finalResults.push({
          jobId: jobId,
          applicantUrn: u,
          name: 'Unknown',
          headline: '',
          location: '',
          profileUrl: '',
          resumeStatus: 'STUCK_IN_SCANNING',
          downloadUrl: null
        }));
      }
    }

    console.log(`[LinkedIn Scraper] Fetched details for ${finalResults.length} applicants`);
    return finalResults;
  }

  /**
   * Download resume from LinkedIn URL and convert to base64
   * @param {string} resumeUrl - The LinkedIn resume download URL
   * @returns {Promise<Object|null>} - Object with {base64, fileType} or null on failure
   */
  async function downloadResumeAsBase64(resumeUrl) {
    try {
      const response = await fetch(resumeUrl);

      if (!response.ok) {
        console.error(`[LinkedIn Scraper] Failed to download resume: HTTP ${response.status}`);
        return null;
      }

      const blob = await response.blob();
      const base64 = await blobToBase64(blob);

      // Detect file type from blob MIME type or infer from magic bytes
      const fileType = detectFileType(blob);

      return { base64, fileType };
    } catch (error) {
      console.error('[LinkedIn Scraper] Error downloading resume:', error);
      return null;
    }
  }

  /**
   * Detect file type from blob
   * @param {Blob} blob - The file blob
   * @returns {string} - File type: 'pdf', 'docx', 'doc', or 'unknown'
   */
  function detectFileType(blob) {
    const mimeType = blob.type.toLowerCase();

    // Map MIME types to file types
    if (mimeType.includes('pdf')) {
      return 'pdf';
    } else if (mimeType.includes('wordprocessingml') || mimeType.includes('vnd.openxmlformats-officedocument')) {
      return 'docx';
    } else if (mimeType.includes('msword') || mimeType.includes('application/msword')) {
      return 'doc';
    } else if (mimeType.includes('vnd.ms-word')) {
      return 'doc';
    }

    // Default to pdf if unknown (backward compatibility)
    console.warn(`[LinkedIn Scraper] Unknown MIME type: ${mimeType}, defaulting to pdf`);
    return 'pdf';
  }

  // ============================================================================
  // END OF PHASE 2 API FUNCTIONS
  // ============================================================================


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
   * Main scraping orchestrator - API-based (Phase 2)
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

    if (!currentJobId) {
      console.error('[LinkedIn Scraper] No job ID available for scraping');
      updateOverlayStatus('❌ Error: No job ID found', true);
      return;
    }

    isScrapingActive = true;
    scrapedCount = 0;
    errorCount = 0;

    console.log(`[LinkedIn Scraper] Starting API-based analysis for role ${currentRoleId}, job ${currentJobId}...`);
    await sendProgressUpdate('started');

    try {
      // Step 1: Extract CSRF token
      const csrfToken = getCsrfToken();
      if (!csrfToken) {
        throw new Error('Failed to extract CSRF token. Please ensure you are logged in to LinkedIn.');
      }

      // Step 2: Fetch all applicant URNs
      const applicantUrns = await fetchAllApplicantUrns(currentJobId, csrfToken);

      if (applicantUrns.length === 0) {
        console.log('[LinkedIn Scraper] No applicants found for this job');
        await sendProgressUpdate('completed', {
          message: 'No applicants found'
        });
        return;
      }

      // Step 3: Fetch applicant details and resumes
      const applicants = await fetchApplicantDetails(applicantUrns, currentJobId, csrfToken);

      // Step 3.5: Check which candidates are already analyzed (optimization to skip resume download)
      console.log(`[LinkedIn Scraper] Checking analysis status for ${applicants.length} applicants...`);
      updateOverlayStatus(`🔍 Checking analysis status...`);

      let unanalyzedApplicants = [];
      let alreadyAnalyzedCount = 0;

      try {
        // Extract profile URLs from all applicants
        const allProfileUrls = applicants.map(a => a.profileUrl);

        // Call status-check API with job_id filter
        const statusResult = await sendToBackground({
          type: 'LINKEDIN_STATUS_CHECK',
          data: {
            role_id: currentRoleId,
            job_id: currentJobId,
            linkedin_profile_urls: allProfileUrls
          }
        });

        if (statusResult && statusResult.success && statusResult.response) {
          const analyzedSet = new Set(
            statusResult.response.candidates
              .filter(c => c.has_analysis)
              .map(c => c.identifier)
          );

          // Filter to only unanalyzed applicants
          unanalyzedApplicants = applicants.filter(a => !analyzedSet.has(a.profileUrl));
          alreadyAnalyzedCount = applicants.length - unanalyzedApplicants.length;

          console.log(`[LinkedIn Scraper] Status check: ${alreadyAnalyzedCount} already analyzed, ${unanalyzedApplicants.length} need analysis`);
        } else {
          // If status check fails, proceed with all applicants (fallback)
          console.warn('[LinkedIn Scraper] Status check failed, processing all applicants');
          unanalyzedApplicants = applicants;
        }
      } catch (error) {
        // If status check fails, proceed with all applicants (fallback)
        console.error('[LinkedIn Scraper] Status check error:', error);
        unanalyzedApplicants = applicants;
      }

      // Step 4: Download resumes and submit in bulk chunks (only for unanalyzed candidates)
      console.log(`[LinkedIn Scraper] Processing ${unanalyzedApplicants.length} unanalyzed applicants in bulk chunks...`);
      updateOverlayStatus(`🔄 Processing ${unanalyzedApplicants.length} new applicants...`);

      const CHUNK_SIZE = 25;
      let processedCount = 0;

      for (let i = 0; i < unanalyzedApplicants.length; i += CHUNK_SIZE) {
        const chunk = unanalyzedApplicants.slice(i, i + CHUNK_SIZE);
        console.log(`[LinkedIn Scraper] Processing chunk ${Math.floor(i / CHUNK_SIZE) + 1}/${Math.ceil(unanalyzedApplicants.length / CHUNK_SIZE)}`);

        // Build bulk payload for this chunk
        let bulkPayload = [];

        for (let applicant of chunk) {
          processedCount++;

          // Skip if no resume URL
          if (!applicant.downloadUrl || applicant.resumeStatus === 'NO_RESUME_FOUND') {
            console.log(`[LinkedIn Scraper] Skipping ${applicant.name} - No resume available`);
            errorCount++;
            continue;
          }

          // Skip if stuck in scanning
          if (applicant.resumeStatus === 'STUCK_IN_SCANNING') {
            console.log(`[LinkedIn Scraper] Skipping ${applicant.name} - Resume stuck in virus scanning`);
            errorCount++;
            continue;
          }

          try {
            // Download resume
            const resumeData = await downloadResumeAsBase64(applicant.downloadUrl);

            if (!resumeData || !resumeData.base64) {
              console.error(`[LinkedIn Scraper] Failed to download resume for ${applicant.name}`);
              errorCount++;
              continue;
            }

            console.log(`[LinkedIn Scraper] Downloaded ${resumeData.fileType.toUpperCase()} resume for ${applicant.name}`);

            // Add to bulk payload
            bulkPayload.push({
              candidate_name: applicant.name,
              pdf_base64: resumeData.base64,
              file_type: resumeData.fileType,
              role_id: currentRoleId,
              source_type: 'linkedin',
              linkedin_profile_url: applicant.profileUrl,
              headline: applicant.headline,
              location: applicant.location,
              job_id: currentJobId
            });

          } catch (error) {
            console.error(`[LinkedIn Scraper] Error processing ${applicant.name}:`, error);
            errorCount++;
          }
        }

        // Submit this chunk if we have any candidates
        if (bulkPayload.length > 0) {
          try {
            console.log(`[LinkedIn Scraper] Submitting bulk chunk with ${bulkPayload.length} candidates...`);

            const result = await sendToBackground({
              type: 'LINKEDIN_BULK_SUBMIT',
              data: {
                candidates: bulkPayload
              }
            });

            if (result && result.success) {
              const submitted = result.response?.submitted || 0;
              const failed = result.response?.failed || 0;

              console.log(`[LinkedIn Scraper] Chunk submitted: ${submitted} succeeded, ${failed} failed`);
              scrapedCount += submitted;
              errorCount += failed;
            } else {
              console.error(`[LinkedIn Scraper] Bulk submit failed:`, result?.error);
              errorCount += bulkPayload.length;
            }

          } catch (error) {
            console.error(`[LinkedIn Scraper] Error submitting bulk chunk:`, error);
            errorCount += bulkPayload.length;
          }
        }

        // Explicit cleanup hint to GC
        bulkPayload = null;

        // Update progress
        await sendProgressUpdate('processing', {
          processed: processedCount,
          total: unanalyzedApplicants.length
        });

        // Small delay between chunks
        await sleep(500);
      }

      console.log('[LinkedIn Scraper] Analysis completed successfully');
      await sendProgressUpdate('completed', {
        message: `Successfully scraped ${scrapedCount} profiles (${alreadyAnalyzedCount} already analyzed) with ${errorCount} errors`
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
