// Add this import statement at the very top of the file
import './config.js';
import './api-service.js';


/**
 * @fileoverview Background service worker for Naukri Profile Analyzer
 * Handles tab management, API calls, and communication between content scripts and dashboard
 */

/**
 * Chrome Extension Background Service Worker
 *
 * BACKEND-DRIVEN ARCHITECTURE:
 * This service worker acts as a thin client that routes messages between:
 * - Content scripts (naukri_content.js)
 * - Dashboard UI (dashboard.js)
 * - Backend API (via api-service.js)
 *
 * All analysis processing happens on the backend. This worker handles:
 * - Profile scraping coordination
 * - Message routing to backend API
 * - Cross-tab communication
 * - Resume file downloads
 * - Service worker lifecycle management
 */
class BackgroundService {
    constructor() {

        // DEFAULT SETTINGS: Simplified settings for backend integration
        this.DEFAULT_SETTINGS = {
            resumeDownloadFolder: 'Naukri_Resumes'
        };
        this.scrapingTabId = null; // Store search page tab ID for progress updates
        this.scrapingWindowId = null; // Store search page window ID to keep tabs in same window
        this.activeScrapingPromises = new Map(); // Track active scraping promises by tab ID
        this.currentSessionTimestamp = null; // Track session timestamp for folder grouping
        this.currentSessionRole = null; // Track session role for folder grouping
        this.analysisBatch = []; // Batch array for bulk analysis submission
        this.init();
    }

    async init() {
        this.setupEventListeners();

        // Initialize API service for backend communication
        await apiService.init();

        console.log('[Background] Naukri Profile Analyzer background service initialized');

        // Create periodic alarm to prevent service worker termination issues
        chrome.alarms.create('queue-watcher', {
            delayInMinutes: 1,
            periodInMinutes: 1
        });
        console.log('[Background] Queue watcher alarm created to ensure pipeline resilience');

        // Recover from service worker restart
        await this.recoverFromRestart();
    }

    setupEventListeners() {
        // Handle extension icon click
        chrome.action.onClicked.addListener(() => {
            this.openOrFocusDashboard();
        });

        // Handle messages from content scripts and dashboard
        chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
            this.handleMessage(message, sender, sendResponse);
            return true; // Keep message channel open for async responses
        });

        // Track when dashboard tab is closed
        chrome.tabs.onRemoved.addListener(async (tabId) => {
            const storedTabId = await this.getDashboardTabId();
            if (tabId === storedTabId) {
                await this.clearDashboardTabId();
                console.log('[Background] Dashboard tab closed, cleared from session storage');
            }

            // Handle bulk scraping tab cleanup
            if (tabId === this.scrapingTabId) {
                console.log('[Background] Search page tab closed, stopping bulk analysis');
                this.scrapingTabId = null; // Stop sending progress updates
                this.scrapingWindowId = null; // Clear window reference
                // Clear session data when bulk analysis is interrupted
                this.currentSessionTimestamp = null;
                this.currentSessionRole = null;
                console.log('[Background] Session data cleared due to search page tab closure');
            }

            // Handle profile scraping tab cleanup
            if (this.activeScrapingPromises.has(tabId)) {
                const promise = this.activeScrapingPromises.get(tabId);
                this.activeScrapingPromises.delete(tabId);
                promise.reject(new Error('Tab was closed before scraping completed'));
                console.log(`[Background] Profile scraping tab ${tabId} was closed, marked as failed`);
            }
        });

        // Handle queue watcher alarm to ensure pipeline resilience
        chrome.alarms.onAlarm.addListener((alarm) => {
            if (alarm.name === 'queue-watcher') {
                // Alarm fired - no local processing needed (backend handles everything)
            }
        });

        // Monitor for new tabs - used to capture LinkedIn PDF tabs opened from the new UI
        chrome.tabs.onCreated.addListener((tab) => {
            this.handleNewTabCreated(tab);
        });

        // Also monitor tab URL updates (for when tabs are created then navigated)
        chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
            if (changeInfo.url) {
                this.handleTabUrlChanged(tabId, changeInfo.url, tab);
            }
        });
    }

    /**
     * Handle new tab creation - check if it's a LinkedIn PDF tab
     */
    handleNewTabCreated(tab) {
        // Check if we're monitoring for LinkedIn PDF tabs
        if (!this.linkedInPdfTabCapture || !this.linkedInPdfTabCapture.active) {
            return;
        }

        // Check if monitoring has timed out (15 seconds - increased for reliability)
        const elapsed = Date.now() - this.linkedInPdfTabCapture.startTime;
        if (elapsed > 15000) {
            console.log('[Background] LinkedIn PDF tab monitoring timed out');
            this.linkedInPdfTabCapture.active = false;
            return;
        }

        // Check both url and pendingUrl
        const urlToCheck = tab.url || tab.pendingUrl;

        // If URL is available and matches LinkedIn PDF pattern
        if (urlToCheck && this.isLinkedInPdfUrl(urlToCheck)) {
            this.linkedInPdfTabCapture.capturedTabId = tab.id;
            this.linkedInPdfTabCapture.capturedUrl = urlToCheck;
        } else if (!this.linkedInPdfTabCapture.pendingTabId) {
            // Store the tab ID in case URL becomes available later
            this.linkedInPdfTabCapture.pendingTabId = tab.id;
        }
    }

    /**
     * Handle tab URL changes - for tabs created with pending URL
     */
    handleTabUrlChanged(tabId, url, tab) {
        // Check if we're monitoring for LinkedIn PDF tabs
        if (!this.linkedInPdfTabCapture || !this.linkedInPdfTabCapture.active) {
            return;
        }

        // Check if monitoring has timed out (15 seconds)
        const elapsed = Date.now() - this.linkedInPdfTabCapture.startTime;
        if (elapsed > 15000) {
            return;
        }

        // Check if this URL matches LinkedIn PDF pattern
        if (this.isLinkedInPdfUrl(url)) {
            this.linkedInPdfTabCapture.capturedTabId = tabId;
            this.linkedInPdfTabCapture.capturedUrl = url;
        }
    }

    /**
     * Check if a URL is a LinkedIn PDF URL
     */
    isLinkedInPdfUrl(url) {
        if (!url) return false;

        // Check for various LinkedIn PDF URL patterns
        const patterns = [
            'linkedin.com/dms/prv/document',
            'linkedin.com/ambry',
            'recruiter-candidate-document-pdf',
            'document-pdf-analyzed',
            '/dms/',
            'x-li-ambry-ep'
        ];

        return patterns.some(pattern => url.includes(pattern));
    }

    /**
     * Handle LinkedIn PDF tab capture - fetch PDF and close tab
     * Called after content script clicks Download button
     */
    async handleLinkedInPdfTabCapture(sourceTabId) {
        // Wait for the tab to be captured (increased timeout)
        let attempts = 0;
        const maxAttempts = 15; // 7.5 seconds total

        while (attempts < maxAttempts) {
            // Check if we have a captured URL
            if (this.linkedInPdfTabCapture?.capturedUrl && this.linkedInPdfTabCapture?.capturedTabId) {
                break;
            }

            // If we have a pending tab ID, try to get its current URL
            if (this.linkedInPdfTabCapture?.pendingTabId && !this.linkedInPdfTabCapture?.capturedUrl) {
                try {
                    const pendingTab = await chrome.tabs.get(this.linkedInPdfTabCapture.pendingTabId);
                    if (pendingTab.url && this.isLinkedInPdfUrl(pendingTab.url)) {
                        this.linkedInPdfTabCapture.capturedTabId = pendingTab.id;
                        this.linkedInPdfTabCapture.capturedUrl = pendingTab.url;
                        break;
                    }
                } catch (e) {
                    // Pending tab no longer exists
                }
            }

            await new Promise(resolve => setTimeout(resolve, 500));
            attempts++;
        }

        // Check if we captured a tab
        if (!this.linkedInPdfTabCapture?.capturedUrl || !this.linkedInPdfTabCapture?.capturedTabId) {
            console.warn('[Background] No LinkedIn PDF tab was captured');
            this.linkedInPdfTabCapture = null;
            return { success: false, error: 'No PDF tab captured' };
        }

        const { capturedTabId, capturedUrl } = this.linkedInPdfTabCapture;

        try {
            // Fetch the PDF
            const response = await fetch(capturedUrl);

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const blob = await response.blob();

            // Convert blob to base64
            const reader = new FileReader();
            const base64Promise = new Promise((resolve, reject) => {
                reader.onloadend = () => {
                    const dataUrl = reader.result;
                    const base64 = dataUrl.split(',')[1];
                    resolve(base64);
                };
                reader.onerror = reject;
            });
            reader.readAsDataURL(blob);

            const resumeBase64 = await base64Promise;

            // Close the PDF tab
            try {
                await chrome.tabs.remove(capturedTabId);
            } catch (closeError) {
                // Tab may have already been closed
            }

            // Also close pending tab if it's different (in case of duplicate tabs)
            const pendingTabId = this.linkedInPdfTabCapture?.pendingTabId;
            if (pendingTabId && pendingTabId !== capturedTabId) {
                try {
                    await chrome.tabs.remove(pendingTabId);
                } catch (closeError) {
                    // Tab may have already been closed or doesn't exist
                }
            }

            // Reset capture state
            this.linkedInPdfTabCapture = null;

            return { success: true, resumeBase64: resumeBase64 };

        } catch (error) {
            console.error('[Background] Error fetching PDF:', error);

            // Try to close the tab anyway
            try {
                await chrome.tabs.remove(capturedTabId);
            } catch (closeError) {
                // Ignore
            }

            this.linkedInPdfTabCapture = null;
            return { success: false, error: error.message };
        }
    }

    // Session storage helpers for dashboard tab management
    async getDashboardTabId() {
        try {
            const result = await chrome.storage.session.get('dashboardTabId');
            return result.dashboardTabId || null;
        } catch (error) {
            console.error('[Background] Error getting dashboard tab ID from session storage:', error);
            return null;
        }
    }

    async setDashboardTabId(tabId) {
        try {
            await chrome.storage.session.set({ dashboardTabId: tabId });
        } catch (error) {
            console.error('[Background] Error saving dashboard tab ID:', error);
        }
    }

    async clearDashboardTabId() {
        try {
            await chrome.storage.session.remove('dashboardTabId');
        } catch (error) {
            console.error('[Background] Error clearing dashboard tab ID:', error);
        }
    }

    async openOrFocusDashboard() {
        try {
            // Check if dashboard tab exists in session storage and is still valid
            const storedTabId = await this.getDashboardTabId();

            if (storedTabId) {
                try {
                    const tab = await chrome.tabs.get(storedTabId);
                    // Tab exists, focus it
                    await chrome.tabs.update(storedTabId, { active: true });
                    await chrome.windows.update(tab.windowId, { focused: true });
                    return;
                } catch (error) {
                    // Tab doesn't exist anymore, clear the reference
                    await this.clearDashboardTabId();
                }
            }

            // Create new dashboard tab
            const dashboardUrl = chrome.runtime.getURL('dashboard.html');
            const tab = await chrome.tabs.create({
                url: dashboardUrl,
                active: true
            });

            await this.setDashboardTabId(tab.id);
        } catch (error) {
            console.error('[Background] Error opening dashboard:', error);
        }
    }

    async handleMessage(message, sender, sendResponse) {
        try {
            switch (message.type) {
                // ADD THIS NEW CASE
                case 'PARSED_RESUME_PDF':
                    // Pass the 'sender' object along with the data
                    await this.addProfileToQueue(message.data, sender); // MODIFY THIS LINE
                    sendResponse({ success: true, received: true });
                    break;

                case 'PDF_DATA':
                    await this.handlePdfDownload(message.data);
                    sendResponse({ success: true, received: true });
                    break;

                case 'DOWNLOAD_HTML_RESUME':
                    await this.handleHtmlDownload(message.data);
                    sendResponse({ success: true, received: true });
                    break;

                case 'ANALYZE_SELECTED_PROFILES':
                    // Support both old format (urls array) and new format (profiles array with userId)
                    const profiles = message.data.profiles || message.data.urls.map(url => ({ url, userId: null }));
                    console.log('[Background] Starting bulk analysis for', profiles.length, 'profiles');
                    this.scrapingTabId = sender.tab.id; // Store the search page tab ID for progress updates
                    this.scrapingWindowId = sender.tab.windowId; // Store the window ID to keep tabs in same window
                    console.log('[Background] Bulk analysis will use window ID:', this.scrapingWindowId);
                    this.startUrlQueue(profiles); // Start the new sequential processing loop
                    sendResponse({ success: true });
                    break;

                case 'GENERATE_ROLE_CRITERIA':
                    console.log('[Background] Generating role criteria from instructions');
                    try {
                        const criteria = await this.generateRoleCriteria(message.data.instructions);
                        sendResponse({ success: true, criteria: criteria });
                    } catch (error) {
                        console.error('[Background] Error generating role criteria:', error);
                        sendResponse({ success: false, error: error.message });
                    }
                    break;

                case 'RETRY_FAILED_ITEM':
                    // Retry functionality moved to backend - use backend API to retry failed analyses
                    console.log('[Background] RETRY_FAILED_ITEM: Retry functionality now handled by backend');
                    sendResponse({ success: false, error: 'Retry functionality moved to backend API' });
                    break;

                case 'CLEAR_ALL_DATA':
                    console.log('[Background] Received request to clear all data.');
                    // IndexedDB tables removed - using backend APIs for all storage
                    console.log('[Background] No local database tables to clear (using backend APIs).');
                    sendResponse({ success: true });
                    break;

                case 'GET_ROLES_FOR_OVERLAY':
                    try {
                        const roles = await apiService.getRoles();
                        console.log('[Background] Fetched', roles.length, 'roles for overlay');
                        sendResponse({ success: true, roles: roles });
                    } catch (error) {
                        console.error('[Background] Error fetching roles for overlay:', error);
                        sendResponse({ success: false, error: error.message });
                    }
                    break;

                case 'GET_ANALYSIS_DETAILS':
                    try {
                        // Fetch analysis details from backend API (Phase 5: using new endpoint)
                        const analysisData = await apiService.getAnalysisDetails(message.data.analysisId);
                        if (analysisData) {
                            sendResponse({ success: true, analysisData: analysisData });
                        } else {
                            sendResponse({ success: false, error: 'Analysis data not found' });
                        }
                    } catch (error) {
                        console.error('[Background] Error fetching analysis details:', error);
                        sendResponse({ success: false, error: error.message });
                    }
                    break;

                case 'PURGE_ITEM_DATA':
                    try {
                        await this.handlePurgeItemData(message.data.itemId);
                        sendResponse({ success: true });
                    } catch (error) {
                        console.error('[Background] Error purging item data:', error);
                        sendResponse({ success: false, error: error.message });
                    }
                    break;

                case 'PURGE_COMPLETED_RESULTS':
                    try {
                        const { analysisIds } = message.data;
                        console.log(`[Background] Purge requested for ${analysisIds.length} completed results`);
                        console.log(`[Background] Note: All data is now managed by backend. No local purging needed.`);

                        // In the future, this could call a backend API endpoint to bulk delete analyses
                        // For now, it's a no-op since the backend manages all data lifecycle

                        console.log(`[Background] Purge operation completed (no-op)`);
                        sendResponse({ success: true });
                    } catch (error) {
                        console.error('[Background] Error in purge operation:', error);
                        sendResponse({ success: false, error: error.message });
                    }
                    break;

                // Candidate rejection management
                case 'REJECT_PROFILE':
                    try {
                        const { roleId, userId, userName, profileUrl } = message.data;
                        console.log(`[Background] Rejecting profile for userId: ${userId}, roleId: ${roleId}`);

                        if (!userId || userId.startsWith('temp_')) {
                            throw new Error('Cannot reject profile with a temporary or missing userId.');
                        }

                        // Call backend API to manage rejection
                        await apiService.manageCandidateRejection({
                            naukri_user_id: userId,
                            role_id: roleId,
                            rejection_status: true,
                            candidate_name: userName,
                            profile_url: profileUrl
                        });

                        console.log(`[Background] Successfully rejected profile ${userId} for role ${roleId} via backend`);

                        // Broadcast the rejection to all open Naukri search tabs
                        this.broadcastToNaukriTabs({
                            type: 'CANDIDATE_STATUS_UPDATED',
                            data: {
                                userId: userId,
                                roleId: roleId,
                                isRejected: true
                            }
                        });

                        sendResponse({ success: true });

                    } catch (error) {
                        console.error('[Background] Error rejecting profile:', error);
                        sendResponse({ success: false, error: error.message });
                    }
                    break;

                case 'CANDIDATE_BULK_STATUS':
                    try {
                        const { userIds, roleId } = message.data;
                        console.log(`[Background] Checking bulk status for ${userIds.length} candidates and role ${roleId}`);

                        // Call backend API for bulk status check
                        const statusResponse = await apiService.checkCandidateStatus(userIds, roleId);
                        console.log(`[Background] Received bulk status for ${statusResponse.length} candidates`);

                        sendResponse({ success: true, statuses: statusResponse });
                    } catch (error) {
                        console.error('[Background] Error checking bulk candidate status:', error);
                        sendResponse({ success: false, error: error.message });
                    }
                    break;

                case 'RESTORE_REJECTION':
                    try {
                        const { userId, roleId } = message.data;
                        console.log(`[Background] Restoring candidate ${userId} for role ${roleId}`);

                        if (!userId || !roleId) {
                            throw new Error('userId and roleId are required');
                        }

                        // Call backend API to restore (set rejection_status to false)
                        await apiService.manageCandidateRejection({
                            naukri_user_id: userId,
                            role_id: roleId,
                            rejection_status: false
                        });

                        console.log(`[Background] Successfully restored candidate ${userId} for role ${roleId} via backend`);

                        // Broadcast the restoration to all open Naukri search tabs
                        this.broadcastToNaukriTabs({
                            type: 'CANDIDATE_STATUS_UPDATED',
                            data: {
                                userId: userId,
                                roleId: roleId,
                                isRejected: false
                            }
                        });

                        sendResponse({ success: true });
                    } catch (error) {
                        console.error('[Background] Error restoring rejection:', error);
                        sendResponse({ success: false, error: error.message });
                    }
                    break;

                case 'OPEN_DASHBOARD':
                    console.log('[Background] Opening dashboard from overlay request');
                    this.openOrFocusDashboard();
                    sendResponse({ success: true });
                    break;

                case 'ROLE_SELECTION_CHANGED':
                    try {
                        // Role selection changes are now handled by dashboard.js and synced via chrome.storage
                        console.log('[Background] Role selection changed, syncing across tabs');
                        sendResponse({ success: true });
                    } catch (error) {
                        console.error('[Background] Error handling role selection change:', error);
                        sendResponse({ success: false, error: error.message });
                    }
                    break;

                // LinkedIn scraping handlers
                case 'START_LINKEDIN_SCRAPING':
                    try {
                        const { roleId, roleName } = message.data;
                        console.log(`[Background] Starting LinkedIn scraping for role ${roleId}: ${roleName}`);
                        await this.handleStartLinkedInScraping(roleId, roleName, sender);
                        sendResponse({ success: true });
                    } catch (error) {
                        console.error('[Background] Error starting LinkedIn scraping:', error);
                        sendResponse({ success: false, error: error.message });
                    }
                    break;

                case 'LINKEDIN_PROFILE_SCRAPED':
                    try {
                        await this.handleLinkedInProfileScraped(message.data);
                        sendResponse({ success: true });
                    } catch (error) {
                        console.error('[Background] Error handling LinkedIn profile:', error);
                        sendResponse({ success: false, error: error.message });
                    }
                    break;

                case 'LINKEDIN_SCRAPING_PROGRESS':
                    try {
                        await this.broadcastToDashboard({
                            type: 'LINKEDIN_SCRAPING_PROGRESS',
                            status: message.status,
                            data: message.data
                        });
                        sendResponse({ success: true });
                    } catch (error) {
                        sendResponse({ success: false, error: error.message });
                    }
                    break;

                case 'GET_ROLES_FOR_OVERLAY':
                    try {
                        const roles = await apiService.getRoles();
                        sendResponse({ success: true, roles: roles });
                    } catch (error) {
                        console.error('[Background] Error fetching roles for overlay:', error);
                        sendResponse({ success: false, error: error.message, roles: [] });
                    }
                    break;

                case 'LINKEDIN_DOWNLOAD_RESUME':
                    // Handle resume download from LinkedIn's new UI (modal-based flow)
                    // We set up monitoring, return ready status, then content script clicks Download
                    try {
                        this.linkedInPdfTabCapture = {
                            active: true,
                            startTime: Date.now(),
                            capturedTabId: null,
                            capturedUrl: null,
                            pendingTabId: null
                        };
                        sendResponse({ success: true, ready: true });
                    } catch (error) {
                        console.error('[Background] Error setting up PDF monitoring:', error);
                        sendResponse({ success: false, error: error.message });
                    }
                    break;

                case 'LINKEDIN_CAPTURE_PDF_TAB':
                    // Called after content script clicks Download button
                    try {
                        const result = await this.handleLinkedInPdfTabCapture(sender.tab.id);
                        sendResponse(result);
                    } catch (error) {
                        console.error('[Background] Error capturing PDF tab:', error);
                        sendResponse({ success: false, error: error.message });
                    }
                    break;

                default:
                    console.log('[Background] Unknown message type:', message.type);
                    sendResponse({ success: false, error: 'Unknown message type' });
            }
        } catch (error) {
            console.error('[Background] Error handling message:', error);
            sendResponse({ success: false, error: error.message });
        }
    }

    // Cross-tab broadcasting helper for Phase 4
    async broadcastToNaukriTabs(message) {
        try {
            const tabs = await chrome.tabs.query({ url: "*://resdex.naukri.com/v3/search*" });
            console.log(`[Background] Broadcasting to ${tabs.length} Naukri search tabs:`, message.type);

            for (const tab of tabs) {
                try {
                    await chrome.tabs.sendMessage(tab.id, message);
                } catch (error) {
                    console.warn(`[Background] Could not send message to tab ${tab.id}. It might be closed or reloading.`);
                }
            }
        } catch (error) {
            console.error('[Background] Error broadcasting message to tabs:', error);
        }
    }

    // Broadcast message to dashboard if it's open
    async broadcastToDashboard(message) {
        try {
            const dashboardTabId = await this.getDashboardTabId();
            if (dashboardTabId) {
                try {
                    await chrome.tabs.sendMessage(dashboardTabId, message);
                } catch (error) {
                    // Dashboard might be closed or reloading - clear invalid tab ID
                    await this.clearDashboardTabId();
                }
            }
        } catch (error) {
            console.error('[Background] Error broadcasting message to dashboard:', error);
        }
    }


    async handlePdfDownload(pdfData) {
        console.log('[Background] Processing PDF download:', pdfData.filename);

        // Download the PDF file (keeping original POC functionality)
        const filename = pdfData.filename || 'resume.pdf';
        const base64String = pdfData.base64String;
        const dataUrl = 'data:application/pdf;base64,' + base64String;

        try {
            await chrome.downloads.download({
                url: dataUrl,
                filename: filename,
                saveAs: false
            });
            console.log('[Background] PDF download started');
        } catch (error) {
            console.error('[Background] PDF download failed:', error);
        }

        // This function saves a copy of a resume downloaded by the user from Naukri,
        // acting as a ground-truth backup. It does not queue the PDF for analysis.
    }

    /**
     * Handle purging item data (legacy handler)
     * Note: All data is now managed by the backend. This handler is kept for compatibility.
     * @param {string} itemId - The ID of the item to purge
     */
    async handlePurgeItemData(itemId) {
        try {
            console.log(`[Background] Purge requested for item ID: ${itemId}`);
            console.log(`[Background] Note: All data is now managed by backend. No local purging needed.`);

            // In the future, this could call a backend API endpoint to delete the analysis
            // For now, it's a no-op since the backend manages all data lifecycle

            console.log(`[Background] Purge operation completed (no-op)`);
        } catch (error) {
            console.error(`[Background] Error in purge operation for item ${itemId}:`, error);
            throw error;
        }
    }

    async handleHtmlDownload(htmlData) {
        console.log('[Background] Processing HTML resume download:', htmlData.candidateName);

        try {
            // Get download settings from storage
            const result = await chrome.storage.local.get(['analysisSettings']);
            const settings = result.analysisSettings || {};
            const folderName = settings.resumeDownloadFolder || 'Naukri_Resumes';

            // Use session timestamp and role if available (bulk analysis), otherwise create new ones (manual analysis)
            let timestamp, roleName;

            if (this.currentSessionTimestamp && this.currentSessionRole) {
                // Bulk analysis - use session data
                timestamp = this.currentSessionTimestamp;
                roleName = this.currentSessionRole;
                console.log('[Background] Using session data for bulk analysis - Role:', roleName, 'Timestamp:', timestamp);
            } else {
                // Manual analysis - create new timestamp and get current role
                timestamp = this.generateHumanReadableTimestamp();
                roleName = await this.getCurrentRoleName();
                console.log('[Background] Creating new session data for manual analysis - Role:', roleName, 'Timestamp:', timestamp);
            }

            const sanitizedRole = roleName.replace(/[^a-zA-Z0-9]/g, "_").replace(/_+/g, "_");
            const sanitizedCandidate = htmlData.candidateName.replace(/[^a-zA-Z0-9]/g, "_").replace(/_+/g, "_");

            const filename = `${folderName}/${sanitizedRole}_${timestamp}/${sanitizedCandidate}.html`;

            console.log('[Background] HTML download filename:', filename);

            // Encode HTML to base64
            const base64Content = btoa(unescape(encodeURIComponent(htmlData.htmlContent)));
            const dataUrl = `data:text/html;base64,${base64Content}`;

            // Download the HTML file
            const downloadId = await chrome.downloads.download({
                url: dataUrl,
                filename: filename,
                saveAs: false
            });

            console.log('[Background] HTML download started with ID:', downloadId);

            // Store the local path for later association with analysis result
            // We'll wait for the download to complete and then get the actual file path
            this.storeDownloadPathForCandidate(downloadId, htmlData.candidateName, filename);

        } catch (error) {
            console.error('[Background] HTML download failed:', error);
        }
    }

    /**
     * Store download path for later association with analysis result
     */
    async storeDownloadPathForCandidate(downloadId, candidateName, filename) {
        try {
            console.log(`[Background] Storing download path for ${candidateName}, downloadId: ${downloadId}`);

            // Poll for download completion (Chrome downloads API doesn't have a reliable completion callback)
            let attempts = 0;
            const maxAttempts = 10;
            const pollInterval = 1000; // 1 second

            const checkDownload = async () => {
                attempts++;
                try {
                    const downloads = await chrome.downloads.search({ id: downloadId });
                    if (downloads.length > 0) {
                        const download = downloads[0];
                        console.log(`[Background] Download status for ${candidateName}:`, download.state);

                        if (download.state === 'complete' && download.filename) {
                            console.log(`[Background] Download completed for ${candidateName}: ${download.filename}`);
                            // Store the mapping for later use when analysis result is created
                            await this.updateAnalysisResultWithDownloadPath(candidateName, download.filename);
                            return;
                        } else if (download.state === 'interrupted') {
                            console.error(`[Background] Download interrupted for ${candidateName}`);
                            return;
                        }
                    }

                    // Continue polling if not complete and within retry limit
                    if (attempts < maxAttempts) {
                        setTimeout(checkDownload, pollInterval);
                    } else {
                        console.warn(`[Background] Download polling timeout for ${candidateName} after ${attempts} attempts`);
                    }
                } catch (error) {
                    console.error(`[Background] Error checking download status for ${candidateName}:`, error);
                }
            };

            // Start polling
            setTimeout(checkDownload, pollInterval);

        } catch (error) {
            console.error('[Background] Error setting up download tracking:', error);
        }
    }

    /**
     * Update analysis result with download path once download completes
     */
    async updateAnalysisResultWithDownloadPath(candidateName, downloadPath) {
        try {
            console.log(`[Background] Storing download path for ${candidateName}: ${downloadPath}`);

            // Always store in pendingDownloadPaths - this avoids race condition
            // The path will be merged when the analysis completes
            await this.storePendingDownloadPath(candidateName, downloadPath);

            // Notify dashboard to refresh if it's open
            const dashboardTabId = await this.getDashboardTabId();
            if (dashboardTabId) {
                try {
                    await chrome.tabs.sendMessage(dashboardTabId, {
                        type: 'RESUME_DOWNLOAD_COMPLETE',
                        data: {
                            candidateName: candidateName,
                            localResumePath: downloadPath
                        }
                    });
                    console.log('[Background] Notified dashboard of resume download completion');
                } catch (error) {
                    console.warn('[Background] Could not notify dashboard of download completion:', error);
                }
            }
        } catch (error) {
            console.error('[Background] Error storing download path:', error);
        }
    }

    /**
     * Store download path temporarily for analysis results that haven't been created yet
     */
    async storePendingDownloadPath(candidateName, downloadPath) {
        try {
            const result = await chrome.storage.local.get('pendingDownloadPaths');
            const pendingPaths = result.pendingDownloadPaths || {};

            pendingPaths[candidateName] = downloadPath;

            await chrome.storage.local.set({ pendingDownloadPaths: pendingPaths });
            console.log(`[Background] Stored pending download path for ${candidateName}`);
        } catch (error) {
            console.error('[Background] Error storing pending download path:', error);
        }
    }

    /**
     * Check for and add pending download path to analysis result
     */
    async checkAndAddPendingDownloadPath(resultData) {
        try {
            const result = await chrome.storage.local.get('pendingDownloadPaths');
            const pendingPaths = result.pendingDownloadPaths || {};

            const candidateName = resultData.candidateName;
            if (pendingPaths[candidateName]) {
                resultData.localResumePath = pendingPaths[candidateName];
                console.log(`[Background] Added pending download path to analysis result for ${candidateName}: ${resultData.localResumePath}`);

                // Remove from pending paths
                delete pendingPaths[candidateName];
                await chrome.storage.local.set({ pendingDownloadPaths: pendingPaths });
                console.log(`[Background] Removed ${candidateName} from pending download paths`);
            }
        } catch (error) {
            console.error('[Background] Error checking pending download paths:', error);
        }
    }


    /**
     * Generate role criteria by deconstructing analysis instructions using AI
     * @param {string} instructions - The analysis instructions to deconstruct
     * @returns {Promise<Object>} - Object with mustHaves, goodToHaves, and disqualifiers arrays
     */
    async generateRoleCriteria(instructions) {
        console.log('[Background] Starting role criteria generation via backend API');

        // Validate input
        if (!instructions || instructions.trim().length < 10) {
            throw new Error('Instructions must be at least 10 characters long');
        }

        try {
            // Call backend API to generate requirements
            // Use placeholder role name since it's required by backend
            const response = await apiService.generateRequirements('New Role', instructions);

            console.log('[Background] Backend API response received');

            // Backend returns {must_haves, good_to_haves, disqualifiers}
            // Convert to camelCase for frontend consistency
            const criteria = {
                mustHaves: response.must_haves || [],
                goodToHaves: response.good_to_haves || [],
                disqualifiers: response.disqualifiers || []
            };

            // Validate that we got some meaningful criteria
            const totalCriteria = criteria.mustHaves.length + criteria.goodToHaves.length + criteria.disqualifiers.length;
            if (totalCriteria === 0) {
                throw new Error('Could not extract any criteria from your instructions. Please provide more specific requirements and try again.');
            }

            console.log('[Background] Role criteria generated successfully:', {
                mustHaves: criteria.mustHaves.length,
                goodToHaves: criteria.goodToHaves.length,
                disqualifiers: criteria.disqualifiers.length,
                totalCriteria: totalCriteria
            });

            return criteria;

        } catch (error) {
            console.error('[Background] Error in generateRoleCriteria:', error);

            // Enhanced error messages
            if (error.status === 401 || error.status === 403) {
                throw new Error('Authentication failed. Please check your API key in Settings.');
            } else if (error.status === 429) {
                throw new Error('Rate limit exceeded. Please wait a moment and try again.');
            } else if (error.message && error.message.includes('API key not configured')) {
                throw new Error('API key not configured. Please set up your API key in Settings.');
            } else if (!navigator.onLine) {
                throw new Error('No internet connection. Please check your connection and try again.');
            } else {
                // Re-throw the original error if it's already user-friendly
                throw error.userMessage || error.message || new Error('Failed to generate role criteria. Please try again.');
            }
        }
    }


    extractCandidateNameFromFilename(filename) {
        // Extract candidate name from filename like "Naukri_CV_John_Doe.txt"
        if (filename.startsWith('Naukri_CV_')) {
            const namePart = filename.replace('Naukri_CV_', '').replace('.txt', '');
            return namePart.replace(/_/g, ' ');
        }
        return filename.replace(/\.[^/.]+$/, ""); // Remove extension
    }

    /**
     * Extract candidate name from Naukri profile URL for progress feedback
     */
    extractCandidateNameFromUrl(url) {
        try {
            const urlObj = new URL(url);
            const candidateParam = urlObj.searchParams.get('candidate');
            if (candidateParam) {
                // Decode and clean up the candidate name
                return decodeURIComponent(candidateParam).replace(/[_-]/g, ' ');
            }

            // Fallback: try to extract from pathname
            const pathParts = urlObj.pathname.split('/');
            const candidatePart = pathParts.find(part => part.includes('-'));
            if (candidatePart) {
                return candidatePart.replace(/[-_]/g, ' ').replace(/\d+/g, '').trim();
            }
        } catch (error) {
            console.warn('[Background] Could not extract candidate name from URL:', error.message);
        }
        return null;
    }

    /**
     * Extract Naukri user ID from profile URL for duplicate checking
     * @param {string} url - Naukri profile URL
     * @returns {string|null} - Extracted user ID or null if not found
     */
    extractUserIdFromUrl(url) {
        try {
            const urlObj = new URL(url);

            // Method 1: Check for 'id' query parameter (common in Naukri URLs)
            const idParam = urlObj.searchParams.get('id');
            if (idParam) {
                return idParam;
            }

            // Method 2: Extract from pathname (e.g., /v3/profile/USER_ID or /v3/search/profile/USER_ID)
            const pathParts = urlObj.pathname.split('/').filter(part => part.length > 0);

            // Look for numeric ID after 'profile' segment
            const profileIndex = pathParts.indexOf('profile');
            if (profileIndex !== -1 && profileIndex < pathParts.length - 1) {
                const potentialId = pathParts[profileIndex + 1];
                // Validate that it looks like a user ID (alphanumeric)
                if (/^[a-zA-Z0-9]+$/.test(potentialId)) {
                    return potentialId;
                }
            }

            // Method 3: Check for other common parameter names
            const userId = urlObj.searchParams.get('userId') || urlObj.searchParams.get('user_id');
            if (userId) {
                return userId;
            }

            console.warn('[Background] Could not extract user ID from URL:', url);
            return null;
        } catch (error) {
            console.error('[Background] Error extracting user ID from URL:', error.message);
            return null;
        }
    }

    /**
     * Categorize error types for better user feedback
     */
    categorizeError(errorMessage, url) {
        if (errorMessage.includes('timed out')) {
            return {
                category: 'TIMEOUT',
                message: 'Profile took too long to load (60s timeout)',
                suggestion: 'Try again later or check if the profile is accessible'
            };
        } else if (errorMessage.includes('Tab was closed')) {
            return {
                category: 'TAB_CLOSED',
                message: 'Browser tab was closed during processing',
                suggestion: 'This usually happens due to browser restrictions'
            };
        } else if (errorMessage.includes('CV tab not found')) {
            return {
                category: 'NO_CV',
                message: 'CV tab not found and basic info could not be scraped',
                suggestion: 'Profile may not have an attached CV or has restricted access'
            };
        } else if (errorMessage.includes('Failed to open tab')) {
            return {
                category: 'TAB_ERROR',
                message: 'Could not open profile page',
                suggestion: 'Browser may be blocking pop-ups or have too many tabs open'
            };
        } else {
            return {
                category: 'UNKNOWN',
                message: errorMessage,
                suggestion: 'Try again or check if the profile URL is valid'
            };
        }
    }


    /**
     * Sequential profile processing for bulk analysis
     * Processes profiles one by one with progress updates
     * @param {Array<{url: string, userId: string|null}>} profiles - Array of profile objects with URL and userId
     */
    async startUrlQueue(profiles) {
        console.log(`[Background] Starting sequential processing of ${profiles.length} profiles`);

        // Initialize session timestamp and role for this bulk analysis session
        this.currentSessionTimestamp = this.generateHumanReadableTimestamp();
        this.currentSessionRole = await this.getCurrentRoleName();
        console.log(`[Background] Session initialized - Role: ${this.currentSessionRole}, Timestamp: ${this.currentSessionTimestamp}`);

        // Batch submission configuration
        const BATCH_SIZE = 5;
        this.analysisBatch = []; // Reset batch at start of bulk analysis

        // Get selected role ID once at the start for batch submissions
        const storage = await chrome.storage.local.get('selectedRoleId');
        if (!storage.selectedRoleId) {
            console.error('[Background] No role selected. Cannot proceed with bulk analysis.');
            return;
        }
        this.currentRoleId = parseInt(storage.selectedRoleId);
        console.log(`[Background] Using role ID: ${this.currentRoleId} for batch submissions`);

        // DUPLICATE PREVENTION: Pre-check for already-analyzed candidates before scraping
        let filteredProfiles = profiles;
        let skippedDuplicates = 0;

        try {
            console.log('[Background] Pre-checking for duplicate analyses...');

            // Extract user IDs from profiles (now provided directly from DOM attributes)
            const userIdsToCheck = [];
            const profilesByUserId = new Map();

            for (const profile of profiles) {
                if (profile.userId && !profile.userId.startsWith('temp_')) {
                    userIdsToCheck.push(profile.userId);
                    profilesByUserId.set(profile.userId, profile);
                } else {
                    console.warn('[Background] Profile missing valid user ID, will process anyway:', profile.url);
                }
            }

            console.log(`[Background] Found ${userIdsToCheck.length} valid user IDs from ${profiles.length} profiles`);

            // Call API to check which candidates are already analyzed (including pending)
            if (userIdsToCheck.length > 0) {
                const duplicateCheckResponse = await apiService.checkCandidatesAnalyzed(
                    this.currentRoleId,
                    userIdsToCheck,
                    true  // include_pending = true
                );

                if (duplicateCheckResponse && Array.isArray(duplicateCheckResponse.already_analyzed)) {
                    const alreadyAnalyzedSet = new Set(duplicateCheckResponse.already_analyzed);
                    skippedDuplicates = alreadyAnalyzedSet.size;

                    console.log(`[Background] Found ${skippedDuplicates} already-analyzed candidates (including pending)`);

                    // Filter profiles to only include not_analyzed candidates
                    filteredProfiles = profiles.filter(profile => {
                        // Keep profile if we don't have a valid user ID (process anyway) or if not already analyzed
                        return !profile.userId || profile.userId.startsWith('temp_') || !alreadyAnalyzedSet.has(profile.userId);
                    });

                    console.log(`[Background] Filtered profiles: ${filteredProfiles.length} to process, ${skippedDuplicates} duplicates skipped`);

                    // Log summary of skipped candidates for debugging
                    if (skippedDuplicates > 0) {
                        const skippedUserIds = Array.from(alreadyAnalyzedSet).slice(0, 10).join(', ');
                        console.log(`[Background] Skipping already-analyzed candidates: ${skippedUserIds}${alreadyAnalyzedSet.size > 10 ? '...' : ''}`);
                    }
                }
            }
        } catch (error) {
            console.error('[Background] Error during duplicate pre-check:', error);
            console.log('[Background] Continuing with all profiles despite pre-check failure');
            // On error, continue with original profiles to avoid blocking the entire operation
            filteredProfiles = profiles;
            skippedDuplicates = 0;
        }

        // Update progress counters
        let successful = 0;
        let failed = 0;

        try {
            for (let i = 0; i < filteredProfiles.length; i++) {
                // Check if user closed the search page tab
                if (!this.scrapingTabId) {
                    console.log('[Background] Search page tab closed, stopping bulk analysis');
                    break;
                }

                const profile = filteredProfiles[i];
                const url = profile.url;
                const currentIndex = i + 1;

                // Extract candidate name from URL for better progress feedback
                const candidateName = this.extractCandidateNameFromUrl(url);

                console.log(`[Background] Processing profile ${currentIndex}/${filteredProfiles.length}: ${candidateName || 'Unknown'} (userId: ${profile.userId || 'N/A'}) - ${url}`);

                // Send progress update with candidate name to search page
                await this.sendProgressUpdate(currentIndex, filteredProfiles.length, candidateName);

                try {
                    // Process this URL with timeout
                    const profileData = await this.processSingleUrl(url);
                    successful++;
                    const finalName = profileData?.candidateName || candidateName || 'Unknown';
                    console.log(`[Background] Successfully processed: ${finalName}`);
                } catch (error) {
                    failed++;
                    const errorDetails = this.categorizeError(error.message, url);
                    console.error(`[Background] Failed to process ${candidateName || 'profile'}:`, errorDetails.message);
                    console.log(`[Background] Scraping failed for this profile, but batch remains intact. Current batch size: ${this.analysisBatch.length}`);

                    // Note: Scraping failures are logged but not persisted to storage
                    // Backend handles tracking of analysis failures via API
                    // Failed scrapes do NOT affect the batch - only successfully scraped profiles are added
                }

                // Rate limiting: wait 2 seconds between profiles to avoid detection
                if (currentIndex < filteredProfiles.length) {
                    await new Promise(resolve => setTimeout(resolve, 2000));
                }
            }
        } finally {
            // ALWAYS submit any remaining profiles in the batch, even if there was an error
            // This ensures we don't lose successfully scraped profiles if the loop is interrupted
            if (this.analysisBatch.length > 0) {
                console.log(`[Background] Submitting final batch of ${this.analysisBatch.length} profiles`);
                try {
                    await this.submitAnalysisBatch(this.analysisBatch);
                } catch (batchError) {
                    console.error(`[Background] Failed to submit final batch:`, batchError);
                }
            }

            // Reset batch after completion
            this.analysisBatch = [];
            this.currentRoleId = null;

            console.log(`[Background] Bulk analysis complete: ${successful} successful, ${failed} failed, ${skippedDuplicates} duplicates skipped out of ${profiles.length} total`);

            // Send completion message to search page (includes duplicate skip count)
            await this.sendCompletionMessage({
                successful,
                failed,
                skipped: skippedDuplicates,
                total: profiles.length
            });

            // Clear session data
            this.currentSessionTimestamp = null;
            this.currentSessionRole = null;
            console.log('[Background] Session data cleared after bulk analysis completion');
        }
    }

    /**
     * Process a single URL by opening it in a tab and waiting for scraping to complete
     */
    async processSingleUrl(url) {
        return new Promise((resolve, reject) => {
            // Create timeout promise (60 seconds as decided)
            const timeoutMs = 60000;
            const timeoutId = setTimeout(() => {
                reject(new Error('Profile scraping timed out after 60 seconds'));
            }, timeoutMs);

            // Add auto_analyze parameter to URL
            const separator = url.includes('?') ? '&' : '?';
            const autoAnalyzeUrl = `${url}${separator}auto_analyze=true`;

            console.log(`[Background] Opening profile tab with auto-analysis: ${autoAnalyzeUrl}`);

            // Open the profile in a new ACTIVE tab to ensure content loads
            // Use the same window as the search page to avoid disrupting other windows
            const createOptions = {
                url: autoAnalyzeUrl,
                active: true // Changed from false to true to prevent lazy loading issues
            };

            // Add window ID if we have it (keeps tabs in the same window as search page)
            if (this.scrapingWindowId) {
                createOptions.windowId = this.scrapingWindowId;
                console.log(`[Background] Creating tab in window ${this.scrapingWindowId} to keep bulk analysis contained`);
            }

            chrome.tabs.create(createOptions, (tab) => {
                if (chrome.runtime.lastError) {
                    clearTimeout(timeoutId);
                    reject(new Error(`Failed to open tab: ${chrome.runtime.lastError.message}`));
                    return;
                }

                console.log(`[Background] Opened tab ${tab.id} for profile scraping`);

                // Store the promise resolvers for this tab
                this.activeScrapingPromises.set(tab.id, {
                    resolve: (data) => {
                        clearTimeout(timeoutId);
                        this.activeScrapingPromises.delete(tab.id);
                        // Close the tab
                        chrome.tabs.remove(tab.id, () => {
                            if (chrome.runtime.lastError) {
                                console.warn(`[Background] Error closing tab ${tab.id}:`, chrome.runtime.lastError.message);
                            }
                        });
                        resolve(data);
                    },
                    reject: (error) => {
                        clearTimeout(timeoutId);
                        this.activeScrapingPromises.delete(tab.id);
                        // Close the tab
                        chrome.tabs.remove(tab.id, () => {
                            if (chrome.runtime.lastError) {
                                console.warn(`[Background] Error closing tab ${tab.id}:`, chrome.runtime.lastError.message);
                            }
                        });
                        reject(error);
                    }
                });
            });
        });
    }

    /**
     * Send progress update to search page
     */
    async sendProgressUpdate(current, total, candidateName) {
        if (!this.scrapingTabId) {
            return; // Search page tab was closed
        }

        try {
            await chrome.tabs.sendMessage(this.scrapingTabId, {
                type: 'SCRAPING_PROGRESS_UPDATE',
                data: { current, total, candidateName }
            });
        } catch (error) {
            console.warn('[Background] Could not send progress update to search page:', error.message);
            this.scrapingTabId = null; // Tab is likely closed or navigated away
        }
    }

    /**
     * Send completion message to search page
     */
    async sendCompletionMessage(completionData) {
        if (!this.scrapingTabId) {
            return; // Search page tab was closed
        }

        try {
            await chrome.tabs.sendMessage(this.scrapingTabId, {
                type: 'SCRAPING_COMPLETE',
                data: completionData
            });
        } catch (error) {
            console.warn('[Background] Could not send completion message to search page:', error.message);
        } finally {
            this.scrapingTabId = null; // Clear the reference
            this.scrapingWindowId = null; // Clear window reference
            // Ensure session data is cleared (backup cleanup)
            this.currentSessionTimestamp = null;
            this.currentSessionRole = null;
        }
    }

    /**
     * Get the current role name for folder structure
     */
    async getCurrentRoleName() {
        try {
            const result = await chrome.storage.local.get(['roles', 'selectedRoleId']);
            const roles = result.roles || [];
            const selectedRoleId = result.selectedRoleId;

            if (selectedRoleId === 'custom') {
                return 'Custom_Analysis';
            }

            const selectedRole = roles.find(role => role.id === selectedRoleId);
            if (selectedRole) {
                return selectedRole.name;
            }

            // Fallback
            return 'Unknown_Role';
        } catch (error) {
            console.error('[Background] Error getting current role name:', error);
            return 'Unknown_Role';
        }
    }

    /**
     * Generate a human-readable timestamp for folder naming
     * Format: YYYY-MM-DD_HH-MM-SS (e.g., 2024-03-15_14-30-25)
     */
    generateHumanReadableTimestamp() {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        const hours = String(now.getHours()).padStart(2, '0');
        const minutes = String(now.getMinutes()).padStart(2, '0');
        const seconds = String(now.getSeconds()).padStart(2, '0');

        return `${year}-${month}-${day}_${hours}-${minutes}-${seconds}`;
    }

    /**
     * Map recommendation from JSON response to legacy verdict format for backward compatibility
     */
    mapRecommendationToVerdict(recommendation) {
        if (!recommendation) return 'UNKNOWN';

        const rec = recommendation.toLowerCase();
        if (rec.includes('strongly recommend') || rec === 'recommend') {
            return 'PASS';
        } else if (rec.includes('not a fit') || rec.includes('disqualified')) {
            return 'FAIL';
        } else if (rec.includes('proceed with caution')) {
            return 'PASS'; // Treat cautious recommendations as pass but with concerns
        } else {
            return 'UNKNOWN';
        }
    }

    /**
     * Calculate overall score from Must-Haves criteria with proper validation
     * @param {Array} mustHaves - Array of must-have criteria with scores
     * @returns {string} - Calculated average score rounded to 1 decimal place, or 'N/A' if invalid
     */
    calculateOverallScore(mustHaves) {
        // Input validation
        if (!Array.isArray(mustHaves)) {
            console.warn('[Background] calculateOverallScore: mustHaves is not an array:', typeof mustHaves);
            return 'N/A';
        }

        if (mustHaves.length === 0) {
            console.warn('[Background] calculateOverallScore: mustHaves array is empty');
            return 'N/A';
        }

        // Extract and validate scores
        const validScores = [];
        for (let i = 0; i < mustHaves.length; i++) {
            const item = mustHaves[i];

            if (!item || typeof item !== 'object') {
                console.warn(`[Background] calculateOverallScore: mustHaves[${i}] is not a valid object:`, item);
                continue;
            }

            // Convert score to number and validate
            const score = Number(item.score);

            if (isNaN(score)) {
                console.warn(`[Background] calculateOverallScore: mustHaves[${i}].score is not a valid number:`, item.score);
                continue;
            }

            if (score < 1 || score > 5) {
                console.warn(`[Background] calculateOverallScore: mustHaves[${i}].score is out of range (1-5):`, score);
                continue;
            }

            validScores.push(score);
        }

        // Check if we have any valid scores
        if (validScores.length === 0) {
            console.warn('[Background] calculateOverallScore: No valid scores found in mustHaves');
            return 'N/A';
        }

        // Calculate average with proper decimal precision
        const sum = validScores.reduce((total, score) => total + score, 0);
        const average = sum / validScores.length;

        // Round to 1 decimal place and convert to string
        const roundedScore = Math.round(average * 10) / 10;

        console.log(`[Background] calculateOverallScore: Calculated ${roundedScore} from ${validScores.length} valid scores:`, validScores);

        return roundedScore.toString();
    }



    /**
     * Submit profile to backend for analysis
     * @param {Object} profileData - Profile data with PDF and fallback text
     * @param {Object} sender - Chrome tab sender information for bulk analysis
     */
    async addProfileToQueue(profileData, sender = null) {
        console.log(`[Background] Adding profile to batch for: ${profileData.candidateName}`);

        // Handle bulk analysis promise resolution (this part remains the same)
        const tabId = sender?.tab?.id;
        if (tabId && this.activeScrapingPromises.has(tabId)) {
            const promise = this.activeScrapingPromises.get(tabId);
            promise.resolve(profileData);
        }

        try {
            // Use the role ID stored in startUrlQueue (for bulk mode)
            // or fetch from storage (for single profile analysis)
            let roleId = this.currentRoleId;
            if (!roleId) {
                const storage = await chrome.storage.local.get('selectedRoleId');
                if (!storage.selectedRoleId) {
                    throw new Error('No role selected. Please select a role in the dashboard before analyzing.');
                }
                roleId = parseInt(storage.selectedRoleId);
            }

            // Build candidate object for batch submission
            const candidateData = {
                naukri_user_id: profileData.userId,
                candidate_name: profileData.candidateName,
                naukri_profile_url: profileData.profileUrl,
                role_id: roleId,
                pdf_base64: profileData.pdfBase64
            };

            // Add to batch array
            this.analysisBatch.push(candidateData);
            console.log(`[Background] Added to batch. Current batch size: ${this.analysisBatch.length}`);

            // Check if batch is full (batch size of 5)
            const BATCH_SIZE = 5;
            if (this.analysisBatch.length >= BATCH_SIZE) {
                console.log(`[Background] Batch full (${this.analysisBatch.length}), submitting to backend`);
                await this.submitAnalysisBatch(this.analysisBatch);
                // Reset batch after submission
                this.analysisBatch = [];
            }

        } catch (error) {
            console.error(`[Background] ✗ Failed to add profile to batch for ${profileData.candidateName}:`, error);
            // Don't add to batch if there's an error
        }
    }

    /**
     * Submit a batch of analyses to the backend
     * @param {Array} batchData - Array of candidate data objects
     */
    async submitAnalysisBatch(batchData) {
        if (!batchData || batchData.length === 0) {
            console.log('[Background] No profiles in batch to submit');
            return;
        }

        console.log(`[Background] Submitting batch of ${batchData.length} profiles to backend`);

        try {
            // Pass batchData directly - apiService.submitBulkAnalysis wraps it in { candidates: ... }
            const response = await apiService.submitBulkAnalysis(batchData);

            // Handle the new response structure with individual results
            // Response format: { submitted, failed, reason, queue_ids, results }
            // Count different status types for better reporting
            let alreadyAnalyzedCount = 0;

            if (response.submitted > 0) {
                console.log(`[Background] ✓ Batch submission: ${response.submitted} submitted, ${response.failed} failed`);
            }

            // Log reason if there were failures
            if (response.failed > 0 && response.reason) {
                console.log(`[Background] Failure reason: ${response.reason}`);
            }

            // Log individual results for debugging
            if (response.results && Array.isArray(response.results)) {
                response.results.forEach(result => {
                    if (result.status === 'submitted') {
                        console.log(`[Background]   ✓ ${result.candidate_name} (${result.naukri_user_id}) - Queue ID: ${result.queue_item_id}`);
                    } else if (result.status === 'already_analyzed') {
                        // Handle duplicate detection at submission time (fallback if pre-check missed it)
                        alreadyAnalyzedCount++;
                        console.log(`[Background]   ⊘ ${result.candidate_name} (${result.naukri_user_id}) - Already analyzed (duplicate skipped)`);
                    } else if (result.status === 'validation_failed') {
                        console.error(`[Background]   ✗ ${result.candidate_name} (${result.naukri_user_id}) - Validation failed: ${result.error}`);
                    }
                });
            }

            // Warn if there were partial failures or duplicates
            if (response.failed > 0) {
                console.warn(`[Background] ⚠ ${response.failed} candidate(s) failed validation in this batch`);
            }
            if (alreadyAnalyzedCount > 0) {
                console.log(`[Background] ℹ ${alreadyAnalyzedCount} candidate(s) were already analyzed (duplicates caught at submission)`);
            }

            // Inform the dashboard that new tasks are in progress
            this.broadcastToDashboard({
                type: 'BULK_TASKS_SUBMITTED',
                data: {
                    submitted: response.submitted,
                    failed: response.failed,
                    already_analyzed: alreadyAnalyzedCount,
                    total: batchData.length,
                    queue_ids: response.queue_ids || [],
                    results: response.results || []
                }
            });

        } catch (error) {
            console.error(`[Background] ✗ Failed to submit batch:`, error);
            // Log error but continue processing - don't stop the entire bulk analysis
            // Individual failures will be tracked by the backend
        }
    }


    /**
     * Handle LinkedIn scraping initialization
     * Injects linkedin_content.js into the active LinkedIn tab
     */
    async handleStartLinkedInScraping(roleId, roleName, sender) {
        try {
            // Get the active tab (should be LinkedIn)
            let tabId;
            if (sender && sender.tab && sender.tab.id) {
                tabId = sender.tab.id;
            } else {
                const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
                if (tabs.length === 0) {
                    throw new Error('No active tab found');
                }
                tabId = tabs[0].id;

                // Verify it's a LinkedIn tab
                if (!tabs[0].url.includes('linkedin.com')) {
                    throw new Error('Active tab is not a LinkedIn page');
                }
            }

            console.log(`[Background] Injecting LinkedIn scraper into tab ${tabId} for role ${roleId}`);

            // Store session data for this LinkedIn scraping session
            this.currentSessionTimestamp = this.generateHumanReadableTimestamp();
            this.currentSessionRole = roleName;
            console.log('[Background] LinkedIn session started - Role:', roleName, 'Timestamp:', this.currentSessionTimestamp);

            // Inject the LinkedIn content script
            await chrome.scripting.executeScript({
                target: { tabId: tabId },
                files: ['linkedin_content.js']
            });

            console.log('[Background] LinkedIn scraper script injected successfully');

            // Send initialization message to the injected script
            await chrome.tabs.sendMessage(tabId, {
                type: 'INIT_LINKEDIN_SCRAPING',
                roleId: roleId
            });

            console.log('[Background] LinkedIn scraper initialized with role ID:', roleId);

        } catch (error) {
            console.error('[Background] Error starting LinkedIn scraping:', error);
            throw error;
        }
    }

    /**
     * Handle scraped LinkedIn profile data
     * Submits profile to backend API for analysis
     */
    async handleLinkedInProfileScraped(profileData) {
        try {
            const { roleId, jobId, name, headline, location, profileUrl, resumeBase64 } = profileData;

            // Prepare data for backend API submission
            const submissionData = {
                role_id: roleId,
                candidate_name: name,
                profile_url: profileUrl,
                pdf_base64: resumeBase64,
                source_type: 'linkedin',
                linkedin_data: {
                    profile_url: profileUrl,
                    job_id: jobId || null,
                    headline: headline || '',
                    location: location || ''
                }
            };

            // Submit to backend API
            const response = await apiService.submitLinkedInProfile(submissionData);

            // Broadcast success to dashboard
            await this.broadcastToDashboard({
                type: 'LINKEDIN_PROFILE_SUBMITTED',
                data: {
                    name: name,
                    profileUrl: profileUrl,
                    queueItemId: response.queue_item_id
                }
            });

            return response;

        } catch (error) {
            console.error('[Background] Error submitting LinkedIn profile:', error);

            // Broadcast error to dashboard
            await this.broadcastToDashboard({
                type: 'LINKEDIN_PROFILE_ERROR',
                data: {
                    name: profileData.name,
                    error: error.message
                }
            });

            throw error;
        }
    }

    async recoverFromRestart() {
        try {
            // Check for and clear any legacy local data (backend handles all processing now)
            const result = await chrome.storage.local.get(['analysisQueue', 'analysisResults', 'failedItems']);
            const queue = result.analysisQueue || [];
            const results = result.analysisResults || [];
            const failed = result.failedItems || [];

            if (queue.length > 0 || results.length > 0 || failed.length > 0) {
                await chrome.storage.local.remove(['analysisQueue', 'analysisResults', 'failedItems']);
            }
        } catch (error) {
            console.error('[Background] Error during restart recovery:', error);
        }
    }
}

// Initialize the background service
const backgroundService = new BackgroundService();