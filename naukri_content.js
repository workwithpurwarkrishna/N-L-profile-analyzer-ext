/**
 * @fileoverview Content script for scraping Naukri profiles.
 * Enhanced for Bulk Analysis: Handles both individual profile pages and search results pages.
 * Supports both manual single-profile analysis and automated bulk analysis.
 */
(function () {
  'use strict';

  console.log('[Naukri Scraper] Content script loaded with bulk analysis support.');

  // Configuration object for CSS selectors and element IDs
  const CONFIG = {
    // Element IDs
    BULK_ANALYZE_BUTTON_ID: 'naukri-bulk-analyze-btn',
    ANALYZE_BUTTON_ID: 'naukri-analyzer-btn',
    CV_IFRAME_SELECTOR: '#cv-iframe',

    // CSS Selectors for search page
    SELECTED_PROFILES_SELECTOR: '.npa-selected', // Updated for new intelligent overlay system

    // CSS Selectors for profile page
    CV_TAB_SELECTOR: 'div[role="tab"][aria-controls="rc-tabs-0-panel-videoAndCv"]',

    // Profile link selectors (in order of preference)
    PROFILE_LINK_SELECTORS: [
      'a.candidate-name',
      'a[href*="/v3/preview"]',
      '.candidate-name a',
      'a[title]'
    ],

    // Button injection selectors (in order of preference)
    BUTTON_INJECTION_SELECTORS: [
      'button[aria-label="Download Resume"]',
      'button.L3kNj',
      '.profile-actions',
      '.candidate-header',
      '.profile-header',
      '[class*="action"]',
      '[class*="button"]'
    ]
  };

  // Inject the network interceptor script
  function injectScript(filePath) {
    const script = document.createElement('script');
    script.src = chrome.runtime.getURL(filePath);
    script.onload = function () { this.remove(); };
    (document.head || document.documentElement).appendChild(script);
    console.log(`[Naukri Scraper] Injected '${filePath}' into the page.`);
  }

  // Inject the network interceptor
  injectScript('naukri_inject.js');

  /**
   * Converts an HTML string to a base64-encoded PDF string.
   * @param {string} htmlContent The HTML to convert.
   * @param {string} candidateName For logging purposes.
   * @returns {Promise<string>} A promise that resolves with the base64 PDF string.
   */
  async function convertHtmlToPdfBase64(htmlContent, candidateName) {
    console.log(`[Parser] Starting HTML to PDF conversion for: ${candidateName}`);
    try {
      const element = document.createElement('div');
      // Important: Apply some basic styling to the container to help rendering.
      element.style.width = '210mm'; // A4 width
      element.innerHTML = htmlContent;

      const opt = {
        margin: [10, 10, 10, 10], // top, left, bottom, right in mm
        filename: `${candidateName}_Resume.pdf`,
        image: { type: 'jpeg', quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
      };

      const pdfBase64 = await html2pdf().from(element).set(opt).output('datauristring');
      console.log(`[Parser] PDF conversion successful for ${candidateName}.`);
      // Remove the 'data:application/pdf;base64,' prefix
      return pdfBase64.split(',')[1];
    } catch (error) {
      console.error(`[Parser] CRITICAL: html2pdf.js conversion failed for ${candidateName}:`, error);
      return null;
    }
  }

  /**
   * Main initialization function - determines page type and routes accordingly
   */
  function initializeContentScript() {
    const pathname = window.location.pathname;
    console.log(`[Naukri Scraper] Initializing for pathname: ${pathname}`);

    if (pathname.startsWith('/v3/search') || pathname.startsWith('/v3/simcv') || pathname.startsWith('/v3/folder')) {
      console.log('[Naukri Scraper] Detected search/simcv/folder page');
      setupSearchPage();
    } else if (pathname.startsWith('/v3/preview')) {
      console.log('[Naukri Scraper] Detected profile preview page');
      setupProfilePage();
    } else {
      console.log('[Naukri Scraper] Unknown page type, no action taken');
    }
  }

  /**
   * Fetch profile vitals (userId, userName) from injected script
   * Uses Promise-based communication with the injected script
   * @returns {Promise<{userId: string, userName: string}>} Profile vitals
   */
  function fetchProfileVitals() {
    return new Promise((resolve, reject) => {
      console.log('[ContentScript] Requesting vitals from injected script...');

      // 1. Setup a listener for the response
      const messageListener = (event) => {
        if (event.data.type === 'NAUKRI_DATA_RESPONSE') {
          window.removeEventListener('message', messageListener); // Cleanup
          clearTimeout(timeout); // Cleanup
          console.log('[ContentScript] Received vitals from injected script:', event.data);
          resolve({
            userId: event.data.userId,
            userName: event.data.userName
          });
        } else if (event.data.type === 'NAUKRI_DATA_ERROR') {
          window.removeEventListener('message', messageListener); // Cleanup
          clearTimeout(timeout); // Cleanup
          console.error('[ContentScript] Error from injected script:', event.data.error);
          reject(new Error(event.data.error));
        }
      };
      window.addEventListener('message', messageListener);

      // 2. Add a timeout to prevent it from hanging forever
      const timeout = setTimeout(() => {
        window.removeEventListener('message', messageListener); // Cleanup
        reject(new Error('Timeout: Did not receive profile vitals from injected script within 5 seconds.'));
      }, 5000);

      // 3. Send the request to the injected script
      window.postMessage({ type: 'GET_NAUKRI_DATA' }, '*');
    });
  }

  /**
   * Setup functionality for search results pages (/v3/search)
   * Implements bulk selection and analysis features + intelligent overlay
   */
  function setupSearchPage() {
    console.log('[Naukri Scraper] Setting up search page functionality...');

    // Initialize the intelligent overlay system
    const overlay = new SearchPageOverlay();
    overlay.init();

    // Wait for page to be ready before injecting floating button
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        // TODO: Replace this with a more robust waitForElement polling utility.
        setTimeout(injectFloatingButton, 1500); // Extra delay for dynamic content
      });
    } else {
      // TODO: Replace this with a more robust waitForElement polling utility.
      setTimeout(injectFloatingButton, 1500);
    }

    // Set up message listener for progress updates from background script
    setupSearchPageListeners();
  }

  /**
   * Inject floating "Analyze Selected Profiles" button on search pages
   */
  function injectFloatingButton() {
    console.log('[Naukri Scraper] Injecting floating button for bulk analysis...');

    // Check if button already exists
    if (document.getElementById(CONFIG.BULK_ANALYZE_BUTTON_ID)) {
      console.log('[Naukri Scraper] Floating button already exists');
      return;
    }

    const button = document.createElement('button');
    button.id = 'naukri-bulk-analyze-btn';
    button.textContent = 'Analyze Selected Profiles';
    button.style.cssText = `
      position: fixed;
      top: 150px;
      right: 25px;
      z-index: 99999;
      background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%);
      color: white;
      padding: 12px 24px;
      font-size: 16px;
      font-weight: 600;
      border: none;
      border-radius: 12px;
      cursor: pointer;
      box-shadow: 0 8px 25px rgba(99, 102, 241, 0.4);
      transition: all 0.3s ease;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'SF Pro Display', Roboto, 'Helvetica Neue', Arial, sans-serif;
    `;

    // Add hover effects
    button.addEventListener('mouseenter', () => {
      button.style.transform = 'translateY(-2px)';
      button.style.boxShadow = '0 12px 35px rgba(99, 102, 241, 0.5)';
    });

    button.addEventListener('mouseleave', () => {
      button.style.transform = 'translateY(0)';
      button.style.boxShadow = '0 8px 25px rgba(99, 102, 241, 0.4)';
    });

    // Add click handler
    button.addEventListener('click', handleBulkAnalysisClick);

    // Inject into page
    document.body.appendChild(button);
    console.log('[Naukri Scraper] Floating button successfully injected!');
  }

  /**
   * Handle bulk analysis button click - collect selected profiles and send to background
   */
  function handleBulkAnalysisClick() {
    console.log('[Naukri Scraper] Bulk analysis button clicked!');

    const button = document.getElementById(CONFIG.BULK_ANALYZE_BUTTON_ID);
    const originalText = button.textContent;

    try {
      // Collect selected profile URLs using robust selector
      const selectedProfiles = document.querySelectorAll(CONFIG.SELECTED_PROFILES_SELECTOR);
      console.log(`[Naukri Scraper] Found ${selectedProfiles.length} selected profiles`);

      if (selectedProfiles.length === 0) {
        // Show user feedback for no selection
        button.textContent = 'No Profiles Selected';
        button.style.background = 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)';

        setTimeout(() => {
          button.textContent = originalText;
          button.style.background = 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)';
        }, 2000);
        return;
      }

      // Extract profile URLs AND user IDs from selected items with enhanced error handling
      const profileData = [];
      const failedExtractions = [];

      selectedProfiles.forEach((checkbox, index) => {
        try {
          // Find the parent .tuple element
          const tupleElement = checkbox.closest('.tuple');
          if (!tupleElement) {
            console.warn(`[Naukri Scraper] Could not find parent tuple for checkbox ${index}`);
            failedExtractions.push(`Checkbox ${index + 1}: Missing parent element`);
            return;
          }

          // Extract user ID from data attributes (CRITICAL for duplicate prevention)
          const userId = tupleElement.getAttribute('data-tuple-id') ||
            tupleElement.getAttribute('data-tuple-mkey') ||
            tupleElement.getAttribute('data-user-id') ||
            tupleElement.getAttribute('data-id');

          // Try multiple selectors for the profile link
          const linkSelectors = CONFIG.PROFILE_LINK_SELECTORS;
          let profileLink = null;

          for (const selector of linkSelectors) {
            profileLink = tupleElement.querySelector(selector);
            if (profileLink && profileLink.href) break;
          }

          if (profileLink && profileLink.href) {
            try {
              // Validate and convert URL
              const absoluteUrl = new URL(profileLink.href, window.location.origin).href;

              // Additional validation: ensure it's a valid Naukri profile URL
              if (absoluteUrl.includes('resdex.naukri.com') && absoluteUrl.includes('/v3/preview')) {
                // Store both URL and user ID
                profileData.push({
                  url: absoluteUrl,
                  userId: userId || null
                });
                console.log(`[Naukri Scraper] Collected profile: URL=${absoluteUrl}, userId=${userId || 'UNKNOWN'}`);
              } else {
                console.warn(`[Naukri Scraper] Invalid profile URL format: ${absoluteUrl}`);
                failedExtractions.push(`Profile ${index + 1}: Invalid URL format`);
              }
            } catch (urlError) {
              console.error(`[Naukri Scraper] URL parsing error for profile ${index}:`, urlError);
              failedExtractions.push(`Profile ${index + 1}: URL parsing failed`);
            }
          } else {
            console.warn(`[Naukri Scraper] Could not find valid profile link in tuple ${index}:`, tupleElement);
            failedExtractions.push(`Profile ${index + 1}: No valid link found`);
          }
        } catch (error) {
          console.error(`[Naukri Scraper] Error processing profile ${index}:`, error);
          failedExtractions.push(`Profile ${index + 1}: Processing error`);
        }
      });

      // Show warning if some extractions failed
      if (failedExtractions.length > 0) {
        console.warn(`[Naukri Scraper] Failed to extract ${failedExtractions.length} profiles:`, failedExtractions);
      }

      if (profileData.length === 0) {
        button.textContent = 'No Valid Profiles Found';
        button.style.background = 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)';

        setTimeout(() => {
          button.textContent = originalText;
          button.style.background = 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)';
        }, 3000);
        return;
      }

      // Update button to show processing state
      button.textContent = `Starting Analysis of ${profileData.length} Profiles...`;
      button.disabled = true;
      button.style.opacity = '0.8';
      button.style.background = 'linear-gradient(135deg, #10b981 0%, #059669 100%)';

      // Send profile data (URLs + user IDs) to background script for processing
      console.log(`[Naukri Scraper] Sending ${profileData.length} profiles to background script`);
      chrome.runtime.sendMessage({
        type: 'ANALYZE_SELECTED_PROFILES',
        data: { profiles: profileData }
      }, (response) => {
        if (chrome.runtime.lastError) {
          console.error('[Naukri Scraper] Error sending bulk analysis request:', chrome.runtime.lastError.message);
          button.textContent = 'Error: Failed to Start Analysis';
          button.style.background = 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)';

          setTimeout(() => {
            button.textContent = originalText;
            button.disabled = false;
            button.style.opacity = '1';
            button.style.background = 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)';
          }, 3000);
        } else {
          console.log('[Naukri Scraper] Bulk analysis request sent successfully:', response);
          // Button state will be updated by progress messages from background
        }
      });

    } catch (error) {
      console.error('[Naukri Scraper] Error in bulk analysis handler:', error);
      button.textContent = 'Error: Analysis Failed';
      button.style.background = 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)';

      setTimeout(() => {
        button.textContent = originalText;
        button.disabled = false;
        button.style.opacity = '1';
        button.style.background = 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)';
      }, 3000);
    }
  }

  /**
   * Set up message listeners for progress updates from background script
   */
  function setupSearchPageListeners() {
    console.log('[Naukri Scraper] Setting up search page message listeners...');

    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      console.log('[Naukri Scraper] Received message on search page:', message.type);

      switch (message.type) {
        case 'SCRAPING_PROGRESS_UPDATE':
          updateBulkAnalysisProgress(message.data);
          break;

        case 'SCRAPING_COMPLETE':
          completeBulkAnalysis(message.data);
          break;

        default:
          // Ignore other message types
          break;
      }

      sendResponse({ received: true });
    });
  }

  /**
   * Update floating button with progress information
   */
  function updateBulkAnalysisProgress(progressData) {
    const button = document.getElementById(CONFIG.BULK_ANALYZE_BUTTON_ID);
    if (button) {
      const { current, total, candidateName } = progressData;

      if (candidateName) {
        // Truncate long names for better UI
        const displayName = candidateName.length > 20 ? candidateName.substring(0, 20) + '...' : candidateName;
        button.textContent = `Processing ${displayName} (${current}/${total})`;
      } else {
        button.textContent = `Processing ${current} of ${total}...`;
      }

      console.log(`[Naukri Scraper] Progress update: ${current}/${total} - ${candidateName || 'Unknown'}`);
    }
  }

  /**
   * Complete bulk analysis and reset button state
   */
  function completeBulkAnalysis(completionData) {
    const button = document.getElementById(CONFIG.BULK_ANALYZE_BUTTON_ID);
    if (button) {
      const { successful, failed, total } = completionData || {};

      // Show completion message
      button.textContent = `Complete! ${successful || 0} Success, ${failed || 0} Failed`;
      button.style.background = 'linear-gradient(135deg, #10b981 0%, #059669 100%)';

      console.log(`[Naukri Scraper] Bulk analysis complete: ${successful}/${total} successful`);

      // Reset button after 4 seconds
      setTimeout(() => {
        button.textContent = 'Analyze Selected Profiles';
        button.disabled = false;
        button.style.opacity = '1';
        button.style.background = 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)';
      }, 4000);
    }
  }

  /**
   * Setup functionality for individual profile pages (/v3/preview)
   * Handles both manual analysis and auto-analysis modes
   */
  function setupProfilePage() {
    console.log('[Naukri Scraper] Setting up profile page functionality...');

    // Check if this is auto-analysis mode (opened with special parameter)
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('auto_analyze') === 'true') {
      console.log('[Naukri Scraper] Auto-analysis mode detected');
      // TODO: Hard-coded delay - make configurable in future version
      setTimeout(initiateScraping, 2000); // 2-second delay for page load
    } else {
      console.log('[Naukri Scraper] Manual analysis mode - injecting button');
      // Wait for page to be ready before injecting button
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
          // TODO: Replace this with a more robust waitForElement polling utility.
          setTimeout(injectAnalyzeButton, 1000);
        });
      } else {
        // TODO: Replace this with a more robust waitForElement polling utility.
        setTimeout(injectAnalyzeButton, 1000);
      }
    }
  }

  /**
   * Initiate scraping process (used in auto-analysis mode)
   * Enhanced with better error handling and timeout management
   */
  async function initiateScraping() {
    console.log('[Naukri Scraper] Initiating automatic scraping...');

    // Set up a safety timeout to prevent hanging tabs
    let hasCompleted = false;
    const safetyTimeout = setTimeout(() => {
      if (!hasCompleted) {
        console.error('[Naukri Scraper] Auto-analysis safety timeout reached (55s)');
        hasCompleted = true;
        // Don't send anything - let background script timeout handle it
      }
    }, 55000); // 55 seconds - slightly less than background timeout

    const completeWithData = (data) => {
      if (hasCompleted) return;
      hasCompleted = true;
      clearTimeout(safetyTimeout);
      sendProfileToBackground(data);
    };

    const completeWithError = (errorMsg) => {
      if (hasCompleted) return;
      hasCompleted = true;
      clearTimeout(safetyTimeout);
      console.error('[Naukri Scraper] Auto-analysis completed with error:', errorMsg);
      // Don't send anything - let background script timeout handle it
    };

    try {
      // Use the consolidated scraping function
      const profileData = await scrapeCurrentProfile();
      console.log(`[Naukri Scraper] Successfully extracted profile data for: ${profileData.candidateName}`);
      completeWithData(profileData);
    } catch (error) {
      console.error('[Naukri Scraper] Scraping failed:', error.message);
      completeWithError(`Profile scraping failed: ${error.message}`);
    }
  }


  /**
   * Primary scraping function - consolidated logic for profile scraping
   * This function contains the main scraping workflow:
   * 1. Get reliable candidate name and userId from injected script
   * 2. Find and click CV tab
   * 3. Wait for iframe and extract data
   * 4. Throw error if CV iframe not found
   */
  async function scrapeCurrentProfile() {
    console.log('[ContentScript] scrapeCurrentProfile - Starting consolidated scraping workflow');

    try {
      // Step 1: Get reliable name and ID first
      console.log('[ContentScript] scrapeCurrentProfile - Fetching profile vitals...');
      const vitals = await fetchProfileVitals();
      const candidateName = vitals.userName;
      const userId = vitals.userId;

      console.log(`[ContentScript] scrapeCurrentProfile - Found candidate: ${candidateName} (ID: ${userId})`);

      // Step 2: Look for the "Attached CV" tab and click it
      const attachedCvTab = document.querySelector(CONFIG.CV_TAB_SELECTOR);

      if (!attachedCvTab) {
        throw new Error('Attached CV iframe not found on the page.');
      }

      console.log('[ContentScript] scrapeCurrentProfile - CV tab found, clicking to reveal iframe');
      attachedCvTab.click();

      // Step 3: Wait for iframe to load then extract data
      return new Promise((resolve, reject) => {
        setTimeout(async () => {
          try {
            const profileData = await extractAndParseCvFromIframe(vitals);
            if (profileData) {
              console.log(`[ContentScript] scrapeCurrentProfile - Successfully extracted data for: ${profileData.candidateName}`);
              resolve(profileData);
            } else {
              throw new Error('Failed to extract data from CV iframe');
            }
          } catch (extractError) {
            console.error('[ContentScript] scrapeCurrentProfile - Error during extraction:', extractError);
            reject(extractError);
          }
        }, 2000); // Wait for iframe to load
      });

    } catch (error) {
      console.error('[ContentScript] scrapeCurrentProfile - Error in scraping workflow:', error);
      throw error;
    }
  }

  /**
   * Extract and parse CV content from iframe
   * @param {Object} vitals - Profile vitals containing userId and userName
   */
  async function extractAndParseCvFromIframe(vitals) {
    const iframe = document.querySelector(CONFIG.CV_IFRAME_SELECTOR);
    if (iframe && iframe.contentDocument) {
      const htmlContent = iframe.contentDocument.documentElement.outerHTML;
      if (!htmlContent || htmlContent.length < 100) {
        console.warn('[Naukri Scraper] Iframe content seems empty. Aborting.');
        return null;
      }

      // --- START FIX ---
      // Replace the old parsing with a more reliable innerText extraction for the fallback.
      const legacyCleanText = iframe.contentDocument.body.innerText || 'Could not extract fallback text.';
      // --- END FIX ---

      const candidateName = vitals.userName;
      const userId = vitals.userId;
      const pdfBase64 = await convertHtmlToPdfBase64(htmlContent, candidateName);

      if (!pdfBase64) {
        console.error('[Parser] Aborting scrape due to PDF conversion failure.');
        return null;
      }

      const profileUrl = window.location.href.replace(/[?&]auto_analyze=true/g, '');
      console.log(`[Naukri Scraper] Including profile URL: ${profileUrl}`);
      sendHtmlForDownload(htmlContent, candidateName, profileUrl);

      return {
        pdfBase64: pdfBase64, // SEND PDF DATA
        userId: userId, // NEW: Include userId
        candidateName: candidateName,
        timestamp: new Date().toISOString(),
        profileUrl: profileUrl,
        // Keep original HTML and clean text for fallback purposes
        originalHtml: htmlContent,
        legacyCleanText: legacyCleanText // Now contains the reliable innerText
      };
    } else {
      console.log('[Naukri Scraper] CV Iframe not found or not accessible.');
      return null;
    }
  }

  // OLD findCandidateName function removed - replaced with reliable fetchProfileVitals()

  /**
   * Create and inject the "Analyze this Profile" button
   */
  function createAnalyzeButton() {
    console.log('[Naukri Scraper] Creating Analyze button...');

    const button = document.createElement('button');
    button.id = 'naukri-analyzer-btn';
    button.textContent = 'Analyze with AI';
    button.style.cssText = `
      background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
      color: white;
      border: none;
      padding: 12px 20px;
      border-radius: 6px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      margin: 10px;
      box-shadow: 0 4px 12px rgba(102, 126, 234, 0.3);
      transition: all 0.2s ease;
      z-index: 10000;
      position: relative;
    `;

    // Hover effects
    button.addEventListener('mouseenter', () => {
      button.style.transform = 'translateY(-2px)';
      button.style.boxShadow = '0 6px 16px rgba(102, 126, 234, 0.4)';
    });

    button.addEventListener('mouseleave', () => {
      button.style.transform = 'translateY(0)';
      button.style.boxShadow = '0 4px 12px rgba(102, 126, 234, 0.3)';
    });

    // Click handler
    button.addEventListener('click', handleAnalyzeButtonClick);

    return button;
  }

  /**
   * Handle the analyze button click
   */
  async function handleAnalyzeButtonClick() {
    console.log('[ContentScript] handleAnalyzeButtonClick - Starting analysis workflow');
    const button = document.getElementById(CONFIG.ANALYZE_BUTTON_ID);

    // Update button state to show loading
    button.textContent = 'Analyzing...';
    button.disabled = true;
    button.style.opacity = '0.7';

    try {
      console.log('[ContentScript] handleAnalyzeButtonClick - Calling scrapeCurrentProfile wrapper');
      const profileData = await scrapeCurrentProfile();
      console.log('[ContentScript] handleAnalyzeButtonClick - Profile data extracted successfully:', profileData);
      sendProfileToBackground(profileData);
    } catch (error) {
      console.error('[ContentScript] handleAnalyzeButtonClick - Error during analysis workflow:', error);
      showButtonError('Analysis failed');
    }
  }


  /**
   * Send HTML data for download to background script
   */
  function sendHtmlForDownload(htmlContent, candidateName, profileUrl) {
    console.log(`[Naukri Scraper] Sending HTML data for download: ${candidateName}, content length: ${htmlContent.length}`);

    // Generate filename based on candidate name
    const sanitizedName = candidateName.replace(/[^a-zA-Z0-9]/g, "_").replace(/_+/g, "_");
    const filename = `${sanitizedName}_Resume.html`;

    chrome.runtime.sendMessage({
      type: "DOWNLOAD_HTML_RESUME",
      data: {
        htmlContent: htmlContent,
        candidateName: candidateName,
        filename: filename,
        profileUrl: profileUrl,
        timestamp: new Date().toISOString()
      }
    }, (response) => {
      if (chrome.runtime.lastError) {
        console.error('[Naukri Scraper] Error sending HTML download request:', chrome.runtime.lastError.message);
      } else {
        console.log('[Naukri Scraper] HTML download request sent successfully:', response);
      }
    });
  }

  /**
   * Send profile data to background script
   */
  function sendProfileToBackground(profileData) {
    console.log(`[Parser] Sending PARSED_RESUME_PDF to background for: ${profileData.candidateName}`);

    chrome.runtime.sendMessage({
      type: "PARSED_RESUME_PDF",
      data: profileData
    }, (response) => {
      if (chrome.runtime.lastError) {
        console.error('[Naukri Scraper] Error sending data to background:', chrome.runtime.lastError.message);
        showButtonError('Failed to send data');
      } else {
        console.log('[Naukri Scraper] Profile data successfully sent to background:', response);
        showButtonSuccess();
      }
    });
  }

  /**
   * Show success state on button
   */
  function showButtonSuccess() {
    const button = document.getElementById(CONFIG.ANALYZE_BUTTON_ID);
    button.textContent = 'Added to Queue';
    button.style.background = 'linear-gradient(135deg, #28a745 0%, #20c997 100%)';

    // Reset button after 3 seconds
    setTimeout(() => {
      button.textContent = 'Analyze with AI';
      button.style.background = 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)';
      button.disabled = false;
      button.style.opacity = '1';
    }, 3000);
  }

  /**
   * Show error state on button
   */
  function showButtonError(message) {
    const button = document.getElementById(CONFIG.ANALYZE_BUTTON_ID);
    button.textContent = `Error: ${message}`;
    button.style.background = 'linear-gradient(135deg, #dc3545 0%, #c82333 100%)';

    // Reset button after 3 seconds
    setTimeout(() => {
      button.textContent = 'Analyze with AI';
      button.style.background = 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)';
      button.disabled = false;
      button.style.opacity = '1';
    }, 3000);
  }

  /**
   * Inject the analyze button into the page
   */
  function injectAnalyzeButton() {
    console.log('[Naukri Scraper] Looking for injection point for Analyze button...');

    let injectionAttempts = 0;
    const maxAttempts = 20;

    const findAndInjectButton = () => {
      injectionAttempts++;

      // Look for various possible injection points
      const possibleSelectors = CONFIG.BUTTON_INJECTION_SELECTORS;

      let injectionPoint = null;
      let parentContainer = null;

      for (const selector of possibleSelectors) {
        const element = document.querySelector(selector);
        if (element) {
          parentContainer = element.parentElement;
          injectionPoint = element;
          console.log(`[Naukri Scraper] Found injection point: ${selector}`);
          break;
        }
      }

      if (injectionPoint && parentContainer) {
        // Check if button already exists
        if (!document.getElementById(CONFIG.ANALYZE_BUTTON_ID)) {
          const analyzeButton = createAnalyzeButton();

          // Insert after the found element
          if (injectionPoint.nextSibling) {
            parentContainer.insertBefore(analyzeButton, injectionPoint.nextSibling);
          } else {
            parentContainer.appendChild(analyzeButton);
          }

          console.log('[Naukri Scraper] Analyze button successfully injected!');
          return true;
        }
      }

      if (injectionAttempts < maxAttempts) {
        console.log(`[Naukri Scraper] Injection attempt ${injectionAttempts}/${maxAttempts} failed. Retrying...`);
        // TODO: Replace this with a more robust waitForElement polling utility.
        setTimeout(findAndInjectButton, 500);
      } else {
        console.log('[Naukri Scraper] Failed to find injection point after maximum attempts.');

        // Fallback: inject at top of body
        const fallbackButton = createAnalyzeButton();
        fallbackButton.style.position = 'fixed';
        fallbackButton.style.top = '20px';
        fallbackButton.style.right = '20px';
        fallbackButton.style.zIndex = '10001';
        document.body.appendChild(fallbackButton);

        console.log('[Naukri Scraper] Analyze button injected as fallback (fixed position).');
      }

      return false;
    };

    // Start the injection process
    findAndInjectButton();
  }


  // Listen for PDF download events (keeping POC functionality)
  document.addEventListener("PDF_DATA_RECEIVED", (event) => {
    const eventData = event.detail;
    chrome.runtime.sendMessage({
      type: "PDF_DATA",
      data: {
        base64String: eventData.base64String,
        timestamp: new Date().toISOString(),
        contentType: eventData.contentType,
        filename: eventData.filename
      }
    }, (response) => {
      if (chrome.runtime.lastError) {
        console.error('[Naukri Scraper] Error forwarding PDF data:', chrome.runtime.lastError);
      } else {
        console.log('[Naukri Scraper] PDF data forwarded successfully:', response);
      }
    });
  });

  /**
   * SearchPageOverlay Class
   * Manages the intelligent overlay system for Naukri search pages
   */
  class SearchPageOverlay {
    constructor() {
      this.isEnabled = true;
      this.selectedRoleId = '';
      this.selectedRoleName = '';
      this.roles = [];
    }

    async init() {
      console.log('[SearchPageOverlay] Initializing intelligent overlay system...');

      // Load initial data from storage
      await this.loadStoredData();

      // Inject the control bar
      await this.injectControlBar();

      // Set up storage listeners for cross-tab sync
      this.setupStorageListeners();

      // Set up message listeners for background script communication
      this.setupMessageListeners();

      // Initialize hover UI system (Shortlist/Reject buttons on profile cards)
      this.initializeHoverUI();
    }

    async loadStoredData() {
      try {
        // Load only settings from local storage (not roles - they come from backend)
        const result = await chrome.storage.local.get([
          'isOverlayEnabled',
          'selectedRoleId'
        ]);

        this.isEnabled = result.isOverlayEnabled !== false; // Default to true
        this.selectedRoleId = result.selectedRoleId || '';

        // Load roles from backend API
        const response = await chrome.runtime.sendMessage({
          type: 'GET_ROLES_FOR_OVERLAY'
        });

        if (response && response.success && response.roles) {
          this.roles = response.roles;

          // Update selected role name with proper type handling
          if (this.selectedRoleId && this.roles.length > 0) {
            const selectedRole = this.roles.find(role => String(role.id) === String(this.selectedRoleId));
            this.selectedRoleName = selectedRole ? selectedRole.name : '';
          }
        } else {
          this.roles = [];
        }

        console.log('[SearchPageOverlay] Loaded data from backend:', {
          isEnabled: this.isEnabled,
          selectedRoleId: this.selectedRoleId,
          selectedRoleName: this.selectedRoleName,
          backendRolesLoaded: this.roles.length
        });
      } catch (error) {
        console.error('[SearchPageOverlay] Error loading data:', error);

        // Fallback to empty state
        this.roles = [];
        console.log('[SearchPageOverlay] Using empty roles array as fallback');
      }
    }

    async injectControlBar() {
      // Check if control bar already exists
      if (document.getElementById('npa-control-bar')) {
        console.log('[SearchPageOverlay] Control bar already exists');
        return;
      }

      // Find the injection point (rdxRoot)
      const rdxRoot = document.getElementById('rdxRoot');
      if (!rdxRoot) {
        console.warn('[SearchPageOverlay] Could not find rdxRoot element, retrying in 1 second...');
        setTimeout(() => this.injectControlBar(), 1000);
        return;
      }

      // Create the control bar element
      const controlBar = this.createControlBarElement();

      // Inject as first child of rdxRoot
      rdxRoot.prepend(controlBar);

      // Update the content
      this.updateControlBarContent();

      console.log('[SearchPageOverlay] Control bar injected successfully');
    }

    createControlBarElement() {
      const controlBar = document.createElement('div');
      controlBar.id = 'npa-control-bar';

      // Apply inline styles to control bar - positioned at very top with modern design
      controlBar.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        z-index: 99999;
        background: rgba(15, 23, 42, 0.95);
        backdrop-filter: blur(20px) saturate(180%);
        -webkit-backdrop-filter: blur(20px) saturate(180%);
        color: white;
        padding: 16px 32px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 24px;
        box-shadow: 0 8px 32px rgba(0, 0, 0, 0.12), 0 2px 8px rgba(0, 0, 0, 0.08);
        border-bottom: 1px solid rgba(148, 163, 184, 0.1);
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'SF Pro Display', Roboto, 'Helvetica Neue', Arial, sans-serif;
        transition: all 0.4s cubic-bezier(0.4, 0, 0.2, 1);
        min-height: 72px;
      `;

      // Add top margin to body to account for fixed control bar
      document.body.style.marginTop = '72px';

      // Store original margin for cleanup
      if (!document.body.getAttribute('data-npa-original-margin')) {
        document.body.setAttribute('data-npa-original-margin', document.body.style.marginTop || '0px');
      }

      // Create sections with improved styling
      const leftSection = document.createElement('div');
      leftSection.style.cssText = `
        display: flex;
        align-items: center;
        gap: 16px;
      `;

      const roleSection = document.createElement('div');
      roleSection.style.cssText = `
        display: flex;
        align-items: center;
        gap: 12px;
        background: rgba(255, 255, 255, 0.08);
        padding: 8px 16px;
        border-radius: 12px;
        border: 1px solid rgba(255, 255, 255, 0.1);
      `;

      const roleLabel = document.createElement('span');
      roleLabel.textContent = '🎯 Screening for:';
      roleLabel.style.cssText = `
        font-weight: 600;
        font-size: 14px;
        color: #f1f5f9;
        letter-spacing: 0.025em;
      `;

      const roleSelect = document.createElement('select');
      roleSelect.id = 'npa-role-select';
      roleSelect.innerHTML = '<option value="">Select role...</option>';
      roleSelect.style.cssText = `
        background: rgba(255, 255, 255, 0.12);
        color: white;
        border: 1px solid rgba(255, 255, 255, 0.2);
        border-radius: 10px;
        padding: 8px 14px;
        font-size: 14px;
        font-weight: 500;
        min-width: 220px;
        transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        cursor: pointer;
        outline: none;
      `;

      // Center section for notifications
      const centerSection = document.createElement('div');
      centerSection.style.cssText = `
        flex: 1;
        display: flex;
        justify-content: center;
        align-items: center;
      `;

      const notification = document.createElement('div');
      notification.id = 'npa-notification';
      notification.style.cssText = `
        display: none;
        padding: 8px 20px;
        border-radius: 12px;
        font-size: 13px;
        font-weight: 500;
        transition: all 0.4s cubic-bezier(0.4, 0, 0.2, 1);
        backdrop-filter: blur(8px);
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.1);
      `;

      // Right section for actions
      const rightSection = document.createElement('div');
      rightSection.style.cssText = `
        display: flex;
        align-items: center;
        gap: 12px;
      `;

      // Clear rejections button
      const clearBtn = document.createElement('button');
      clearBtn.id = 'npa-clear-rejections';
      clearBtn.textContent = '🗑️ Clear Rejections';
      clearBtn.disabled = true;
      clearBtn.style.cssText = `
        background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%);
        color: white;
        border: none;
        padding: 10px 18px;
        border-radius: 12px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        box-shadow: 0 4px 12px rgba(239, 68, 68, 0.25);
        outline: none;
        letter-spacing: 0.025em;
      `;

      // Toggle switch container
      const toggleLabel = document.createElement('label');
      toggleLabel.style.cssText = `
        position: relative;
        display: inline-block;
        width: 56px;
        height: 28px;
        cursor: pointer;
        transition: all 0.3s ease;
      `;

      const toggleInput = document.createElement('input');
      toggleInput.type = 'checkbox';
      toggleInput.id = 'npa-overlay-toggle';
      toggleInput.checked = this.isEnabled;
      toggleInput.style.cssText = `
        opacity: 0;
        width: 0;
        height: 0;
      `;

      const toggleSlider = document.createElement('span');
      toggleSlider.style.cssText = `
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        bottom: 0;
        background-color: rgba(255, 255, 255, 0.2);
        transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        border-radius: 28px;
        border: 1px solid rgba(255, 255, 255, 0.15);
        backdrop-filter: blur(8px);
      `;

      const toggleSliderBefore = document.createElement('span');
      toggleSliderBefore.style.cssText = `
        position: absolute;
        content: "";
        height: 22px;
        width: 22px;
        left: 3px;
        bottom: 2px;
        background-color: white;
        transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        border-radius: 50%;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15), 0 1px 3px rgba(0, 0, 0, 0.1);
        ${this.isEnabled ? 'transform: translateX(28px);' : ''}
      `;

      if (this.isEnabled) {
        toggleSlider.style.background = 'linear-gradient(135deg, #10b981 0%, #059669 100%)';
        toggleSlider.style.borderColor = '#10b981';
      }

      toggleSlider.appendChild(toggleSliderBefore);

      // Dashboard button
      const dashboardBtn = document.createElement('button');
      dashboardBtn.id = 'npa-dashboard-link';
      dashboardBtn.textContent = '📊 Dashboard';
      dashboardBtn.style.cssText = `
        background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%);
        color: white;
        border: none;
        padding: 10px 18px;
        border-radius: 12px;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        box-shadow: 0 4px 12px rgba(99, 102, 241, 0.25);
        outline: none;
        letter-spacing: 0.025em;
      `;

      // Assemble the control bar
      roleSection.appendChild(roleLabel);
      roleSection.appendChild(roleSelect);
      leftSection.appendChild(roleSection);

      centerSection.appendChild(notification);

      toggleLabel.appendChild(toggleInput);
      toggleLabel.appendChild(toggleSlider);

      rightSection.appendChild(clearBtn);
      rightSection.appendChild(toggleLabel);
      rightSection.appendChild(dashboardBtn);

      controlBar.appendChild(leftSection);
      controlBar.appendChild(centerSection);
      controlBar.appendChild(rightSection);

      // Add event listeners
      this.setupControlBarEventListeners(controlBar);

      return controlBar;
    }

    setupControlBarEventListeners(controlBar) {
      // Role selection change
      const roleSelect = controlBar.querySelector('#npa-role-select');
      roleSelect.addEventListener('change', (e) => {
        this.handleRoleChange(e.target.value);
      });

      // Toggle switch
      const toggleSwitch = controlBar.querySelector('#npa-overlay-toggle');
      toggleSwitch.addEventListener('change', (e) => {
        this.handleToggleChange(e.target.checked);
      });

      // Clear rejections button
      const clearBtn = controlBar.querySelector('#npa-clear-rejections');
      clearBtn.addEventListener('click', () => {
        this.handleClearRejections();
      });

      // Dashboard link
      const dashboardBtn = controlBar.querySelector('#npa-dashboard-link');
      dashboardBtn.addEventListener('click', () => {
        this.openDashboard();
      });

      // Add hover effects for buttons
      clearBtn.addEventListener('mouseenter', () => {
        if (!clearBtn.disabled) {
          clearBtn.style.transform = 'translateY(-1px)';
          clearBtn.style.boxShadow = '0 4px 12px rgba(239, 68, 68, 0.4)';
          clearBtn.style.background = 'linear-gradient(135deg, #dc2626 0%, #b91c1c 100%)';
        }
      });

      clearBtn.addEventListener('mouseleave', () => {
        if (!clearBtn.disabled) {
          clearBtn.style.transform = 'translateY(0)';
          clearBtn.style.boxShadow = '0 2px 6px rgba(239, 68, 68, 0.3)';
          clearBtn.style.background = 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)';
        }
      });

      dashboardBtn.addEventListener('mouseenter', () => {
        dashboardBtn.style.transform = 'translateY(-1px)';
        dashboardBtn.style.boxShadow = '0 4px 12px rgba(99, 102, 241, 0.4)';
        dashboardBtn.style.background = 'linear-gradient(135deg, #5b21b6 0%, #7c3aed 100%)';
      });

      dashboardBtn.addEventListener('mouseleave', () => {
        dashboardBtn.style.transform = 'translateY(0)';
        dashboardBtn.style.boxShadow = '0 2px 6px rgba(99, 102, 241, 0.3)';
        dashboardBtn.style.background = 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)';
      });

      // Add focus styles for role select
      roleSelect.addEventListener('focus', () => {
        roleSelect.style.borderColor = 'rgba(255, 255, 255, 0.4)';
        roleSelect.style.background = 'rgba(255, 255, 255, 0.15)';
      });

      roleSelect.addEventListener('blur', () => {
        roleSelect.style.borderColor = 'rgba(255, 255, 255, 0.2)';
        roleSelect.style.background = 'rgba(255, 255, 255, 0.1)';
      });
    }

    updateControlBarContent() {
      const controlBar = document.getElementById('npa-control-bar');
      if (!controlBar) return;

      // Update role dropdown
      const roleSelect = controlBar.querySelector('#npa-role-select');
      roleSelect.innerHTML = '<option value="">Select role...</option>';

      this.roles.forEach(role => {
        const option = document.createElement('option');
        option.value = role.id;
        option.textContent = role.name;
        // Type-safe comparison (handle both string and number IDs)
        option.selected = String(role.id) === String(this.selectedRoleId);
        roleSelect.appendChild(option);
      });

      // Update clear rejections button state
      const clearBtn = controlBar.querySelector('#npa-clear-rejections');
      const hasSelectedRole = this.selectedRoleId && this.selectedRoleName;
      clearBtn.disabled = !hasSelectedRole || !this.isEnabled;

      // Update button styling based on disabled state
      if (clearBtn.disabled) {
        clearBtn.style.background = '#64748b';
        clearBtn.style.boxShadow = 'none';
        clearBtn.style.cursor = 'not-allowed';
        clearBtn.style.pointerEvents = 'auto'; // Allow cursor change
      } else {
        clearBtn.style.background = 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)';
        clearBtn.style.boxShadow = '0 2px 6px rgba(239, 68, 68, 0.3)';
        clearBtn.style.cursor = 'pointer';
        clearBtn.style.pointerEvents = 'auto';
      }

      // Update overlay toggle
      const toggleSwitch = controlBar.querySelector('#npa-overlay-toggle');
      const toggleSlider = toggleSwitch.nextElementSibling;
      const toggleSliderBefore = toggleSlider.firstElementChild;

      toggleSwitch.checked = this.isEnabled;

      // Update toggle slider appearance
      if (this.isEnabled) {
        toggleSlider.style.background = 'linear-gradient(135deg, #10b981 0%, #059669 100%)';
        toggleSlider.style.borderColor = '#10b981';
        toggleSliderBefore.style.transform = 'translateX(28px)';
      } else {
        toggleSlider.style.background = 'rgba(255, 255, 255, 0.2)';
        toggleSlider.style.borderColor = 'rgba(255, 255, 255, 0.15)';
        toggleSliderBefore.style.transform = 'translateX(0)';
      }

      // Apply disabled state styling to entire control bar
      if (!this.isEnabled) {
        controlBar.style.opacity = '0.6';
        controlBar.style.background = 'linear-gradient(135deg, #64748b 0%, #94a3b8 100%)';
        roleSelect.style.pointerEvents = 'none';
        roleSelect.style.opacity = '0.5';
      } else {
        controlBar.style.opacity = '1';
        controlBar.style.background = 'linear-gradient(135deg, #1e293b 0%, #334155 100%)';
        roleSelect.style.pointerEvents = 'auto';
        roleSelect.style.opacity = '1';
      }

      console.log('[SearchPageOverlay] Control bar content updated');
    }

    // Cleanup method to restore page state if overlay is destroyed
    cleanup() {
      // Remove control bar if it exists
      const controlBar = document.getElementById('npa-control-bar');
      if (controlBar) {
        controlBar.remove();
      }

      // Restore original body margin
      const originalMargin = document.body.getAttribute('data-npa-original-margin');
      if (originalMargin) {
        document.body.style.marginTop = originalMargin;
        document.body.removeAttribute('data-npa-original-margin');
      }

      console.log('[SearchPageOverlay] Cleanup completed');
    }

    async handleRoleChange(roleId) {
      console.log('[SearchPageOverlay] Role changed to:', roleId);

      // Set role IDs BEFORE calling other methods
      const previousRoleId = this.selectedRoleId;
      this.selectedRoleId = roleId;

      // Find role name for selected role ID
      if (this.roles && this.roles.length > 0) {
        if (roleId) {
          const selectedRole = this.roles.find(role => role.id === roleId);
          this.selectedRoleName = selectedRole ? selectedRole.name : '';
          console.log(`[SearchPageOverlay] Selected role "${this.selectedRoleName}" (ID: ${roleId})`);
        } else {
          this.selectedRoleName = '';
          console.log('[SearchPageOverlay] Role selection cleared');
        }
      } else {
        // This will be resolved later when roles are loaded
        this.selectedRoleName = '';
        console.log('[SearchPageOverlay] No roles available yet, will set name when loaded');
      }

      // Save to storage (this will sync with dashboard)
      try {
        await chrome.storage.local.set({ selectedRoleId: roleId });
        console.log('[SearchPageOverlay] Role selection saved to storage');

        // Notify background script about role selection change for cross-tab sync
        chrome.runtime.sendMessage({
          type: 'ROLE_SELECTION_CHANGED',
          data: {
            selectedRoleId: this.selectedRoleId,
            selectedRoleName: this.selectedRoleName,
            roleCount: this.roles.length,
            previousRoleId: previousRoleId
          }
        }, (response) => {
          if (chrome.runtime.lastError) {
            console.error('[SearchPageOverlay] Error notifying background script:', chrome.runtime.lastError.message);
          } else {
            console.log('[SearchPageOverlay] Background script notified of role change');
          }
        });
      } catch (error) {
        console.error('[SearchPageOverlay] Error saving role selection:', error);
      }

      // Update UI
      this.updateControlBarContent();
    }

    async handleToggleChange(enabled) {
      console.log('[SearchPageOverlay] Toggle changed to:', enabled);

      this.isEnabled = enabled;

      // Save to storage (this will sync with dashboard)
      try {
        await chrome.storage.local.set({ isOverlayEnabled: enabled });
        console.log('[SearchPageOverlay] Toggle state saved to storage');
      } catch (error) {
        console.error('[SearchPageOverlay] Error saving toggle state:', error);
      }

      // Update UI
      this.updateControlBarContent();
    }

    handleClearRejections() {
      if (!this.selectedRoleId || !this.selectedRoleName || !this.isEnabled) {
        console.warn('[SearchPageOverlay] Cannot clear rejections: no role selected or overlay disabled');
        return;
      }

      // Show confirmation dialog
      const confirmed = window.confirm(
        `Are you sure you want to make all rejected candidates for '${this.selectedRoleName}' visible again?`
      );

      if (!confirmed) {
        console.log('[SearchPageOverlay] Clear rejections cancelled by user');
        return;
      }

      console.log('[SearchPageOverlay] Clearing rejections for role:', this.selectedRoleName);

      // Send message to background script
      chrome.runtime.sendMessage({
        type: 'CLEAR_REJECTIONS_FOR_ROLE',
        data: { roleId: this.selectedRoleId }
      }, (response) => {
        if (chrome.runtime.lastError) {
          console.error('[SearchPageOverlay] Error clearing rejections:', chrome.runtime.lastError.message);
          this.showNotification('Error clearing rejections', 'error');
        } else {
          console.log('[SearchPageOverlay] Rejections cleared successfully:', response);
          this.showNotification('All rejected profiles for this role are now visible.', 'success');
          // TODO: Phase 4 - Re-display hidden rows
        }
      });
    }

    showNotification(message, type = 'info') {
      const notification = document.getElementById('npa-notification');
      if (!notification) return;

      notification.textContent = message;
      notification.style.display = 'block';
      notification.style.opacity = '1';

      // Apply type-specific styling
      if (type === 'success') {
        notification.style.background = 'rgba(34, 197, 94, 0.2)';
        notification.style.color = '#4ade80';
        notification.style.border = '1px solid rgba(34, 197, 94, 0.3)';
      } else if (type === 'error') {
        notification.style.background = 'rgba(239, 68, 68, 0.2)';
        notification.style.color = '#f87171';
        notification.style.border = '1px solid rgba(239, 68, 68, 0.3)';
      } else {
        notification.style.background = 'rgba(59, 130, 246, 0.2)';
        notification.style.color = '#60a5fa';
        notification.style.border = '1px solid rgba(59, 130, 246, 0.3)';
      }

      // Fade out after 3 seconds
      setTimeout(() => {
        notification.style.opacity = '0';
        setTimeout(() => {
          notification.style.display = 'none';
          notification.style.opacity = '1';
        }, 300);
      }, 3000);
    }

    openDashboard() {
      // Send message to background to open dashboard
      chrome.runtime.sendMessage({
        type: 'OPEN_DASHBOARD'
      }, (response) => {
        if (chrome.runtime.lastError) {
          console.error('[SearchPageOverlay] Error opening dashboard:', chrome.runtime.lastError.message);
        } else {
          console.log('[SearchPageOverlay] Dashboard opened successfully');
        }
      });
    }

    setupStorageListeners() {
      // Listen for storage changes to sync with dashboard
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;

        let shouldUpdate = false;

        if (changes.isOverlayEnabled) {
          this.isEnabled = changes.isOverlayEnabled.newValue !== false;
          shouldUpdate = true;
          console.log('[SearchPageOverlay] Overlay enabled state synced:', this.isEnabled);
        }

        if (changes.selectedRoleId) {
          this.selectedRoleId = changes.selectedRoleId.newValue || '';
          // Update role name
          if (this.selectedRoleId && this.roles.length > 0) {
            const selectedRole = this.roles.find(role => role.id === this.selectedRoleId);
            this.selectedRoleName = selectedRole ? selectedRole.name : '';
          } else {
            this.selectedRoleName = '';
          }
          shouldUpdate = true;
          console.log('[SearchPageOverlay] Selected role synced:', this.selectedRoleName);
        }

        if (changes.roles) {
          this.roles = changes.roles.newValue || [];
          // Re-find the selected role name if roles changed
          if (this.selectedRoleId && this.roles.length > 0) {
            const selectedRole = this.roles.find(role => role.id === this.selectedRoleId);
            this.selectedRoleName = selectedRole ? selectedRole.name : '';
          }
          shouldUpdate = true;
          console.log('[SearchPageOverlay] Roles list synced, count:', this.roles.length);
        }

        if (shouldUpdate) {
          this.updateControlBarContent();
        }
      });
    }

    setupMessageListeners() {
      // Listen for messages from background script
      chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        // Only process messages from the background script
        if (!sender || sender.id !== chrome.runtime.id) {
          return;
        }

        console.log('[SearchPageOverlay] Received message:', message.type);

        switch (message.type) {
          case 'REJECTIONS_CLEARED':
            this.showNotification('All rejected profiles for this role are now visible.', 'success');
            // TODO: Phase 4 - Re-display hidden rows
            break;

          case 'CANDIDATE_STATUS_UPDATED':
            this.handleCandidateStatusUpdate(message.data);
            break;

          default:
            // Ignore other message types
            break;
        }

        sendResponse({ received: true });
      });
    }

    // ========================================
    // PHASE 3: HOVER UI & PROFILE INTERACTIONS
    // ========================================

    initializeHoverUI() {
      console.log('[SearchPageOverlay] Initializing hover UI system...');

      // Wait for page to be ready, then process existing profiles
      setTimeout(() => {
        this.processExistingProfiles();
        this.setupProfileObserver();
      }, 2000);
    }

    processExistingProfiles() {
      console.log('[SearchPageOverlay] Processing existing profile rows...');

      // Find all profile rows on the page
      const profileRows = this.findProfileRows();
      console.log(`[SearchPageOverlay] Found ${profileRows.length} profile rows`);

      profileRows.forEach(async (row, index) => {
        try {
          await this.setupProfileRowHoverUI(row);
        } catch (error) {
          console.warn(`[SearchPageOverlay] Error setting up hover UI for row ${index}:`, error);
        }
      });
    }

    findProfileRows() {
      // Multiple selectors to find profile rows on Naukri search pages
      const possibleSelectors = [
        '.tuple', // Main profile row container
        '.srp-tuple', // Search result profile tuple
        '[data-tuple-mkey]', // Profile with data attribute
        '.candidate-profile', // Alternative profile container
      ];

      let profileRows = [];

      for (const selector of possibleSelectors) {
        const rows = document.querySelectorAll(selector);
        if (rows.length > 0) {
          profileRows = Array.from(rows);
          console.log(`[SearchPageOverlay] Found profile rows using selector: ${selector}`);
          break;
        }
      }

      return profileRows;
    }

    async setupProfileRowHoverUI(profileRow) {
      // Skip if hover UI already exists
      if (profileRow.querySelector('.npa-hover-actions')) {
        return;
      }

      // Try to extract user ID and name for this profile
      const profileData = this.extractProfileData(profileRow);
      if (!profileData.userId) {
        console.warn('[SearchPageOverlay] Could not extract userId from profile row, skipping hover UI');
        return;
      }

      console.log(`[SearchPageOverlay] Setting up hover UI for profile: ${profileData.userName} (${profileData.userId})`);

      // Create hover actions container
      const hoverActions = this.createHoverActionsElement(profileData);

      // Hide the native checkbox if it exists
      const nativeCheckbox = profileRow.querySelector('.checkbox-wrap, input[type="checkbox"]');
      if (nativeCheckbox) {
        nativeCheckbox.style.display = 'none';
      }

      // Position the hover actions container
      this.positionHoverActions(profileRow, hoverActions);

      // Set up hover event listeners
      await this.setupHoverEventListeners(profileRow, hoverActions, profileData);

      // Store profile data in row for later reference
      profileRow.setAttribute('data-npa-user-id', profileData.userId);
      profileRow.setAttribute('data-npa-user-name', profileData.userName);
    }

    extractProfileData(profileRow) {
      let userId = '';
      let userName = '';

      try {
        // Method 1: Try to extract from data attributes (FIXED: use data-tuple-id first)
        userId = profileRow.getAttribute('data-tuple-id') ||
          profileRow.getAttribute('data-tuple-mkey') ||
          profileRow.getAttribute('data-user-id') ||
          profileRow.getAttribute('data-id');

        // Method 2: Try to find in script tags or window variables (if injected script exposed them)
        if (!userId) {
          // Look for profile links that might contain user ID
          const profileLinks = profileRow.querySelectorAll('a[href*="/v3/preview"]');
          if (profileLinks.length > 0) {
            const href = profileLinks[0].href;
            const urlParams = new URLSearchParams(new URL(href).search);
            userId = urlParams.get('id') || urlParams.get('userId') || urlParams.get('cid');
          }
        }

        // Method 3: Try to extract from various ID patterns in the HTML
        if (!userId) {
          const idPatterns = [
            /data-tuple-mkey="([^"]+)"/,
            /id="tuple_(\d+)"/,
            /data-id="([^"]+)"/,
          ];

          const rowHTML = profileRow.outerHTML;
          for (const pattern of idPatterns) {
            const match = rowHTML.match(pattern);
            if (match) {
              userId = match[1];
              break;
            }
          }
        }

        // Extract user name
        const nameSelectors = [
          '.candidate-name',
          '.name',
          '.candidate-title',
          'a[title]',
          'h3 a',
          '.tuple-name'
        ];

        for (const selector of nameSelectors) {
          const nameElement = profileRow.querySelector(selector);
          if (nameElement) {
            userName = nameElement.textContent?.trim() || nameElement.getAttribute('title')?.trim() || '';
            if (userName) break;
          }
        }

        // Fallback: use a generic identifier if we can't find userId
        if (!userId) {
          // Generate a temporary ID based on position and content
          const profileLinks = profileRow.querySelectorAll('a');
          if (profileLinks.length > 0) {
            const href = profileLinks[0].href;
            userId = `temp_${btoa(href).slice(0, 8)}`;
          }
        }

      } catch (error) {
        console.warn('[SearchPageOverlay] Error extracting profile data:', error);
      }

      return {
        userId: userId || '',
        userName: userName || 'Unknown Candidate'
      };
    }

    createHoverActionsElement(profileData) {
      const hoverActions = document.createElement('div');
      hoverActions.className = 'npa-hover-actions';
      hoverActions.style.cssText = `
        position: absolute;
        right: 16px;
        top: 20px;
        display: none;
        z-index: 1000;
        flex-direction: column;
        gap: 8px;
        background: rgba(255, 255, 255, 0.98);
        backdrop-filter: blur(12px) saturate(180%);
        -webkit-backdrop-filter: blur(12px) saturate(180%);
        padding: 16px;
        border-radius: 16px;
        box-shadow: 0 8px 32px rgba(0, 0, 0, 0.12), 0 2px 8px rgba(0, 0, 0, 0.08);
        border: 1px solid rgba(255, 255, 255, 0.2);
        min-width: 200px;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'SF Pro Display', Roboto, sans-serif;
      `;

      // Header section
      const headerSection = document.createElement('div');
      headerSection.style.cssText = `
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 12px;
        padding-bottom: 8px;
        border-bottom: 1px solid rgba(0, 0, 0, 0.08);
      `;

      const headerTitle = document.createElement('span');
      headerTitle.textContent = 'Quick Actions';
      headerTitle.style.cssText = `
        font-size: 12px;
        font-weight: 600;
        color: #64748b;
        letter-spacing: 0.025em;
        text-transform: uppercase;
      `;

      const profileIcon = document.createElement('div');
      profileIcon.innerHTML = '👤';
      profileIcon.style.cssText = `
        font-size: 14px;
        opacity: 0.6;
      `;

      headerSection.appendChild(headerTitle);
      headerSection.appendChild(profileIcon);

      // Actions section
      const actionsSection = document.createElement('div');
      actionsSection.style.cssText = `
        display: flex;
        flex-direction: column;
        gap: 6px;
      `;

      // Download button
      const analyzeBtn = document.createElement('button');
      analyzeBtn.className = 'npa-analyze-btn';
      analyzeBtn.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
        <span>Download Report</span>
      `;
      analyzeBtn.style.cssText = `
        display: flex;
        align-items: center;
        gap: 8px;
        background: linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%);
        color: white;
        border: none;
        padding: 10px 12px;
        border-radius: 10px;
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
        transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        outline: none;
        box-shadow: 0 2px 8px rgba(59, 130, 246, 0.3);
      `;

      // Shortlist button
      const shortlistBtn = document.createElement('button');
      shortlistBtn.className = 'npa-checkmark-btn';
      shortlistBtn.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M9 12l2 2 4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M21 12c0 4.97-4.03 9-9 9s-9-4.03-9-9 4.03-9 9-9 9 4.03 9 9z" stroke="currentColor" stroke-width="2" fill="none"/>
        </svg>
        <span>Shortlist</span>
      `;
      shortlistBtn.style.cssText = `
        display: flex;
        align-items: center;
        gap: 8px;
        background: linear-gradient(135deg, #10b981 0%, #059669 100%);
        color: white;
        border: none;
        padding: 10px 12px;
        border-radius: 10px;
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
        transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        outline: none;
        box-shadow: 0 2px 8px rgba(16, 185, 129, 0.3);
      `;

      // Reject button
      const rejectBtn = document.createElement('button');
      rejectBtn.className = 'npa-reject-btn';
      rejectBtn.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
        <span>Reject</span>
      `;
      rejectBtn.style.cssText = `
        display: flex;
        align-items: center;
        gap: 8px;
        background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%);
        color: white;
        border: none;
        padding: 10px 12px;
        border-radius: 10px;
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
        transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
        outline: none;
        box-shadow: 0 2px 8px rgba(239, 68, 68, 0.3);
      `;

      // Add hover effects for all buttons
      [analyzeBtn, shortlistBtn, rejectBtn].forEach(btn => {
        btn.addEventListener('mouseenter', () => {
          btn.style.transform = 'translateY(-2px) scale(1.02)';
          btn.style.boxShadow = btn.style.boxShadow.replace('0 2px 8px', '0 6px 20px');
        });

        btn.addEventListener('mouseleave', () => {
          btn.style.transform = 'translateY(0) scale(1)';
          btn.style.boxShadow = btn.style.boxShadow.replace('0 6px 20px', '0 2px 8px');
        });
      });

      // Check if candidate is already analyzed (has duplicate badge)
      // Store reference to profile data for later use
      hoverActions.dataset.userId = profileData.userId;

      // Assemble the actions section
      actionsSection.appendChild(analyzeBtn);
      actionsSection.appendChild(shortlistBtn);
      actionsSection.appendChild(rejectBtn);

      // Assemble the complete hover actions element
      hoverActions.appendChild(headerSection);
      hoverActions.appendChild(actionsSection);

      return hoverActions;
    }

    disableAnalyzeButtonsForProfile(profileRow) {
      // Find and disable shortlist button in hover actions
      const hoverActions = profileRow.querySelector('.npa-hover-actions');
      if (hoverActions) {
        const shortlistBtn = hoverActions.querySelector('.npa-checkmark-btn');
        if (shortlistBtn) {
          shortlistBtn.disabled = true;
          shortlistBtn.style.opacity = '0.5';
          shortlistBtn.style.cursor = 'not-allowed';
          shortlistBtn.style.background = 'linear-gradient(135deg, #94a3b8 0%, #64748b 100%)';
          shortlistBtn.title = 'This candidate has already been analyzed';

          // Remove click handlers
          shortlistBtn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
          };
        }
      }
    }

    positionHoverActions(profileRow, hoverActions) {
      // Make the profile row relatively positioned to contain the absolute hover actions
      if (getComputedStyle(profileRow).position === 'static') {
        profileRow.style.position = 'relative';
      }

      profileRow.appendChild(hoverActions);
    }

    async setupHoverEventListeners(profileRow, hoverActions, profileData) {
      const analyzeBtn = hoverActions.querySelector('.npa-analyze-btn');
      const checkmarkBtn = hoverActions.querySelector('.npa-checkmark-btn');
      const rejectBtn = hoverActions.querySelector('.npa-reject-btn');

      // Check if profile has analysis data
      const analysisData = await this.getAnalysisData(profileData.userId);

      if (!analysisData) {
        // Disable download button for unanalyzed profiles
        analyzeBtn.disabled = true;
        analyzeBtn.style.opacity = '0.5';
        analyzeBtn.style.cursor = 'not-allowed';
        analyzeBtn.style.background = 'linear-gradient(135deg, #9ca3af 0%, #6b7280 100%)';
        analyzeBtn.title = 'Profile must be analyzed first';
      }

      // Show/hide hover actions on row hover
      profileRow.addEventListener('mouseenter', () => {
        if (this.isEnabled && !this.isProfileRejected(profileData.userId)) {
          hoverActions.style.display = 'flex';
        }
      });

      profileRow.addEventListener('mouseleave', () => {
        hoverActions.style.display = 'none';
      });

      // Download click handler
      analyzeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!analyzeBtn.disabled) {
          this.handleAnalyzeClick(profileRow, profileData);
        }
      });

      // Checkmark click handler
      checkmarkBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handleCheckmarkClick(profileRow, profileData);
      });

      // Reject click handler
      rejectBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handleRejectClick(profileRow, profileData);
      });
    }

    async getAnalysisData(userId) {
      if (!userId || userId === 'null' || userId.startsWith('temp_')) {
        return null;
      }

      try {
        // Fetch history for this specific user
        const response = await chrome.runtime.sendMessage({
          type: 'GET_CANDIDATE_HISTORY',
          data: { userId: userId, roleId: this.selectedRoleId }
        });

        if (response && response.success && response.candidate) {
          const history = response.candidate;

          if (history.analysisHistory && history.analysisHistory.length > 0) {
            // Return the latest analysis
            return history.analysisHistory[history.analysisHistory.length - 1];
          }
        }

        return null;
      } catch (error) {
        console.error('[SearchPageOverlay] Error fetching analysis data:', error);
        return null;
      }
    }

    async handleAnalyzeClick(profileRow, profileData) {
      console.log(`[SearchPageOverlay] Analyze clicked for: ${profileData.userName}`);

      // Get the analyze button to show loading state
      const hoverActions = profileRow.querySelector('.npa-hover-actions');
      const analyzeBtn = hoverActions.querySelector('.npa-analyze-btn');
      const originalContent = analyzeBtn.innerHTML;
      const originalBackground = analyzeBtn.style.background;

      // Show loading state
      analyzeBtn.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        </svg>
        <span>Analyzing...</span>
      `;
      analyzeBtn.style.background = 'linear-gradient(135deg, #6b7280 0%, #4b5563 100%)';
      analyzeBtn.style.cursor = 'wait';

      try {
        // Get userId from the profile row
        const userId = profileRow.getAttribute('data-npa-user-id');

        // Get analysis data from IndexedDB
        const analysisData = await this.getAnalysisData(userId);
        if (!analysisData) {
          throw new Error('No analysis data found for this profile');
        }

        // Generate PDF using the analysis data
        await this.generateAnalysisPDF(analysisData, userId);
      } catch (error) {
        console.error('[SearchPageOverlay] Error generating PDF:', error);
        // Show error state briefly
        analyzeBtn.innerHTML = `
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M18 6L6 18M6 6l12 12" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span>Error</span>
        `;
        analyzeBtn.style.background = 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)';
        setTimeout(() => {
          analyzeBtn.innerHTML = originalContent;
          analyzeBtn.style.background = originalBackground;
          analyzeBtn.style.cursor = 'pointer';
        }, 2000);
        return;
      }

      // Show success state briefly
      analyzeBtn.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M9 12l2 2 4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M21 12c0 4.97-4.03 9-9 9s-9-4.03-9-9 4.03-9 9-9 9 4.03 9 9z" stroke="currentColor" stroke-width="2" fill="none"/>
        </svg>
        <span>Downloaded</span>
      `;
      analyzeBtn.style.background = 'linear-gradient(135deg, #10b981 0%, #059669 100%)';
      setTimeout(() => {
        analyzeBtn.innerHTML = originalContent;
        analyzeBtn.style.background = originalBackground;
        analyzeBtn.style.cursor = 'pointer';
      }, 2000);
    }

    handleCheckmarkClick(profileRow, profileData) {
      console.log(`[SearchPageOverlay] Checkmark clicked for: ${profileData.userName}`);

      const isSelected = profileRow.classList.contains('npa-selected');

      if (isSelected) {
        // Deselect
        profileRow.classList.remove('npa-selected');
        this.removeSelectedStyling(profileRow);
      } else {
        // Select
        profileRow.classList.add('npa-selected');
        this.applySelectedStyling(profileRow);
      }

      // Update bulk analysis button counter
      this.updateBulkAnalysisCounter();
    }

    handleRejectClick(profileRow, profileData) {
      if (!this.selectedRoleId || !this.selectedRoleName) {
        this.showNotification('Please select a role first to reject candidates', 'error');
        return;
      }

      console.log(`[SearchPageOverlay] Reject clicked for: ${profileData.userName} in role: ${this.selectedRoleName}`);

      // Apply rejection styling immediately
      this.applyRejectionStyling(profileRow);

      // Show undo button for 5 seconds
      this.showUndoButton(profileRow, profileData);

      // Start 5-second timer to finalize rejection
      const timeoutId = setTimeout(() => {
        this.finalizeRejection(profileRow, profileData);
      }, 5000);

      // Store timeout ID for potential cancellation
      profileRow.setAttribute('data-npa-rejection-timeout', timeoutId);
    }

    applySelectedStyling(profileRow) {
      profileRow.style.border = '2px solid #10b981';
      profileRow.style.background = 'rgba(16, 185, 129, 0.05)';
      profileRow.style.borderRadius = '8px';
    }

    removeSelectedStyling(profileRow) {
      profileRow.style.border = '';
      profileRow.style.background = '';
      profileRow.style.borderRadius = '';
    }

    applyRejectionStyling(profileRow) {
      profileRow.style.opacity = '0.5';
      profileRow.style.filter = 'grayscale(0.7)';
      profileRow.style.transition = 'all 0.3s ease';
    }

    removeRejectionStyling(profileRow) {
      profileRow.style.opacity = '';
      profileRow.style.filter = '';
      profileRow.style.transition = '';
    }

    showUndoButton(profileRow, profileData) {
      // Remove existing undo button if any
      const existingUndo = profileRow.querySelector('.npa-undo-btn');
      if (existingUndo) {
        existingUndo.remove();
      }

      const undoBtn = document.createElement('button');
      undoBtn.className = 'npa-undo-btn';
      undoBtn.textContent = 'Undo';
      undoBtn.style.cssText = `
        position: absolute;
        top: 10px;
        right: 10px;
        background: #ef4444;
        color: white;
        border: none;
        padding: 6px 12px;
        border-radius: 6px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        z-index: 1001;
        box-shadow: 0 2px 6px rgba(239, 68, 68, 0.3);
        transition: all 0.2s ease;
      `;

      undoBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handleUndoClick(profileRow, profileData);
      });

      undoBtn.addEventListener('mouseenter', () => {
        undoBtn.style.background = '#dc2626';
        undoBtn.style.transform = 'translateY(-1px)';
      });

      undoBtn.addEventListener('mouseleave', () => {
        undoBtn.style.background = '#ef4444';
        undoBtn.style.transform = 'translateY(0)';
      });

      profileRow.appendChild(undoBtn);

      // Auto-remove undo button after 5 seconds
      setTimeout(() => {
        if (undoBtn.parentElement) {
          undoBtn.remove();
        }
      }, 5000);
    }

    handleUndoClick(profileRow, profileData) {
      console.log(`[SearchPageOverlay] Undo clicked for: ${profileData.userName}`);

      // Clear the rejection timeout
      const timeoutId = profileRow.getAttribute('data-npa-rejection-timeout');
      if (timeoutId) {
        clearTimeout(parseInt(timeoutId));
        profileRow.removeAttribute('data-npa-rejection-timeout');
      }

      // Remove rejection styling
      this.removeRejectionStyling(profileRow);

      // Remove undo button
      const undoBtn = profileRow.querySelector('.npa-undo-btn');
      if (undoBtn) {
        undoBtn.remove();
      }
    }

    finalizeRejection(profileRow, profileData) {
      console.log(`[SearchPageOverlay] Finalizing rejection for: ${profileData.userName}`);

      // Hide the profile row
      profileRow.style.display = 'none';

      // Extract profile URL for creating new entries
      const profileLink = profileRow.querySelector('a[href*="/v3/preview"], .candidate-name a, a.candidate-name');

      // Send rejection to background script
      chrome.runtime.sendMessage({
        type: 'REJECT_PROFILE',
        data: {
          roleId: this.selectedRoleId,
          userId: profileData.userId,
          // Add userName and profileUrl for creating new entries
          userName: profileData.userName,
          profileUrl: profileLink ? profileLink.href : ''
        }
      }, (response) => {
        if (chrome.runtime.lastError) {
          console.error('[SearchPageOverlay] Error sending rejection:', chrome.runtime.lastError.message);
          // Revert on error
          profileRow.style.display = '';
          this.removeRejectionStyling(profileRow);
        } else {
          console.log('[SearchPageOverlay] Profile rejection saved successfully');
        }
      });

      // Clean up
      profileRow.removeAttribute('data-npa-rejection-timeout');
    }

    updateBulkAnalysisCounter() {
      const selectedProfiles = document.querySelectorAll('.npa-selected');
      const bulkAnalysisBtn = document.getElementById(CONFIG.BULK_ANALYZE_BUTTON_ID);

      if (bulkAnalysisBtn) {
        const count = selectedProfiles.length;
        if (count > 0) {
          bulkAnalysisBtn.textContent = `Analyze (${count}) Selected Profiles`;
        } else {
          bulkAnalysisBtn.textContent = 'Analyze Selected Profiles';
        }
      }
    }

    isProfileRejected(userId) {
      // TODO: Phase 4 - Check against candidate knowledge base
      // For now, check if the profile row is hidden
      const profileRow = document.querySelector(`[data-npa-user-id="${userId}"]`);
      return profileRow && profileRow.style.display === 'none';
    }

    setupProfileObserver() {
      // Set up MutationObserver to watch for new profile rows added dynamically
      const observer = new MutationObserver((mutations) => {
        let newProfilesAdded = false;

        mutations.forEach((mutation) => {
          if (mutation.type === 'childList') {
            mutation.addedNodes.forEach((node) => {
              if (node.nodeType === Node.ELEMENT_NODE) {
                // Check if this is a new profile row
                if (node.classList?.contains('tuple') || node.querySelector?.('.tuple')) {
                  newProfilesAdded = true;
                }
              }
            });
          }
        });

        if (newProfilesAdded) {
          console.log('[SearchPageOverlay] New profiles detected, processing...');
          setTimeout(() => {
            // Process hover UI for new profiles
            this.processExistingProfiles();
            // Process history for new profiles
            const newRows = this.findProfileRows().filter(row => !row.hasAttribute('data-npa-processed'));
            this.processProfileRows(newRows);
          }, 500);
        }
      });

      // Start observing the search results container
      const searchContainer = document.querySelector('.search-results, .srp-container, #results, .results-container') || document.body;

      observer.observe(searchContainer, {
        childList: true,
        subtree: true
      });

      console.log('[SearchPageOverlay] Profile observer set up successfully');
    }

    // ========================================
    // PHASE 4: CANDIDATE HISTORY & PERSISTENCE (UPDATED APPROACH)
    // ========================================

    processInitialProfileRows() {
      if (!this.selectedRoleId) {
        console.log('[SearchPageOverlay] No role selected, skipping profile processing');
        return;
      }

      console.log('[SearchPageOverlay] Processing initial profile rows for role:', this.selectedRoleName);
      const existingRows = this.findProfileRows();
      this.processProfileRows(existingRows);
    }

    async processProfileRows(rows) {
      if (!this.selectedRoleId) return; // Don't process if no role is active

      // Collect all userIds from unprocessed rows
      const userIdsToCheck = [];
      const rowsByUserId = new Map();

      for (const row of rows) {
        // Ensure we don't process the same row multiple times
        if (row.hasAttribute('data-npa-processed')) continue;
        row.setAttribute('data-npa-processed', 'true');

        const userId = row.getAttribute('data-npa-user-id');
        if (!userId || userId.startsWith('temp_')) {
          continue; // Graceful failure as planned
        }

        userIdsToCheck.push(userId);
        rowsByUserId.set(userId, row);
      }

      // If no valid userIds, return early
      if (userIdsToCheck.length === 0) {
        return;
      }

      try {
        // Make a single bulk status check request
        console.log(`[SearchPageOverlay] Checking bulk status for ${userIdsToCheck.length} profiles`);
        const response = await chrome.runtime.sendMessage({
          type: 'CANDIDATE_BULK_STATUS',
          data: {
            userIds: userIdsToCheck,
            roleId: this.selectedRoleId
          }
        });

        if (response && response.success && Array.isArray(response.statuses)) {
          // Process each status response
          response.statuses.forEach(status => {
            const row = rowsByUserId.get(status.naukri_user_id);
            if (!row) return;

            if (status.is_rejected) {
              // Action: Hide the row
              console.log(`[SearchPageOverlay] Hiding rejected profile: ${status.candidate_name} (${status.naukri_user_id})`);
              row.style.display = 'none';
            } else if (status.has_analysis && status.latest_analysis) {
              // Action: Inject the badge
              console.log(`[SearchPageOverlay] Adding analysis badge for: ${status.candidate_name} (${status.naukri_user_id})`);
              this.injectAnalysisBadge(row, {
                recommendation: status.latest_analysis.recommendation,
                score: status.latest_analysis.score
              });
            }
          });

          console.log(`[SearchPageOverlay] Bulk status check completed for ${response.statuses.length} profiles`);
        }

        // DUPLICATE PREVENTION: Check which candidates are already analyzed (including pending)
        console.log(`[SearchPageOverlay] Checking for duplicate analyses...`);
        const duplicateCheckResponse = await apiService.checkCandidatesAnalyzed(
          this.selectedRoleId,
          userIdsToCheck,
          true  // include_pending = true
        );

        if (duplicateCheckResponse && Array.isArray(duplicateCheckResponse.already_analyzed)) {
          console.log(`[SearchPageOverlay] Found ${duplicateCheckResponse.already_analyzed.length} already-analyzed candidates`);

          // Mark already-analyzed candidates with duplicate badge and disable shortlist button
          duplicateCheckResponse.already_analyzed.forEach(userId => {
            const row = rowsByUserId.get(userId);
            if (!row) return;

            // Only add duplicate badge if there isn't already an analysis badge
            if (!row.querySelector('.npa-badge')) {
              console.log(`[SearchPageOverlay] Marking as duplicate: ${userId}`);
              this.injectAnalysisBadge(row, {
                type: 'duplicate',
                isDuplicate: true,
                userId: userId
              });
            }

            // Disable shortlist button for this profile
            this.disableAnalyzeButtonsForProfile(row);
          });

          // Cache the already-analyzed set for this session
          if (!this.analyzedCandidates) {
            this.analyzedCandidates = new Set();
          }
          duplicateCheckResponse.already_analyzed.forEach(userId => {
            this.analyzedCandidates.add(userId);
          });
        }

      } catch (error) {
        console.error(`[SearchPageOverlay] Error during bulk status check:`, error);
      }
    }

    injectAnalysisBadge(profileRow, analysisData) {
      // Prevent adding multiple badges
      if (profileRow.querySelector('.npa-badge')) return;

      const badge = document.createElement('div');
      badge.className = 'npa-badge';
      badge.style.cssText = `
        position: absolute;
        top: 12px;
        left: 12px;
        background: rgba(255, 255, 255, 0.95);
        backdrop-filter: blur(12px) saturate(180%);
        -webkit-backdrop-filter: blur(12px) saturate(180%);
        color: #1f2937;
        padding: 8px 12px;
        border-radius: 16px;
        font-size: 12px;
        font-weight: 600;
        z-index: 1000;
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.1), 0 2px 4px rgba(0, 0, 0, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.2);
        display: flex;
        align-items: center;
        gap: 6px;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'SF Pro Display', Roboto, sans-serif;
        transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
      `;

      // Handle "Already Analyzed" badge type (for duplicate prevention)
      if (analysisData.type === 'duplicate' || analysisData.isDuplicate) {
        badge.classList.add('npa-badge-duplicate');
        badge.innerHTML = `
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M9 12l2 2 4-4" stroke="#64748b" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
            <circle cx="12" cy="12" r="9" stroke="#64748b" stroke-width="2" fill="none"/>
          </svg>
          <span style="color: #64748b; font-weight: 700;">Already Analyzed</span>
        `;
        badge.title = 'This candidate has already been analyzed for this role';
        badge.style.background = 'linear-gradient(135deg, #f1f5f9 0%, #e2e8f0 100%)';
        badge.style.border = '1px solid #cbd5e1';

        // Add click handler to view existing analysis if analysis_id is provided
        if (analysisData.analysisId) {
          badge.style.cursor = 'pointer';
          badge.addEventListener('click', (e) => {
            e.stopPropagation();
            // Open dashboard with analysis details
            chrome.runtime.sendMessage({
              type: 'OPEN_DASHBOARD',
              data: { analysisId: analysisData.analysisId }
            });
          });
          badge.title += ' (Click to view)';
        }

        profileRow.appendChild(badge);
        return;
      }

      // Determine badge content based on recommendation
      const recommendation = analysisData.recommendation || '';
      const score = analysisData.score || analysisData.overallScore || '';

      if (recommendation.toLowerCase().includes('recommend') && !recommendation.toLowerCase().includes('not')) {
        badge.innerHTML = `
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M9 12l2 2 4-4" stroke="#10b981" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M21 12c0 4.97-4.03 9-9 9s-9-4.03-9-9 4.03-9 9-9 9 4.03 9 9z" stroke="#10b981" stroke-width="2" fill="none"/>
          </svg>
          <span style="color: #10b981; font-weight: 700;">${score}</span>
        `;
        badge.title = `Recommended - Score: ${score}`;
      } else if (recommendation.toLowerCase().includes('not')) {
        badge.innerHTML = `
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M18 6L6 18M6 6l12 12" stroke="#ef4444" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span style="color: #ef4444; font-weight: 700;">${score}</span>
        `;
        badge.title = `Not Recommended - Score: ${score}`;
      } else {
        badge.innerHTML = `
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M9 11H7a1 1 0 000 2h2a1 1 0 000-2zM13 11h-2a1 1 0 000 2h2a1 1 0 000-2zM17 11h-2a1 1 0 000 2h2a1 1 0 000-2z" fill="#6366f1"/>
            <path d="M19 3H5a3 3 0 00-3 3v8a3 3 0 003 3h11.59l3.7 3.71A1 1 0 0022 20v-4a3 3 0 003-3V6a3 3 0 00-3-3z" stroke="#6366f1" stroke-width="2" fill="none"/>
          </svg>
          <span style="color: #6366f1; font-weight: 700;">${score}</span>
        `;
        badge.title = `Analyzed - Score: ${score}`;
      }

      // Add hover effect with executive summary tooltip
      let tooltip = null;

      badge.addEventListener('mouseenter', () => {
        badge.style.transform = 'translateY(-2px) scale(1.05)';
        badge.style.boxShadow = '0 8px 25px rgba(0, 0, 0, 0.15), 0 4px 10px rgba(0, 0, 0, 0.1)';

        // Create and show executive summary tooltip
        if (analysisData && analysisData.fullAnalysis && analysisData.fullAnalysis.evaluationSummary) {
          tooltip = document.createElement('div');
          tooltip.className = 'npa-executive-summary-tooltip';
          tooltip.innerHTML = `
            <div style="font-weight: 600; margin-bottom: 8px; color: #1f2937;">Executive Summary</div>
            <div style="color: #4b5563; line-height: 1.4;">${this.escapeHtml(analysisData.fullAnalysis.evaluationSummary)}</div>
          `;
          tooltip.style.cssText = `
            position: absolute;
            top: 100%;
            left: 0;
            margin-top: 8px;
            background: rgba(255, 255, 255, 0.98);
            backdrop-filter: blur(12px) saturate(180%);
            -webkit-backdrop-filter: blur(12px) saturate(180%);
            border: 1px solid rgba(255, 255, 255, 0.2);
            border-radius: 12px;
            padding: 16px;
            box-shadow: 0 8px 32px rgba(0, 0, 0, 0.12), 0 2px 8px rgba(0, 0, 0, 0.08);
            z-index: 10000;
            width: 400px;
            max-width: 90vw;
            font-size: 13px;
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'SF Pro Display', Roboto, sans-serif;
            opacity: 0;
            transform: translateY(-10px);
            transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
            pointer-events: none;
          `;

          badge.appendChild(tooltip);

          // Animate in
          setTimeout(() => {
            if (tooltip) {
              tooltip.style.opacity = '1';
              tooltip.style.transform = 'translateY(0)';
            }
          }, 50);
        }
      });

      badge.addEventListener('mouseleave', () => {
        badge.style.transform = 'translateY(0) scale(1)';
        badge.style.boxShadow = '0 4px 16px rgba(0, 0, 0, 0.1), 0 2px 4px rgba(0, 0, 0, 0.06)';

        // Remove tooltip
        if (tooltip) {
          tooltip.style.opacity = '0';
          tooltip.style.transform = 'translateY(-10px)';
          setTimeout(() => {
            if (tooltip && tooltip.parentNode) {
              tooltip.parentNode.removeChild(tooltip);
            }
            tooltip = null;
          }, 300);
        }
      });

      profileRow.appendChild(badge);

      // Disable the select (✅) button
      const checkmarkBtn = profileRow.querySelector('.npa-checkmark-btn');
      if (checkmarkBtn) {
        checkmarkBtn.disabled = true;
        checkmarkBtn.style.cursor = 'not-allowed';
        checkmarkBtn.style.opacity = '0.5';
        checkmarkBtn.title = 'Profile already analyzed';
      }
    }

    async generateAnalysisPDF(analysisData, userId = null) {
      console.log('[SearchPageOverlay] Generating PDF for analysis:', analysisData);
      console.log('[SearchPageOverlay] Analysis date:', analysisData.analysisDate, 'Type:', typeof analysisData.analysisDate);
      console.log('[SearchPageOverlay] Full analysis data:', analysisData.fullAnalysis);
      console.log('[SearchPageOverlay] Role name:', analysisData.roleName);
      console.log('[SearchPageOverlay] Candidate name:', analysisData.fullAnalysis?.candidateName);

      try {
        // Check if we have complete analysis data, if not fetch it
        let completeAnalysisData = analysisData;

        // If analysisData doesn't have full structure (like from cross-tab sync), fetch complete data
        if (!analysisData.fullAnalysis || !analysisData.analysisDate || !analysisData.roleName) {
          console.log('[SearchPageOverlay] Incomplete analysis data detected, fetching from knowledge base...');

          if (!userId) {
            throw new Error('Cannot fetch complete analysis data: userId not provided');
          }

          // Fetch complete candidate history to get the full analysis data
          const response = await chrome.runtime.sendMessage({
            type: 'GET_CANDIDATE_HISTORY',
            data: { userId: userId, roleId: this.selectedRoleId }
          });

          if (response && response.success && response.candidate && response.candidate.analysisHistory) {
            const latestAnalysis = response.candidate.analysisHistory[response.candidate.analysisHistory.length - 1];
            if (latestAnalysis) {
              console.log('[SearchPageOverlay] Found complete analysis data from knowledge base:', latestAnalysis);
              completeAnalysisData = latestAnalysis;
            } else {
              throw new Error('No analysis found in candidate history');
            }
          } else {
            throw new Error('Failed to fetch candidate history: ' + (response?.error || 'Unknown error'));
          }
        }

        // Generate filename with format: CandidateName_RoleName_TimeOfAnalysis.pdf
        const candidateName = (completeAnalysisData.fullAnalysis?.candidateName || 'Unknown').replace(/[^a-zA-Z0-9]/g, '_');
        const roleName = (completeAnalysisData.roleName || 'Unknown_Role').replace(/[^a-zA-Z0-9]/g, '_');

        // Parse date safely with fallback to current time
        let analysisTime;
        try {
          const dateObj = new Date(completeAnalysisData.analysisDate);
          if (isNaN(dateObj.getTime())) {
            // Invalid date, use current time
            analysisTime = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          } else {
            analysisTime = dateObj.toISOString().replace(/[:.]/g, '-').slice(0, 19);
          }
        } catch (error) {
          // Fallback to current time if any error
          analysisTime = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        }

        const filename = `${candidateName}_${roleName}_${analysisTime}.pdf`;

        // Create data structure matching dashboard's expectation
        const resultData = {
          candidateName: completeAnalysisData.fullAnalysis?.candidateName || 'Unknown Candidate',
          profileUrl: completeAnalysisData.fullAnalysis?.profileUrl || '',
          timestamp: completeAnalysisData.analysisDate || new Date().toISOString(),
          roleName: completeAnalysisData.roleName || 'Unknown Role',
          recommendation: completeAnalysisData.recommendation || '',
          overallScore: completeAnalysisData.score || 'N/A',
          // Convert fullAnalysis back to JSON string (like dashboard expects)
          analysis: JSON.stringify({
            evaluationSummary: completeAnalysisData.fullAnalysis?.evaluationSummary || '',
            mustHaves: completeAnalysisData.fullAnalysis?.mustHaves || [],
            goodToHaves: completeAnalysisData.fullAnalysis?.goodToHaves || [],
            disqualifiers: completeAnalysisData.fullAnalysis?.disqualifiers || [],
            recommendation: completeAnalysisData.fullAnalysis?.recommendation || completeAnalysisData.recommendation
          })
        };

        // Generate complete report HTML using dashboard's logic
        const reportHtml = this.generateReportHtml(resultData);

        // Generate PDF using html2pdf library with A4 optimization
        const opt = {
          margin: [0.5, 0.5, 0.5, 0.5], // Reduced margins: top, left, bottom, right in inches
          filename: filename,
          image: { type: 'jpeg', quality: 0.98 },
          html2canvas: { scale: 2, useCORS: true, allowTaint: true },
          jsPDF: { unit: 'in', format: 'a4', orientation: 'portrait' } // Changed to A4
        };

        await html2pdf().set(opt).from(reportHtml).save();

        console.log('[SearchPageOverlay] PDF generated successfully:', filename);
        return { filename: filename };
      } catch (error) {
        console.error('[SearchPageOverlay] PDF generation error:', error);
        throw error;
      }
    }

    escapeHtml(unsafe) {
      // Handle null, undefined, or non-string values
      if (unsafe === null || unsafe === undefined) {
        return '';
      }

      // Convert to string if it's not already a string
      const str = String(unsafe);

      return str
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
    }

    generateReportHtml(resultData) {
      const {
        candidateName = 'Unknown Candidate',
        profileUrl = '',
        timestamp = new Date().toISOString(),
        analysis = '',
        roleName = 'Unknown Role',
        recommendation = '',
        overallScore = 'N/A'
      } = resultData;

      // Parse analysis data
      let analysisData = {};
      try {
        analysisData = JSON.parse(analysis);
      } catch (error) {
        console.warn('Failed to parse analysis JSON for report:', error);
      }

      // Determine recommendation styling
      let recommendationColor, recommendationBg;
      if (recommendation.toLowerCase().includes('strongly recommend')) {
        recommendationColor = '#16a34a'; recommendationBg = '#dcfce7';
      } else if (recommendation.toLowerCase().includes('recommend')) {
        recommendationColor = '#059669'; recommendationBg = '#d1fae5';
      } else if (recommendation.toLowerCase().includes('proceed with caution')) {
        recommendationColor = '#d97706'; recommendationBg = '#fef3c7';
      } else if (recommendation.toLowerCase().includes('not a fit') || recommendation.toLowerCase().includes('disqualified')) {
        recommendationColor = '#dc2626'; recommendationBg = '#fee2e2';
      } else {
        recommendationColor = '#6b7280'; recommendationBg = '#f9fafb';
      }

      return `
        <!DOCTYPE html>
        <html>
        <head>
            <title>Analysis Report - ${candidateName}</title>
            <style>
                /* A4-optimized PDF layout */
                * { box-sizing: border-box; }
                body {
                    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif;
                    margin: 0;
                    padding: 20px;
                    line-height: 1.5;
                    color: #333;
                    background: white;
                    font-size: 12px;
                    word-wrap: break-word;
                    overflow-wrap: break-word;
                }
                .container {
                    width: 100%;
                    max-width: none;
                    margin: 0;
                    background: white;
                    padding: 0;
                }
                .header {
                    text-align: center;
                    margin-bottom: 25px;
                    border-bottom: 2px solid #667eea;
                    padding-bottom: 20px;
                }
                .header h1 {
                    color: #1a202c;
                    margin: 0 0 15px 0;
                    font-size: 24px;
                    font-weight: 700;
                    word-wrap: break-word;
                }
                .header .subtitle {
                    color: #4a5568;
                    font-size: 16px;
                    margin: 8px 0;
                    word-wrap: break-word;
                }
                .header .meta {
                    display: inline-block;
                    margin: 0 8px 8px 0;
                    padding: 6px 12px;
                    background: #edf2f7;
                    border-radius: 15px;
                    font-size: 11px;
                    color: #2d3748;
                    word-wrap: break-word;
                }
                .recommendation {
                    text-align: center;
                    padding: 15px;
                    border-radius: 8px;
                    margin: 20px 0;
                    font-size: 16px;
                    font-weight: 700;
                    color: ${recommendationColor};
                    background: ${recommendationBg};
                    border: 2px solid ${recommendationColor};
                    word-wrap: break-word;
                }
                .summary {
                    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                    color: white;
                    padding: 20px;
                    border-radius: 8px;
                    margin: 20px 0;
                }
                .summary h2 {
                    margin: 0 0 12px 0;
                    font-size: 16px;
                }
                .summary p {
                    margin: 0;
                    font-size: 12px;
                    line-height: 1.6;
                    word-wrap: break-word;
                    overflow-wrap: break-word;
                }
                .section {
                    margin: 25px 0;
                    page-break-inside: avoid;
                }
                .section h3 {
                    color: #2d3748;
                    font-size: 14px;
                    margin: 0 0 15px 0;
                    padding: 0 0 8px 0;
                    border-bottom: 1px solid #e2e8f0;
                }
                .criteria-grid {
                    display: block;
                }
                .criteria-item {
                    padding: 12px;
                    border-radius: 6px;
                    border-left: 4px solid;
                    margin-bottom: 12px;
                    page-break-inside: avoid;
                }
                .must-have { background: #fffbeb; border-left-color: #f59e0b; }
                .good-to-have { background: #f0fdf4; border-left-color: #10b981; }
                .disqualifier { background: #fef2f2; border-left-color: #ef4444; }
                .criteria-header {
                    font-weight: 600;
                    font-size: 12px;
                    margin: 0 0 6px 0;
                    color: #1a202c;
                    word-wrap: break-word;
                }
                .criteria-score {
                    font-size: 11px;
                    color: #4a5568;
                    margin: 0 0 6px 0;
                }
                .criteria-reasoning {
                    font-size: 11px;
                    color: #6b7280;
                    line-height: 1.4;
                    font-style: italic;
                    word-wrap: break-word;
                    overflow-wrap: break-word;
                }
                .score-highlight { font-weight: 700; color: #667eea; }
                .status-present { font-weight: 700; color: #dc2626; }
                .status-absent { font-weight: 700; color: #059669; }
                .footer {
                    margin-top: 30px;
                    padding-top: 20px;
                    border-top: 1px solid #e2e8f0;
                    text-align: center;
                    color: #6b7280;
                    font-size: 10px;
                    page-break-inside: avoid;
                }
                .footer a { color: #667eea; text-decoration: none; }

                /* Ensure URLs break properly */
                .profile-url {
                    word-break: break-all;
                    overflow-wrap: break-word;
                }

                /* Print optimization */
                @media print {
                    body { background: white; margin: 0; padding: 15px; }
                    .container { box-shadow: none; padding: 0; }
                    * { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
                }
            </style>
        </head>
        <body>
            <div class="container">
                <div class="header">
                    <h1>Candidate Analysis Report</h1>
                    <div class="subtitle">${this.escapeHtml(candidateName)}</div>
                    <div style="margin: 20px 0;">
                        <span class="meta">Role: ${this.escapeHtml(roleName)}</span>
                        <span class="meta">Score: ${this.escapeHtml(overallScore)}/5</span>
                        <span class="meta">Date: ${new Date(timestamp).toLocaleDateString()}</span>
                    </div>
                </div>

                <div class="recommendation">
                    ${this.escapeHtml(recommendation)}
                </div>

                <div class="summary">
                    <h2>Executive Summary</h2>
                    <p>${this.escapeHtml(analysisData.evaluationSummary || 'No summary available.')}</p>
                </div>

                <div class="section">
                    <h3>Must-Have Criteria Assessment</h3>
                    <div class="criteria-grid">
                        ${(analysisData.mustHaves || []).map(item => `
                            <div class="criteria-item must-have">
                                <div class="criteria-header">${this.escapeHtml(item.criterion)}</div>
                                <div class="criteria-score">Score: <span class="score-highlight">${this.escapeHtml(item.score)}/5</span></div>
                                <div class="criteria-reasoning">${this.escapeHtml(item.reasoning)}</div>
                            </div>
                        `).join('')}
                    </div>
                </div>

                <div class="section">
                    <h3>Good-to-Have Criteria Assessment</h3>
                    <div class="criteria-grid">
                        ${(analysisData.goodToHaves || []).map(item => `
                            <div class="criteria-item good-to-have">
                                <div class="criteria-header">${this.escapeHtml(item.criterion)}</div>
                                <div class="criteria-score">Score: <span class="score-highlight">${this.escapeHtml(item.score)}/5</span></div>
                                <div class="criteria-reasoning">${this.escapeHtml(item.reasoning)}</div>
                            </div>
                        `).join('')}
                    </div>
                </div>

                <div class="section">
                    <h3>Disqualifier Assessment</h3>
                    <div class="criteria-grid">
                        ${(analysisData.disqualifiers || []).map(item => `
                            <div class="criteria-item disqualifier">
                                <div class="criteria-header">${this.escapeHtml(item.criterion)}</div>
                                <div class="criteria-score">Status: <span class="${item.isPresent ? 'status-present' : 'status-absent'}">${item.isPresent ? 'DISQUALIFYING FACTOR PRESENT' : 'CRITERIA MET'}</span></div>
                                <div class="criteria-reasoning">${this.escapeHtml(item.reasoning)}</div>
                            </div>
                        `).join('')}
                    </div>
                </div>

                <div class="footer">
                    <p><strong>Generated by Naukri Profile Analyzer</strong></p>
                    <p>Report generated on ${new Date().toLocaleDateString()} at ${new Date().toLocaleTimeString()}</p>
                    ${profileUrl ? `<p>Candidate Profile: <a href="${this.escapeHtml(profileUrl)}" target="_blank" class="profile-url">View on Naukri</a></p>` : ''}
                </div>
            </div>
        </body>
        </html>`;
    }

    handleCandidateStatusUpdate(data) {
      const { userId, roleId, isRejected, analysis } = data;

      // Only act if the update is for the currently selected role
      if (roleId !== this.selectedRoleId) {
        console.log(`[SearchPageOverlay] Ignoring status update for different role: ${roleId} (current: ${this.selectedRoleId})`);
        return;
      }

      console.log(`[SearchPageOverlay] Processing status update for userId: ${userId}, roleId: ${roleId}`);

      const profileRow = document.querySelector(`[data-npa-user-id="${userId}"]`);
      if (!profileRow) {
        console.log(`[SearchPageOverlay] Profile row not found for userId: ${userId}`);
        return;
      }

      // Apply the update in real-time
      if (isRejected) {
        console.log(`[SearchPageOverlay] Cross-tab sync: Hiding rejected profile ${userId}`);
        profileRow.style.display = 'none';
      } else if (analysis) {
        console.log(`[SearchPageOverlay] Cross-tab sync: Adding analysis badge for ${userId}`);
        this.injectAnalysisBadge(profileRow, analysis);
      }
    }

    isProfileRejected(userId) {
      // Check if the profile row is hidden (updated method)
      const profileRow = document.querySelector(`[data-npa-user-id="${userId}"]`);
      return profileRow && profileRow.style.display === 'none';
    }
  }

  // Initialize based on current page type
  if (window.location.href.includes("resdex.naukri.com")) {
    // TODO: Replace this with a more robust waitForElement polling utility.
    setTimeout(initializeContentScript, 1000); // Delay to ensure page elements are ready
  }

})();