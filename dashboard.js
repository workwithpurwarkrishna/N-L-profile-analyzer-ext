/**
 * @fileoverview Dashboard JavaScript for Naukri Profile Analyzer
 * Handles UI interactions, data management, and communication with background script
 */

class Dashboard {
    constructor() {
        this.currentEditingRoleId = null;
        this.analysisQueue = [];
        this.analysisResults = [];
        this.failedItems = [];
        this.roles = [];
        this.users = []; // Cache for users list
        this.selectedRoleId = '';
        this.sseConnection = null; // SSE connection for queue updates
        this.resultsSSEConnection = null; // SSE connection for results updates
        this.sseReconnectAttempts = 0;
        this.resultsSSEReconnectAttempts = 0;
        this.maxSseReconnectAttempts = 5;
        this.seenAnalysisIds = new Set(); // Track seen analyses for deduplication

        this.pendingFilters = {}; // Store filter values before applying
        this.isFilterPending = false; // Track if filters have pending changes
        this.toastContainer = null; // Toast container element

        this.init();
    }

    async init() {
        this.setupEventListeners();
        await this.loadStoredData();

        // Restore tab and page from URL
        this.restoreViewFromURL();

        this.updateUI();

        // Initial data load if API is configured
        if (apiService.isConfigured()) {
            await this.loadUsers(); // Load and cache users list
            await this.refreshData();
            // Start SSE connections for real-time updates
            await this.startSSEConnection(); // Queue updates
            await this.startResultsSSEConnection(); // Results updates
        }
    }

    setupEventListeners() {
        // View switching
        document.querySelectorAll('.nav-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                this.switchView(e.target.dataset.view);
            });
        });

        // API Key management
        document.getElementById('save-keys').addEventListener('click', () => {
            this.saveApiKeys();
        });

        // Refresh buttons - Queue and Results now use SSE for real-time updates
        // Only failed items still need manual refresh
        document.getElementById('refresh-failed-btn')?.addEventListener('click', () => {
            this.refreshFailedItems();
        });



        // Overlay Toggle Switch
        document.getElementById('overlay-toggle-switch').addEventListener('change', (e) => {
            this.handleOverlayToggleChange(e.target.checked);
        });


        // Role management
        document.getElementById('save-role').addEventListener('click', () => {
            this.saveRole();
        });

        document.getElementById('cancel-edit').addEventListener('click', () => {
            this.cancelRoleEdit();
        });

        // Generate Criteria button
        document.getElementById('generate-criteria-btn').addEventListener('click', () => {
            this.generateCriteria();
        });


        // CSV Download
        document.getElementById('download-csv').addEventListener('click', () => {
            this.downloadResultsAsCSV();
        });

        // Clear All Results
        document.getElementById('clear-all-results').addEventListener('click', () => {
            this.clearAllResults();
        });

        // Clear Failed Items
        document.getElementById('clear-failed-items').addEventListener('click', () => {
            this.clearFailedItems();
        });

        // Progress Control
        document.getElementById('stop-analysis').addEventListener('click', () => {
            this.stopAnalysis();
        });

        document.getElementById('resume-analysis').addEventListener('click', () => {
            this.resumeAnalysis();
        });

        // Role selection change handler for custom prompt
        document.getElementById('role-select').addEventListener('change', (e) => {
            this.handleRoleSelectionChange(e.target.value);
        });

        // LinkedIn scraping button
        document.getElementById('analyze-linkedin-btn')?.addEventListener('click', () => {
            this.startLinkedInScraping();
        });

        // Candidate DB event listeners
        document.getElementById('advanced-filters-toggle')?.addEventListener('click', () => {
            this.toggleAdvancedFilters();
        });

        document.getElementById('toggle-rejected')?.addEventListener('click', () => {
            this.toggleRejectedSection();
        });

        // Filter event listeners
        document.getElementById('source-filter')?.addEventListener('change', (e) => {
            this.updatePendingFilter('source-filter', e.target.value);
        });

        document.getElementById('candidate-role-filter')?.addEventListener('change', (e) => {
            this.updatePendingFilter('candidate-role-filter', e.target.value);
        });

        document.getElementById('performed-by-filter')?.addEventListener('change', (e) => {
            this.updatePendingFilter('performed-by-filter', e.target.value);
        });

        document.getElementById('score-min')?.addEventListener('input', (e) => {
            this.updateScoreRange();
        });

        document.getElementById('score-min')?.addEventListener('change', (e) => {
            this.updatePendingFilter('score-min', e.target.value);
        });

        document.getElementById('score-max')?.addEventListener('input', (e) => {
            this.updateScoreRange();
        });

        document.getElementById('score-max')?.addEventListener('change', (e) => {
            this.updatePendingFilter('score-max', e.target.value);
        });

        document.getElementById('green-min')?.addEventListener('change', (e) => {
            this.updatePendingFilter('green-min', e.target.value);
        });

        document.getElementById('yellow-min')?.addEventListener('change', (e) => {
            this.updatePendingFilter('yellow-min', e.target.value);
        });

        document.getElementById('red-max')?.addEventListener('change', (e) => {
            this.updatePendingFilter('red-max', e.target.value);
        });

        document.getElementById('candidate-search')?.addEventListener('input', (e) => {
            clearTimeout(this.searchTimeout);
            this.searchTimeout = setTimeout(() => {
                this.updatePendingFilter('candidate-search', e.target.value.trim());
            }, 500);
        });

        document.getElementById('date-from')?.addEventListener('change', (e) => {
            this.updatePendingFilter('date-from', e.target.value);
        });

        document.getElementById('date-to')?.addEventListener('change', (e) => {
            this.updatePendingFilter('date-to', e.target.value);
        });

        document.getElementById('apply-filters')?.addEventListener('click', () => {
            this.applyPendingFilters();
        });

        document.getElementById('reset-filters')?.addEventListener('click', () => {
            this.resetFilters();
        });

        document.getElementById('clear-rejections-role')?.addEventListener('click', () => {
            this.clearRejectionsForRole();
        });

        document.getElementById('export-candidates-csv')?.addEventListener('click', () => {
            this.exportCandidatesCSV();
        });

        document.getElementById('sort-field')?.addEventListener('change', (e) => {
            this.updatePendingFilter('sort-field', e.target.value);
        });

        document.getElementById('disqualifiers-filter')?.addEventListener('change', (e) => {
            this.updatePendingFilter('disqualifiers-filter', e.target.value);
        });

        // Pagination event listeners - use server-side pagination
        document.getElementById('prev-page')?.addEventListener('click', () => {
            this.goToPreviousPage();
        });

        document.getElementById('next-page')?.addEventListener('click', () => {
            this.goToNextPage();
        });

        // Event delegation for dynamically created buttons
        // Add hover effects for profile and resume links
        document.addEventListener('mouseover', (e) => {
            if (e.target.classList.contains('profile-link')) {
                e.target.style.backgroundColor = '#6366f1';
                e.target.style.color = 'white';
            }
        });

        document.addEventListener('mouseout', (e) => {
            if (e.target.classList.contains('profile-link')) {
                e.target.style.backgroundColor = 'transparent';
                e.target.style.color = '#6366f1';
            }
        });

        document.addEventListener('click', (e) => {

            if (e.target.dataset.action === 'edit') {
                this.editRole(e.target.dataset.roleId);
            } else if (e.target.dataset.action === 'delete') {
                this.deleteRole(e.target.dataset.roleId);
                // Removed analyze button - now using auto-analysis
            } else if (e.target.dataset.action === 'delete-queue-item') {
                this.deleteQueueItem(e.target.dataset.itemId);
            } else if (e.target.dataset.action === 'retry-failed-item') {
                this.retryFailedItem(e.target.dataset.itemId);
            } else if (e.target.dataset.action === 'remove-failed-item') {
                this.removeFailedItem(e.target.dataset.itemId);
            } else if (e.target.dataset.action === 'toggle-card' || e.target.closest('[data-action="toggle-card"]')) {
                const cardElement = e.target.closest('[data-action="toggle-card"]');
                if (cardElement) {
                    this.toggleResultCard(cardElement.dataset.cardId, cardElement);
                }
            } else if (e.target.dataset.action === 'toggle-candidate-card' || e.target.closest('[data-action="toggle-candidate-card"]')) {
                const cardElement = e.target.closest('[data-action="toggle-candidate-card"]');
                if (cardElement) {
                    this.toggleCandidateCard(cardElement.dataset.cardId, cardElement);
                }
            } else if (e.target.dataset.action === 'toggle-analysis-card' || e.target.closest('[data-action="toggle-analysis-card"]')) {
                const cardElement = e.target.closest('[data-action="toggle-analysis-card"]');
                if (cardElement) {
                    this.toggleAnalysisCard(cardElement.dataset.cardId, cardElement.dataset.analysisId, cardElement);
                }
            } else if (e.target.dataset.action === 'goto-page') {
                const page = parseInt(e.target.dataset.page);
                if (page && page !== this.currentPage) {
                    this.loadPage(page);
                }
            } else if (e.target.dataset.action === 'restore-candidate') {
                const userId = e.target.dataset.userId;
                const roleId = e.target.dataset.roleId;
                this.restoreCandidate(userId, roleId);
            } else if (e.target.id === 'inline-reset-filters') {
                this.resetFilters();
            }

            // Resume links now use direct Supabase URLs (target="_blank")
            // No special handling needed - browser will open in new tab automatically

            // Handle PDF Report download button clicks
            const downloadReportBtn = e.target.closest('.download-report-btn');
            if (downloadReportBtn) {
                console.log('[Dashboard] PDF Report download button clicked');
                e.preventDefault(); // Stop the link from navigating to "#"
                e.stopPropagation(); // Stop event bubbling

                // Check if this is from Analyzer tab (has result-index) or Candidate DB (has candidate-analysis)
                const resultIndex = downloadReportBtn.dataset.resultIndex;
                const candidateAnalysisData = downloadReportBtn.dataset.candidateAnalysis;

                if (resultIndex !== undefined && this.analysisResults[resultIndex]) {
                    // Analyzer tab - use existing logic
                    console.log('[Dashboard] Downloading report for analyzer result index:', resultIndex);
                    this.handleDownloadReport(this.analysisResults[resultIndex]);
                } else if (candidateAnalysisData) {
                    // Candidate DB tab - parse analysis data and convert to expected format
                    console.log('[Dashboard] Downloading report for candidate DB analysis');
                    try {
                        const analysisData = JSON.parse(candidateAnalysisData);
                        const reportData = this.convertCandidateDBAnalysisToReportFormat(analysisData);
                        this.handleDownloadReport(reportData);
                    } catch (error) {
                        console.error('[Dashboard] Error parsing candidate analysis data:', error);
                        alert('Error: Could not parse analysis data for report download');
                    }
                } else {
                    console.warn('[Dashboard] No result found for report download');
                    alert('Error: Could not find analysis result for report download');
                }

                return; // Exit early after handling download button
            }
        });

        // Listen for messages from background script via tabs.sendMessage
        chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
            console.log('[Dashboard] Received tab message:', message.type, 'from:', sender);

            // Only accept messages from the background script (service worker)
            // Background script messages via tabs.sendMessage have no tab or frame info
            if (!sender || sender.id !== chrome.runtime.id) {
                console.log('[Dashboard] Ignoring message from external source');
                return;
            }

            // Messages from background via tabs.sendMessage should not have tab info
            if (sender.tab) {
                console.log('[Dashboard] Ignoring message from content script');
                return;
            }

            console.log('[Dashboard] Accepting message from background script');
            this.handleBackgroundMessage(message, sender, sendResponse);

            return true; // Keep message channel open for async responses
        });

        // Cleanup SSE connections on page unload
        window.addEventListener('beforeunload', () => {
            this.closeSSEConnection();
            this.closeResultsSSEConnection();
        });
    }

    switchView(viewName) {
        // Cleanup previous view
        const currentView = document.querySelector('.view.active')?.id;
        if (currentView === 'candidate-db-view') {
            this.cleanupCandidateDBView();
        }

        // Update navigation buttons
        document.querySelectorAll('.nav-btn').forEach(btn => {
            btn.classList.remove('active');
        });
        document.querySelector(`[data-view="${viewName}"]`).classList.add('active');

        // Update views
        document.querySelectorAll('.view').forEach(view => {
            view.classList.remove('active');
        });
        document.getElementById(`${viewName}-view`).classList.add('active');

        // Update URL with current tab
        this.updateURLWithTabAndPage(viewName);

        // Initialize Candidate DB view when first accessed
        if (viewName === 'candidate-db') {
            this.initializeCandidateDBView();
        }

        // Populate API key field when settings view is shown
        if (viewName === 'settings' && this.backendApiKey) {
            const apiKeyInput = document.getElementById('backend-api-key');
            if (apiKeyInput && !apiKeyInput.value) {
                apiKeyInput.value = this.backendApiKey;
            }
        }
    }

    displaySelectedRoleCriteria(roleId) {
        const criteriaContainer = document.getElementById('selected-role-criteria');
        const roleNameElement = document.getElementById('selected-role-name');
        const roleDetailsElement = document.getElementById('selected-role-details');

        if (!roleId) {
            criteriaContainer.classList.add('hidden');
            return;
        }

        const role = this.roles.find(r => r.id === roleId);
        if (!role) {
            criteriaContainer.classList.add('hidden');
            return;
        }

        // Show the container and populate role name
        criteriaContainer.classList.remove('hidden');
        roleNameElement.textContent = `📋 ${role.name} - Analysis Criteria`;

        // Generate criteria HTML
        let criteriaHTML = '';

        // Handle different field name formats from backend
        const mustHaves = role.must_haves || role.mustHaves || [];
        const goodToHaves = role.good_to_haves || role.goodToHaves || [];
        const disqualifiers = role.disqualifiers || role.disqualifiers || [];

        // Must-Haves
        if (mustHaves && mustHaves.length > 0) {
            criteriaHTML += `
                <div class="criteria-section">
                    <h4 class="criteria-title must-haves">🎯 Must-Haves</h4>
                    <ul class="criteria-list">
                        ${mustHaves.map(item => `<li class="criteria-item">${this.escapeHtml(item)}</li>`).join('')}
                    </ul>
                </div>
            `;
        }

        // Good-to-Haves
        if (goodToHaves && goodToHaves.length > 0) {
            criteriaHTML += `
                <div class="criteria-section">
                    <h4 class="criteria-title good-to-haves">⭐ Good-to-Haves</h4>
                    <ul class="criteria-list">
                        ${goodToHaves.map(item => `<li class="criteria-item">${this.escapeHtml(item)}</li>`).join('')}
                    </ul>
                </div>
            `;
        }

        // Disqualifiers
        if (disqualifiers && disqualifiers.length > 0) {
            criteriaHTML += `
                <div class="criteria-section">
                    <h4 class="criteria-title disqualifiers">❌ Disqualifiers</h4>
                    <ul class="criteria-list">
                        ${disqualifiers.map(item => `<li class="criteria-item">${this.escapeHtml(item)}</li>`).join('')}
                    </ul>
                </div>
            `;
        }



        roleDetailsElement.innerHTML = criteriaHTML;
    }

    async handleRoleSelectionChange(selectedValue) {
        // Update local state first (ensure it's a string for consistency)
        this.selectedRoleId = String(selectedValue);

        // Display the selected role's criteria
        this.displaySelectedRoleCriteria(this.selectedRoleId);

        // Update LinkedIn button state
        this.updateLinkedInButtonState();

        // Save the selected role for auto-analysis
        try {
            await chrome.storage.local.set({ selectedRoleId: this.selectedRoleId });
            console.log('[Dashboard] Selected role saved for auto-analysis:', this.selectedRoleId);
        } catch (error) {
            console.error('[Dashboard] Error saving selected role:', error);
        }
    }

    /**
     * Update LinkedIn button visibility and state
     */
    updateLinkedInButtonState() {
        const linkedInSection = document.getElementById('linkedin-scraping-section');
        const linkedInButton = document.getElementById('analyze-linkedin-btn');

        if (!linkedInSection || !linkedInButton) return;

        // Show section if a role is selected
        if (this.selectedRoleId) {
            linkedInSection.style.display = 'block';
            linkedInButton.disabled = false;
        } else {
            linkedInSection.style.display = 'none';
            linkedInButton.disabled = true;
        }
    }

    /**
     * Start LinkedIn applicants scraping
     */
    async startLinkedInScraping() {
        if (!this.selectedRoleId) {
            this.showNotification('Please select a role first', 'error');
            return;
        }

        // Get the selected role details
        const selectedRole = this.roles.find(r => String(r.id) === String(this.selectedRoleId));
        if (!selectedRole) {
            this.showNotification('Selected role not found', 'error');
            return;
        }

        try {
            // Get active tab to verify it's LinkedIn
            const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
            const activeTab = tabs[0];

            if (!activeTab || !activeTab.url.includes('linkedin.com')) {
                this.showNotification('Please navigate to a LinkedIn job applicants page first', 'error');
                return;
            }

            console.log('[Dashboard] Starting LinkedIn scraping for role:', selectedRole.name);

            // Send message to background to start scraping
            const response = await chrome.runtime.sendMessage({
                type: 'START_LINKEDIN_SCRAPING',
                data: {
                    roleId: parseInt(this.selectedRoleId),
                    roleName: selectedRole.name
                }
            });

            if (response.success) {
                this.showNotification(`LinkedIn scraping started for role: ${selectedRole.name}`, 'success');
                console.log('[Dashboard] LinkedIn scraping initiated successfully');
            } else {
                throw new Error(response.error || 'Failed to start LinkedIn scraping');
            }

        } catch (error) {
            console.error('[Dashboard] Error starting LinkedIn scraping:', error);
            this.showNotification(`Error: ${error.message}`, 'error');
        }
    }

    /**
     * Handle LinkedIn scraping progress updates
     */
    handleLinkedInProgress(status, data) {
        console.log('[Dashboard] LinkedIn progress status:', status, data);

        switch (status) {
            case 'started':
                this.showNotification('LinkedIn scraping started', 'info');
                break;

            case 'processing':
                // Update progress indicators
                console.log(`[Dashboard] Scraped ${data.scrapedCount} profiles (${data.errorCount} errors)`);
                break;

            case 'completed':
                this.showNotification(data.message || 'LinkedIn scraping completed', 'success');
                console.log('[Dashboard] LinkedIn scraping completed:', data);
                break;

            case 'error':
                this.showNotification(`LinkedIn scraping error: ${data.error}`, 'error');
                console.error('[Dashboard] LinkedIn scraping error:', data.error);
                break;

            default:
                console.log('[Dashboard] Unknown LinkedIn progress status:', status);
        }
    }

    async loadStoredData() {
        try {
            // Initialize API service
            await apiService.init();

            const result = await chrome.storage.local.get([CONFIG.STORAGE_KEYS.API_KEY, 'selectedRoleId', 'isOverlayEnabled']);

            this.backendApiKey = result[CONFIG.STORAGE_KEYS.API_KEY] || '';
            this.selectedRoleId = result.selectedRoleId || '';

            // If we have an API key, load roles from backend
            if (apiService.isConfigured()) {
                try {
                    // Load roles from backend
                    this.roles = await apiService.getRoles();
                    console.log('[Dashboard] Loaded roles from backend:', this.roles.length);

                    // Update role selector with loaded roles
                    this.updateRoleSelector();
                } catch (error) {
                    console.error('[Dashboard] Error loading roles from backend:', error);
                    this.showMessage('api-messages', 'Error connecting to backend. Please check your API key.', 'error');
                }
            }

            // Populate overlay toggle (default to enabled)
            const isOverlayEnabled = result.isOverlayEnabled !== false; // Default to true
            document.getElementById('overlay-toggle-switch').checked = isOverlayEnabled;
            this.updateOverlayStatusIndicator(isOverlayEnabled);

            // Display criteria for the last-selected role
            this.displaySelectedRoleCriteria(this.selectedRoleId);

        } catch (error) {
            console.error('[Dashboard] Error loading stored data:', error);
            this.showMessage('api-messages', 'Error loading stored data', 'error');
        }
    }

    async loadUsers() {
        try {
            console.log('[Dashboard] Loading users list...');
            const response = await apiService.getUsersList();
            this.users = response.users || [];
            console.log(`[Dashboard] Loaded ${this.users.length} users`);

            // Populate the Performed By filter dropdown
            this.populatePerformedByFilter();
        } catch (error) {
            console.error('[Dashboard] Error loading users:', error);
            // Don't show error to user, just log it - filter will remain empty
        }
    }

    populatePerformedByFilter() {
        const performedByFilter = document.getElementById('performed-by-filter');
        if (!performedByFilter) return;

        // Clear existing options except "All Users"
        performedByFilter.innerHTML = '<option value="">All Users</option>';

        // Sort users by full name
        const sortedUsers = [...this.users].sort((a, b) =>
            (a.full_name || '').localeCompare(b.full_name || '')
        );

        // Add user options
        sortedUsers.forEach(user => {
            const option = document.createElement('option');
            option.value = user.id;
            option.textContent = user.full_name;
            performedByFilter.appendChild(option);
        });
    }

    /**
     * SSE Connection Management
     * Real-time updates for queue progress
     */
    async startSSEConnection() {
        if (!apiService.isConfigured()) {
            console.warn('[Dashboard] Cannot start SSE - API not configured');
            return;
        }

        // Close existing connection if any
        this.closeSSEConnection();

        console.log('[Dashboard] Starting SSE connection for real-time updates...');
        this.updateSSEConnectionStatus('connecting');

        try {
            this.sseConnection = await apiService.streamQueueSummary({
                onQueueUpdate: (data) => {
                    console.log('[Dashboard] SSE queue update:', data);
                    this.queueSummary = data;
                    this.updateProgressDashboard();
                    this.sseReconnectAttempts = 0; // Reset reconnect counter on successful update
                },
                onTaskComplete: (data) => {
                    console.log('[Dashboard] SSE task complete:', data);
                    // Results SSE will handle showing the newly completed analysis automatically
                },
                onTaskFailed: (data) => {
                    console.log('[Dashboard] SSE task failed:', data);
                    // Refresh failed items to show the new failure
                    this.refreshFailedItems();
                },
                onError: (error) => {
                    console.error('[Dashboard] SSE connection error:', error);
                    this.updateSSEConnectionStatus('error');
                    // Attempt to reconnect after a delay
                    this.scheduleSSEReconnect();
                },
                onClose: (data) => {
                    console.log('[Dashboard] SSE connection closed:', data);
                    this.updateSSEConnectionStatus('disconnected');
                    // Attempt to reconnect if not intentionally closed
                    if (this.sseReconnectAttempts < this.maxSseReconnectAttempts) {
                        this.scheduleSSEReconnect();
                    }
                }
            });

            console.log('[Dashboard] SSE connection established successfully');
            this.updateSSEConnectionStatus('connected');

        } catch (error) {
            console.error('[Dashboard] Failed to establish SSE connection:', error);
            this.updateSSEConnectionStatus('error');
            this.scheduleSSEReconnect();
        }
    }

    closeSSEConnection() {
        if (this.sseConnection) {
            console.log('[Dashboard] Closing SSE connection');
            this.sseConnection.close();
            this.sseConnection = null;
            this.updateSSEConnectionStatus('disconnected');
        }
    }

    scheduleSSEReconnect() {
        if (this.sseReconnectAttempts >= this.maxSseReconnectAttempts) {
            console.warn('[Dashboard] Max SSE reconnect attempts reached. Manual refresh required.');
            this.updateSSEConnectionStatus('failed');
            return;
        }

        this.sseReconnectAttempts++;
        const delay = Math.min(1000 * Math.pow(2, this.sseReconnectAttempts - 1), 30000); // Exponential backoff, max 30s
        console.log(`[Dashboard] Scheduling SSE reconnect attempt ${this.sseReconnectAttempts}/${this.maxSseReconnectAttempts} in ${delay}ms`);

        setTimeout(() => {
            if (apiService.isConfigured()) {
                this.startSSEConnection();
            }
        }, delay);
    }

    updateSSEConnectionStatus(status) {
        const statusIndicator = document.getElementById('sse-status-indicator');
        if (!statusIndicator) return;

        const statusConfig = {
            connecting: { text: '⟳ Connecting...', color: '#6c757d' },
            connected: { text: '🟢 Live', color: '#28a745' },
            disconnected: { text: '⚪ Disconnected', color: '#6c757d' },
            error: { text: '⚠️ Connection Error', color: '#ffc107' },
            failed: { text: '❌ Connection Failed', color: '#dc3545' }
        };

        const config = statusConfig[status] || statusConfig.disconnected;
        statusIndicator.textContent = config.text;
        statusIndicator.style.color = config.color;
    }

    /**
     * Transform SSE analysis data to UI format
     */
    transformSSEAnalysis(sseData) {
        return {
            id: sseData.id,
            candidateName: sseData.candidate_name,
            naukriUserId: sseData.naukri_user_id,
            email: sseData.email,
            phone: sseData.phone,
            profileUrl: sseData.profile_url,
            resumePdfUrl: sseData.resume_pdf_url,
            roleId: sseData.role_id,
            roleName: sseData.role_name,
            overallScore: sseData.overall_score,
            // Transform score_breakdown to individual counts
            greenCount: sseData.score_breakdown?.green || 0,
            yellowCount: sseData.score_breakdown?.yellow || 0,
            redCount: sseData.score_breakdown?.red || 0,
            totalCount: (sseData.score_breakdown?.green || 0) + (sseData.score_breakdown?.yellow || 0) + (sseData.score_breakdown?.red || 0),
            disqualifiersCount: sseData.score_breakdown?.disqualifiers || 0,
            hasDisqualifiers: (sseData.score_breakdown?.disqualifiers || 0) > 0,
            evaluationSummary: sseData.evaluation_summary,
            timestamp: sseData.completed_at,
            performedByUser: sseData.analyst,
            source: sseData.source,  // ✅ Map source field (naukri/linkedin)
            _fullDetailsLoaded: false  // Flag to track if full details fetched
        };
    }

    /**
     * Load initial results from REST API (fallback when SSE doesn't have historical data)
     */
    async loadInitialResults() {
        if (!apiService.isConfigured()) {
            console.warn('[Dashboard] Cannot load initial results - API not configured');
            return;
        }

        try {
            console.log('[Dashboard] Loading initial results from REST API...');
            const results = await apiService.getAnalysisResults({ limit: 50, sort_by: 'completed_at', order: 'desc' });

            // Transform backend data to UI format
            this.analysisResults = (results.analyses || []).map(item => ({
                id: item.analysis_id,
                candidateName: item.candidate_name,
                naukriUserId: item.naukri_user_id,
                email: item.email,
                phone: item.phone,
                profileUrl: item.profile_url,
                resumePdfUrl: item.resume_pdf_url,
                roleId: item.role_id,
                roleName: item.role_name,
                overallScore: item.overall_score,
                greenCount: item.must_haves_green_count,
                yellowCount: item.must_haves_yellow_count,
                redCount: item.must_haves_red_count,
                totalCount: item.must_haves_total_count,
                disqualifiersCount: item.disqualifiers_present_count,
                hasDisqualifiers: item.has_disqualifiers,
                evaluationSummary: item.evaluation_summary,
                timestamp: item.completed_at,
                performedByUser: item.performed_by_user_name,
                source: item.source_type,  // ✅ REST API returns source_type (not source)
                _fullDetailsLoaded: false
            }));

            // Populate seen IDs
            this.seenAnalysisIds.clear();
            this.analysisResults.forEach(r => this.seenAnalysisIds.add(r.id));

            console.log('[Dashboard] Loaded', this.analysisResults.length, 'results from REST API');
            await this.updateResultsDisplay();

        } catch (error) {
            console.error('[Dashboard] Failed to load initial results:', error);
        }
    }

    /**
     * Start Results SSE Connection
     * Real-time updates for completed analyses
     */
    async startResultsSSEConnection() {
        if (!apiService.isConfigured()) {
            console.warn('[Dashboard] Cannot start Results SSE - API not configured');
            return;
        }

        // Close existing connection if any
        this.closeResultsSSEConnection();

        console.log('[Dashboard] Starting Results SSE connection for real-time updates...');

        // Set a timeout to fallback to REST API if SSE doesn't send data within 5 seconds
        let historicalDataReceived = false;
        const fallbackTimeout = setTimeout(() => {
            if (!historicalDataReceived) {
                console.warn('[Dashboard] No historical data from SSE after 5s, loading from REST API...');
                this.loadInitialResults();
            }
        }, 5000);

        try {
            this.resultsSSEConnection = await apiService.streamAnalysisResults({
                onHistoricalAnalyses: (analyses) => {
                    historicalDataReceived = true;
                    clearTimeout(fallbackTimeout);
                    console.log('[Dashboard] SSE historical analyses received:', analyses.length, analyses);

                    // If empty, try loading from REST API as fallback
                    if (!analyses || analyses.length === 0) {
                        console.warn('[Dashboard] No historical analyses from SSE, loading from REST API...');
                        this.loadInitialResults();
                        return;
                    }

                    // Clear existing results and replace with historical batch
                    this.analysisResults = [];
                    this.seenAnalysisIds.clear();

                    // Add all historical analyses with deduplication and transformation
                    analyses.forEach((analysis, index) => {
                        try {
                            if (!this.seenAnalysisIds.has(analysis.id)) {
                                this.seenAnalysisIds.add(analysis.id);
                                // Transform SSE format to UI format
                                const transformed = this.transformSSEAnalysis(analysis);
                                console.log(`[Dashboard] Transformed analysis ${index}:`, transformed);
                                this.analysisResults.push(transformed);
                            }
                        } catch (error) {
                            console.error('[Dashboard] Error transforming analysis:', error, analysis);
                        }
                    });

                    console.log('[Dashboard] Total analyses after historical load:', this.analysisResults.length);
                    // Update UI
                    this.updateResultsDisplay();
                    this.resultsSSEReconnectAttempts = 0; // Reset reconnect counter
                },
                onNewAnalysis: (analysis) => {
                    console.log('[Dashboard] SSE new analysis received:', analysis.candidate_name);

                    // Deduplication check
                    if (!this.seenAnalysisIds.has(analysis.id)) {
                        this.seenAnalysisIds.add(analysis.id);
                        // Transform SSE format to UI format and prepend to results list (newest first)
                        this.analysisResults.unshift(this.transformSSEAnalysis(analysis));
                        // Update UI
                        this.updateResultsDisplay();
                    }
                    this.resultsSSEReconnectAttempts = 0; // Reset reconnect counter
                },
                onPing: (data) => {
                    // Heartbeat received - connection is alive
                    console.log('[Dashboard] Results SSE heartbeat');
                },
                onError: (error) => {
                    console.error('[Dashboard] Results SSE connection error:', error);
                    // Attempt to reconnect after a delay
                    this.scheduleResultsSSEReconnect();
                },
                onClose: (data) => {
                    console.log('[Dashboard] Results SSE connection closed:', data);
                    // Attempt to reconnect if not intentionally closed
                    if (this.resultsSSEReconnectAttempts < this.maxSseReconnectAttempts) {
                        this.scheduleResultsSSEReconnect();
                    }
                }
            });

            console.log('[Dashboard] Results SSE connection established successfully');

        } catch (error) {
            clearTimeout(fallbackTimeout);
            console.error('[Dashboard] Failed to establish Results SSE connection:', error);
            this.scheduleResultsSSEReconnect();
            // Load results from REST API as fallback
            this.loadInitialResults();
        }
    }

    closeResultsSSEConnection() {
        if (this.resultsSSEConnection) {
            console.log('[Dashboard] Closing Results SSE connection');
            this.resultsSSEConnection.close();
            this.resultsSSEConnection = null;
        }
    }

    scheduleResultsSSEReconnect() {
        if (this.resultsSSEReconnectAttempts >= this.maxSseReconnectAttempts) {
            console.warn('[Dashboard] Max Results SSE reconnect attempts reached. Manual refresh required.');
            return;
        }

        this.resultsSSEReconnectAttempts++;
        const delay = Math.min(1000 * Math.pow(2, this.resultsSSEReconnectAttempts - 1), 30000); // Exponential backoff, max 30s
        console.log(`[Dashboard] Scheduling Results SSE reconnect attempt ${this.resultsSSEReconnectAttempts}/${this.maxSseReconnectAttempts} in ${delay}ms`);

        setTimeout(() => {
            if (apiService.isConfigured()) {
                this.startResultsSSEConnection();
            }
        }, delay);
    }

    /**
     * Start polling for all dashboard data from backend
     * Polls queue summary, analysis results, and failed items
     */
    /**
     * Refresh all dashboard data from backend
     * Phase 5: Manual refresh instead of polling
     */
    async refreshData() {
        if (!apiService.isConfigured()) {
            console.warn('[Dashboard] Cannot refresh - API not configured');
            return;
        }

        console.log('[Dashboard] Refreshing data (queue + failed only, results via SSE)...');

        // Show loading state
        const refreshButtons = document.querySelectorAll('[id^="refresh-"]');
        refreshButtons.forEach(btn => {
            btn.disabled = true;
            btn.textContent = '⟳ Refreshing...';
        });

        try {
            // Fetch queue summary and failed items only (results come via SSE)
            const [queue, failed] = await Promise.all([
                apiService.getQueueSummary(),
                apiService.getFailedItems({ limit: 50 })
            ]);

            // Store queue summary for progress display
            this.queueSummary = queue;
            this.analysisQueue = [];  // Queue items not needed in Phase 5

            // Results are populated by SSE, not REST API
            // Don't touch this.analysisResults here

            // Transform failed items
            this.failedItems = (failed.items || []).map(item => ({
                id: item.queue_item_id,
                candidateName: item.candidate_name,
                naukriUserId: item.naukri_user_id,
                status: item.status,
                error: item.error_message,
                errorCategory: item.error_category,
                suggestion: item.error_suggestion,
                failedStage: item.failed_stage,
                retryCount: item.retry_count,
                failedAt: item.created_at,
                type: 'analysis'
            }));

            this.updateUI();
            console.log('[Dashboard] Data refreshed successfully');

        } catch (error) {
            console.error('[Dashboard] Refresh error:', error);
            this.showMessage('api-messages', `Failed to refresh: ${error.userMessage || error.message}`, 'error');
        } finally {
            // Restore button states
            refreshButtons.forEach(btn => {
                btn.disabled = false;
                btn.textContent = '⟳ Refresh';
            });
        }
    }

    async refreshQueueSummary() {
        if (!apiService.isConfigured()) {
            console.warn('[Dashboard] Cannot refresh queue summary - API not configured');
            return;
        }

        console.log('[Dashboard] Refreshing queue summary...');

        const refreshBtn = document.getElementById('refresh-dashboard-btn');
        if (!refreshBtn) return;

        // Show loading state for this button only
        refreshBtn.disabled = true;
        refreshBtn.textContent = '⟳ Refreshing...';

        try {
            const queue = await apiService.getQueueSummary();
            this.queueSummary = queue;
            this.analysisQueue = [];  // Queue items not needed in Phase 5

            this.updateProgressDashboard();
            console.log('[Dashboard] Queue summary refreshed successfully');

        } catch (error) {
            console.error('[Dashboard] Queue summary refresh error:', error);
            this.showMessage('api-messages', `Failed to refresh queue: ${error.userMessage || error.message}`, 'error');
        } finally {
            refreshBtn.disabled = false;
            refreshBtn.textContent = '⟳ Refresh';
        }
    }

    async refreshAnalysisResults() {
        if (!apiService.isConfigured()) {
            console.warn('[Dashboard] Cannot refresh analysis results - API not configured');
            return;
        }

        console.log('[Dashboard] Refreshing analysis results...');

        const refreshBtn = document.getElementById('refresh-results-btn');
        if (!refreshBtn) return;

        // Show loading state for this button only
        refreshBtn.disabled = true;
        refreshBtn.textContent = '⟳ Refreshing...';

        try {
            const results = await apiService.getAnalysisResults({
                limit: 5,
                sort_by: 'completed_at',
                order: 'desc'
            });

            // Transform backend data with Phase 5 fields
            this.analysisResults = (results.analyses || []).map(item => ({
                id: item.analysis_id,
                candidateName: item.candidate_name,
                naukriUserId: item.naukri_user_id,
                email: item.email,
                phone: item.phone,
                profileUrl: item.profile_url,
                resumePdfUrl: item.resume_pdf_url,
                roleId: item.role_id,
                roleName: item.role_name,
                overallScore: item.overall_score,
                // Phase 5: Pre-calculated counts
                greenCount: item.must_haves_green_count,
                yellowCount: item.must_haves_yellow_count,
                redCount: item.must_haves_red_count,
                totalCount: item.must_haves_total_count,
                disqualifiersCount: item.disqualifiers_present_count,
                hasDisqualifiers: item.has_disqualifiers,
                evaluationSummary: item.evaluation_summary,
                timestamp: item.completed_at,
                performedByUser: item.performed_by_user_name,
                _fullDetailsLoaded: false
            }));

            await this.updateResultsDisplay();
            console.log('[Dashboard] Analysis results refreshed successfully');

        } catch (error) {
            console.error('[Dashboard] Analysis results refresh error:', error);
            this.showMessage('api-messages', `Failed to refresh results: ${error.userMessage || error.message}`, 'error');
        } finally {
            refreshBtn.disabled = false;
            refreshBtn.textContent = '⟳ Refresh';
        }
    }

    async refreshFailedItems() {
        if (!apiService.isConfigured()) {
            console.warn('[Dashboard] Cannot refresh failed items - API not configured');
            return;
        }

        console.log('[Dashboard] Refreshing failed items...');

        const refreshBtn = document.getElementById('refresh-failed-btn');
        if (!refreshBtn) return;

        // Show loading state for this button only
        refreshBtn.disabled = true;
        refreshBtn.textContent = '⟳ Refreshing...';

        try {
            const failed = await apiService.getFailedItems({ limit: 50 });

            // Transform failed items
            this.failedItems = (failed.items || []).map(item => ({
                id: item.queue_item_id,
                candidateName: item.candidate_name,
                naukriUserId: item.naukri_user_id,
                status: item.status,
                error: item.error_message,
                errorCategory: item.error_category,
                suggestion: item.error_suggestion,
                failedStage: item.failed_stage,
                retryCount: item.retry_count,
                failedAt: item.created_at,
                type: 'analysis'
            }));

            this.updateFailedItemsDisplay();
            console.log('[Dashboard] Failed items refreshed successfully');

        } catch (error) {
            console.error('[Dashboard] Failed items refresh error:', error);
            this.showMessage('api-messages', `Failed to refresh failed items: ${error.userMessage || error.message}`, 'error');
        } finally {
            refreshBtn.disabled = false;
            refreshBtn.textContent = '⟳ Refresh';
        }
    }

    async handleStateRestoration() {
        try {
            console.log('[Dashboard] Handling state restoration on load...');

            // Check for items stuck in 'processing' state (likely interrupted)
            const processingItems = this.analysisQueue.filter(item => item.status === 'processing');

            if (processingItems.length > 0) {
                console.log(`[Dashboard] Found ${processingItems.length} items in processing state - likely interrupted`);

                // Reset processing items back to pending_analysis (for new pipeline)
                processingItems.forEach(item => {
                    item.status = 'pending_analysis';
                    console.log(`[Dashboard] Reset ${item.candidateName} from processing to pending_analysis`);
                });

                // Update storage
                await chrome.storage.local.set({ analysisQueue: this.analysisQueue });
                console.log('[Dashboard] Interrupted items reset to pending state');
            }

            // Check if there are pending items and no stop flag - resume processing
            const pendingLegacyItems = this.analysisQueue.filter(item => item.status === 'pending');

            if (pendingLegacyItems.length > 0 && !this.stopRequested) {
                console.log(`[Dashboard] Found ${pendingLegacyItems.length} legacy pending items - resuming processing`);

                // Trigger queue processing
                try {
                    chrome.runtime.sendMessage({
                        type: 'PROCESS_QUEUE',
                        data: {}
                    });
                    console.log('[Dashboard] Queue processing resumed');
                } catch (error) {
                    console.warn('[Dashboard] Could not resume queue processing:', error);
                }
            }

            console.log('[Dashboard] State restoration completed');

        } catch (error) {
            console.error('[Dashboard] Error during state restoration:', error);
        }
    }

    async handleOverlayToggleChange(enabled) {
        console.log('[Dashboard] Overlay toggle changed to:', enabled);

        try {
            // Save overlay state to storage (this will sync with search pages)
            await chrome.storage.local.set({ isOverlayEnabled: enabled });
            console.log('[Dashboard] Overlay state saved to storage:', enabled);

            // Update status indicator
            this.updateOverlayStatusIndicator(enabled);

            // Show feedback message
            const statusText = enabled ? 'enabled' : 'disabled';
            this.showMessage('overlay-messages', `Intelligent overlay ${statusText}. Changes sync instantly with search pages.`, 'success');

        } catch (error) {
            console.error('[Dashboard] Error saving overlay toggle state:', error);
            this.showMessage('overlay-messages', 'Error saving overlay settings', 'error');

            // Revert the toggle if save failed
            document.getElementById('overlay-toggle-switch').checked = !enabled;
        }
    }

    updateOverlayStatusIndicator(enabled) {
        try {
            // Find the overlay toggle switch first
            const toggleSwitch = document.querySelector('#overlay-toggle-switch');
            if (!toggleSwitch) {
                console.log('[Dashboard] Overlay toggle switch not found, skipping status indicator update');
                return;
            }

            // Find the status indicator in the overlay section
            const overlaySection = toggleSwitch.closest('.settings-section');
            if (!overlaySection) {
                console.log('[Dashboard] Overlay section not found, skipping status indicator update');
                return;
            }

            // Look for the status indicator element more safely
            const statusElements = overlaySection.querySelectorAll('[style*="Active"]');
            if (statusElements.length === 0) {
                console.log('[Dashboard] Status indicator element not found, skipping update');
                return;
            }

            const statusIndicator = statusElements[0].parentElement;
            if (!statusIndicator) {
                console.log('[Dashboard] Status indicator parent not found, skipping update');
                return;
            }

            if (enabled) {
                statusIndicator.style.color = '#10b981';
                statusIndicator.innerHTML = `
                    <span style="width: 8px; height: 8px; background: #10b981; border-radius: 50%; display: inline-block;"></span>
                    Active
                `;
            } else {
                statusIndicator.style.color = '#64748b';
                statusIndicator.innerHTML = `
                    <span style="width: 8px; height: 8px; background: #64748b; border-radius: 50%; display: inline-block;"></span>
                    Inactive
                `;
            }
        } catch (error) {
            console.warn('[Dashboard] Error updating overlay status indicator:', error);
        }
    }


    async saveApiKeys() {
        const backendApiKey = document.getElementById('backend-api-key').value.trim();

        console.log('[Dashboard] Saving backend API key...');

        if (!backendApiKey) {
            this.showMessage('api-messages', 'Please enter your Naukri Profile Analyzer API key', 'error');
            return;
        }

        try {
            // Save API key to storage and API service
            this.backendApiKey = backendApiKey;
            await apiService.setApiKey(backendApiKey);  // This internally saves to CONFIG.STORAGE_KEYS.API_KEY

            this.showMessage('api-messages', 'API Key saved. Connecting to backend...', 'info');

            // Reload roles and other static data from backend
            await this.loadStoredData();

            // Load users list
            await this.loadUsers();

            // Update UI with loaded data
            this.updateUI();

            // Fetch initial data
            await this.refreshData();

            this.showMessage('api-messages', 'API key verified and data loaded successfully!', 'success');
        } catch (error) {
            console.error('Error saving API key:', error);
            if (error.status === 401) {
                this.showMessage('api-messages', 'Invalid API key. Please check your credentials.', 'error');
            } else {
                this.showMessage('api-messages', 'Error connecting to backend: ' + error.message, 'error');
            }
        }
    }

    /**
     * Generate role criteria using AI by calling the background script
     */
    async generateCriteria() {
        const instructions = document.getElementById('role-source-instructions').value.trim();
        const button = document.getElementById('generate-criteria-btn');
        const saveButton = document.getElementById('save-role');
        const cancelButton = document.getElementById('cancel-edit');

        // Validate input
        if (!instructions) {
            this.showMessage('role-messages', 'Please enter analysis instructions first', 'error');
            document.getElementById('role-source-instructions').focus();
            return;
        }

        // Check if instructions are too short (minimum quality check)
        if (instructions.length < 20) {
            this.showMessage('role-messages', 'Please provide more detailed analysis instructions (at least 20 characters)', 'error');
            document.getElementById('role-source-instructions').focus();
            return;
        }

        // Prevent duplicate clicks and show comprehensive loading state
        const originalText = button.textContent;
        button.textContent = '🤖 Generating...';
        button.disabled = true;
        saveButton.disabled = true;
        cancelButton.disabled = true;

        // Add visual loading indicator to the form
        document.getElementById('role-source-instructions').style.opacity = '0.7';
        document.getElementById('role-source-instructions').disabled = true;

        // Clear any existing messages
        document.getElementById('role-messages').innerHTML = '';

        // Show processing message
        this.showMessage('role-messages', '🔄 AI is analyzing your instructions and generating structured criteria. This may take 10-30 seconds...', 'info');

        try {
            // Add timeout to handle long-running requests
            const timeoutPromise = new Promise((_, reject) =>
                setTimeout(() => reject(new Error('Request timed out after 60 seconds')), 60000)
            );

            const generatePromise = chrome.runtime.sendMessage({
                type: 'GENERATE_ROLE_CRITERIA',
                data: { instructions: instructions }
            });

            // Race between the generate request and timeout
            const response = await Promise.race([generatePromise, timeoutPromise]);

            if (response && response.success) {
                // Validate response structure
                if (!response.criteria || typeof response.criteria !== 'object') {
                    throw new Error('Invalid response format from AI service');
                }

                const { mustHaves = [], goodToHaves = [], disqualifiers = [] } = response.criteria;

                // Validate that we got some meaningful criteria
                if (mustHaves.length === 0 && goodToHaves.length === 0 && disqualifiers.length === 0) {
                    throw new Error('AI could not extract any criteria from the instructions. Please provide clearer requirements.');
                }

                // Populate the three criteria textareas
                document.getElementById('must-haves-criteria').value = mustHaves.join('\n');
                document.getElementById('good-to-haves-criteria').value = goodToHaves.join('\n');
                document.getElementById('disqualifiers-criteria').value = disqualifiers.join('\n');

                // Remove readonly attribute to allow editing
                const criteriaFields = ['must-haves-criteria', 'good-to-haves-criteria', 'disqualifiers-criteria'];
                criteriaFields.forEach(fieldId => {
                    const field = document.getElementById(fieldId);
                    field.removeAttribute('readonly');
                    field.style.backgroundColor = 'white';
                    field.style.border = '1px solid #28a745'; // Green border to indicate success
                });

                // Show detailed success message
                const summary = `Generated ${mustHaves.length} Must-Haves, ${goodToHaves.length} Good-to-Haves, and ${disqualifiers.length} Disqualifiers`;
                this.showMessage('role-messages', `✅ Criteria generated successfully! ${summary}. You can now review and edit them before saving.`, 'success');

                // Scroll to criteria for user review
                document.getElementById('must-haves-criteria').scrollIntoView({ behavior: 'smooth', block: 'start' });

            } else {
                // Handle API error response
                const errorMessage = response?.error || 'Unknown error occurred during criteria generation';
                this.handleGenerationError(errorMessage, 'API Error');
            }

        } catch (error) {
            console.error('[Dashboard] Error generating criteria:', error);

            // Categorize and handle different error types
            if (error.message.includes('timed out')) {
                this.handleGenerationError(
                    'The AI service took too long to respond. This might be due to high server load or complex instructions.',
                    'Timeout Error',
                    'Try simplifying your instructions or try again in a few minutes.'
                );
            } else if (error.message.includes('Failed to fetch') || error.message.includes('network')) {
                this.handleGenerationError(
                    'Unable to connect to the AI service. Please check your internet connection.',
                    'Network Error',
                    'Verify your internet connection and try again.'
                );
            } else if (error.message.includes('API key')) {
                this.handleGenerationError(
                    'Invalid or missing OpenAI API key.',
                    'Authentication Error',
                    'Please check your API key configuration in Settings.'
                );
            } else {
                this.handleGenerationError(
                    error.message || 'An unexpected error occurred during criteria generation.',
                    'Generation Error',
                    'Please try again with different instructions or contact support if the problem persists.'
                );
            }
        } finally {
            // Reset all UI elements to normal state
            button.textContent = originalText;
            button.disabled = false;
            saveButton.disabled = false;
            cancelButton.disabled = false;

            // Reset form styling
            document.getElementById('role-source-instructions').style.opacity = '1';
            document.getElementById('role-source-instructions').disabled = false;
        }
    }

    /**
     * Handle generation errors with user-friendly messaging
     */
    handleGenerationError(errorMessage, errorType, suggestion = null) {
        let fullMessage = `❌ ${errorType}: ${errorMessage}`;

        if (suggestion) {
            fullMessage += `\n\n💡 Suggestion: ${suggestion}`;
        }

        // Add troubleshooting tips
        fullMessage += '\n\n🔧 Troubleshooting:\n';
        fullMessage += '• Ensure your OpenAI API key is valid and has sufficient credits\n';
        fullMessage += '• Try more specific and detailed instructions\n';
        fullMessage += '• Check your internet connection\n';
        fullMessage += '• Wait a moment and try again';

        this.showMessage('role-messages', fullMessage, 'error');

        // Reset criteria fields to readonly state on error
        const criteriaFields = ['must-haves-criteria', 'good-to-haves-criteria', 'disqualifiers-criteria'];
        criteriaFields.forEach(fieldId => {
            const field = document.getElementById(fieldId);
            field.setAttribute('readonly', 'readonly');
            field.style.backgroundColor = '#f8f9fa';
            field.style.border = '1px solid #cbd5e1';
            field.value = '';
        });
    }

    async saveRole() {
        const saveButton = document.getElementById('save-role');
        const cancelButton = document.getElementById('cancel-edit');
        const generateButton = document.getElementById('generate-criteria-btn');

        // Get form values
        const roleName = document.getElementById('role-name').value.trim();
        const sourceInstructions = document.getElementById('role-source-instructions').value.trim();
        const mustHavesText = document.getElementById('must-haves-criteria').value.trim();
        const goodToHavesText = document.getElementById('good-to-haves-criteria').value.trim();
        const disqualifiersText = document.getElementById('disqualifiers-criteria').value.trim();

        // Enhanced validation
        if (!roleName) {
            this.showMessage('role-messages', 'Please enter a role name', 'error');
            document.getElementById('role-name').focus();
            return;
        }

        if (roleName.length < 3) {
            this.showMessage('role-messages', 'Role name must be at least 3 characters long', 'error');
            document.getElementById('role-name').focus();
            return;
        }

        if (!sourceInstructions) {
            this.showMessage('role-messages', 'Please provide Analysis Instructions to save the role', 'error');
            document.getElementById('role-source-instructions').focus();
            return;
        }

        if (sourceInstructions.length < 20) {
            this.showMessage('role-messages', 'Analysis Instructions must be at least 20 characters long for meaningful criteria', 'error');
            document.getElementById('role-source-instructions').focus();
            return;
        }

        // Check for duplicate role names (excluding current role being edited)
        const duplicateRole = this.roles.find(role =>
            role.name.toLowerCase() === roleName.toLowerCase() &&
            role.id !== this.currentEditingRoleId
        );
        if (duplicateRole) {
            this.showMessage('role-messages', `A role named "${roleName}" already exists. Please choose a different name.`, 'error');
            document.getElementById('role-name').focus();
            return;
        }

        // Convert textarea content to arrays (split by newlines and filter empty lines)
        const mustHaves = mustHavesText ? mustHavesText.split('\n').filter(line => line.trim()) : [];
        const goodToHaves = goodToHavesText ? goodToHavesText.split('\n').filter(line => line.trim()) : [];
        const disqualifiers = disqualifiersText ? disqualifiersText.split('\n').filter(line => line.trim()) : [];

        // Validate that at least some criteria exist (either generated or manually entered)
        if (mustHaves.length === 0 && goodToHaves.length === 0 && disqualifiers.length === 0) {
            this.showMessage('role-messages', 'Please generate criteria using AI or manually enter at least one criterion before saving', 'error');
            return;
        }

        // Show loading state
        const originalText = saveButton.textContent;
        saveButton.textContent = this.currentEditingRoleId ? '⏳ Updating...' : '⏳ Saving...';
        saveButton.disabled = true;
        cancelButton.disabled = true;
        generateButton.disabled = true;

        try {
            const roleData = {
                name: roleName,
                source_instructions: sourceInstructions,
                must_haves: mustHaves,
                good_to_haves: goodToHaves,
                disqualifiers: disqualifiers
            };

            const isEdit = !!this.currentEditingRoleId;
            console.log('[Dashboard] Saving role - isEdit:', isEdit, 'currentEditingRoleId:', this.currentEditingRoleId);
            console.log('[Dashboard] Role data:', roleData);

            if (isEdit) {
                // Update existing role via backend API
                console.log('[Dashboard] Calling updateRole with ID:', this.currentEditingRoleId);
                await apiService.updateRole(this.currentEditingRoleId, roleData);
                console.log('[Dashboard] Role updated successfully');
                this.currentEditingRoleId = null;
                document.getElementById('save-role').textContent = 'Add Role';
                document.getElementById('cancel-edit').classList.add('hidden');
            } else {
                // Create new role via backend API
                console.log('[Dashboard] Calling createRole');
                await apiService.createRole(roleData);
                console.log('[Dashboard] Role created successfully');
            }

            // Reload roles from backend
            this.roles = await apiService.getRoles();
            this.updateRoleDropdown();

            // Clear form
            this.clearRoleForm();

            // Show detailed success message
            const action = isEdit ? 'updated' : 'created';
            const summary = `Role "${roleName}" ${action} with ${mustHaves.length} Must-Haves, ${goodToHaves.length} Good-to-Haves, and ${disqualifiers.length} Disqualifiers`;
            this.showMessage('role-messages', `✅ ${summary}`, 'success');

            this.updateRolesList();
            this.updateRoleSelector();

        } catch (error) {
            console.error('Error saving role:', error);
            const userMessage = error.userMessage || error.message || 'Error saving role to backend. Please try again.';
            this.showMessage('role-messages', userMessage, 'error');
        } finally {
            // Reset button states
            saveButton.textContent = originalText;
            saveButton.disabled = false;
            cancelButton.disabled = false;
            generateButton.disabled = false;
        }
    }

    /**
     * Clear and reset the role form to initial state
     */
    clearRoleForm() {
        // Clear input fields
        document.getElementById('role-name').value = '';
        document.getElementById('role-source-instructions').value = '';
        document.getElementById('must-haves-criteria').value = '';
        document.getElementById('good-to-haves-criteria').value = '';
        document.getElementById('disqualifiers-criteria').value = '';

        // Reset criteria textareas to readonly state with default styling
        const criteriaFields = ['must-haves-criteria', 'good-to-haves-criteria', 'disqualifiers-criteria'];
        criteriaFields.forEach(fieldId => {
            const field = document.getElementById(fieldId);
            field.setAttribute('readonly', 'readonly');
            field.style.backgroundColor = '#f8f9fa';
            field.style.border = '1px solid #cbd5e1';
        });
    }

    editRole(roleId) {
        console.log('[Dashboard] Editing role with ID:', roleId, 'Type:', typeof roleId);

        // Type-safe role lookup (handle both string and number IDs)
        const role = this.roles.find(r => String(r.id) === String(roleId));

        if (!role) {
            console.error('[Dashboard] Role not found with ID:', roleId);
            this.showMessage('role-messages', 'Role not found. Please refresh the page.', 'error');
            return;
        }

        console.log('[Dashboard] Found role:', role);

        // Populate the form fields
        document.getElementById('role-name').value = role.name;

        // Backend returns snake_case, handle both formats
        const sourceInstructions = role.source_instructions || role.sourceInstructions;
        const mustHaves = role.must_haves || role.mustHaves || [];
        const goodToHaves = role.good_to_haves || role.goodToHaves || [];
        const disqualifiers = role.disqualifiers || [];

        if (sourceInstructions) {
            // Populate with backend data
            document.getElementById('role-source-instructions').value = sourceInstructions;
            document.getElementById('must-haves-criteria').value = mustHaves.join('\n');
            document.getElementById('good-to-haves-criteria').value = goodToHaves.join('\n');
            document.getElementById('disqualifiers-criteria').value = disqualifiers.join('\n');

            // Make criteria fields editable
            document.getElementById('must-haves-criteria').removeAttribute('readonly');
            document.getElementById('good-to-haves-criteria').removeAttribute('readonly');
            document.getElementById('disqualifiers-criteria').removeAttribute('readonly');
            document.getElementById('must-haves-criteria').style.backgroundColor = 'white';
            document.getElementById('good-to-haves-criteria').style.backgroundColor = 'white';
            document.getElementById('disqualifiers-criteria').style.backgroundColor = 'white';
        } else {
            // Fallback - populate only the source instructions field
            document.getElementById('role-source-instructions').value = role.analysisPrompt || '';
            // Clear criteria fields
            document.getElementById('must-haves-criteria').value = '';
            document.getElementById('good-to-haves-criteria').value = '';
            document.getElementById('disqualifiers-criteria').value = '';
            // Keep criteria fields readonly until user generates new criteria
            document.getElementById('must-haves-criteria').setAttribute('readonly', 'readonly');
            document.getElementById('good-to-haves-criteria').setAttribute('readonly', 'readonly');
            document.getElementById('disqualifiers-criteria').setAttribute('readonly', 'readonly');
            document.getElementById('must-haves-criteria').style.backgroundColor = '#f8f9fa';
            document.getElementById('good-to-haves-criteria').style.backgroundColor = '#f8f9fa';
            document.getElementById('disqualifiers-criteria').style.backgroundColor = '#f8f9fa';
        }

        // Store the role ID (use the actual backend ID, not the string from HTML)
        this.currentEditingRoleId = role.id;
        console.log('[Dashboard] Set currentEditingRoleId to:', this.currentEditingRoleId, 'Type:', typeof this.currentEditingRoleId);

        document.getElementById('save-role').textContent = 'Update Role';
        document.getElementById('cancel-edit').classList.remove('hidden');

        // Scroll to form
        document.getElementById('role-name').scrollIntoView({ behavior: 'smooth' });
    }

    async deleteRole(roleId) {
        if (!confirm('Are you sure you want to delete this role? This cannot be undone.')) {
            return;
        }

        try {
            // Delete role via backend API
            await apiService.deleteRole(roleId);

            // Reload roles from backend
            this.roles = await apiService.getRoles();

            this.showMessage('role-messages', 'Role deleted successfully', 'success');
            this.updateRolesList();
            this.updateRoleDropdown();
            this.updateRoleSelector();
        } catch (error) {
            console.error('Error deleting role:', error);
            this.showMessage('role-messages', 'Error deleting role', 'error');
        }
    }

    cancelRoleEdit() {
        this.currentEditingRoleId = null;

        // Clear and reset form using the centralized function
        this.clearRoleForm();

        // Reset button states
        document.getElementById('save-role').textContent = 'Add Role';
        document.getElementById('cancel-edit').classList.add('hidden');

        // Clear any error messages
        document.getElementById('role-messages').innerHTML = '';
    }

    updateRolesList() {
        const rolesList = document.getElementById('roles-list');

        if (this.roles.length === 0) {
            rolesList.innerHTML = '<div class="empty-state">No roles configured. Add your first role above.</div>';
            return;
        }

        const rolesHTML = this.roles.map(role => `
            <div class="role-item">
                <div class="role-header">
                    <div class="role-name">${this.escapeHtml(role.name)}</div>
                    <div class="role-actions">
                        <button class="btn-secondary" data-action="edit" data-role-id="${role.id}">Edit</button>
                        <button class="btn-danger" data-action="delete" data-role-id="${role.id}">Delete</button>
                    </div>
                </div>
            </div>
        `).join('');

        rolesList.innerHTML = rolesHTML;
    }

    updateRoleSelector() {
        // Alias for updateRoleDropdown for consistency
        this.updateRoleDropdown();
    }

    updateRoleDropdown() {
        const roleSelect = document.getElementById('role-select');
        if (!roleSelect) return;

        // Keep current selection if exists, prioritize stored selectedRoleId
        const currentValue = this.selectedRoleId || roleSelect.value;

        roleSelect.innerHTML = '<option value="">Select a role...</option>';

        this.roles.forEach(role => {
            const option = document.createElement('option');
            option.value = String(role.id); // Ensure value is always a string
            option.textContent = role.name;
            roleSelect.appendChild(option);
        });

        // Restore selection with proper type conversion (handle both string and number IDs)
        if (currentValue) {
            const stringValue = String(currentValue);
            const roleExists = this.roles.some(r => String(r.id) === stringValue);
            if (roleExists) {
                roleSelect.value = stringValue; // Ensure we're setting a string value
                // Also update the displayed criteria if role changed
                this.displaySelectedRoleCriteria(currentValue);
            }
        }
    }



    updateQueueDisplay() {
        // Queue section has been removed - this function is now a no-op
        // Queue information is now displayed only in the Analysis Progress section
    }

    getStatusDisplay(status) {
        const statusMap = {
            'pending_parse': 'Queued (Parse)',
            'parsing': 'Parsing PDF...',
            'pending_analysis': 'Queued (Analysis)',
            'processing': 'Analyzing...',
            'pending': 'Queued', // Legacy status
            'analyzing': 'Processing...', // Legacy status
            'failed': 'Failed'
        };

        return statusMap[status] || status;
    }

    isItemBeingProcessed(status) {
        return ['parsing', 'processing', 'analyzing'].includes(status);
    }

    categorizeStageError(errorMessage, status) {
        const stage = this.getFailedStage(status);

        if (stage === 'Parse') {
            if (errorMessage.includes('LlamaParse')) {
                return `PDF parsing failed: ${errorMessage}`;
            } else if (errorMessage.includes('API key')) {
                return 'LlamaParse API key issue - check settings';
            } else {
                return `Parse stage error: ${errorMessage}`;
            }
        } else if (stage === 'Analysis') {
            if (errorMessage.includes('OpenAI')) {
                return `OpenAI analysis failed: ${errorMessage}`;
            } else if (errorMessage.includes('API key')) {
                return 'OpenAI API key issue - check settings';
            } else if (errorMessage.includes('rate limit')) {
                return 'OpenAI rate limit exceeded - try reducing concurrency';
            } else {
                return `Analysis stage error: ${errorMessage}`;
            }
        }

        return errorMessage; // Fallback to original error
    }

    getFailedStage(status) {
        if (['pending_parse', 'parsing'].includes(status)) {
            return 'Parse';
        } else if (['pending_analysis', 'processing'].includes(status)) {
            return 'Analysis';
        }
        return 'Unknown';
    }

    async deleteQueueItem(itemId) {
        if (!confirm('Are you sure you want to remove this profile from the queue?')) {
            return;
        }

        try {
            // Find and remove the item
            const itemIndex = this.analysisQueue.findIndex(item => item.id === itemId);
            if (itemIndex !== -1) {
                this.analysisQueue.splice(itemIndex, 1);
                await chrome.storage.local.set({ analysisQueue: this.analysisQueue });
                this.updateQueueDisplay();
                console.log('[Dashboard] Queue item deleted:', itemId);
            } else {
                console.warn('[Dashboard] Queue item not found for deletion:', itemId);
            }
        } catch (error) {
            console.error('[Dashboard] Error deleting queue item:', error);
            alert('Error removing profile from queue');
        }
    }


    async handleBackgroundMessage(message, sender, sendResponse) {
        console.log('[Dashboard] Processing message:', message.type);

        try {
            switch (message.type) {
                case 'ANALYSIS_COMPLETE':
                    console.log('[Dashboard] Handling analysis complete:', message.data?.candidateName, message.data?.queueItemId);
                    await this.handleAnalysisResult(message.data);
                    break;

                case 'ANALYSIS_ERROR':
                    console.log('[Dashboard] Handling analysis error:', message.data?.queueItemId, message.data?.error);
                    await this.handleAnalysisError(message.data);
                    break;

                case 'RESUME_DOWNLOAD_COMPLETE':
                    console.log('[Dashboard] Handling resume download complete:', message.data?.candidateName);
                    await this.handleResumeDownloadComplete(message.data);
                    break;

                case 'LINKEDIN_SCRAPING_PROGRESS':
                    console.log('[Dashboard] LinkedIn scraping progress:', message.status, message.data);
                    this.handleLinkedInProgress(message.status, message.data);
                    break;

                case 'LINKEDIN_PROFILE_SUBMITTED':
                    console.log('[Dashboard] LinkedIn profile submitted:', message.data);
                    this.showNotification(`Submitted ${message.data.name} for analysis`, 'success');
                    break;

                case 'LINKEDIN_PROFILE_ERROR':
                    console.log('[Dashboard] LinkedIn profile error:', message.data);
                    this.showNotification(`Error analyzing ${message.data.name}: ${message.data.error}`, 'error');
                    break;

                default:
                    console.warn('[Dashboard] Unknown message type:', message.type);
            }

            console.log('[Dashboard] Message processed successfully');
            sendResponse({ success: true });
        } catch (error) {
            console.error('[Dashboard] Error processing message:', error);
            sendResponse({ success: false, error: error.message });
        }
    }

    async handleAnalysisResult(resultData) {
        console.log('[Dashboard] Processing analysis result:', {
            queueItemId: resultData.queueItemId,
            candidateName: resultData.candidateName,
            currentQueueLength: this.analysisQueue.length,
            currentResultsLength: this.analysisResults.length
        });

        // Background script already moved item from queue to results in storage
        // We just need to ensure our local state is current and avoid duplicate storage writes

        console.log('[Dashboard] Analysis complete notification received');

        // Check if result already exists (background script may have added it)
        const existingResult = this.analysisResults.find(r => r.queueItemId === resultData.queueItemId);
        if (existingResult) {
            console.log('[Dashboard] Result already exists in storage, skipping duplicate');
            return;
        }

        // Parse verdict from analysis text  
        const verdictMatch = resultData.analysis.match(/FINAL VERDICT:\s*(PASS|FAIL)/i);
        const verdict = verdictMatch ? verdictMatch[1].toUpperCase() : 'UNKNOWN';
        console.log('[Dashboard] Parsed verdict:', verdict);

        // Add verdict to result data
        resultData.verdict = verdict;

        console.log('[Dashboard] Adding result to local state');
        this.analysisResults.push(resultData);

        // Update UI (storage listener will handle this, but update immediately for responsiveness)
        console.log('[Dashboard] Updating UI displays...');
        this.updateQueueDisplay();
        this.updateResultsDisplay().catch(error => console.error('[Dashboard] Error updating results display:', error));
        this.updateProgressDashboard();
        console.log('[Dashboard] UI updated successfully');
    }

    async handleAnalysisError(errorData) {
        // FIX: The storage listener is the source of truth for UI updates.
        // This function's only purpose now is to log that the event was received.
        console.log(`[Dashboard] Received ANALYSIS_ERROR notification for item ${errorData.queueItemId}. UI will update via storage listener.`);
    }

    async handleResumeDownloadComplete(downloadData) {
        try {
            console.log('[Dashboard] Processing resume download completion:', {
                candidateName: downloadData.candidateName,
                localPath: downloadData.localResumePath
            });

            // Refresh the results display to show the new RESUME link
            this.updateResultsDisplay().catch(error => console.error('[Dashboard] Error updating results display:', error));

            console.log('[Dashboard] Results refreshed for resume download completion');
        } catch (error) {
            console.error('[Dashboard] Error handling resume download completion:', error);
        }
    }

    async toggleResultCard(cardId, headerElement) {
        const cardBody = document.getElementById(cardId);
        const toggleIcon = headerElement.querySelector('.toggle-icon');

        if (cardBody && toggleIcon) {
            const isExpanding = cardBody.style.display === 'none' || cardBody.style.display === '';

            if (isExpanding) {
                // Extract index from cardId (format: "result-card-0")
                const index = parseInt(cardId.split('-')[2]);
                const result = this.analysisResults[index];

                // Fetch full analysis details if not already loaded
                if (result && !result._fullDetailsLoaded) {
                    try {
                        console.log(`[Dashboard] Fetching full analysis details for analysis ID: ${result.id}`);

                        // Show loading indicator
                        cardBody.innerHTML = '<div style="padding: 24px; text-align: center; color: #6c757d;"><div style="display: inline-block; width: 20px; height: 20px; border: 3px solid #e9ecef; border-top-color: #6366f1; border-radius: 50%; animation: spin 1s linear infinite;"></div><p style="margin-top: 12px;">Loading full analysis details...</p></div>';
                        cardBody.style.display = 'block';
                        toggleIcon.textContent = '▼';

                        // Fetch full analysis from backend
                        const fullAnalysis = await apiService.getAnalysisDetails(result.id);

                        // Transform backend response to expected format
                        // Backend returns: must_haves, good_to_haves, disqualifiers, key_findings (already parsed arrays)
                        // Frontend expects: fullAnalysisJson with mustHaves, goodToHaves, etc. (camelCase)
                        result.fullAnalysisJson = {
                            evaluationSummary: fullAnalysis.evaluation_summary || '',
                            mustHaves: fullAnalysis.must_haves || [],
                            goodToHaves: fullAnalysis.good_to_haves || [],
                            disqualifiers: fullAnalysis.disqualifiers || [],
                            keyFindings: fullAnalysis.key_findings || [],
                            missingKeywords: fullAnalysis.missing_keywords || []
                        };

                        // Also update the summary-level fields if they're in the response
                        if (fullAnalysis.email) result.email = fullAnalysis.email;
                        if (fullAnalysis.phone) result.phone = fullAnalysis.phone;
                        if (fullAnalysis.evaluation_summary) result.evaluationSummary = fullAnalysis.evaluation_summary;
                        if (fullAnalysis.resume_pdf_url) result.resumePdfUrl = fullAnalysis.resume_pdf_url;
                        if (fullAnalysis.profile_url) result.profileUrl = fullAnalysis.profile_url;

                        result._fullDetailsLoaded = true;

                        console.log(`[Dashboard] Full analysis details loaded for ${result.candidateName}`);

                        // Re-render just this card with the full details
                        await this.updateResultsDisplay();

                        // Keep it expanded after re-render
                        const updatedCardBody = document.getElementById(cardId);
                        if (updatedCardBody) {
                            updatedCardBody.style.display = 'block';
                        }

                    } catch (error) {
                        console.error('[Dashboard] Error fetching full analysis details:', error);
                        cardBody.innerHTML = `
                            <div style="padding: 24px; text-align: center; color: #dc2626;">
                                <p><strong>⚠️ Error Loading Details</strong></p>
                                <p style="font-size: 14px; color: #6c757d;">${error.message || 'Failed to fetch analysis details'}</p>
                            </div>
                        `;
                        cardBody.style.display = 'block';
                        toggleIcon.textContent = '▼';
                    }
                } else {
                    // Already loaded, just expand
                    cardBody.style.display = 'block';
                    toggleIcon.textContent = '▼';
                }
            } else {
                // Collapse
                cardBody.style.display = 'none';
                toggleIcon.textContent = '▶';
            }
        }
    }

    /**
     * Toggle candidate card in Candidate DB tab and load full analysis details
     */
    async toggleCandidateCard(cardId, headerElement) {
        const cardBody = document.getElementById(cardId);
        const toggleIcon = headerElement.querySelector('.toggle-icon');

        if (cardBody && toggleIcon) {
            const isExpanding = cardBody.style.display === 'none' || cardBody.style.display === '';

            if (isExpanding) {
                // Extract userId and index from cardId (format: "candidate-card-USERID-INDEX")
                const parts = cardId.split('-');
                const index = parseInt(parts[parts.length - 1]);
                const candidate = this.groupedCandidates[index];

                if (!candidate) {
                    console.error('[Dashboard] Candidate not found for card:', cardId);
                    return;
                }

                const latest = candidate.latestAnalysis;

                // Fetch full analysis details if not already loaded
                if (latest && !latest._fullDetailsLoaded) {
                    try {
                        console.log(`[Dashboard] Fetching full analysis details for candidate: ${candidate.userName}, analysis ID: ${latest.id}`);

                        // Show loading indicator
                        cardBody.innerHTML = `
                            <div style="padding: 24px; text-align: center; color: #6c757d;">
                                <div style="display: inline-block; width: 20px; height: 20px; border: 3px solid #e9ecef; border-top-color: #6366f1; border-radius: 50%; animation: spin 1s linear infinite;"></div>
                                <p style="margin-top: 12px;">Loading full analysis details...</p>
                            </div>
                        `;
                        cardBody.style.display = 'block';
                        toggleIcon.textContent = '▼';

                        // Fetch full analysis from backend
                        const fullAnalysis = await apiService.getAnalysisDetails(latest.id);

                        // Store full details in the candidate object
                        latest.fullAnalysisJson = {
                            evaluationSummary: fullAnalysis.evaluation_summary || '',
                            mustHaves: fullAnalysis.must_haves || [],
                            goodToHaves: fullAnalysis.good_to_haves || [],
                            disqualifiers: fullAnalysis.disqualifiers || [],
                            keyFindings: fullAnalysis.key_findings || [],
                            missingKeywords: fullAnalysis.missing_keywords || []
                        };

                        // Update candidate info if available from full analysis
                        if (fullAnalysis.email && !candidate.email) candidate.email = fullAnalysis.email;
                        if (fullAnalysis.phone && !candidate.phone) candidate.phone = fullAnalysis.phone;
                        if (fullAnalysis.resume_pdf_url && !latest.resumePdfUrl) latest.resumePdfUrl = fullAnalysis.resume_pdf_url;
                        if (fullAnalysis.profile_url && !candidate.profileUrl) candidate.profileUrl = fullAnalysis.profile_url;

                        latest._fullDetailsLoaded = true;

                        console.log(`[Dashboard] Full analysis details loaded for ${candidate.userName}`);

                        // Render the detailed analysis content
                        cardBody.innerHTML = this.renderCandidateDetailedAnalysis(candidate, latest);

                    } catch (error) {
                        console.error('[Dashboard] Error fetching full analysis details:', error);
                        cardBody.innerHTML = `
                            <div style="padding: 24px; text-align: center; color: #dc2626;">
                                <p><strong>⚠️ Error Loading Details</strong></p>
                                <p style="font-size: 14px; color: #6c757d;">${error.message || 'Failed to fetch analysis details'}</p>
                            </div>
                        `;
                        cardBody.style.display = 'block';
                        toggleIcon.textContent = '▼';
                    }
                } else if (latest && latest._fullDetailsLoaded) {
                    // Already loaded, just render and expand
                    cardBody.innerHTML = this.renderCandidateDetailedAnalysis(candidate, latest);
                    cardBody.style.display = 'block';
                    toggleIcon.textContent = '▼';
                } else {
                    // No analysis available
                    cardBody.innerHTML = '<div class="empty-state">No analysis details available.</div>';
                    cardBody.style.display = 'block';
                    toggleIcon.textContent = '▼';
                }
            } else {
                // Collapse
                cardBody.style.display = 'none';
                toggleIcon.textContent = '▶';
            }
        }
    }

    /**
     * Toggle analysis card in Candidate DB tab (for individual analyses, not grouped)
     */
    async toggleAnalysisCard(cardId, analysisId, headerElement) {
        const cardBody = document.getElementById(cardId);
        const toggleIcon = headerElement.querySelector('.toggle-icon');

        if (cardBody && toggleIcon) {
            const isExpanding = cardBody.style.display === 'none' || cardBody.style.display === '';

            if (isExpanding) {
                // Find the analysis in filteredAnalyses
                const analysis = this.filteredAnalyses.find(a => a.id == analysisId);

                if (!analysis) {
                    console.error('[Dashboard] Analysis not found for card:', cardId, analysisId);
                    return;
                }

                // Fetch full analysis details if not already loaded
                if (!analysis._fullDetailsLoaded) {
                    try {
                        console.log(`[Dashboard] Fetching full analysis details for: ${analysis.userName}, analysis ID: ${analysis.id}`);

                        // Show loading indicator
                        cardBody.innerHTML = `
                            <div style="padding: 24px; text-align: center; color: #6c757d;">
                                <div style="display: inline-block; width: 20px; height: 20px; border: 3px solid #e9ecef; border-top-color: #6366f1; border-radius: 50%; animation: spin 1s linear infinite;"></div>
                                <p style="margin-top: 12px;">Loading full analysis details...</p>
                            </div>
                        `;
                        cardBody.style.display = 'block';
                        toggleIcon.textContent = '▼';

                        // Fetch full analysis from backend
                        const fullAnalysis = await apiService.getAnalysisDetails(analysis.id);

                        // Store full details in the analysis object
                        analysis.fullAnalysis = {
                            evaluationSummary: fullAnalysis.evaluation_summary || '',
                            mustHaves: fullAnalysis.must_haves || [],
                            goodToHaves: fullAnalysis.good_to_haves || [],
                            disqualifiers: fullAnalysis.disqualifiers || [],
                            keyFindings: fullAnalysis.key_findings || [],
                            missingKeywords: fullAnalysis.missing_keywords || []
                        };

                        // Update analysis info if available from full analysis
                        if (fullAnalysis.email && !analysis.email) analysis.email = fullAnalysis.email;
                        if (fullAnalysis.phone && !analysis.phone) analysis.phone = fullAnalysis.phone;
                        if (fullAnalysis.resume_pdf_url && !analysis.resumePdfUrl) analysis.resumePdfUrl = fullAnalysis.resume_pdf_url;
                        if (fullAnalysis.profile_url && !analysis.profileUrl) analysis.profileUrl = fullAnalysis.profile_url;

                        analysis._fullDetailsLoaded = true;

                        console.log(`[Dashboard] Full analysis details loaded for ${analysis.userName}`);

                        // Render the detailed analysis content
                        cardBody.innerHTML = this.renderAnalysisDetailedContent(analysis);

                    } catch (error) {
                        console.error('[Dashboard] Error fetching full analysis details:', error);
                        cardBody.innerHTML = `
                            <div style="padding: 24px; text-align: center; color: #dc2626;">
                                <p><strong>Error Loading Details</strong></p>
                                <p style="font-size: 14px; color: #6c757d;">${error.message || 'Failed to fetch analysis details'}</p>
                            </div>
                        `;
                        cardBody.style.display = 'block';
                        toggleIcon.textContent = '▼';
                    }
                } else {
                    // Already loaded, just render and expand
                    cardBody.innerHTML = this.renderAnalysisDetailedContent(analysis);
                    cardBody.style.display = 'block';
                    toggleIcon.textContent = '▼';
                }
            } else {
                // Collapse
                cardBody.style.display = 'none';
                toggleIcon.textContent = '▶';
            }
        }
    }

    /**
     * Render detailed content for individual analysis card
     */
    renderAnalysisDetailedContent(analysis) {
        const analysisData = analysis.fullAnalysis;

        if (!analysisData) {
            return '<div class="empty-state">Analysis details not available.</div>';
        }

        return `
            <!-- Analysis Info Section -->
            <div style="
                padding: 24px;
                background: linear-gradient(135deg, #f8fafc 0%, #ffffff 100%);
                border-bottom: 2px solid #e2e8f0;
            ">
                <!-- Stats Bar -->
                <div style="
                    display: flex;
                    gap: 24px;
                    margin-bottom: 20px;
                    padding: 16px;
                    background: white;
                    border-radius: 10px;
                    box-shadow: 0 1px 3px rgba(0,0,0,0.08);
                    flex-wrap: wrap;
                    align-items: center;
                ">
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <span style="font-size: 20px;">🎯</span>
                        <div>
                            <div style="font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;">Role</div>
                            <div style="font-size: 14px; font-weight: 700; color: #1e293b;">${this.escapeHtml(analysis.roleName || 'Unknown')}</div>
                        </div>
                    </div>
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <span style="font-size: 20px;">👤</span>
                        <div>
                            <div style="font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;">Analyzed By</div>
                            <div style="font-size: 14px; font-weight: 600; color: #1e293b;">${this.escapeHtml(analysis.performedBy || 'Unknown')}</div>
                        </div>
                    </div>
                    <div style="margin-left: auto; text-align: right;">
                        <div style="font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;">Analysis Date</div>
                        <div style="font-size: 13px; font-weight: 600; color: #1e293b;">
                            ${new Date(analysis.analysisDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                            <span style="color: #64748b; font-weight: 400;">${new Date(analysis.analysisDate).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                    </div>
                </div>

                <!-- Actions -->
                <div style="display: flex; gap: 12px; flex-wrap: wrap;">
                    ${analysis.profileUrl ? `
                        <a href="${this.escapeHtml(analysis.profileUrl)}" target="_blank" class="analysis-action-btn">
                            🔗 View Profile
                        </a>
                    ` : ''}
                    ${analysis.resumePdfUrl ? `
                        <a href="${this.escapeHtml(analysis.resumePdfUrl)}" target="_blank" class="analysis-action-btn">
                            📄 View Resume
                        </a>
                    ` : ''}
                </div>
            </div>

            <!-- Analysis Content -->
            <div style="padding: 24px;">
                ${this.renderAnalysisContent(analysisData)}
            </div>
        `;
    }

    /**
     * Render detailed analysis content for Candidate DB card
     * @deprecated Use renderAnalysisDetailedContent for individual analyses
     */
    renderCandidateDetailedAnalysis(candidate, latest) {
        const rolesArray = Array.from(candidate.roles);
        const analysisData = latest.fullAnalysisJson;

        if (!analysisData) {
            return '<div class="empty-state">Analysis details not available.</div>';
        }

        return `
            <!-- Candidate Info Section -->
            <div style="
                padding: 24px;
                background: linear-gradient(135deg, #f8fafc 0%, #ffffff 100%);
                border-bottom: 2px solid #e2e8f0;
            ">
                <!-- Stats Bar -->
                <div style="
                    display: flex;
                    gap: 24px;
                    margin-bottom: 20px;
                    padding: 16px;
                    background: white;
                    border-radius: 10px;
                    box-shadow: 0 1px 3px rgba(0,0,0,0.08);
                    flex-wrap: wrap;
                    align-items: center;
                ">
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <span style="font-size: 20px;">📊</span>
                        <div>
                            <div style="font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;">Analyses</div>
                            <div style="font-size: 18px; font-weight: 700; color: #1e293b;">${candidate.totalAnalyses}</div>
                        </div>
                    </div>
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <span style="font-size: 20px;">🎯</span>
                        <div>
                            <div style="font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;">Roles</div>
                            <div style="font-size: 18px; font-weight: 700; color: #1e293b;">${rolesArray.length}</div>
                        </div>
                    </div>
                    <div style="flex: 1; min-width: 200px; display: flex; align-items: center; gap: 8px;">
                        <span style="font-size: 20px;">👤</span>
                        <div style="flex: 1;">
                            <div style="font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;">Analyzed By</div>
                            <div style="font-size: 14px; font-weight: 600; color: #1e293b;">${this.escapeHtml(latest.performedBy)}</div>
                        </div>
                    </div>
                    <div style="margin-left: auto; text-align: right;">
                        <div style="font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;">Analysis Date</div>
                        <div style="font-size: 13px; font-weight: 600; color: #1e293b;">
                            ${new Date(latest.analysisDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                            <span style="color: #64748b; font-weight: 400;">${new Date(latest.analysisDate).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                    </div>
                </div>

                <!-- Roles Badges -->
                <div style="margin-bottom: 20px;">
                    <div style="
                        font-size: 11px;
                        color: #64748b;
                        text-transform: uppercase;
                        letter-spacing: 0.05em;
                        margin-bottom: 10px;
                        font-weight: 600;
                    ">Analyzed for Roles</div>
                    <div style="display: flex; flex-wrap: wrap; gap: 10px;">
                        ${rolesArray.map(role => `
                            <span style="
                                background: linear-gradient(135deg, #dbeafe 0%, #bfdbfe 100%);
                                color: #1e40af;
                                padding: 8px 16px;
                                border-radius: 8px;
                                font-size: 13px;
                                font-weight: 600;
                                border: 1px solid #93c5fd;
                                box-shadow: 0 1px 2px rgba(59, 130, 246, 0.1);
                            ">
                                ${this.escapeHtml(role)}
                            </span>
                        `).join('')}
                    </div>
                </div>

                <!-- Actions -->
                <div style="display: flex; gap: 12px; flex-wrap: wrap;">
                    <button onclick="dashboard.viewCandidateHistory('${candidate.userId}')"
                        style="
                            padding: 12px 24px;
                            font-size: 14px;
                            font-weight: 600;
                            background: linear-gradient(135deg, #6366f1 0%, #4f46e5 100%);
                            color: white;
                            border: none;
                            border-radius: 8px;
                            cursor: pointer;
                            box-shadow: 0 2px 4px rgba(99, 102, 241, 0.3);
                            transition: all 0.2s ease;
                        "
                        onmouseenter="this.style.transform='translateY(-1px)'; this.style.boxShadow='0 4px 8px rgba(99, 102, 241, 0.4)'"
                        onmouseleave="this.style.transform='translateY(0)'; this.style.boxShadow='0 2px 4px rgba(99, 102, 241, 0.3)'">
                        📊 View Full History (${candidate.totalAnalyses})
                    </button>
                    <a href="${this.escapeHtml(candidate.profileUrl)}" target="_blank"
                        style="
                            padding: 12px 24px;
                            font-size: 14px;
                            font-weight: 600;
                            background: white;
                            color: #475569;
                            border: 2px solid #cbd5e1;
                            border-radius: 8px;
                            text-decoration: none;
                            display: inline-flex;
                            align-items: center;
                            gap: 8px;
                            transition: all 0.2s ease;
                        "
                        onmouseenter="this.style.borderColor='#6366f1'; this.style.color='#6366f1'"
                        onmouseleave="this.style.borderColor='#cbd5e1'; this.style.color='#475569'">
                        🔗 View Naukri Profile
                    </a>
                    ${latest.resumePdfUrl ? `
                        <a href="${this.escapeHtml(latest.resumePdfUrl)}" target="_blank"
                            style="
                                padding: 12px 24px;
                                font-size: 14px;
                                font-weight: 600;
                                background: linear-gradient(135deg, #10b981 0%, #059669 100%);
                                color: white;
                                border: none;
                                border-radius: 8px;
                                text-decoration: none;
                                display: inline-flex;
                                align-items: center;
                                gap: 8px;
                                box-shadow: 0 2px 4px rgba(16, 185, 129, 0.3);
                                transition: all 0.2s ease;
                            "
                            onmouseenter="this.style.transform='translateY(-1px)'; this.style.boxShadow='0 4px 8px rgba(16, 185, 129, 0.4)'"
                            onmouseleave="this.style.transform='translateY(0)'; this.style.boxShadow='0 2px 4px rgba(16, 185, 129, 0.3)'">
                            📄 View Resume
                        </a>
                    ` : `
                        <span style="
                            padding: 12px 24px;
                            font-size: 14px;
                            font-weight: 500;
                            color: #94a3b8;
                            background: #f1f5f9;
                            border-radius: 8px;
                            border: 1px dashed #cbd5e1;
                        ">
                            📄 Resume Not Available
                        </span>
                    `}
                </div>
            </div>

            <!-- Analysis Details -->
            <div style="padding: 24px;">
                ${analysisData.evaluationSummary ? `
                    <div style="
                        background: linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%);
                        border-left: 4px solid #0ea5e9;
                        border-radius: 10px;
                        padding: 20px;
                        margin-bottom: 24px;
                        box-shadow: 0 1px 3px rgba(14, 165, 233, 0.1);
                    ">
                        <h4 style="
                            color: #0369a1;
                            margin: 0 0 12px 0;
                            font-size: 16px;
                            font-weight: 700;
                            display: flex;
                            align-items: center;
                            gap: 8px;
                        ">
                            <span style="font-size: 20px;">📋</span>
                            Evaluation Summary
                        </h4>
                        <p style="color: #334155; font-size: 14px; line-height: 1.7; margin: 0;">${this.escapeHtml(analysisData.evaluationSummary)}</p>
                    </div>
                ` : ''}

                ${analysisData.keyFindings && analysisData.keyFindings.length > 0 ? `
                    <div style="
                        background: linear-gradient(135deg, #fefce8 0%, #fef9c3 100%);
                        border-left: 4px solid #eab308;
                        border-radius: 10px;
                        padding: 20px;
                        margin-bottom: 24px;
                        box-shadow: 0 1px 3px rgba(234, 179, 8, 0.1);
                    ">
                        <h4 style="
                            color: #a16207;
                            margin: 0 0 12px 0;
                            font-size: 16px;
                            font-weight: 700;
                            display: flex;
                            align-items: center;
                            gap: 8px;
                        ">
                            <span style="font-size: 20px;">🔍</span>
                            Key Findings
                        </h4>
                        <ul style="color: #334155; font-size: 14px; line-height: 1.7; margin: 0; padding-left: 24px;">
                            ${analysisData.keyFindings.map(finding => `<li style="margin-bottom: 6px;">${this.escapeHtml(finding)}</li>`).join('')}
                        </ul>
                    </div>
                ` : ''}

                ${this.renderDisqualifiers(analysisData.disqualifiers)}
                ${this.renderCriteria(analysisData.mustHaves, '🎯 Must-Haves', '#dc2626')}
                ${this.renderCriteria(analysisData.goodToHaves, '⭐ Good-to-Haves', '#059669')}

                ${analysisData.missingKeywords && analysisData.missingKeywords.length > 0 ? `
                    <div style="
                        background: linear-gradient(135deg, #fef3c7 0%, #fde68a 100%);
                        border-left: 4px solid #f59e0b;
                        border-radius: 10px;
                        padding: 20px;
                        margin-bottom: 24px;
                        box-shadow: 0 1px 3px rgba(245, 158, 11, 0.1);
                    ">
                        <h4 style="
                            color: #92400e;
                            margin: 0 0 12px 0;
                            font-size: 16px;
                            font-weight: 700;
                            display: flex;
                            align-items: center;
                            gap: 8px;
                        ">
                            <span style="font-size: 20px;">⚠️</span>
                            Missing Keywords
                        </h4>
                        <div style="display: flex; flex-wrap: wrap; gap: 10px;">
                            ${analysisData.missingKeywords.map(keyword => `
                                <span style="
                                    background: white;
                                    color: #92400e;
                                    padding: 6px 14px;
                                    border-radius: 8px;
                                    font-size: 13px;
                                    font-weight: 600;
                                    border: 1px solid #f59e0b;
                                    box-shadow: 0 1px 2px rgba(245, 158, 11, 0.1);
                                ">
                                    ${this.escapeHtml(keyword)}
                                </span>
                            `).join('')}
                        </div>
                    </div>
                ` : ''}
            </div>
        `;
    }

    /**
     * Render a score bar visualization for criteria scoring (1-5)
     */
    renderScoreBar(score) {
        const numScore = parseInt(score) || 0;
        const maxScore = 5;
        const percentage = (numScore / maxScore) * 100;

        // Color coding: Red (1-2), Yellow (3), Green (4-5)
        let color = '#dc3545'; // Red
        if (numScore >= 4) color = '#28a745'; // Green
        else if (numScore === 3) color = '#ffc107'; // Yellow

        return `
            <div class="score-bar-container">
                <div class="score-bar">
                    <div class="score-bar-fill" style="width: ${percentage}%; background: ${color};"></div>
                </div>
                <span class="score-text" style="color: ${color};">${numScore}/5</span>
            </div>
        `;
    }

    /**
     * Render a list of criteria with scores and reasoning
     */
    renderCriteria(criteriaList, title, titleColor = '#2c3e50') {
        if (!criteriaList || criteriaList.length === 0) {
            return '';
        }

        const criteriaItems = criteriaList.map(item => {
            // Backend returns 'requirement', frontend was using 'criterion'
            const requirement = item.requirement || item.criterion || 'N/A';
            // Backend returns 'evidence', frontend was using 'reasoning'
            const evidence = item.evidence || item.reasoning || 'No evidence provided';

            return `
                <div class="criteria-item-container">
                    <div class="criteria-header">
                        <div class="criteria-content">
                            <strong class="criteria-title-text">${this.escapeHtml(requirement)}</strong>
                        </div>
                        ${item.score !== undefined ? this.renderScoreBar(item.score) : ''}
                    </div>
                    <div class="criteria-reasoning">
                        ${this.escapeHtml(evidence)}
                    </div>
                </div>
            `;
        }).join('');

        return `
            <div class="criteria-section-container">
                <h4 class="criteria-section-title" style="color: ${titleColor}; border-bottom-color: ${titleColor};">${title}</h4>
                ${criteriaItems}
            </div>
        `;
    }

    /**
     * Render disqualifiers section with special red styling
     */
    renderDisqualifiers(disqualifiers) {
        if (!disqualifiers || disqualifiers.length === 0) {
            return '';
        }

        // Backend returns 'present' field, frontend was using 'isPresent'
        const hasDisqualifiers = disqualifiers.some(d => (d.present === true || d.isPresent === true));
        const borderColor = hasDisqualifiers ? '#dc3545' : '#28a745';
        const backgroundColor = hasDisqualifiers ? '#f8d7da' : '#d4edda';

        const disqualifierItems = disqualifiers.map(item => {
            // Support both 'present' (new) and 'isPresent' (legacy)
            const isPresent = (item.present === true || item.isPresent === true);
            const statusIcon = isPresent ? '❌' : '✅';
            const statusColor = isPresent ? '#dc3545' : '#28a745';
            const statusText = isPresent ? 'PRESENT (DISQUALIFIED)' : 'NOT PRESENT';

            // Backend returns 'requirement', frontend was using 'criterion'
            const requirement = item.requirement || item.criterion || 'N/A';
            // Backend returns 'evidence', frontend was using 'reasoning'
            const evidence = item.evidence || item.reasoning || 'No evidence provided';

            return `
                <div style="
                    background: white;
                    border: 1px solid ${statusColor};
                    border-radius: 6px;
                    padding: 12px;
                    margin-bottom: 8px;
                ">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px;">
                        <div style="flex: 1;">
                            <strong style="color: #2c3e50; font-size: 14px;">${this.escapeHtml(requirement)}</strong>
                        </div>
                        <div style="
                            display: flex;
                            align-items: center;
                            gap: 6px;
                            color: ${statusColor};
                            font-weight: 600;
                            font-size: 12px;
                        ">
                            ${statusIcon} ${statusText}
                        </div>
                    </div>
                    <div style="color: #6c757d; font-size: 13px; line-height: 1.4;">
                        ${this.escapeHtml(evidence)}
                    </div>
                </div>
            `;
        }).join('');

        return `
            <div style="
                margin-bottom: 20px;
                padding: 16px;
                background: ${backgroundColor};
                border: 2px solid ${borderColor};
                border-radius: 8px;
            ">
                <h4 style="
                    color: ${borderColor};
                    margin: 0 0 12px 0;
                    font-size: 16px;
                    font-weight: 600;
                    display: flex;
                    align-items: center;
                    gap: 8px;
                ">
                    🚨 Disqualifiers ${hasDisqualifiers ? '(CRITICAL ISSUES FOUND)' : '(CLEAR)'}
                </h4>
                ${disqualifierItems}
            </div>
        `;
    }

    async updateResultsDisplay() {
        const resultsContent = document.getElementById('results-content');
        const resultsActions = document.getElementById('results-actions');

        if (this.analysisResults.length === 0) {
            resultsContent.innerHTML = '<div class="empty-state">No analysis results yet.</div>';
            resultsActions.style.display = 'none';
            return;
        }

        resultsActions.style.display = 'flex';

        // Save expanded state before re-rendering
        const expandedCards = new Set();
        const existingCards = resultsContent.querySelectorAll('.result-card-body');
        existingCards.forEach((cardBody) => {
            if (cardBody.style.display === 'block') {
                expandedCards.add(cardBody.id);
                console.log('[Dashboard] Saving expanded state for card:', cardBody.id);
            }
        });

        const resultsHTML = await Promise.all(this.analysisResults.map(async (result, index) => {
            const cardId = `result-card-${index}`;

            // Check if this card should be expanded
            const isExpanded = expandedCards.has(cardId);
            const toggleIcon = isExpanded ? '▼' : '▶';
            const bodyDisplay = isExpanded ? 'block' : 'none';

            // Handle analysis data - use full details if loaded, otherwise show summary only
            let analysisData = null;
            let showPlaceholder = false;

            if (result._fullDetailsLoaded && result.fullAnalysisJson) {
                // Full analysis details have been loaded from backend
                analysisData = result.fullAnalysisJson;
            } else if (!result._fullDetailsLoaded) {
                // Full details not loaded yet - show placeholder message
                showPlaceholder = true;
            }

            // Format overall score: show as "X.X/5" or "N/A" (without /5)
            const overallScore = result.overallScore != null ? result.overallScore : null;
            const scoreDisplay = overallScore != null ? `${Number(overallScore).toFixed(1)}/5` : 'N/A';

            // Use pre-calculated counts from backend (Phase 5)
            // These are already available from the API response, no need to calculate
            const greenCount = result.greenCount || 0;
            const yellowCount = result.yellowCount || 0;
            const redCount = result.redCount || 0;
            const disqualifiersCount = result.disqualifiersCount || 0;

            // Generate card content
            const cardContent = showPlaceholder ?
                // Placeholder state - full details not loaded yet
                `
                <div style="
                    background: #f0f9ff;
                    border: 1px solid #38bdf8;
                    border-radius: 8px;
                    padding: 24px;
                    text-align: center;
                    margin-bottom: 16px;
                ">
                    <div style="font-size: 48px; margin-bottom: 12px;">📊</div>
                    <h4 style="color: #0369a1; margin: 0 0 8px 0; font-size: 16px;">Full Analysis Details</h4>
                    <p style="color: #6b7280; font-size: 14px; margin: 0 0 12px 0;">
                        Click to load detailed analysis including must-haves, good-to-haves, and disqualifiers.
                    </p>
                    <p style="color: #6b7280; font-size: 13px; margin: 0; font-style: italic;">
                        Summary: ${this.escapeHtml(result.evaluationSummary || 'Analysis completed successfully')}
                    </p>
                </div>
                ` :
                // Normal state - structured JSON display
                `
                ${analysisData.evaluationSummary ? `
                    <div style="
                        background: #f0f9ff;
                        border: 1px solid #0ea5e9;
                        border-radius: 8px;
                        padding: 16px;
                        margin-bottom: 20px;
                    ">
                        <h4 style="
                            color: #0369a1;
                            margin: 0 0 8px 0;
                            font-size: 16px;
                            font-weight: 600;
                        ">📋 Evaluation Summary</h4>
                        <p style="
                            color: #374151;
                            font-size: 14px;
                            line-height: 1.6;
                            margin: 0;
                        ">${this.escapeHtml(analysisData.evaluationSummary)}</p>
                    </div>
                ` : ''}

                ${analysisData.keyFindings && Array.isArray(analysisData.keyFindings) && analysisData.keyFindings.length > 0 ? `
                    <div style="
                        background: #fefce8;
                        border: 1px solid #eab308;
                        border-radius: 8px;
                        padding: 16px;
                        margin-bottom: 20px;
                    ">
                        <h4 style="
                            color: #a16207;
                            margin: 0 0 8px 0;
                            font-size: 16px;
                            font-weight: 600;
                        ">🔍 Key Findings</h4>
                        <ul style="
                            color: #374151;
                            font-size: 14px;
                            line-height: 1.6;
                            margin: 0;
                            padding-left: 20px;
                        ">
                            ${analysisData.keyFindings.map(finding => `<li>${this.escapeHtml(finding)}</li>`).join('')}
                        </ul>
                    </div>
                ` : ''}

                ${this.renderDisqualifiers(analysisData.disqualifiers)}
                ${this.renderCriteria(analysisData.mustHaves, '🎯 Must-Haves', '#dc2626')}
                ${this.renderCriteria(analysisData.goodToHaves, '⭐ Good-to-Haves', '#059669')}

                ${analysisData.missingKeywords && analysisData.missingKeywords.length > 0 ? `
                    <div style="margin-bottom: 20px;">
                        <h4 style="
                            color: #d97706;
                            margin: 0 0 12px 0;
                            font-size: 16px;
                            font-weight: 600;
                            padding-bottom: 6px;
                            border-bottom: 2px solid #d97706;
                        ">🔍 Missing Keywords</h4>
                        <div style="display: flex; flex-wrap: wrap; gap: 8px;">
                            ${analysisData.missingKeywords.map(keyword => `
                                <span style="
                                    background: #fef3c7;
                                    color: #92400e;
                                    padding: 4px 8px;
                                    border-radius: 12px;
                                    font-size: 12px;
                                    font-weight: 500;
                                    border: 1px solid #f59e0b;
                                ">${this.escapeHtml(keyword)}</span>
                            `).join('')}
                        </div>
                    </div>
                ` : ''}
                `;

            return `
            <div class="result-card" style="
                margin-bottom: 20px;
                border-left: 4px solid #6b7280;
                border: 1px solid #e9ecef;
                border-radius: 8px;
                overflow: hidden;
                box-shadow: 0 2px 4px rgba(0,0,0,0.1);
                ">
                <div class="result-card-header" style="
                    background: #f8f9fa;
                    padding: 15px;
                    cursor: pointer;
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    border-bottom: 1px solid #e9ecef;
                    " data-action="toggle-card" data-card-id="${cardId}">

                    <div style="display: flex; align-items: center; gap: 12px; flex-wrap: wrap;">
                        <span class="toggle-icon" style="
                            font-family: monospace;
                            font-size: 16px;
                            font-weight: bold;
                            color: #6c757d;
                            width: 20px;
                            ">${toggleIcon}</span>
                        <span style="font-weight: 600; color: #2c3e50;">${this.escapeHtml(result.candidateName)}</span>
                        ${this.renderSourceBadge(result)}

                        ${(() => {
                            // Check both 'source_type' and 'source' for compatibility
                            const sourceType = result.source_type || result.source;
                            const isLinkedIn = sourceType === 'linkedin';
                            return result.profileUrl ? `<a href="${this.escapeHtml(result.profileUrl)}" target="_blank" class="profile-link ${isLinkedIn ? 'linkedin-profile-link' : ''}" style="
                            color: ${isLinkedIn ? '#0077b5' : '#6366f1'};
                            text-decoration: none;
                            font-size: 12px;
                            font-weight: 500;
                            padding: 2px 8px;
                            border: 1px solid ${isLinkedIn ? '#0077b5' : '#6366f1'};
                            border-radius: 12px;
                            transition: all 0.2s;
                            background: transparent;
                            ">🔗 Profile</a>` : '';
                        })()}
                        ${result.resumePdfUrl ? `<a href="${this.escapeHtml(result.resumePdfUrl)}" target="_blank" class="resume-link" style="
                            color: #10b981;
                            text-decoration: none;
                            font-size: 12px;
                            font-weight: 500;
                            padding: 2px 8px;
                            border: 1px solid #10b981;
                            border-radius: 12px;
                            transition: all 0.2s;
                            cursor: pointer;
                            background: transparent;
                            " title="View resume PDF from Supabase storage">📄 RESUME</a>` : ''}
                        <a href="#" class="download-report-btn" data-result-index="${index}" style="
                            color: #e11d48;
                            text-decoration: none;
                            font-size: 12px;
                            font-weight: 500;
                            padding: 2px 8px;
                            border: 1px solid #e11d48;
                            border-radius: 12px;
                            transition: all 0.2s;
                            cursor: pointer;
                            background: transparent;
                            " title="Download detailed analysis report as PDF">📊 PDF REPORT</a>
                    </div>

                    <div style="display: flex; align-items: center; gap: 15px;">
                        <span class="overall-score" style="
                            font-size: 14px;
                            color: #374151;
                            font-weight: 600;
                        ">
                            <strong>Overall Score:</strong> ${scoreDisplay}
                        </span>
                        <span style="background: #dcfce7; color: #16a34a; padding: 4px 8px; border-radius: 12px; font-size: 11px; font-weight: 600; border: 1px solid #16a34a;" title="Must-haves with excellent scores (≥4.8/5)">${greenCount}</span>
                        <span style="background: #fef3c7; color: #d97706; padding: 4px 8px; border-radius: 12px; font-size: 11px; font-weight: 600; border: 1px solid #d97706;" title="Must-haves with good scores (3.0-4.7/5)">${yellowCount}</span>
                        <span style="background: #fee2e2; color: #dc2626; padding: 4px 8px; border-radius: 12px; font-size: 11px; font-weight: 600; border: 1px solid #dc2626;" title="Must-haves with low scores (<3.0/5)">${redCount}</span>
                        <span style="background: #fecaca; color: #991b1b; padding: 4px 8px; border-radius: 12px; font-size: 11px; font-weight: 600; border: 1px solid #991b1b;" title="Disqualifying factors found">🚫${disqualifiersCount}</span>
                    </div>
                </div>
                <div id="${cardId}" class="result-card-body" style="
                    display: ${bodyDisplay};
                    padding: 24px;
                    background: white;
                    max-height: 600px;
                    overflow-y: auto;
                    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'SF Pro Display', Roboto, 'Helvetica Neue', Arial, sans-serif;
                    border-top: 1px solid #e9ecef;
                    ">
                    <div style="margin-bottom: 16px; padding-bottom: 12px; border-bottom: 1px solid #e9ecef;">
                        <span style="font-size: 12px; color: #6c757d;">
                            Role: ${this.escapeHtml(result.roleName)} • ${this.formatDate(result.timestamp)}
                        </span>
                    </div>
                    ${cardContent}
                </div>
            </div>
        `;
        })).then(results => results.join(''));

        resultsContent.innerHTML = resultsHTML;
        console.log('[Dashboard] Results display updated, restored', expandedCards.size, 'expanded cards');
    }

    async clearAllResults() {
        if (this.analysisResults.length === 0) {
            return;
        }

        if (!confirm(`Are you sure you want to clear all ${this.analysisResults.length} analysis results? This action cannot be undone.`)) {
            return;
        }

        try {
            this.analysisResults = [];
            await chrome.storage.local.set({ analysisResults: this.analysisResults });
            await this.updateResultsDisplay();
            console.log('[Dashboard] All analysis results cleared');
        } catch (error) {
            console.error('[Dashboard] Error clearing results:', error);
            alert('Error clearing results');
        }
    }

    async clearFailedItems() {
        if (this.failedItems.length === 0) {
            return;
        }

        if (!confirm(`Are you sure you want to clear all ${this.failedItems.length} failed analyses? This action cannot be undone.`)) {
            return;
        }

        try {
            // PHASE 1 FIX: Send purge messages for all failed items before clearing
            const failedItemIds = this.failedItems.map(item => item.id);
            for (const itemId of failedItemIds) {
                try {
                    await chrome.runtime.sendMessage({
                        type: 'PURGE_ITEM_DATA',
                        data: { itemId: itemId }
                    });
                } catch (purgeError) {
                    console.warn(`[Dashboard] Failed to purge data for item ${itemId}:`, purgeError);
                    // Continue with other items even if one fails
                }
            }
            console.log('[Dashboard] Sent purge requests for all failed items');

            this.failedItems = [];
            await chrome.storage.local.set({ failedItems: this.failedItems });
            this.updateFailedItemsDisplay();
            this.updateProgressDashboard();
            console.log('[Dashboard] All failed items cleared');
        } catch (error) {
            console.error('[Dashboard] Error clearing failed items:', error);
            alert('Error clearing failed items');
        }
    }

    async downloadResultsAsCSV() {
        try {
            console.log('[Dashboard] Downloading CSV from backend...');

            // Get CSV from backend API
            const csvBlob = await apiService.exportCSV();

            // Create download link
            const url = window.URL.createObjectURL(csvBlob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `naukri_analysis_results_${new Date().toISOString().split('T')[0]}.csv`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.URL.revokeObjectURL(url);

            console.log('[Dashboard] CSV downloaded successfully');

        } catch (error) {
            console.error('[Dashboard] Error downloading CSV:', error);
            this.showMessage('api-messages', 'Error downloading CSV: ' + error.message, 'error');
        }
    }

    /**
     * Generates a CSV string from the analysis results, handling the new JSON structure.
     * It dynamically creates columns for each unique "Must-Have" criterion.
     */
    async generateCSV() {
        if (this.analysisResults.length === 0) {
            return '';
        }

        // --- Step 1: Identify all unique "Must-Have" criteria to create dynamic headers ---
        const mustHaveHeaders = new Set();

        // Process each result to get analysis data from IndexedDB
        const processedResults = await Promise.all(this.analysisResults.map(async (result) => {
            let analysisData = {};

            // Try to get analysis data from IndexedDB first (like dashboard does)
            if (result.analysisId) {
                try {
                    const response = await new Promise((resolve, reject) => {
                        chrome.runtime.sendMessage({
                            type: 'GET_ANALYSIS_DETAILS',
                            data: { analysisId: result.analysisId }
                        }, (response) => {
                            if (chrome.runtime.lastError) {
                                reject(chrome.runtime.lastError);
                            } else {
                                resolve(response);
                            }
                        });
                    });

                    if (response.success && response.analysisData) {
                        analysisData = JSON.parse(response.analysisData);
                    }
                } catch (error) {
                    console.warn('[CSV] Failed to fetch analysis data from IndexedDB for', result.candidateName);
                }
            }

            // Fallback to result.analysis if IndexedDB fetch failed
            if (!analysisData.mustHaves && result.analysis) {
                try {
                    analysisData = JSON.parse(result.analysis);
                } catch (e) {
                    console.warn('Could not parse JSON for CSV generation:', result.candidateName);
                }
            }

            // Collect must-have headers
            if (analysisData.mustHaves && Array.isArray(analysisData.mustHaves)) {
                analysisData.mustHaves.forEach(criterion => {
                    if (criterion.criterion) {
                        mustHaveHeaders.add(criterion.criterion.trim());
                    }
                });
            }

            return { result, analysisData };
        }));

        const sortedMustHaveHeaders = Array.from(mustHaveHeaders).sort();

        // --- Step 2: Define the static and dynamic headers ---
        const staticHeaders = [
            'Candidate Name',
            'Role',
            'Analysis Date',
            'Overall Score',
            'Must-Haves Excellent (≥4.8)',
            'Must-Haves Good (3.0-4.7)',
            'Must-Haves Low (<3.0)',
            'Disqualifiers Found',
            'Profile URL',
            'Evaluation Summary',
            'Key Findings',
        ];

        // Create headers for both the criterion's score and its reasoning
        const dynamicHeaders = sortedMustHaveHeaders.flatMap(header => [
            `${header} (Score)`,
            `${header} (Reasoning)`
        ]);

        const headers = [...staticHeaders, ...dynamicHeaders];

        // --- Step 3: Build each row with the corresponding data ---
        const rows = processedResults.map(({ result, analysisData }) => {

            // Helper to safely create a map of must-have criteria for easy lookup
            const mustHavesMap = new Map();
            let greenCount = 0, yellowCount = 0, redCount = 0;
            if (analysisData.mustHaves && Array.isArray(analysisData.mustHaves)) {
                analysisData.mustHaves.forEach(item => {
                    if (item.criterion) {
                        const score = parseFloat(item.score);
                        if (!isNaN(score)) {
                            if (score >= 4.8) greenCount++;
                            else if (score >= 3.0) yellowCount++;
                            else redCount++;
                        }
                        mustHavesMap.set(item.criterion.trim(), {
                            score: item.score ?? 'N/A',
                            reasoning: item.reasoning ?? 'No reasoning provided.'
                        });
                    }
                });
            }

            // Calculate disqualifiers count
            let disqualifiersCount = 0;
            if (analysisData.disqualifiers && Array.isArray(analysisData.disqualifiers)) {
                disqualifiersCount = analysisData.disqualifiers.filter(item => item.isPresent === true).length;
            }

            const staticRowData = [
                result.candidateName,
                result.roleName,
                new Date(result.timestamp).toLocaleString(),
                result.overallScore || analysisData.overallScore || 'N/A',
                greenCount,
                yellowCount,
                redCount,
                disqualifiersCount,
                result.profileUrl || 'N/A',
                analysisData.evaluationSummary && analysisData.evaluationSummary.trim() ? analysisData.evaluationSummary : 'No summary available.',
                analysisData.keyFindings && Array.isArray(analysisData.keyFindings) && analysisData.keyFindings.length > 0 ? analysisData.keyFindings.join('; ') : 'No key findings available.',
            ];

            const dynamicRowData = sortedMustHaveHeaders.flatMap(header => {
                const criterionData = mustHavesMap.get(header);
                if (criterionData) {
                    return [criterionData.score, criterionData.reasoning];
                }
                // If a candidate was not evaluated against a specific criterion
                return ['N/A', 'Not evaluated.'];
            });

            return [...staticRowData, ...dynamicRowData];
        });

        // --- Step 4: Convert headers and rows to a CSV string ---
        const escapeCsvField = (field) => {
            const str = String(field ?? '');
            // If the field contains a comma, double quote, or newline, enclose it in double quotes
            if (str.includes(',') || str.includes('"') || str.includes('\n')) {
                // Escape existing double quotes by doubling them
                return `"${str.replace(/"/g, '""')}"`;
            }
            return str;
        };

        const headerString = headers.map(escapeCsvField).join(',');
        const rowStrings = rows.map(row => row.map(escapeCsvField).join(','));

        return [headerString, ...rowStrings].join('\n');
    }

    updateUI() {
        this.updateRolesList();
        this.updateRoleSelector();
        this.updateQueueDisplay();
        this.updateResultsDisplay().catch(error => console.error('[Dashboard] Error updating results display:', error));
        this.updateFailedItemsDisplay();
        this.updateProgressDashboard();

        // Populate API key field if it exists and has a stored value
        if (this.backendApiKey) {
            const apiKeyInput = document.getElementById('backend-api-key');
            if (apiKeyInput && !apiKeyInput.value) {
                apiKeyInput.value = this.backendApiKey;
            }
        }
    }

    showMessage(containerId, message, type) {
        const container = document.getElementById(containerId);
        const messageDiv = document.createElement('div');

        // Set appropriate CSS class based on message type
        if (type === 'success') {
            messageDiv.className = 'success-message';
        } else if (type === 'info') {
            messageDiv.className = 'info-message';
        } else {
            messageDiv.className = 'error-message';
        }

        // Handle multiline messages (preserve line breaks)
        if (message.includes('\n')) {
            messageDiv.innerHTML = message.replace(/\n/g, '<br>');
        } else {
            messageDiv.textContent = message;
        }

        // Clear existing messages
        container.innerHTML = '';
        container.appendChild(messageDiv);

        // Auto-hide based on message type (info messages persist longer)
        const hideDelay = type === 'info' ? 8000 : (type === 'error' ? 10000 : 5000);
        setTimeout(() => {
            if (container.contains(messageDiv)) {
                container.removeChild(messageDiv);
            }
        }, hideDelay);
    }

    updateProgressDashboard() {
        const progressDashboard = document.getElementById('progress-dashboard');

        // Use queue summary from backend (not individual queue items)
        const summary = this.queueSummary || { queued: 0, parsing: 0, analyzing: 0, completed: 0, failed: 0, total: 0 };

        // Always show progress dashboard
        progressDashboard.style.display = 'block';

        // Calculate overall progress from backend summary
        // Total work = completed + failed + queued + parsing + analyzing
        const completedCount = summary.completed || 0;  // Use backend count, not local array
        const failedCount = summary.failed || 0;
        const pendingCount = (summary.queued || 0) + (summary.parsing || 0) + (summary.analyzing || 0);
        const totalCount = completedCount + failedCount + pendingCount;
        const processedCount = completedCount + failedCount; // Completed + Failed = Processed
        const progressPercentage = totalCount > 0 ? (processedCount / totalCount) * 100 : 0;

        // Update progress bar and text
        document.getElementById('progress-bar').style.width = `${progressPercentage}%`;
        document.getElementById('progress-text').textContent = `${processedCount} / ${totalCount} profiles processed (${completedCount} analyzed, ${failedCount} failed)`;

        // Update pipeline stage counts from backend summary
        document.getElementById('queued-count').textContent = summary.queued || 0;
        document.getElementById('parsing-count').textContent = summary.parsing || 0;
        document.getElementById('analyzing-count').textContent = summary.analyzing || 0;
        document.getElementById('completed-count').textContent = completedCount;
        document.getElementById('failed-count').textContent = failedCount;

        // Hide "Currently Processing" section since we don't have individual item details
        // Backend only provides counts, not individual queue items
        const currentlyProcessing = document.getElementById('currently-processing');
        if (currentlyProcessing) {
            currentlyProcessing.style.display = 'none';
        }
    }

    updateFailedItemsDisplay() {
        const failedSection = document.getElementById('failed-items-section');
        const failedList = document.getElementById('failed-items-list');

        // Ensure failedItems is an array
        if (!Array.isArray(this.failedItems)) {
            this.failedItems = [];
        }

        if (this.failedItems.length === 0) {
            failedSection.style.display = 'none';
            failedList.innerHTML = '<div class="empty-state">No failed analyses.</div>';
            return;
        }

        failedSection.style.display = 'block';

        const failedHTML = this.failedItems.map(item => {
            const failedDate = new Date(item.failedAt).toLocaleString();
            const retryCount = item.retryCount || 0;

            // Enhanced error display with categorization and suggestions
            const errorCategory = item.errorCategory || 'UNKNOWN';
            const errorMessage = item.error || 'Unknown error occurred';
            const suggestion = item.suggestion || 'Try again or check if the profile URL is valid';

            // Get category-specific styling and icon
            const categoryConfig = this.getErrorCategoryConfig(errorCategory);

            return `
                <div class="queue-item" style="border-left: 4px solid ${categoryConfig.color}; background: ${categoryConfig.background};">
                    <div>
                        <div class="candidate-name" style="color: #dc3545;">${this.escapeHtml(item.candidateName)}</div>
                        <div style="font-size: 12px; color: #6c757d; margin-bottom: 8px;">
                            ${item.type?.toUpperCase() || 'ANALYSIS'} • Failed: ${failedDate}
                            ${retryCount > 0 ? ` • Retries: ${retryCount}` : ''}
                        </div>
                        <div style="margin-bottom: 6px;">
                            <div style="font-size: 13px; color: ${categoryConfig.color}; font-weight: 500; margin-bottom: 4px;">
                                ${categoryConfig.icon} ${categoryConfig.title}
                            </div>
                            <div style="font-size: 12px; color: #495057; margin-bottom: 4px;">
                                ${this.escapeHtml(errorMessage)}
                            </div>
                            <div style="font-size: 12px; color: #6c757d; font-style: italic;">
                                💡 ${this.escapeHtml(suggestion)}
                            </div>
                        </div>
                    </div>
                    <div style="display: flex; gap: 8px; align-items: center;">
                        ${item.status === 'permanently_failed'
                    ? `<button class="btn-secondary" disabled
                                       style="padding: 6px 12px; font-size: 11px; opacity: 0.5; cursor: not-allowed;"
                                       title="Maximum retry attempts reached. Check your API keys or profile content.">
                                   🛑 Max Retries
                               </button>`
                    : `<button class="btn-secondary" data-action="retry-failed-item" data-item-id="${item.id}"
                                       style="padding: 6px 12px; font-size: 11px;">
                                   ↻ Retry
                               </button>`
                }
                        <button class="btn-danger" data-action="remove-failed-item" data-item-id="${item.id}"
                                style="padding: 6px 8px; font-size: 11px;">
                            ✕
                        </button>
                    </div>
                </div>
            `;
        }).join('');

        failedList.innerHTML = failedHTML;
    }

    /**
     * Get category-specific styling and configuration for error display
     */
    getErrorCategoryConfig(category) {
        switch (category) {
            case 'TIMEOUT':
                return {
                    color: '#f59e0b',
                    background: '#fffbeb',
                    icon: '⏱️',
                    title: 'Timeout Error'
                };
            case 'TAB_CLOSED':
                return {
                    color: '#8b5cf6',
                    background: '#faf5ff',
                    icon: '🗂️',
                    title: 'Tab Closed'
                };
            case 'NO_CV':
                return {
                    color: '#06b6d4',
                    background: '#f0f9ff',
                    icon: '📄',
                    title: 'No CV Available'
                };
            case 'TAB_ERROR':
                return {
                    color: '#ef4444',
                    background: '#fef2f2',
                    icon: '🚫',
                    title: 'Browser Error'
                };
            case 'NETWORK_ERROR':
            case 'NETWORK_TIMEOUT':
                return {
                    color: '#f97316',
                    background: '#fff7ed',
                    icon: '🌐',
                    title: 'Network Error'
                };
            case 'INVALID_LLAMAPARSE_KEY':
                return {
                    color: '#dc2626',
                    background: '#fef2f2',
                    icon: '🔑',
                    title: 'Invalid LlamaParse API Key'
                };
            case 'INVALID_OPENAI_KEY':
                return {
                    color: '#dc2626',
                    background: '#fef2f2',
                    icon: '🔑',
                    title: 'Invalid OpenAI API Key'
                };
            case 'LLAMAPARSE_RATE_LIMIT':
                return {
                    color: '#f59e0b',
                    background: '#fffbeb',
                    icon: '⚡',
                    title: 'LlamaParse Rate Limit'
                };
            case 'OPENAI_RATE_LIMIT':
                return {
                    color: '#f59e0b',
                    background: '#fffbeb',
                    icon: '⚡',
                    title: 'OpenAI Rate Limit'
                };
            case 'CORRUPT_DATA':
                return {
                    color: '#7c3aed',
                    background: '#faf5ff',
                    icon: '💾',
                    title: 'Corrupt Data'
                };
            case 'INVALID_AI_RESPONSE':
                return {
                    color: '#059669',
                    background: '#ecfdf5',
                    icon: '🤖',
                    title: 'Invalid AI Response'
                };
            case 'NO_ROLE_SELECTED':
                return {
                    color: '#0891b2',
                    background: '#f0f9ff',
                    icon: '📋',
                    title: 'No Role Selected'
                };
            case 'UNKNOWN_PARSE_ERROR':
                return {
                    color: '#be123c',
                    background: '#fdf2f8',
                    icon: '📄',
                    title: 'Parse Error'
                };
            case 'UNKNOWN_ANALYSIS_ERROR':
                return {
                    color: '#be123c',
                    background: '#fdf2f8',
                    icon: '🧠',
                    title: 'Analysis Error'
                };
            default:
                return {
                    color: '#6b7280',
                    background: '#f9fafb',
                    icon: '❓',
                    title: 'Unknown Error'
                };
        }
    }

    async retryFailedItem(itemId) {
        console.log(`[Dashboard] Requesting retry for failed item ID: ${itemId}`);
        chrome.runtime.sendMessage({
            type: 'RETRY_FAILED_ITEM',
            data: { itemId: itemId }
        }, (response) => {
            if (chrome.runtime.lastError) {
                console.error('Error sending retry request:', chrome.runtime.lastError.message);
                alert('Could not send retry request.');
            } else {
                console.log('Retry request sent successfully.');
                // UI will update via the storage listener.
            }
        });
    }

    async removeFailedItem(itemId) {
        if (!confirm('Are you sure you want to remove this failed analysis?')) {
            return;
        }

        try {
            // Remove from failed items
            const itemIndex = this.failedItems.findIndex(item => item.id === itemId);
            if (itemIndex !== -1) {
                const removedItem = this.failedItems.splice(itemIndex, 1)[0];
                await chrome.storage.local.set({ failedItems: this.failedItems });

                // PHASE 1 FIX: Send message to background to purge all data for this item
                try {
                    await chrome.runtime.sendMessage({
                        type: 'PURGE_ITEM_DATA',
                        data: { itemId: removedItem.id }
                    });
                    console.log('[Dashboard] Sent purge request for failed item:', removedItem.candidateName);
                } catch (purgeError) {
                    console.warn('[Dashboard] Failed to purge data for failed item:', purgeError);
                    // Don't block the UI update if purge fails
                }

                this.updateFailedItemsDisplay();
                console.log('[Dashboard] Failed item removed:', removedItem.candidateName);
            }
        } catch (error) {
            console.error('[Dashboard] Error removing failed item:', error);
            alert('Error removing failed analysis');
        }
    }

    async stopAnalysis() {
        try {
            // Set stop flag in storage
            await chrome.storage.local.set({ stopRequested: true });

            // Update UI
            document.getElementById('stop-analysis').style.display = 'none';
            document.getElementById('resume-analysis').style.display = 'block';

            console.log('[Dashboard] Analysis stop requested');
        } catch (error) {
            console.error('[Dashboard] Error stopping analysis:', error);
            alert('Error stopping analysis');
        }
    }

    async resumeAnalysis() {
        try {
            // Clear stop flag
            await chrome.storage.local.remove('stopRequested');

            // Update UI
            document.getElementById('stop-analysis').style.display = 'block';
            document.getElementById('resume-analysis').style.display = 'none';

            console.log('[Dashboard] Analysis resumed');
        } catch (error) {
            console.error('[Dashboard] Error resuming analysis:', error);
            alert('Error resuming analysis');
        }
    }

    async clearAllResults() {
        if (this.analysisResults.length === 0) {
            alert('No results to clear');
            return;
        }

        if (!confirm(`Are you sure you want to clear all ${this.analysisResults.length} analysis results? This action cannot be undone.`)) {
            return;
        }

        try {
            // FIX: Get all the IDs from the results that need to be purged
            const resultIds = this.analysisResults.map(result => result.analysisId);

            // FIX: Send a new, specific message with the IDs
            const response = await chrome.runtime.sendMessage({
                type: 'PURGE_COMPLETED_RESULTS',
                data: { analysisIds: resultIds }
            });

            if (response.success) {
                // FIX: Clear ONLY local results state (not queue or failed items)
                this.analysisResults = [];

                // FIX: Update ONLY the analysisResults in storage
                await chrome.storage.local.set({
                    analysisResults: this.analysisResults
                });

                // FIX: Update ONLY results UI (not queue or failed items)
                this.updateResultsDisplay();

                console.log('[Dashboard] All results cleared successfully');
                alert('All results cleared successfully');
            } else {
                throw new Error(response.error || 'Failed to clear results data');
            }
        } catch (error) {
            console.error('[Dashboard] Error clearing all results:', error);
            alert('Error clearing results: ' + error.message);
        }
    }

    async handleDownloadReport(resultData) {
        try {
            console.log('[Dashboard] Generating PDF report for:', resultData.candidateName);

            let completeResultData;

            // Check data source and prepare analysis data
            if (resultData.fullAnalysis) {
                // Candidate DB data - use existing fullAnalysis
                console.log('[Dashboard] Using existing analysis data from Candidate DB');
                completeResultData = {
                    ...resultData,
                    analysis: JSON.stringify(resultData.fullAnalysis)
                };
            } else if (resultData._fullDetailsLoaded && resultData.fullAnalysisJson) {
                // Analyzer tab data - full details already loaded from backend
                console.log('[Dashboard] Using backend analysis data (already loaded)');
                completeResultData = {
                    ...resultData,
                    analysis: JSON.stringify(resultData.fullAnalysisJson)
                };
            } else if (resultData.id) {
                // Analyzer tab data - need to fetch full details from backend
                console.log('[Dashboard] Fetching full analysis from backend for analysis ID:', resultData.id);

                try {
                    const fullAnalysis = await apiService.getAnalysisDetails(resultData.id);

                    // Parse JSON strings from backend
                    const fullAnalysisJson = fullAnalysis.full_analysis_json ? JSON.parse(fullAnalysis.full_analysis_json) : null;

                    if (!fullAnalysisJson) {
                        throw new Error('No analysis data available from backend');
                    }

                    completeResultData = {
                        ...resultData,
                        analysis: JSON.stringify(fullAnalysisJson)
                    };

                    console.log('[Dashboard] Successfully fetched analysis from backend');
                } catch (error) {
                    console.error('[Dashboard] Failed to fetch from backend:', error);
                    throw new Error('Could not load analysis details. Please try expanding the result card first.');
                }
            } else {
                throw new Error('No analysis data available for this result');
            }

            // Generate report HTML with complete data
            const reportHtml = this.generateReportHtml(completeResultData);

            // Generate filename with format: CandidateName_RoleName_AnalysisDate.pdf (matching content script)
            const candidateName = (resultData.candidateName || 'Unknown').replace(/[^a-zA-Z0-9]/g, '_');
            const roleName = (resultData.roleName || 'Unknown_Role').replace(/[^a-zA-Z0-9]/g, '_');

            // Parse date safely with fallback
            let analysisTime;
            try {
                const dateObj = new Date(resultData.timestamp);
                if (isNaN(dateObj.getTime())) {
                    analysisTime = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
                } else {
                    analysisTime = dateObj.toISOString().replace(/[:.]/g, '-').slice(0, 19);
                }
            } catch (error) {
                analysisTime = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
            }

            // Generate PDF using html2pdf library with A4 optimization (matching content script)
            const opt = {
                margin: [0.5, 0.5, 0.5, 0.5], // Reduced margins: top, left, bottom, right in inches
                filename: `${candidateName}_${roleName}_${analysisTime}.pdf`,
                image: { type: 'jpeg', quality: 0.98 },
                html2canvas: {
                    scale: 2,
                    useCORS: true,
                    allowTaint: true,
                    logging: false,
                    foreignObjectRendering: false,
                    removeContainer: true
                },
                jsPDF: { unit: 'in', format: 'a4', orientation: 'portrait' }, // Changed to A4
                pagebreak: { mode: 'avoid-all' }
            };

            // Temporarily suppress console errors during PDF generation to reduce CSP warning noise
            const originalConsoleError = console.error;
            console.error = (...args) => {
                // Only suppress CSP-related errors from html2pdf
                const message = args.join(' ');
                if (!message.includes('Content Security Policy directive') &&
                    !message.includes('script-src') &&
                    !message.includes('naukimg.com')) {
                    originalConsoleError.apply(console, args);
                }
            };

            try {
                await html2pdf().set(opt).from(reportHtml).save();
                console.log('[Dashboard] PDF report downloaded successfully');
            } finally {
                // Restore original console.error
                console.error = originalConsoleError;
            }
        } catch (error) {
            console.error('[Dashboard] Error downloading report:', error);
            alert('Error downloading report: ' + error.message);
        }
    }

    /**
     * Convert Candidate DB analysis data to the format expected by handleDownloadReport
     * @param {Object} analysisData - Analysis data from Candidate DB
     * @returns {Object} - Data in the format expected by report generator
     */
    convertCandidateDBAnalysisToReportFormat(analysisData) {
        return {
            candidateName: analysisData.userName,
            roleName: analysisData.roleName,
            fullAnalysis: analysisData.fullAnalysis, // Include fullAnalysis for direct use
            analysis: JSON.stringify(analysisData.fullAnalysis), // Also include as JSON string
            timestamp: analysisData.analysisDate,
            profileUrl: analysisData.profileUrl,
            // Add any other fields that might be needed for report generation
            queueItemId: analysisData.analysisId || 'candidate-db-' + Date.now()
        };
    }

    generateReportHtml(resultData) {
        const {
            candidateName = 'Unknown Candidate',
            profileUrl = '',
            timestamp = new Date().toISOString(),
            analysis = '',
            roleName = 'Unknown Role',
            overallScore = 'N/A'
        } = resultData;

        // Parse analysis data
        let analysisData = {};
        try {
            analysisData = JSON.parse(analysis);
        } catch (error) {
            console.warn('Failed to parse analysis JSON for report:', error);
        }

        return `
        <!DOCTYPE html>
        <html>
        <head>
            <title>Analysis Report - ${this.escapeHtml(candidateName)}</title>
            <style>
                /* A4-optimized PDF layout (matching content script) */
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
        </html>
        `;
    }

    renderCriteriaForReport(criteriaList, title, titleColor = '#2c3e50') {
        if (!criteriaList || criteriaList.length === 0) {
            return '';
        }

        const criteriaItems = criteriaList.map(item => `
            <div class="report-criteria-item">
                <div class="report-criteria-header">
                    <div class="report-criteria-content">
                        <strong class="report-criteria-title">${this.escapeHtml(item.criterion)}</strong>
                    </div>
                    ${item.score !== undefined ? this.renderScoreBarForReport(item.score) : ''}
                </div>
                <div class="report-criteria-reasoning">
                    ${this.escapeHtml(item.reasoning || 'No reasoning provided')}
                </div>
            </div>
        `).join('');

        return `
            <div class="report-section">
                <h3 class="report-section-title" style="color: ${titleColor}; border-bottom-color: ${titleColor};">${title}</h3>
                ${criteriaItems}
            </div>
        `;
    }

    renderDisqualifiersForReport(disqualifiers) {
        if (!disqualifiers || disqualifiers.length === 0) {
            return '';
        }

        const hasDisqualifiers = disqualifiers.some(d => d.isPresent === true);
        const borderColor = hasDisqualifiers ? '#dc3545' : '#28a745';
        const backgroundColor = hasDisqualifiers ? '#f8d7da' : '#d4edda';

        const disqualifierItems = disqualifiers.map(item => {
            const isPresent = item.isPresent === true;
            const statusIcon = isPresent ? '❌' : '✅';
            const statusColor = isPresent ? '#dc3545' : '#28a745';
            const statusText = isPresent ? 'PRESENT (DISQUALIFIED)' : 'NOT PRESENT';

            return `
                <div class="report-disqualifier-item" style="border-color: ${statusColor};">
                    <div class="report-disqualifier-header">
                        <div class="report-disqualifier-content">
                            <strong class="report-disqualifier-title">${this.escapeHtml(item.criterion)}</strong>
                        </div>
                        <div class="report-disqualifier-status" style="color: ${statusColor};">
                            ${statusIcon} ${statusText}
                        </div>
                    </div>
                    <div class="report-disqualifier-reasoning">
                        ${this.escapeHtml(item.reasoning || 'No reasoning provided')}
                    </div>
                </div>
            `;
        }).join('');

        return `
            <div class="report-disqualifier-section">
                <h3 class="report-disqualifier-section-title">🚫 Disqualifiers</h3>
                <div class="report-disqualifier-container" style="background: ${backgroundColor}; border-color: ${borderColor};">
                    ${disqualifierItems}
                </div>
            </div>
        `;
    }

    renderScoreBarForReport(score) {
        const numScore = parseInt(score) || 0;
        const maxScore = 5;
        const percentage = (numScore / maxScore) * 100;

        let color = '#dc3545'; // Red
        if (numScore >= 4) color = '#28a745'; // Green
        else if (numScore === 3) color = '#ffc107'; // Yellow

        return `
            <div class="score-bar-container-report">
                <div class="score-bar-report">
                    <div style="width: ${percentage}%; height: 100%; background: ${color};"></div>
                </div>
                <span class="score-text-report" style="color: ${color};">${numScore}/5</span>
            </div>
        `;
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

    /**
     * Format ISO date string to readable format
     */
    formatDate(isoString) {
        if (!isoString) {
            return 'Date unknown';
        }

        try {
            const date = new Date(isoString);

            // Check if date is valid
            if (isNaN(date.getTime())) {
                return 'Invalid date';
            }

            // Format: "Jan 15, 2025, 10:30 AM"
            return date.toLocaleString('en-US', {
                month: 'short',
                day: 'numeric',
                year: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
                hour12: true
            });
        } catch (error) {
            console.error('[Dashboard] Error formatting date:', error);
            return 'Invalid date';
        }
    }

    /**
     * Render source badge (Naukri or LinkedIn)
     */
    renderSourceBadge(result) {
        // Check both 'source_type' (API requests) and 'source' (database column name)
        const sourceType = result.source_type || result.source || 'naukri'; // Default to Naukri if not specified

        if (sourceType === 'linkedin') {
            return `<span class="source-badge source-linkedin">LinkedIn</span>`;
        } else {
            return `<span class="source-badge source-naukri">Naukri</span>`;
        }
    }

    // ===== CANDIDATE DATABASE FEATURE - PHASES 1-7 =====
    // Complete implementation of the Candidate DB tab functionality
    // Provides comprehensive candidate analysis history viewing, filtering, and management

    // Candidate DB Methods
    async initializeCandidateDBView() {
        console.log('[Dashboard] Initializing Candidate DB view');

        // Initialize state
        this.candidateData = [];
        this.flattenedAnalyses = [];
        this.filteredAnalyses = [];
        this.rejectedCandidates = [];
        this.currentPage = this.getPageFromURL() || 1;

        // Load data
        await this.loadCandidateDatabase();
    }

    async loadCandidateDatabase() {
        try {
            console.log('[Dashboard] Loading candidate database from backend...');

            // Show loading state
            this.showCandidateDBLoading('Loading candidate database...');

            // Initialize filtered analyses array
            this.filteredAnalyses = [];
            this.rejectedCandidates = [];

            // Render initial view
            this.renderCandidateDatabase();

            // Initialize score range display
            this.updateScoreRange();

            // Initialize Apply Filters button state
            this.clearPendingFilters();

            // Mark as initial load to preserve URL page
            this.isInitialLoad = true;

            // Apply initial filters (this will fetch from backend)
            await this.applyFilters();

            // Clear initial load flag
            this.isInitialLoad = false;

            console.log('[Dashboard] Candidate database loaded successfully');
        } catch (error) {
            console.error('[Dashboard] Error loading candidate database:', error);
            this.showCandidateDBError('Failed to load candidate database: ' + error.message);
        }
    }

    /**
     * Apply advanced filters to grouped candidates (Phase 5 filters)
     */
    applyAdvancedFilters(candidates) {
        if (!candidates || candidates.length === 0) return [];

        // Get advanced filter values
        const greenMin = parseInt(document.getElementById('green-min')?.value) || 0;
        const yellowMin = parseInt(document.getElementById('yellow-min')?.value) || 0;
        const redMax = parseInt(document.getElementById('red-max')?.value) || Infinity;
        const disqualifiersFilter = document.getElementById('disqualifiers-filter')?.value || 'all';

        return candidates.filter(candidate => {
            const latest = candidate.latestAnalysis;

            // Green count filter (minimum excellent scores)
            if (greenMin > 0 && (latest.greenCount || 0) < greenMin) {
                return false;
            }

            // Yellow count filter (minimum good scores)
            if (yellowMin > 0 && (latest.yellowCount || 0) < yellowMin) {
                return false;
            }

            // Red count filter (maximum poor scores)
            if (redMax < Infinity && (latest.redCount || 0) > redMax) {
                return false;
            }

            // Disqualifiers filter
            if (disqualifiersFilter === 'has' && !latest.hasDisqualifiers) {
                return false;
            }
            if (disqualifiersFilter === 'none' && latest.hasDisqualifiers) {
                return false;
            }

            return true;
        });
    }

    /**
     * Group analyses by candidate (candidate_id)
     * Each candidate object contains their latest analysis and all their analyses
     * Works for both Naukri and LinkedIn candidates
     */
    groupAnalysesByCandidate(analyses) {
        const candidatesMap = new Map();

        analyses.forEach(analysis => {
            const userId = analysis.userId;

            if (!candidatesMap.has(userId)) {
                // New candidate - initialize with this analysis
                candidatesMap.set(userId, {
                    userId: userId,
                    userName: analysis.userName,
                    email: analysis.email,
                    phone: analysis.phone,
                    profileUrl: analysis.profileUrl,
                    latestAnalysis: analysis,
                    totalAnalyses: 1,
                    analyses: [analysis],
                    roles: new Set([analysis.roleName]),
                    highestScore: analysis.score,
                    averageScore: analysis.score
                });
            } else {
                // Existing candidate - update stats
                const candidate = candidatesMap.get(userId);
                candidate.totalAnalyses++;
                candidate.analyses.push(analysis);
                candidate.roles.add(analysis.roleName);

                // Update highest score
                if (analysis.score > candidate.highestScore) {
                    candidate.highestScore = analysis.score;
                }

                // Update average score
                candidate.averageScore = candidate.analyses.reduce((sum, a) => sum + a.score, 0) / candidate.totalAnalyses;

                // Update latest analysis if this one is newer
                const currentLatestDate = new Date(candidate.latestAnalysis.analysisDate);
                const thisAnalysisDate = new Date(analysis.analysisDate);
                if (thisAnalysisDate > currentLatestDate) {
                    candidate.latestAnalysis = analysis;
                    // Update contact info from latest analysis (in case it changed)
                    candidate.email = analysis.email;
                    candidate.phone = analysis.phone;
                }
            }
        });

        // Convert map to array without sorting
        // Preserves the order from backend API or client-side name sort
        return Array.from(candidatesMap.values());
    }

    async applyFilters() {
        try {
            // Collect all filter values
            const selectedSource = document.getElementById('source-filter')?.value;
            const selectedRole = document.getElementById('candidate-role-filter')?.value;
            const selectedUser = document.getElementById('performed-by-filter')?.value;
            const scoreMin = parseFloat(document.getElementById('score-min')?.value || 0);
            const scoreMax = parseFloat(document.getElementById('score-max')?.value || 5);
            const searchTerm = document.getElementById('candidate-search')?.value?.trim();
            const dateFrom = document.getElementById('date-from')?.value;
            const dateTo = document.getElementById('date-to')?.value;
            const sortField = document.getElementById('sort-field')?.value || 'score-desc';

            // Advanced filters
            const greenMin = parseInt(document.getElementById('green-min')?.value) || null;
            const yellowMin = parseInt(document.getElementById('yellow-min')?.value) || null;
            const redMax = parseInt(document.getElementById('red-max')?.value) || null;
            const disqualifiersFilter = document.getElementById('disqualifiers-filter')?.value || 'all';

            // Build filters object for API call - all filters now go to backend
            // On initial load, use offset from URL page; otherwise start at page 1
            const initialOffset = this.isInitialLoad && this.currentPage > 1
                ? (this.currentPage - 1) * 50
                : 0;

            const filters = {
                limit: 50, // Default page size
                offset: initialOffset,
                sort_by: 'completed_at',
                order: 'desc'
            };

            // Source filter (LinkedIn/Naukri)
            if (selectedSource) {
                filters.source_type = selectedSource;
            }

            // Role filter
            if (selectedRole) {
                const roleId = this.findRoleIdByName(selectedRole);
                if (roleId) {
                    filters.role_id = roleId;
                }
            }

            // Performed By filter
            if (selectedUser) {
                filters.performed_by_user_id = parseInt(selectedUser);
            }

            // Score range filter (now backend-supported)
            if (scoreMin > 0) {
                filters.overall_score_min = scoreMin;
            }
            if (scoreMax < 5) {
                filters.overall_score_max = scoreMax;
            }

            // Date range filter (now backend-supported, convert to ISO 8601)
            if (dateFrom) {
                filters.created_at_from = `${dateFrom}T00:00:00`;
            }
            if (dateTo) {
                filters.created_at_to = `${dateTo}T23:59:59`;
            }

            // Search filter (now backend-supported, searches candidate name and role name)
            if (searchTerm) {
                filters.search = searchTerm;
            }

            // Advanced filters (now backend-supported)
            if (greenMin !== null && greenMin > 0) {
                filters.green_count_min = greenMin;
            }
            if (yellowMin !== null && yellowMin > 0) {
                filters.yellow_count_min = yellowMin;
            }
            if (redMax !== null) {
                filters.red_count_max = redMax;
            }
            if (disqualifiersFilter === 'has') {
                filters.has_disqualifiers = true;
            } else if (disqualifiersFilter === 'none') {
                filters.has_disqualifiers = false;
            }

            // Parse sort field
            const [field, direction] = sortField.split('-');
            if (field === 'score') {
                filters.sort_by = 'overall_score';
                filters.order = direction === 'asc' ? 'asc' : 'desc';
            } else if (field === 'date') {
                filters.sort_by = 'completed_at';
                filters.order = direction === 'asc' ? 'asc' : 'desc';
            }
            // Note: name sorting will be handled client-side

            // Store current filters for pagination
            this.currentFilters = filters;
            this.currentSortField = sortField; // Store for client-side name sorting

            // Fetch from backend
            const response = await apiService.getAnalysisResults(filters);
            let analyses = response.analyses || [];

            // Store pagination info
            this.totalResults = response.total || 0;
            this.hasMore = response.has_more || false;

            // Map backend format to frontend format with Phase 5 fields
            this.filteredAnalyses = analyses.map(analysis => ({
                id: analysis.analysis_id,  // Must be "id" for getAnalysisDetails() to work
                roleId: analysis.role_id,
                roleName: analysis.role_name,
                userId: analysis.candidate_id,  // ✅ Use candidate_id (unique for both Naukri and LinkedIn)
                naukriUserId: analysis.naukri_user_id,  // Keep for reference
                userName: analysis.candidate_name,
                email: analysis.email,
                phone: analysis.phone,
                profileUrl: analysis.profile_url,
                resumePdfUrl: analysis.resume_pdf_url,  // Add resume URL
                score: analysis.overall_score,
                // Phase 5: Pre-calculated counts
                greenCount: analysis.must_haves_green_count || 0,
                yellowCount: analysis.must_haves_yellow_count || 0,
                redCount: analysis.must_haves_red_count || 0,
                totalCount: analysis.must_haves_total_count || 0,
                disqualifiersCount: analysis.disqualifiers_present_count || 0,
                hasDisqualifiers: analysis.has_disqualifiers || false,
                analysisDate: analysis.completed_at || analysis.created_at,
                performedBy: analysis.performed_by_user_name || 'Unknown',
                source: analysis.source_type,  // ✅ REST API returns source_type (not source)
                _fullDetailsLoaded: false  // Track if full details have been fetched
            }));

            // Group analyses by candidate for better UX
            this.groupedCandidates = this.groupAnalysesByCandidate(this.filteredAnalyses);

            // Client-side name sorting (backend doesn't support this)
            if (field === 'name') {
                this.groupedCandidates.sort((a, b) => {
                    const nameA = (a.userName || '').toLowerCase();
                    const nameB = (b.userName || '').toLowerCase();
                    const comparison = nameA.localeCompare(nameB);
                    return direction === 'asc' ? comparison : -comparison;
                });
            }

            // Initialize current page if not set
            if (!this.currentPage) {
                this.currentPage = 1;
            }

            // Only reset to page 1 if this is not the initial load
            if (this.isInitialLoad !== true) {
                this.currentPage = 1;
                this.updateURLWithPage(this.currentPage);
            }

            // Update pagination controls
            this.updatePaginationControls();

            // Use debounced rendering for better performance
            this.scheduleRender();

            console.log(`[Dashboard] Fetched ${this.filteredAnalyses.length} analyses, total: ${this.totalResults}`);
        } catch (error) {
            console.error('[Dashboard] Error applying filters:', error);
            this.showCandidateDBError('Failed to fetch analysis results: ' + error.message);
        }
    }

    goToPreviousPage() {
        if (this.isLoadingPage) return; // Prevent double-click
        if (this.currentPage > 1) {
            this.loadPage(this.currentPage - 1);
        }
    }

    goToNextPage() {
        if (this.isLoadingPage) return; // Prevent double-click
        const totalPages = Math.ceil(this.totalResults / 50);
        if (this.currentPage < totalPages) {
            this.loadPage(this.currentPage + 1);
        }
    }

    async loadPage(page) {
        if (this.isLoadingPage) return; // Prevent concurrent loads

        try {
            this.isLoadingPage = true;
            this.currentPage = page;

            // Disable pagination buttons during load
            const prevBtn = document.getElementById('prev-page');
            const nextBtn = document.getElementById('next-page');
            if (prevBtn) prevBtn.disabled = true;
            if (nextBtn) nextBtn.disabled = true;

            // Calculate offset
            const offset = (page - 1) * 50;

            // Use stored filters and update offset (ensure currentFilters exists with defaults)
            const baseFilters = this.currentFilters || { limit: 50, sort_by: 'completed_at', order: 'desc' };
            const filters = { ...baseFilters, offset };

            // Fetch data for this page
            const response = await apiService.getAnalysisResults(filters);
            let analyses = response.analyses || [];

            // Store pagination info
            this.totalResults = response.total || 0;
            this.hasMore = response.has_more || false;

            // Map backend format to frontend format
            this.filteredAnalyses = analyses.map(analysis => ({
                id: analysis.analysis_id,  // Must be "id" for getAnalysisDetails() to work
                roleId: analysis.role_id,
                roleName: analysis.role_name,
                userId: analysis.candidate_id,  // ✅ Use candidate_id (unique for both Naukri and LinkedIn)
                naukriUserId: analysis.naukri_user_id,  // Keep for reference
                userName: analysis.candidate_name,
                email: analysis.email,
                phone: analysis.phone,
                profileUrl: analysis.profile_url,
                resumePdfUrl: analysis.resume_pdf_url,  // Add resume URL
                score: analysis.overall_score,
                greenCount: analysis.must_haves_green_count || 0,
                yellowCount: analysis.must_haves_yellow_count || 0,
                redCount: analysis.must_haves_red_count || 0,
                totalCount: analysis.must_haves_total_count || 0,
                disqualifiersCount: analysis.disqualifiers_present_count || 0,
                hasDisqualifiers: analysis.has_disqualifiers || false,
                analysisDate: analysis.completed_at || analysis.created_at,
                performedBy: analysis.performed_by_user_name || 'Unknown',
                source: analysis.source_type,  // ✅ REST API returns source_type (not source)
                _fullDetailsLoaded: false  // Track if full details have been fetched
            }));

            // Group analyses by candidate
            this.groupedCandidates = this.groupAnalysesByCandidate(this.filteredAnalyses);

            // Client-side name sorting if needed
            const sortField = this.currentSortField || 'score-desc';
            const [field, direction] = sortField.split('-');
            if (field === 'name') {
                this.groupedCandidates.sort((a, b) => {
                    const nameA = (a.userName || '').toLowerCase();
                    const nameB = (b.userName || '').toLowerCase();
                    const comparison = nameA.localeCompare(nameB);
                    return direction === 'asc' ? comparison : -comparison;
                });
            }

            // Update pagination controls
            this.updatePaginationControls();

            // Update URL
            this.updateURLWithPage(page);

            // Render
            this.scheduleRender();

            console.log(`[Dashboard] Loaded page ${page}`);
        } catch (error) {
            console.error('[Dashboard] Error loading page:', error);
            this.showCandidateDBError('Failed to load page: ' + error.message);
        } finally {
            this.isLoadingPage = false;
        }
    }

    updatePaginationControls() {
        const paginationControls = document.getElementById('pagination-controls');
        const prevBtn = document.getElementById('prev-page');
        const nextBtn = document.getElementById('next-page');
        const pageInfo = document.getElementById('page-info');
        const pageNumbers = document.getElementById('page-numbers');

        if (!paginationControls || !prevBtn || !nextBtn || !pageInfo) return;

        const totalPages = Math.ceil(this.totalResults / 50);

        // Show/hide pagination controls
        if (this.totalResults > 50) {
            paginationControls.classList.remove('hidden');
        } else {
            paginationControls.classList.add('hidden');
            return;
        }

        // Update page info
        pageInfo.textContent = `Page ${this.currentPage} of ${totalPages}`;

        // Enable/disable buttons
        prevBtn.disabled = this.currentPage === 1;
        nextBtn.disabled = this.currentPage >= totalPages;

        // Generate page number buttons
        if (pageNumbers) {
            pageNumbers.innerHTML = this.generatePageNumbers(this.currentPage, totalPages);
        }
    }

    /**
     * Generate page number buttons with ellipsis for large page counts
     */
    generatePageNumbers(currentPage, totalPages) {
        if (totalPages <= 1) return '';

        const pages = [];
        const maxVisiblePages = 7; // Maximum number of page buttons to show

        if (totalPages <= maxVisiblePages) {
            // Show all pages if total is small
            for (let i = 1; i <= totalPages; i++) {
                pages.push(i);
            }
        } else {
            // Always show first page
            pages.push(1);

            if (currentPage > 3) {
                pages.push('...');
            }

            // Show pages around current page
            const start = Math.max(2, currentPage - 1);
            const end = Math.min(totalPages - 1, currentPage + 1);

            for (let i = start; i <= end; i++) {
                if (!pages.includes(i)) {
                    pages.push(i);
                }
            }

            if (currentPage < totalPages - 2) {
                pages.push('...');
            }

            // Always show last page
            if (!pages.includes(totalPages)) {
                pages.push(totalPages);
            }
        }

        return pages.map(page => {
            if (page === '...') {
                return `<span class="page-ellipsis">...</span>`;
            }
            const isActive = page === currentPage;
            return `<button class="page-number${isActive ? ' active' : ''}"
                            data-action="goto-page"
                            data-page="${page}"
                            ${isActive ? 'disabled' : ''}>${page}</button>`;
        }).join('');
    }

    /**
     * Get score counts - uses Phase 5 pre-calculated fields
     */
    calculateScoreCounts(analysis) {
        // Use Phase 5 pre-calculated counts directly
        return {
            green: analysis.greenCount || 0,
            yellow: analysis.yellowCount || 0,
            red: analysis.redCount || 0,
            disqualifiers: analysis.disqualifiersCount || 0
        };
    }

    updateScoreRange() {
        const scoreMin = document.getElementById('score-min')?.value || 0;
        const scoreMax = document.getElementById('score-max')?.value || 5;
        const display = document.getElementById('score-range-display');

        if (display) {
            display.textContent = `${scoreMin} - ${scoreMax}`;
        }

        // Ensure min doesn't exceed max
        if (parseFloat(scoreMin) > parseFloat(scoreMax)) {
            document.getElementById('score-max').value = scoreMin;
        }
    }

    resetFilters() {
        this.clearPendingFilters();

        document.getElementById('candidate-role-filter').value = '';
        document.getElementById('score-min').value = '0';
        document.getElementById('score-max').value = '5';
        document.getElementById('green-min').value = '';
        document.getElementById('yellow-min').value = '';
        document.getElementById('red-max').value = '';
        document.getElementById('disqualifiers-filter').value = 'all';
        document.getElementById('candidate-search').value = '';
        document.getElementById('date-from').value = '';
        document.getElementById('date-to').value = '';
        document.getElementById('sort-field').value = 'score-desc';

        this.updateScoreRange();

        this.applyFilters();
    }

    async clearRejectionsForRole() {
        const selectedRole = document.getElementById('candidate-role-filter')?.value;

        if (!selectedRole) {
            alert('Please select a specific role to clear rejections for.');
            return;
        }

        // Find the role ID for the selected role name
        const selectedRoleId = this.findRoleIdByName(selectedRole);
        if (!selectedRoleId) {
            alert(`Could not find role ID for: ${selectedRole}`);
            return;
        }

        // Count candidates that would be affected
        const affectedCandidates = this.rejectedCandidates.filter(candidate =>
            candidate.rejectedInRoles.includes(selectedRoleId)
        );

        if (affectedCandidates.length === 0) {
            alert(`No candidates are rejected for role: ${selectedRole}`);
            return;
        }

        const confirmMessage = `Are you sure you want to clear rejections for ${affectedCandidates.length} candidate(s) in role "${selectedRole}"?`;
        if (!confirm(confirmMessage)) {
            return;
        }

        try {
            console.log(`[Dashboard] Clearing rejections for role: ${selectedRole} (ID: ${selectedRoleId})`);

            const response = await chrome.runtime.sendMessage({
                type: 'CLEAR_REJECTIONS_FOR_ROLE',
                data: { roleId: selectedRoleId }
            });

            if (response.success) {
                console.log(`[Dashboard] Successfully cleared ${response.clearedCount} rejections for role ${selectedRole}`);
                alert(`Successfully cleared rejections for ${response.clearedCount} candidate(s).`);
                // Reload data to reflect changes
                await this.loadCandidateDatabase();
            } else {
                throw new Error(response.error || 'Failed to clear rejections');
            }
        } catch (error) {
            console.error('[Dashboard] Error clearing rejections for role:', error);
            alert('Error clearing rejections: ' + error.message);
        }
    }

    /**
     * Collect current filter values for API calls
     * Centralized filter collection used by both display and export
     */
    collectCurrentFilters() {
        const filters = {};

        // Source filter (LinkedIn/Naukri)
        const sourceSelect = document.getElementById('source-filter');
        if (sourceSelect && sourceSelect.value) {
            filters.source_type = sourceSelect.value;
        }

        // Role filter
        const roleSelect = document.getElementById('candidate-role-filter');
        if (roleSelect && roleSelect.value) {
            const roleId = this.findRoleIdByName(roleSelect.value);
            if (roleId) {
                filters.role_id = roleId;
            }
        }

        // User filter (performed by)
        const userSelect = document.getElementById('performed-by-filter');
        if (userSelect && userSelect.value) {
            filters.performed_by_user_id = parseInt(userSelect.value);
        }

        // Score filters
        const scoreMin = document.getElementById('score-min');
        const scoreMax = document.getElementById('score-max');
        if (scoreMin && scoreMin.value) {
            const min = parseFloat(scoreMin.value);
            if (min > 0) {
                filters.overall_score_min = min;
            }
        }
        if (scoreMax && scoreMax.value) {
            const max = parseFloat(scoreMax.value);
            if (max < 5) {
                filters.overall_score_max = max;
            }
        }

        // Date filters
        const dateFrom = document.getElementById('date-from');
        const dateTo = document.getElementById('date-to');
        if (dateFrom && dateFrom.value) {
            filters.created_at_from = `${dateFrom.value}T00:00:00`;
        }
        if (dateTo && dateTo.value) {
            filters.created_at_to = `${dateTo.value}T23:59:59`;
        }

        // Search filter
        const searchInput = document.getElementById('candidate-search');
        if (searchInput && searchInput.value.trim()) {
            filters.search = searchInput.value.trim();
        }

        // Advanced criteria filters
        const greenMin = document.getElementById('green-min');
        const yellowMin = document.getElementById('yellow-min');
        const redMax = document.getElementById('red-max');
        if (greenMin && greenMin.value) {
            const green = parseInt(greenMin.value);
            if (green > 0) {
                filters.green_count_min = green;
            }
        }
        if (yellowMin && yellowMin.value) {
            const yellow = parseInt(yellowMin.value);
            if (yellow > 0) {
                filters.yellow_count_min = yellow;
            }
        }
        if (redMax && redMax.value !== '') {
            filters.red_count_max = parseInt(redMax.value);
        }

        // Disqualifiers filter
        const disqualifiersSelect = document.getElementById('disqualifiers-filter');
        if (disqualifiersSelect && disqualifiersSelect.value !== 'all') {
            filters.has_disqualifiers = disqualifiersSelect.value === 'has';
        }

        return filters;
    }

    async exportCandidatesCSV() {
        try {
            // Collect ALL currently active filters (same as used for display)
            const filters = this.collectCurrentFilters();

            console.log('[Dashboard] Exporting candidates to CSV with filters:', filters);

            // Call backend export endpoint with all filters
            const csvBlob = await apiService.exportCSV(filters);

            // Create download link
            const url = window.URL.createObjectURL(csvBlob);
            const a = document.createElement('a');
            a.href = url;

            // Generate filename with current filters
            const selectedRoleName = document.getElementById('candidate-role-filter')?.value;
            const rolePrefix = selectedRoleName ? `${selectedRoleName.replace(/[^a-zA-Z0-9]/g, '_')}_` : '';
            const timestamp = new Date().toISOString().split('T')[0];

            a.download = `${rolePrefix}candidates_${timestamp}.csv`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            window.URL.revokeObjectURL(url);

            console.log('[Dashboard] CSV export completed');
        } catch (error) {
            console.error('[Dashboard] Error exporting CSV:', error);
            alert('Error exporting CSV: ' + error.message);
        }
    }

    renderCandidateDatabase() {
        // Update statistics
        this.updateCandidateStatistics();

        // Populate role filter
        this.populateRoleFilter();

        // Render active candidates
        this.renderActiveCandidates();

        // Rejected candidates section is hidden (future phase)
        // this.renderRejectedCandidates();
    }

    updateCandidateStatistics() {
        // Use total results from backend for accurate count
        const analysisCount = this.totalResults || (this.filteredAnalyses ? this.filteredAnalyses.length : 0);

        // Count unique roles from current page's analyses
        const allRoles = new Set();
        if (this.filteredAnalyses) {
            this.filteredAnalyses.forEach(analysis => {
                if (analysis.roleName) allRoles.add(analysis.roleName);
            });
        }

        // Display counts (note: total-candidates now shows analyses count)
        document.getElementById('total-candidates').textContent = analysisCount;
        document.getElementById('total-roles').textContent = allRoles.size;
        document.getElementById('rejected-count').textContent = '0'; // Will be updated when rejection features are implemented
    }

    populateRoleFilter() {
        const roleFilter = document.getElementById('candidate-role-filter');

        // Clear existing options except "All Roles"
        roleFilter.innerHTML = '<option value="">All Roles</option>';

        // Use roles from this.roles (loaded from backend)
        const sortedRoles = [...this.roles].sort((a, b) => a.name.localeCompare(b.name));

        sortedRoles.forEach(role => {
            const option = document.createElement('option');
            option.value = role.name;
            option.textContent = role.name;
            roleFilter.appendChild(option);
        });
    }

    renderActiveCandidates() {
        const content = document.getElementById('active-candidates-content');
        const header = document.getElementById('active-candidates-header');

        if (!this.filteredAnalyses || this.filteredAnalyses.length === 0) {
            content.innerHTML = `
                <div class="empty-state" style="text-align: center; padding: 40px; color: #6c757d;">
                    <div style="font-size: 48px; margin-bottom: 15px;">📊</div>
                    <h3 style="color: #374151; margin-bottom: 10px;">No Analyses Found</h3>
                    <p>No analyses match your current filters.</p>
                    <p style="font-size: 14px; margin-top: 15px;">
                        Try adjusting your filters or analyze some candidates from the <strong>Analyzer</strong> tab.
                    </p>
                </div>
            `;
            header.textContent = '📊 Analyses (0)';
            return;
        }

        // Display individual analyses (not grouped by candidate)
        // Backend returns 50 analyses per page
        const pageAnalyses = this.filteredAnalyses;

        // Update header with total count from backend
        header.textContent = `📊 Analyses (${this.totalResults || this.filteredAnalyses.length})`;

        // Render individual analysis cards
        const cardsHTML = pageAnalyses.map((analysis, index) => {
            return this.renderAnalysisCard(analysis, index);
        }).join('');

        content.innerHTML = cardsHTML || '<div class="empty-state">No analyses to display</div>';
    }

    /**
     * Render a single analysis card (not grouped)
     */
    renderAnalysisCard(analysis, index) {
        const score = analysis.score || 0;
        const scoreColor = this.getScoreColor(score);
        const analysisDate = new Date(analysis.analysisDate).toLocaleDateString();

        // Generate unique card ID
        const cardId = `analysis-card-${analysis.id}-${index}`;

        return `
            <div class="candidate-card" style="
                margin-bottom: 24px;
                border-radius: 12px;
                overflow: hidden;
                box-shadow: 0 4px 6px rgba(0,0,0,0.07), 0 1px 3px rgba(0,0,0,0.06);
                border: 1px solid #e2e8f0;
                transition: all 0.3s ease;
                background: white;
            ">
                <!-- Clickable Header -->
                <div class="candidate-card-header analysis-card-header" style="
                    background: linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%);
                    padding: 20px 24px;
                    cursor: pointer;
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    border-bottom: 2px solid #e2e8f0;
                    transition: background 0.2s ease;
                " data-action="toggle-analysis-card" data-card-id="${cardId}" data-analysis-id="${analysis.id}">

                    <div style="display: flex; align-items: center; gap: 16px; flex: 1;">
                        <span class="toggle-icon" style="
                            font-family: monospace;
                            font-size: 18px;
                            font-weight: bold;
                            color: #6366f1;
                            width: 24px;
                            transition: transform 0.3s ease;
                        ">▶</span>
                        <div style="flex: 1;">
                            <div style="display: flex; align-items: center; gap: 12px; margin-bottom: 6px;">
                                <h3 style="
                                    margin: 0;
                                    color: #1e293b;
                                    font-size: 20px;
                                    font-weight: 700;
                                    letter-spacing: -0.01em;
                                ">${this.escapeHtml(analysis.userName)}</h3>
                                ${this.renderSourceBadge(analysis)}
                            </div>
                            <div style="
                                font-size: 13px;
                                color: #64748b;
                                line-height: 1.5;
                                display: flex;
                                gap: 16px;
                                flex-wrap: wrap;
                                align-items: center;
                            ">
                                <span style="display: flex; align-items: center; gap: 4px; background: #e0e7ff; color: #4338ca; padding: 2px 8px; border-radius: 4px; font-weight: 500;">
                                    🎯 ${this.escapeHtml(analysis.roleName || 'Unknown Role')}
                                </span>
                                <span style="display: flex; align-items: center; gap: 4px;">
                                    📅 ${analysisDate}
                                </span>
                                ${analysis.email ? `
                                    <span style="display: flex; align-items: center; gap: 4px;">
                                        📧 ${this.escapeHtml(analysis.email)}
                                    </span>
                                ` : ''}
                                ${analysis.phone ? `
                                    <span style="display: flex; align-items: center; gap: 4px;">
                                        📱 ${this.escapeHtml(analysis.phone)}
                                    </span>
                                ` : ''}
                            </div>
                        </div>
                    </div>

                    <div style="display: flex; align-items: center; gap: 20px;">
                        <!-- Score Counts -->
                        <div style="
                            display: flex;
                            gap: 12px;
                            padding: 10px 16px;
                            background: white;
                            border-radius: 8px;
                            box-shadow: 0 1px 3px rgba(0,0,0,0.1);
                        ">
                            <div style="display: flex; align-items: center; gap: 6px;">
                                <span style="font-size: 16px;">🟩</span>
                                <span style="font-weight: 700; color: #22c55e; font-size: 15px;">${analysis.greenCount}</span>
                            </div>
                            <div style="display: flex; align-items: center; gap: 6px;">
                                <span style="font-size: 16px;">🟨</span>
                                <span style="font-weight: 700; color: #eab308; font-size: 15px;">${analysis.yellowCount}</span>
                            </div>
                            <div style="display: flex; align-items: center; gap: 6px;">
                                <span style="font-size: 16px;">🟥</span>
                                <span style="font-weight: 700; color: #ef4444; font-size: 15px;">${analysis.redCount}</span>
                            </div>
                            <div style="display: flex; align-items: center; gap: 6px; padding-left: 8px; border-left: 2px solid #e2e8f0;">
                                <span style="font-size: 16px;">🚫</span>
                                <span style="font-weight: 700; color: ${analysis.disqualifiersCount > 0 ? '#ef4444' : '#94a3b8'}; font-size: 15px;">${analysis.disqualifiersCount}</span>
                            </div>
                        </div>

                        <!-- Overall Score Badge -->
                        <div style="
                            background: ${scoreColor};
                            color: white;
                            padding: 12px 20px;
                            border-radius: 12px;
                            font-size: 18px;
                            font-weight: 800;
                            box-shadow: 0 2px 8px ${scoreColor}33;
                            min-width: 80px;
                            text-align: center;
                        ">
                            ${score.toFixed(1)}<span style="font-size: 14px; opacity: 0.9;">/5</span>
                        </div>
                    </div>
                </div>

                <!-- Collapsible Body (Hidden by default) -->
                <div id="${cardId}" class="analysis-card-body" style="display: none; background: white;">
                    <!-- Content will be loaded here on expand -->
                </div>
            </div>
        `;
    }

    /**
     * Render a single grouped candidate card with Phase 5 fields (Collapsible)
     * @deprecated Use renderAnalysisCard instead for individual analyses
     */
    renderGroupedCandidateCard(candidate, index) {
        const latest = candidate.latestAnalysis;
        const score = latest.score || 0;
        const scoreColor = this.getScoreColor(score);

        // Convert roles Set to array for display
        const rolesArray = Array.from(candidate.roles);

        // Generate unique card ID
        const cardId = `candidate-card-${candidate.userId}-${index}`;

        return `
            <div class="candidate-card" style="
                margin-bottom: 24px;
                border-radius: 12px;
                overflow: hidden;
                box-shadow: 0 4px 6px rgba(0,0,0,0.07), 0 1px 3px rgba(0,0,0,0.06);
                border: 1px solid #e2e8f0;
                transition: all 0.3s ease;
                background: white;
            ">
                <!-- Clickable Header -->
                <div class="candidate-card-header" style="
                    background: linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%);
                    padding: 20px 24px;
                    cursor: pointer;
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    border-bottom: 2px solid #e2e8f0;
                    transition: background 0.2s ease;
                " data-action="toggle-candidate-card" data-card-id="${cardId}"
                   onmouseenter="this.style.background='linear-gradient(135deg, #f1f5f9 0%, #e2e8f0 100%)'"
                   onmouseleave="this.style.background='linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)'">

                    <div style="display: flex; align-items: center; gap: 16px; flex: 1;">
                        <span class="toggle-icon" style="
                            font-family: monospace;
                            font-size: 18px;
                            font-weight: bold;
                            color: #6366f1;
                            width: 24px;
                            transition: transform 0.3s ease;
                        ">▶</span>
                        <div style="flex: 1;">
                            <div style="display: flex; align-items: center; gap: 12px; margin-bottom: 6px;">
                                <h3 style="
                                    margin: 0;
                                    color: #1e293b;
                                    font-size: 20px;
                                    font-weight: 700;
                                    letter-spacing: -0.01em;
                                ">${this.escapeHtml(candidate.userName)}</h3>
                                ${this.renderSourceBadge(latest)}
                            </div>
                            <div style="
                                font-size: 13px;
                                color: #64748b;
                                line-height: 1.5;
                                display: flex;
                                gap: 16px;
                                flex-wrap: wrap;
                            ">
                                ${candidate.email ? `
                                    <span style="display: flex; align-items: center; gap: 4px;">
                                        <span style="font-size: 14px;">📧</span>
                                        ${this.escapeHtml(candidate.email)}
                                    </span>
                                ` : ''}
                                ${candidate.phone ? `
                                    <span style="display: flex; align-items: center; gap: 4px;">
                                        <span style="font-size: 14px;">📱</span>
                                        ${this.escapeHtml(candidate.phone)}
                                    </span>
                                ` : ''}
                            </div>
                        </div>
                    </div>

                    <div style="display: flex; align-items: center; gap: 20px;">
                        <!-- Score Counts -->
                        <div style="
                            display: flex;
                            gap: 12px;
                            padding: 10px 16px;
                            background: white;
                            border-radius: 8px;
                            box-shadow: 0 1px 3px rgba(0,0,0,0.1);
                        ">
                            <div style="display: flex; align-items: center; gap: 6px;">
                                <span style="font-size: 16px;">🟩</span>
                                <span style="font-weight: 700; color: #22c55e; font-size: 15px;">${latest.greenCount}</span>
                            </div>
                            <div style="display: flex; align-items: center; gap: 6px;">
                                <span style="font-size: 16px;">🟨</span>
                                <span style="font-weight: 700; color: #eab308; font-size: 15px;">${latest.yellowCount}</span>
                            </div>
                            <div style="display: flex; align-items: center; gap: 6px;">
                                <span style="font-size: 16px;">🟥</span>
                                <span style="font-weight: 700; color: #ef4444; font-size: 15px;">${latest.redCount}</span>
                            </div>
                            <div style="display: flex; align-items: center; gap: 6px; padding-left: 8px; border-left: 2px solid #e2e8f0;">
                                <span style="font-size: 16px;">🚫</span>
                                <span style="font-weight: 700; color: ${latest.disqualifiersCount > 0 ? '#ef4444' : '#94a3b8'}; font-size: 15px;">${latest.disqualifiersCount}</span>
                            </div>
                        </div>

                        <!-- Overall Score Badge -->
                        <div style="
                            background: ${scoreColor};
                            color: white;
                            padding: 12px 20px;
                            border-radius: 12px;
                            font-size: 18px;
                            font-weight: 800;
                            box-shadow: 0 2px 8px ${scoreColor}33;
                            min-width: 80px;
                            text-align: center;
                        ">
                            ${score.toFixed(1)}<span style="font-size: 14px; opacity: 0.9;">/5</span>
                        </div>
                    </div>
                </div>

                <!-- Collapsible Body (Hidden by default) -->
                <div id="${cardId}" class="candidate-card-body" style="display: none; background: white;">
                    <!-- Content will be loaded here on expand -->
                </div>
            </div>
        `;
    }

    renderAnalysisContent(fullAnalysis) {
        if (!fullAnalysis) {
            return '<div class="empty-state">Analysis details not available.</div>';
        }

        // Reuse existing analysis rendering logic
        let content = '';

        if (fullAnalysis.evaluationSummary) {
            content += `
                <div style="background: #f0f9ff; border: 1px solid #0ea5e9; border-radius: 8px; padding: 16px; margin-bottom: 20px;">
                    <h4 style="color: #0369a1; margin: 0 0 8px 0; font-size: 16px; font-weight: 600;">📋 Evaluation Summary</h4>
                    <p style="color: #374151; font-size: 14px; line-height: 1.6; margin: 0;">${this.escapeHtml(fullAnalysis.evaluationSummary)}</p>
                </div>
            `;
        }

        // Add Key Findings section
        if (fullAnalysis.keyFindings && fullAnalysis.keyFindings.length > 0) {
            content += `
                <div style="background: #fefbf3; border: 1px solid #f59e0b; border-radius: 8px; padding: 16px; margin-bottom: 20px;">
                    <h4 style="color: #a16207; margin: 0 0 8px 0; font-size: 16px; font-weight: 600;">🔍 Key Findings</h4>
                    <ul style="color: #374151; font-size: 14px; line-height: 1.6; margin: 0; padding-left: 20px;">
                        ${fullAnalysis.keyFindings.map(finding => `<li>${this.escapeHtml(finding)}</li>`).join('')}
                    </ul>
                </div>
            `;
        }

        // Add Disqualifiers section
        if (fullAnalysis.disqualifiers && fullAnalysis.disqualifiers.length > 0) {
            content += this.renderDisqualifiers(fullAnalysis.disqualifiers);
        }

        if (fullAnalysis.mustHaves && fullAnalysis.mustHaves.length > 0) {
            content += this.renderCriteria(fullAnalysis.mustHaves, '🎯 Must-Haves', '#dc2626');
        }

        if (fullAnalysis.goodToHaves && fullAnalysis.goodToHaves.length > 0) {
            content += this.renderCriteria(fullAnalysis.goodToHaves, '⭐ Good-to-Haves', '#059669');
        }

        // Add Missing Keywords section
        if (fullAnalysis.missingKeywords && fullAnalysis.missingKeywords.length > 0) {
            content += `
                <div style="margin-bottom: 20px;">
                    <h4 style="color: #d97706; margin: 0 0 12px 0; font-size: 16px; font-weight: 600;">⚠️ Missing Keywords</h4>
                    <div style="display: flex; flex-wrap: wrap; gap: 8px;">
                        ${fullAnalysis.missingKeywords.map(keyword => `
                            <span style="background: #fef3c7; color: #92400e; padding: 4px 8px; border-radius: 12px; font-size: 12px; font-weight: 500;">
                                ${this.escapeHtml(keyword)}
                            </span>
                        `).join('')}
                    </div>
                </div>
            `;
        }

        return content || '<div class="empty-state">No detailed analysis available.</div>';
    }

    renderRejectedCandidates() {
        const content = document.getElementById('rejected-candidates-content');
        const clearButton = document.getElementById('clear-rejections-role');
        const selectedRole = document.getElementById('candidate-role-filter')?.value;

        // Update clear button text and state
        if (selectedRole) {
            clearButton.textContent = `Clear Rejections for ${selectedRole}`;
            clearButton.disabled = false;
        } else {
            clearButton.textContent = 'Clear Rejections for Role';
            clearButton.disabled = true;
        }

        // Filter rejected candidates by selected role
        let filteredRejected = this.rejectedCandidates;
        if (selectedRole) {
            const selectedRoleId = this.findRoleIdByName(selectedRole);
            filteredRejected = this.rejectedCandidates.filter(candidate => {
                return candidate.rejectedInRoles && candidate.rejectedInRoles.includes(selectedRoleId);
            });
        }

        // Update rejected count
        document.getElementById('rejected-count').textContent = filteredRejected.length;

        if (filteredRejected.length === 0) {
            const message = selectedRole
                ? `No candidates rejected for role: ${selectedRole}`
                : 'No rejected candidates in database.';
            content.innerHTML = `<div class="empty-state">${message}</div>`;
            return;
        }

        const rejectedHTML = filteredRejected.map(candidate => {
            // Convert role IDs to role names for display
            const roleNames = candidate.rejectedInRoles.map(roleId =>
                this.findRoleNameById(roleId) || roleId
            );

            // Show only roles relevant to current filter
            const relevantRoles = selectedRole
                ? [selectedRole]
                : roleNames;
            const rolesList = relevantRoles.join(', ');

            // Use role ID for restore button
            const restoreRoleId = selectedRole
                ? this.findRoleIdByName(selectedRole)
                : candidate.rejectedInRoles[0];

            return `
                <div class="rejected-item">
                    <div class="rejected-info">
                        <div class="rejected-name">${this.escapeHtml(candidate.userName)}</div>
                        <div class="rejected-roles">Rejected for: ${this.escapeHtml(rolesList)}</div>
                    </div>
                    <button class="btn-secondary btn-small" data-action="restore-candidate" 
                            data-user-id="${candidate.userId}" data-role-id="${restoreRoleId}">
                        Restore
                    </button>
                </div>
            `;
        }).join('');

        content.innerHTML = rejectedHTML;
    }

    findRoleIdByName(roleName) {
        // Look through stored roles to find ID by name
        const role = this.roles.find(r => r.name === roleName);
        if (role) {
            return role.id;
        }

        // Fallback: look through filtered analyses to find role ID
        const analysis = this.filteredAnalyses.find(a => a.roleName === roleName);
        return analysis ? analysis.roleId : null;
    }

    findRoleNameById(roleId) {
        // Look through stored roles to find name by ID
        const role = this.roles.find(r => r.id === roleId);
        if (role) {
            return role.name;
        }

        // Fallback: look through filtered analyses to find role name
        const analysis = this.filteredAnalyses.find(a => a.roleId === roleId);
        return analysis ? analysis.roleName : null;
    }

    // URL and Performance Management
    getPageFromURL() {
        const urlParams = new URLSearchParams(window.location.search);
        const page = parseInt(urlParams.get('page'));
        return page > 0 ? page : 1;
    }

    getTabFromURL() {
        const urlParams = new URLSearchParams(window.location.search);
        return urlParams.get('tab') || 'analyzer';
    }

    updateURLWithTabAndPage(tab, page = null) {
        const url = new URL(window.location);

        // Update tab
        if (tab && tab !== 'analyzer') {
            url.searchParams.set('tab', tab);
        } else {
            url.searchParams.delete('tab');
        }

        // Update page only if explicitly provided
        if (page !== null) {
            if (page > 1) {
                url.searchParams.set('page', page);
            } else {
                url.searchParams.delete('page');
            }
        }
        // If page is null, preserve existing page parameter

        window.history.replaceState({}, '', url);
    }

    updateURLWithPage(page) {
        const currentTab = this.getCurrentActiveTab();
        this.updateURLWithTabAndPage(currentTab, page);
    }

    getCurrentActiveTab() {
        const activeBtn = document.querySelector('.nav-btn.active');
        return activeBtn ? activeBtn.dataset.view : 'analyzer';
    }

    restoreViewFromURL() {
        const tabFromURL = this.getTabFromURL();

        // Switch to the correct tab
        if (tabFromURL !== 'analyzer') {
            this.switchView(tabFromURL);
        }
    }

    // Debounced rendering for performance
    scheduleRender() {
        if (this.renderTimeout) {
            clearTimeout(this.renderTimeout);
        }
        this.renderTimeout = setTimeout(() => {
            this.renderActiveCandidates();
            this.updateCandidateStatistics();
        }, 100);
    }

    // Memory management for large datasets
    cleanupCandidateDBView() {
        // Clear timeouts
        if (this.renderTimeout) {
            clearTimeout(this.renderTimeout);
        }
        if (this.searchTimeout) {
            clearTimeout(this.searchTimeout);
        }

        // Clear large data arrays
        this.candidateData = [];
        this.flattenedAnalyses = [];
        this.filteredAnalyses = [];
        this.rejectedCandidates = [];
    }

    // Optimized card rendering for large datasets
    renderCandidateAnalysisCard(analysis, index) {
        const cardId = `candidate-card-${index}`;

        // Calculate score colors for display (cached for performance)
        const counts = this.calculateScoreCounts(analysis);

        return `
            <div class="result-card" style="margin-bottom: 20px; border-left: 4px solid #6b7280; border: 1px solid #e9ecef; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">
                <div class="result-card-header" style="background: #f8f9fa; padding: 15px; cursor: pointer; display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #e9ecef;" data-action="toggle-card" data-card-id="${cardId}">
                    <div style="display: flex; align-items: center; gap: 12px; flex-wrap: wrap;">
                        <span class="toggle-icon" style="font-family: monospace; font-size: 16px; font-weight: bold; color: #6c757d; width: 20px;">▶</span>
                        <span style="font-weight: 600; color: #2c3e50;">${this.escapeHtml(analysis.userName)}</span>
                        ${analysis.profileUrl ? `<a href="${this.escapeHtml(analysis.profileUrl)}" target="_blank" class="profile-link" style="color: #6366f1; text-decoration: none; font-size: 12px; font-weight: 500; padding: 2px 8px; border: 1px solid #6366f1; border-radius: 12px; transition: all 0.2s; background: transparent;">🔗 Profile</a>` : ''}
                        ${analysis.localResumePath ? `<a href="#" class="resume-link" data-resume-path="file:///${this.escapeHtml(analysis.localResumePath)}" style="color: #10b981; text-decoration: none; font-size: 12px; font-weight: 500; padding: 2px 8px; border: 1px solid #10b981; border-radius: 12px; transition: all 0.2s; cursor: pointer; background: transparent;" title="Click to open local HTML resume in new tab">📄 RESUME</a>` : ''}
                        <a href="#" class="download-report-btn" data-candidate-analysis='${JSON.stringify(analysis).replace(/'/g, "&#39;")}' style="color: #e11d48; text-decoration: none; font-size: 12px; font-weight: 500; padding: 2px 8px; border: 1px solid #e11d48; border-radius: 12px; transition: all 0.2s; cursor: pointer; background: transparent;" title="Download detailed analysis report as PDF">📊 PDF REPORT</a>
                    </div>
                    <div style="display: flex; align-items: center; gap: 15px;">
                        <span style="font-size: 12px; color: #6c757d;">${analysis.roleName}</span>
                        <span style="font-size: 14px; color: #374151; font-weight: 600;"><strong>Score:</strong> ${analysis.score}/5</span>
                        <span style="background: #dcfce7; color: #16a34a; padding: 4px 8px; border-radius: 12px; font-size: 11px; font-weight: 600; border: 1px solid #16a34a;">${counts.green}</span>
                        <span style="background: #fef3c7; color: #d97706; padding: 4px 8px; border-radius: 12px; font-size: 11px; font-weight: 600; border: 1px solid #d97706;">${counts.yellow}</span>
                        <span style="background: #fee2e2; color: #dc2626; padding: 4px 8px; border-radius: 12px; font-size: 11px; font-weight: 600; border: 1px solid #dc2626;">${counts.red}</span>
                        <span style="background: #f3f4f6; color: #374151; padding: 4px 8px; border-radius: 12px; font-size: 11px; font-weight: 600; border: 1px solid #6b7280;" title="Disqualifiers">🚫 ${counts.disqualifiers}</span>
                    </div>
                </div>
                <div id="${cardId}" class="result-card-body" style="display: none; padding: 24px; background: white; max-height: 600px; overflow-y: auto; border-top: 1px solid #e9ecef;">
                    <div style="margin-bottom: 16px; padding-bottom: 12px; border-bottom: 1px solid #e9ecef;">
                        <span style="font-size: 12px; color: #6c757d;">
                            Analysis Date: ${new Date(analysis.analysisDate).toLocaleString()}
                        </span>
                    </div>
                    ${this.renderAnalysisContent(analysis.fullAnalysis)}
                </div>
            </div>
        `;
    }

    showCandidateDBError(message) {
        const content = document.getElementById('active-candidates-content');
        content.innerHTML = `<div class="error-message">${this.escapeHtml(message)}</div>`;
    }

    showCandidateDBLoading(message) {
        const content = document.getElementById('active-candidates-content');
        content.innerHTML = `
            <div class="loading-state" style="text-align: center; padding: 40px; color: #6c757d;">
                <div style="margin-bottom: 15px;">
                    <div style="display: inline-block; width: 20px; height: 20px; border: 2px solid #e9ecef; border-top-color: #667eea; border-radius: 50%; animation: spin 1s linear infinite;"></div>
                </div>
                <div>${this.escapeHtml(message)}</div>
            </div>
        `;
    }

    showLoadingOverlay(message = 'Applying filters...') {
        let overlay = document.getElementById('loading-overlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'loading-overlay';
            overlay.className = 'loading-overlay';
            document.body.appendChild(overlay);
        }
        overlay.innerHTML = `
            <div class="loading-overlay-content">
                <div class="loading-spinner"></div>
                <div class="loading-text">${this.escapeHtml(message)}</div>
            </div>
        `;
        overlay.style.display = 'flex';
    }

    hideLoadingOverlay() {
        const overlay = document.getElementById('loading-overlay');
        if (overlay) {
            overlay.style.display = 'none';
        }
    }

    showToast(message, type = 'info', duration = 4000) {
        let container = document.getElementById('toast-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'toast-container';
            container.className = 'toast-container';
            document.body.appendChild(container);
        }

        const toast = document.createElement('div');
        toast.className = `toast toast-${type}`;

        const icons = {
            success: '✓',
            error: '✕',
            info: 'ℹ'
        };
        toast.innerHTML = `<span>${icons[type] || icons.info}</span><span>${this.escapeHtml(message)}</span>`;

        container.appendChild(toast);

        setTimeout(() => {
            toast.classList.add('toast-hiding');
            setTimeout(() => {
                if (container.contains(toast)) {
                    container.removeChild(toast);
                }
            }, 300);
        }, duration);
    }

    updatePendingFilter(key, value) {
        this.pendingFilters[key] = value;
        this.isFilterPending = true;
        this.updateApplyFiltersButton();
    }

    clearPendingFilters() {
        this.pendingFilters = {};
        this.isFilterPending = false;
        this.updateApplyFiltersButton();
    }

    updateApplyFiltersButton() {
        const btn = document.getElementById('apply-filters');
        if (btn) {
            if (this.isFilterPending) {
                btn.disabled = false;
                btn.classList.add('has-pending');
                btn.textContent = '✓ Apply Filters';
            } else {
                btn.disabled = true;
                btn.classList.remove('has-pending');
                btn.textContent = '✓ Apply Filters';
            }
        }
    }

    async applyPendingFilters() {
        if (!this.isFilterPending && Object.keys(this.pendingFilters).length === 0) {
            return;
        }

        try {
            this.showLoadingOverlay('Applying filters...');

            const btn = document.getElementById('apply-filters');
            if (btn) btn.disabled = true;

            const filters = { ...this.pendingFilters };

            if (Object.keys(filters).length > 0) {
                for (const key in filters) {
                    const element = document.getElementById(key);
                    if (element) {
                        if (element.type === 'checkbox') {
                            element.checked = filters[key];
                        } else {
                            element.value = filters[key];
                        }
                    }
                }
            }

            this.clearPendingFilters();

            await this.applyFilters();

            this.hideLoadingOverlay();
            this.showToast(`Showing ${this.totalResults} results`, 'success', 3000);

        } catch (error) {
            this.hideLoadingOverlay();
            this.showToast('Failed to apply filters: ' + error.message, 'error');
            console.error('[Dashboard] Error applying pending filters:', error);
        }
    }

    /**
     * View candidate's full analysis history
     */
    async viewCandidateHistory(naukriUserId) {
        try {
            console.log(`[Dashboard] Fetching history for candidate: ${naukriUserId}`);

            // Show loading modal
            this.showHistoryLoadingModal();

            // Fetch history from backend
            const history = await apiService.getCandidateHistory(naukriUserId);

            // Show history modal with the data
            this.showCandidateHistoryModal(history);

        } catch (error) {
            console.error('[Dashboard] Error fetching candidate history:', error);
            this.closeHistoryModal();
            alert(`Failed to load candidate history: ${error.message || 'Unknown error'}`);
        }
    }

    /**
     * Show loading state in history modal
     */
    showHistoryLoadingModal() {
        // Remove existing modal if any
        const existing = document.getElementById('candidate-history-modal');
        if (existing) existing.remove();

        // Create modal
        const modal = document.createElement('div');
        modal.id = 'candidate-history-modal';
        modal.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100%; height: 100%;
            background: rgba(0,0,0,0.6); z-index: 10000; display: flex;
            align-items: center; justify-content: center;
        `;

        modal.innerHTML = `
            <div style="background: white; border-radius: 12px; padding: 40px; max-width: 500px; text-align: center;">
                <div style="display: inline-block; width: 40px; height: 40px; border: 4px solid #e9ecef; border-top-color: #6366f1; border-radius: 50%; animation: spin 1s linear infinite; margin-bottom: 20px;"></div>
                <h3 style="color: #333; margin: 0;">Loading Candidate History...</h3>
            </div>
        `;

        document.body.appendChild(modal);
    }

    /**
     * Show candidate history modal
     */
    showCandidateHistoryModal(history) {
        // Remove loading modal
        this.closeHistoryModal();

        // Create modal
        const modal = document.createElement('div');
        modal.id = 'candidate-history-modal';
        modal.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100%; height: 100%;
            background: rgba(0,0,0,0.6); z-index: 10000; display: flex;
            align-items: center; justify-content: center; padding: 20px;
        `;

        const modalContent = document.createElement('div');
        modalContent.style.cssText = `
            background: white; border-radius: 12px; padding: 30px;
            max-width: 900px; width: 100%; max-height: 85vh; overflow-y: auto;
            box-shadow: 0 10px 40px rgba(0,0,0,0.3);
        `;

        // Build history HTML
        const analysesHTML = history.analyses.map((analysis, index) => `
            <div style="border: 1px solid #e0e0e0; border-radius: 8px; padding: 16px; margin-bottom: 12px; background: ${index === 0 ? '#f8f9fa' : 'white'};">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
                    <div>
                        <h4 style="margin: 0; color: #333; font-size: 16px;">
                            ${this.escapeHtml(analysis.role_name)}
                            ${index === 0 ? '<span style="background: #6366f1; color: white; padding: 2px 8px; border-radius: 12px; font-size: 11px; margin-left: 8px;">LATEST</span>' : ''}
                        </h4>
                        <div style="font-size: 12px; color: #999; margin-top: 4px;">
                            ${new Date(analysis.created_at).toLocaleString()}
                        </div>
                    </div>
                    <div style="text-align: right;">
                        <div style="background: ${this.getScoreColor(analysis.overall_score)}; color: white; padding: 6px 12px; border-radius: 16px; font-size: 14px; font-weight: 700;">
                            ${analysis.overall_score.toFixed(1)}/5
                        </div>
                    </div>
                </div>
                <div style="display: flex; gap: 12px; margin-bottom: 12px;">
                    <a href="${this.escapeHtml(analysis.resume_pdf_url)}" target="_blank" class="btn-secondary" style="padding: 8px 16px; font-size: 13px; text-decoration: none;">
                        📄 View Resume PDF
                    </a>
                    <button onclick="dashboard.viewFullAnalysis(${analysis.analysis_id})" class="btn-primary" style="padding: 8px 16px; font-size: 13px;">
                        📊 View Full Analysis
                    </button>
                </div>
            </div>
        `).join('');

        modalContent.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 24px; border-bottom: 2px solid #e0e0e0; padding-bottom: 16px;">
                <div>
                    <h2 style="margin: 0 0 8px 0; color: #333;">📊 Analysis History</h2>
                    <div style="font-size: 14px; color: #666;">
                        <strong>${this.escapeHtml(history.candidate_name)}</strong> • ${history.total_analyses} ${history.total_analyses === 1 ? 'Analysis' : 'Analyses'}
                    </div>
                </div>
                <button onclick="dashboard.closeHistoryModal()" style="background: #f0f0f0; border: none; font-size: 28px; cursor: pointer; width: 40px; height: 40px; border-radius: 50%; display: flex; align-items: center; justify-content: center;">
                    ×
                </button>
            </div>

            <div>
                ${analysesHTML || '<div class="empty-state">No analyses found for this candidate.</div>'}
            </div>
        `;

        modal.appendChild(modalContent);
        document.body.appendChild(modal);

        // Close on background click
        modal.addEventListener('click', (e) => {
            if (e.target === modal) this.closeHistoryModal();
        });
    }

    /**
     * Close history modal
     */
    closeHistoryModal() {
        const modal = document.getElementById('candidate-history-modal');
        if (modal) modal.remove();
    }

    async restoreCandidate(userId, roleId) {
        try {
            console.log(`[Dashboard] Restoring candidate ${userId} for role ${roleId}`);

            if (!userId || !roleId) {
                throw new Error('Both userId and roleId are required');
            }

            const response = await chrome.runtime.sendMessage({
                type: 'RESTORE_REJECTION',
                data: { userId, roleId }
            });

            if (response.success) {
                console.log(`[Dashboard] Successfully restored candidate ${userId} for role ${roleId}`);
                // Reload data to reflect changes
                await this.loadCandidateDatabase();
            } else {
                throw new Error(response.error || 'Failed to restore candidate');
            }
        } catch (error) {
            console.error('[Dashboard] Error restoring candidate:', error);
            alert('Error restoring candidate: ' + error.message);
        }
    }

    toggleAdvancedFilters() {
        const advancedFilters = document.getElementById('advanced-filters');
        const toggleBtn = document.getElementById('advanced-filters-toggle');

        if (advancedFilters.classList.contains('hidden')) {
            advancedFilters.classList.remove('hidden');
            toggleBtn.textContent = 'Advanced ▲';
        } else {
            advancedFilters.classList.add('hidden');
            toggleBtn.textContent = 'Advanced ▼';
        }
    }

    toggleRejectedSection() {
        const rejectedContent = document.getElementById('rejected-candidates-content');
        const toggleBtn = document.getElementById('toggle-rejected');

        if (rejectedContent.classList.contains('hidden')) {
            rejectedContent.classList.remove('hidden');
            toggleBtn.textContent = 'Hide ▲';
        } else {
            rejectedContent.classList.add('hidden');
            toggleBtn.textContent = 'Show ▼';
        }
    }

    // ========================================
    // PHASE 3: Backend API Update Methods
    // ========================================

    /**
     * Update progress view with backend queue data
     */
    async updateProgressView() {
        try {
            const queueSummary = await apiService.getQueueSummary();
            this.analysisQueue = queueSummary.pending || [];

            console.log('[Dashboard] Updated progress view with queue data:', this.analysisQueue.length);

            // Update progress indicators
            this.updateProgressIndicators();

        } catch (error) {
            console.error('[Dashboard] Error updating progress view:', error);
        }
    }

    /**
     * Update results view with backend data
     */
    async updateResultsView() {
        try {
            const results = await apiService.getAnalysisResults({ limit: 20 });
            this.analysisResults = results.analyses || [];

            console.log('[Dashboard] Updated results view:', this.analysisResults.length);

            // Render results
            this.renderResults();

        } catch (error) {
            console.error('[Dashboard] Error updating results view:', error);
        }
    }

    /**
     * Update failed items view with backend data
     */
    async updateFailedItemsView() {
        try {
            const failedResponse = await apiService.getFailedItems({ limit: 50 });

            // Handle different response formats
            if (Array.isArray(failedResponse)) {
                this.failedItems = failedResponse;
            } else if (failedResponse.failed_items && Array.isArray(failedResponse.failed_items)) {
                this.failedItems = failedResponse.failed_items;
            } else if (failedResponse.items && Array.isArray(failedResponse.items)) {
                this.failedItems = failedResponse.items;
            } else {
                this.failedItems = [];
            }

            console.log('[Dashboard] Updated failed items view:', this.failedItems.length);

            // Render failed items
            this.updateFailedItemsDisplay();

        } catch (error) {
            console.error('[Dashboard] Error updating failed items view:', error);
        }
    }

    /**
     * Update all dashboard views
     */
    async updateDashboardViews() {
        await Promise.all([
            this.updateProgressView(),
            this.updateResultsView(),
            this.updateFailedItemsView()
        ]);
    }

    /**
     * Update progress indicators in the UI
     */
    updateProgressIndicators() {
        const progressText = document.getElementById('progress-text');
        const progressBar = document.getElementById('progress-bar');
        const failedCount = document.getElementById('failed-count');

        if (!progressText || !progressBar || !failedCount) return;

        // Calculate progress - we need to enhance this when backend provides more stats
        const total = this.analysisQueue?.length || 0;
        const completed = this.analysisResults?.length || 0;
        const failed = this.failedItems?.length || 0;

        totalProcessed = completed;
        totalInProgress = total;

        // Update progress text
        progressText.textContent = `${completed} profiles completed, ${total} in queue`;

        // Update progress bar
        if (total > 0) {
            const percentage = (completed / (total + completed)) * 100;
            progressBar.style.width = `${percentage}%`;
        } else {
            progressBar.style.width = completed > 0 ? '100%' : '0%';
        }

        // Update failed count
        failedCount.textContent = failed.toString();
    }

    /**
     * Render analysis results
     */
    renderResults() {
        const resultsContent = document.getElementById('results-content');
        if (!resultsContent) return;

        if (this.analysisResults.length === 0) {
            resultsContent.innerHTML = '<div class="empty-state">No analysis results yet.</div>';
            return;
        }

        const resultsHTML = this.analysisResults.map(result => {
            const score = result.overallScore || result.overall_score || 0;
            const name = result.candidateName || result.candidate_name || 'Unknown';
            const email = result.email || 'N/A';
            const phone = result.phone || 'N/A';
            const timestamp = result.timestamp || result.completed_at || result.created_at;
            const summary = result.evaluationSummary || result.evaluation_summary || 'No summary available';
            const performedBy = result.performedByUser || 'Unknown';

            // Phase 5 counts
            const greenCount = result.greenCount || result.must_haves_green_count || 0;
            const yellowCount = result.yellowCount || result.must_haves_yellow_count || 0;
            const redCount = result.redCount || result.must_haves_red_count || 0;
            const totalCount = result.totalCount || result.must_haves_total_count || 0;
            const disqualifiers = result.disqualifiersCount || result.disqualifiers_present_count || 0;
            const hasDisqualifiers = result.hasDisqualifiers || result.has_disqualifiers || false;

            return `
                <div class="result-item" style="border: 1px solid #e0e0e0; border-radius: 8px; padding: 16px; margin-bottom: 12px; background: white;">
                    <!-- Header -->
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 12px;">
                        <div>
                            <h4 style="margin: 0 0 8px 0; color: #333; font-size: 18px;">${name}</h4>
                            <div style="font-size: 13px; color: #666;">
                                📧 ${email} | 📱 ${phone}
                            </div>
                            <div style="font-size: 12px; color: #999; margin-top: 4px;">
                                👤 Analyzed by: ${performedBy}
                            </div>
                        </div>
                        <div style="text-align: right;">
                            <div style="background: ${this.getScoreColor(score)}; color: white; padding: 8px 12px; border-radius: 20px; font-size: 14px; font-weight: 600; margin-bottom: 8px;">
                                📊 Score: ${score.toFixed(2)}/5
                            </div>
                            <div style="font-size: 11px; color: #999;">
                                ${timestamp ? new Date(timestamp).toLocaleDateString() : 'N/A'}
                            </div>
                        </div>
                    </div>

                    <!-- Score Breakdown (Phase 5) -->
                    <div style="display: flex; gap: 12px; margin: 12px 0; padding: 12px; background: #f8f9fa; border-radius: 6px;">
                        <div style="flex: 1; text-align: center;">
                            <div style="font-size: 24px; font-weight: 700; color: #28a745;">${greenCount}</div>
                            <div style="font-size: 11px; color: #666;">✓ Excellent</div>
                        </div>
                        <div style="flex: 1; text-align: center;">
                            <div style="font-size: 24px; font-weight: 700; color: #ffc107;">${yellowCount}</div>
                            <div style="font-size: 11px; color: #666;">~ Good</div>
                        </div>
                        <div style="flex: 1; text-align: center;">
                            <div style="font-size: 24px; font-weight: 700; color: #dc3545;">${redCount}</div>
                            <div style="font-size: 11px; color: #666;">✗ Poor</div>
                        </div>
                        <div style="flex: 1; text-align: center; border-left: 1px solid #dee2e6; padding-left: 12px;">
                            <div style="font-size: 24px; font-weight: 700; color: ${hasDisqualifiers ? '#dc3545' : '#6c757d'};">${disqualifiers}</div>
                            <div style="font-size: 11px; color: #666;">🚫 Disqualifiers</div>
                        </div>
                    </div>

                    <!-- Summary -->
                    <div style="font-size: 14px; color: #555; margin-bottom: 12px; line-height: 1.5; padding: 8px; background: #f8f9fa; border-radius: 4px;">
                        <strong>Summary:</strong> ${summary.substring(0, 200)}${summary.length > 200 ? '...' : ''}
                    </div>

                    <!-- Actions -->
                    <div style="display: flex; gap: 8px;">
                        <button onclick="dashboard.viewFullAnalysis('${result.id}')" class="btn-secondary" style="padding: 8px 16px; font-size: 13px;">
                            📄 View Full Details
                        </button>
                    </div>
                </div>
            `;
        }).join('');

        resultsContent.innerHTML = resultsHTML;
    }

    /**
     * Get color for score display
     */
    getScoreColor(score) {
        if (score >= 8) return '#28a745'; // Green
        if (score >= 6) return '#ffc107'; // Yellow
        if (score >= 4) return '#fd7e14'; // Orange
        return '#dc3545'; // Red
    }

    /**
     * View full analysis details
     */
    async viewFullAnalysis(analysisId) {
        try {
            const fullAnalysis = await apiService.getAnalysisDetails(analysisId);

            // Create modal or expandable section for full analysis
            this.showAnalysisModal(fullAnalysis);

        } catch (error) {
            console.error('Error loading full analysis:', error);
            this.showMessage('api-messages', 'Error loading analysis details', 'error');
        }
    }

    /**
     * Show analysis in modal
     */
    showAnalysisModal(analysis) {
        // Create modal overlay
        const modal = document.createElement('div');
        modal.style.cssText = `
            position: fixed; top: 0; left: 0; width: 100%; height: 100%;
            background: rgba(0,0,0,0.5); z-index: 9999; display: flex;
            align-items: center; justify-content: center;
        `;

        const modalContent = document.createElement('div');
        modalContent.style.cssText = `
            background: white; border-radius: 8px; padding: 24px;
            max-width: 900px; max-height: 85vh; overflow-y: auto;
            box-shadow: 0 4px 20px rgba(0,0,0,0.3);
        `;

        // Extract data with fallbacks
        const candidateName = analysis.candidate_name || 'Unknown';
        const email = analysis.email || 'N/A';
        const phone = analysis.phone || 'N/A';
        const overallScore = analysis.overall_score || 0;
        const greenCount = analysis.must_haves_green_count || 0;
        const yellowCount = analysis.must_haves_yellow_count || 0;
        const redCount = analysis.must_haves_red_count || 0;
        const totalCount = analysis.must_haves_total_count || 0;
        const disqualifiersCount = analysis.disqualifiers_present_count || 0;
        const hasDisqualifiers = analysis.has_disqualifiers || false;
        const evaluationSummary = analysis.evaluation_summary || 'No summary available';
        const performedBy = analysis.performed_by_user_name || analysis.performed_by_user || 'Unknown';
        const completedAt = analysis.completed_at ? new Date(analysis.completed_at).toLocaleString() : 'N/A';

        // The backend returns these as already-parsed arrays (not strings)
        // Backend field names: must_haves, good_to_haves, disqualifiers, key_findings
        const mustHaves = analysis.must_haves || [];
        const goodToHaves = analysis.good_to_haves || [];
        const disqualifiers = analysis.disqualifiers || [];
        const keyFindings = analysis.key_findings || [];

        // Helper function to render score-based items
        const renderScoreItems = (items) => {
            if (!items || items.length === 0) {
                return '<div style="color: #999; font-style: italic;">None</div>';
            }
            return items.map(item => {
                const score = item.score || 0;
                let scoreColor = '#dc3545'; // red
                let scoreLabel = 'Poor';
                if (score >= 4.8) {
                    scoreColor = '#28a745'; // green
                    scoreLabel = 'Excellent';
                } else if (score >= 3.0) {
                    scoreColor = '#ffc107'; // yellow
                    scoreLabel = 'Good';
                }

                return `
                    <div style="margin-bottom: 16px; padding: 12px; border-left: 4px solid ${scoreColor}; background: #f8f9fa; border-radius: 4px;">
                        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                            <strong style="color: #333;">${item.requirement || 'N/A'}</strong>
                            <span style="background: ${scoreColor}; color: white; padding: 4px 10px; border-radius: 12px; font-size: 12px; font-weight: 600;">
                                ${score.toFixed(1)}/5 - ${scoreLabel}
                            </span>
                        </div>
                        <div style="color: #666; font-size: 14px; line-height: 1.5;">
                            ${item.evidence || 'No evidence provided'}
                        </div>
                    </div>
                `;
            }).join('');
        };

        // Helper function to render boolean items
        const renderBooleanItems = (items) => {
            if (!items || items.length === 0) {
                return '<div style="color: #999; font-style: italic;">None found</div>';
            }
            return items.map(item => {
                const isPresent = item.present || false;
                const bgColor = isPresent ? '#ffebee' : '#e8f5e9';
                const borderColor = isPresent ? '#dc3545' : '#28a745';
                const icon = isPresent ? '⚠️' : '✓';

                return `
                    <div style="margin-bottom: 12px; padding: 12px; border-left: 4px solid ${borderColor}; background: ${bgColor}; border-radius: 4px;">
                        <div style="margin-bottom: 8px;">
                            <strong style="color: #333;">${icon} ${item.requirement || 'N/A'}</strong>
                            <span style="font-size: 12px; color: #666; margin-left: 8px;">
                                (${isPresent ? 'Present' : 'Not Present'})
                            </span>
                        </div>
                        <div style="color: #666; font-size: 14px; line-height: 1.5;">
                            ${item.evidence || 'No evidence provided'}
                        </div>
                    </div>
                `;
            }).join('');
        };

        // Helper function to render key findings
        const renderKeyFindings = (findings) => {
            if (!findings || findings.length === 0) {
                return '<div style="color: #999; font-style: italic;">No key findings</div>';
            }
            return findings.map(finding => `
                <li style="margin-bottom: 8px; line-height: 1.6; color: #555;">${finding}</li>
            `).join('');
        };

        modalContent.innerHTML = `
            <!-- Header -->
            <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 24px; border-bottom: 2px solid #e0e0e0; padding-bottom: 16px;">
                <div>
                    <h2 style="margin: 0 0 8px 0; color: #333;">📋 ${candidateName}</h2>
                    <div style="font-size: 14px; color: #666; margin-bottom: 4px;">
                        📧 ${email} | 📱 ${phone}
                    </div>
                    <div style="font-size: 12px; color: #999;">
                        👤 Analyzed by: ${performedBy} | 📅 ${completedAt}
                    </div>
                </div>
                <button onclick="this.closest('div').parentElement.parentElement.remove()"
                        style="background: #f0f0f0; border: none; font-size: 28px; cursor: pointer; width: 40px; height: 40px; border-radius: 50%; display: flex; align-items: center; justify-content: center; transition: background 0.2s;"
                        onmouseover="this.style.background='#e0e0e0'"
                        onmouseout="this.style.background='#f0f0f0'">×</button>
            </div>

            <!-- Overall Score & Breakdown -->
            <div style="display: flex; gap: 16px; margin-bottom: 24px;">
                <div style="flex: 1; background: ${this.getScoreColor(overallScore)}; color: white; padding: 20px; border-radius: 8px; text-align: center;">
                    <div style="font-size: 36px; font-weight: 700; margin-bottom: 4px;">${overallScore.toFixed(2)}</div>
                    <div style="font-size: 14px; opacity: 0.9;">Overall Score (out of 5)</div>
                </div>
                <div style="flex: 2; display: flex; gap: 12px; padding: 12px; background: #f8f9fa; border-radius: 8px;">
                    <div style="flex: 1; text-align: center; padding: 8px;">
                        <div style="font-size: 28px; font-weight: 700; color: #28a745;">${greenCount}</div>
                        <div style="font-size: 12px; color: #666;">✓ Excellent</div>
                        <div style="font-size: 10px; color: #999;">≥ 4.8</div>
                    </div>
                    <div style="flex: 1; text-align: center; padding: 8px;">
                        <div style="font-size: 28px; font-weight: 700; color: #ffc107;">${yellowCount}</div>
                        <div style="font-size: 12px; color: #666;">~ Good</div>
                        <div style="font-size: 10px; color: #999;">3.0-4.7</div>
                    </div>
                    <div style="flex: 1; text-align: center; padding: 8px;">
                        <div style="font-size: 28px; font-weight: 700; color: #dc3545;">${redCount}</div>
                        <div style="font-size: 12px; color: #666;">✗ Poor</div>
                        <div style="font-size: 10px; color: #999;">< 3.0</div>
                    </div>
                    <div style="flex: 1; text-align: center; padding: 8px; border-left: 2px solid #dee2e6;">
                        <div style="font-size: 28px; font-weight: 700; color: ${hasDisqualifiers ? '#dc3545' : '#6c757d'};">${disqualifiersCount}</div>
                        <div style="font-size: 12px; color: #666;">🚫 Disqualifiers</div>
                        <div style="font-size: 10px; color: #999;">Found</div>
                    </div>
                </div>
            </div>

            <!-- Evaluation Summary -->
            <div style="margin-bottom: 24px;">
                <h3 style="margin: 0 0 12px 0; color: #333; font-size: 18px; border-bottom: 2px solid #007bff; padding-bottom: 8px;">
                    📝 Evaluation Summary
                </h3>
                <div style="background: #e7f3ff; padding: 16px; border-radius: 6px; border-left: 4px solid #007bff; line-height: 1.6; color: #333;">
                    ${evaluationSummary}
                </div>
            </div>

            <!-- Must-Haves -->
            <div style="margin-bottom: 24px;">
                <h3 style="margin: 0 0 12px 0; color: #333; font-size: 18px; border-bottom: 2px solid #28a745; padding-bottom: 8px;">
                    ⭐ Must-Have Requirements (${totalCount})
                </h3>
                ${renderScoreItems(mustHaves)}
            </div>

            <!-- Good-to-Haves -->
            <div style="margin-bottom: 24px;">
                <h3 style="margin: 0 0 12px 0; color: #333; font-size: 18px; border-bottom: 2px solid #17a2b8; padding-bottom: 8px;">
                    ➕ Good-to-Have Requirements (${goodToHaves.length})
                </h3>
                ${renderScoreItems(goodToHaves)}
            </div>

            <!-- Disqualifiers -->
            <div style="margin-bottom: 24px;">
                <h3 style="margin: 0 0 12px 0; color: #333; font-size: 18px; border-bottom: 2px solid #dc3545; padding-bottom: 8px;">
                    🚫 Disqualifiers (${disqualifiersCount} present)
                </h3>
                ${renderBooleanItems(disqualifiers)}
            </div>

            <!-- Key Findings -->
            <div style="margin-bottom: 16px;">
                <h3 style="margin: 0 0 12px 0; color: #333; font-size: 18px; border-bottom: 2px solid #6c757d; padding-bottom: 8px;">
                    🔍 Key Findings
                </h3>
                <ul style="margin: 0; padding-left: 20px;">
                    ${renderKeyFindings(keyFindings)}
                </ul>
            </div>
        `;

        modal.appendChild(modalContent);
        document.body.appendChild(modal);

        // Close on background click
        modal.addEventListener('click', (e) => {
            if (e.target === modal) modal.remove();
        });
    }
}

// Initialize dashboard when DOM is loaded
const dashboard = new Dashboard();