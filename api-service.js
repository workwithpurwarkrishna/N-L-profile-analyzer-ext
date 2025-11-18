/**
 * Centralized API Service
 * Phase 1: Extension Migration
 *
 * Handles all communication with the backend API
 */

class ApiService {
    constructor() {
        this.apiKey = null;
        this.isInitialized = false;
    }

    /**
     * Initialize the API service by loading the stored API key
     */
    async init() {
        try {
            const result = await chrome.storage.local.get(CONFIG.STORAGE_KEYS.API_KEY);
            this.apiKey = result[CONFIG.STORAGE_KEYS.API_KEY];
            this.isInitialized = true;

            if (!this.apiKey) {
                console.warn('[API Service] No API key found. User needs to configure it.');
            } else {
                console.log('[API Service] Initialized successfully');
            }
        } catch (error) {
            console.error('[API Service] Initialization failed:', error);
            throw error;
        }
    }

    /**
     * Set the API key
     */
    async setApiKey(apiKey) {
        this.apiKey = apiKey;
        await chrome.storage.local.set({ [CONFIG.STORAGE_KEYS.API_KEY]: apiKey });
        console.log('[API Service] API key updated');
    }

    /**
     * Get the current API key
     */
    getApiKey() {
        return this.apiKey;
    }

    /**
     * Check if API key is configured
     */
    isConfigured() {
        return !!this.apiKey;
    }

    /**
     * Convert base64 string to Blob
     * @param {string} base64 - Base64 encoded string
     * @param {string} contentType - MIME type (default: application/pdf)
     * @returns {Blob} - Binary blob
     */
    base64ToBlob(base64, contentType = 'application/pdf') {
        const byteCharacters = atob(base64);
        const byteNumbers = new Array(byteCharacters.length);
        for (let i = 0; i < byteCharacters.length; i++) {
            byteNumbers[i] = byteCharacters.charCodeAt(i);
        }
        const byteArray = new Uint8Array(byteNumbers);
        return new Blob([byteArray], { type: contentType });
    }

    /**
     * Make an authenticated API request
     */
    async request(endpoint, options = {}) {
        if (!this.isInitialized) {
            throw new Error('API Service not initialized. Call init() first.');
        }

        if (!this.apiKey && !options.skipAuth) {
            throw new Error('API key not configured. Please set up your API key in settings.');
        }

        const url = CONFIG.getApiUrl(endpoint);

        // Build headers
        const headers = {
            ...options.headers,
        };

        // For FormData, don't set Content-Type (browser will set it with boundary)
        // For regular JSON, set Content-Type
        if (!(options.body instanceof FormData)) {
            headers['Content-Type'] = 'application/json';
        }

        // Add API key authentication if not skipped
        if (!options.skipAuth && this.apiKey) {
            headers['X-API-Key'] = this.apiKey;
        }

        // Build request options
        const requestOptions = {
            method: options.method || 'GET',
            headers,
            ...options,
        };

        // Add body for POST/PUT/PATCH
        if (options.body) {
            if (options.body instanceof FormData) {
                // FormData is already in the right format
                requestOptions.body = options.body;
            } else if (typeof options.body === 'object') {
                // Convert object to JSON string
                requestOptions.body = JSON.stringify(options.body);
            }
        }

        console.log(`[API Service] ${requestOptions.method} ${endpoint}`);

        try {
            const response = await fetch(url, requestOptions);

            // Handle different response types
            const contentType = response.headers.get('content-type');

            let data;
            if (contentType && contentType.includes('application/json')) {
                data = await response.json();
            } else if (contentType && contentType.includes('text/csv')) {
                data = await response.blob();
            } else {
                data = await response.text();
            }

            if (!response.ok) {
                // Handle different error detail formats (string, object, array)
                let errorMessage = `HTTP ${response.status}: ${response.statusText}`;
                if (data && data.detail) {
                    if (typeof data.detail === 'string') {
                        errorMessage = data.detail;
                    } else if (Array.isArray(data.detail)) {
                        // FastAPI validation errors come as arrays
                        errorMessage = data.detail.map(err => {
                            const loc = err.loc ? err.loc.join('.') : 'unknown';
                            return `${loc}: ${err.msg}`;
                        }).join('; ');
                    } else if (typeof data.detail === 'object') {
                        // Handle object errors - extract meaningful message
                        errorMessage = data.detail.message || data.detail.error || JSON.stringify(data.detail, null, 2);
                    } else {
                        errorMessage = String(data.detail);
                    }
                }
                const error = new Error(errorMessage);
                error.status = response.status;
                error.response = data;
                throw error;
            }

            console.log(`[API Service] ✓ ${requestOptions.method} ${endpoint} succeeded`);
            return data;

        } catch (error) {
            console.error(`[API Service] ✗ ${requestOptions.method} ${endpoint} failed:`, error);

            // Enhance error with user-friendly messages
            if (error.status === 401 || error.status === 403) {
                error.userMessage = 'Authentication failed. Please check your API key.';
            } else if (error.status === 404) {
                error.userMessage = 'Resource not found.';
            } else if (error.status === 500) {
                error.userMessage = 'Server error. Please try again later.';
            } else if (!navigator.onLine) {
                error.userMessage = 'No internet connection.';
            } else {
                error.userMessage = error.message;
            }

            throw error;
        }
    }

    // ========================================
    // Convenience Methods for Common Operations
    // ========================================

    /**
     * GET request
     */
    async get(endpoint, options = {}) {
        return this.request(endpoint, { ...options, method: 'GET' });
    }

    /**
     * POST request
     */
    async post(endpoint, body, options = {}) {
        return this.request(endpoint, { ...options, method: 'POST', body });
    }

    /**
     * PUT request
     */
    async put(endpoint, body, options = {}) {
        return this.request(endpoint, { ...options, method: 'PUT', body });
    }

    /**
     * DELETE request
     */
    async delete(endpoint, options = {}) {
        return this.request(endpoint, { ...options, method: 'DELETE' });
    }

    // ========================================
    // API-Specific Methods
    // ========================================

    /**
     * Roles API
     */
    async getRoles() {
        return this.get(CONFIG.ENDPOINTS.ROLES.LIST);
    }

    async getRole(roleId) {
        return this.get(CONFIG.ENDPOINTS.ROLES.GET(roleId));
    }

    async createRole(roleData) {
        return this.post(CONFIG.ENDPOINTS.ROLES.CREATE, roleData);
    }

    async updateRole(roleId, roleData) {
        return this.put(CONFIG.ENDPOINTS.ROLES.UPDATE(roleId), roleData);
    }

    async deleteRole(roleId) {
        return this.delete(CONFIG.ENDPOINTS.ROLES.DELETE(roleId));
    }

    async generateRequirements(roleName, instructions) {
        return this.post(CONFIG.ENDPOINTS.ROLES.GENERATE_REQUIREMENTS, {
            role_name: roleName,
            instructions: instructions,
        });
    }

    /**
     * Analysis API
     */
    async submitAnalysis(candidateData) {
        // New API format: Multipart form-data with file upload
        const formData = new FormData();

        // Convert base64 PDF to Blob
        const pdfBlob = this.base64ToBlob(candidateData.pdf_base64);
        const filename = `${candidateData.candidate_name.replace(/[^a-zA-Z0-9]/g, '_')}.pdf`;
        formData.append('file', pdfBlob, filename);

        // Build metadata object (excluding pdf_base64)
        const metadata = {
            role_id: candidateData.role_id,
            candidate_name: candidateData.candidate_name,
            source_type: candidateData.source_type || 'naukri',
        };

        // Add source-specific data
        if (candidateData.source_type === 'naukri' || !candidateData.source_type) {
            metadata.naukri_data = {
                user_id: candidateData.naukri_user_id,
                profile_url: candidateData.profile_url || candidateData.naukri_profile_url
            };
        } else if (candidateData.source_type === 'linkedin') {
            metadata.linkedin_data = candidateData.linkedin_data;
        }

        // Append metadata as JSON string
        formData.append('request_data', JSON.stringify(metadata));

        // Use raw request method with FormData
        return this.request(CONFIG.ENDPOINTS.ANALYSES.SUBMIT, {
            method: 'POST',
            body: formData
        });
    }

    async submitBulkAnalysis(candidates) {
        return this.post(CONFIG.ENDPOINTS.ANALYSES.SUBMIT_BULK, {
            candidates: candidates,
        });
    }

    async getQueueStatus(queueItemId) {
        return this.get(CONFIG.ENDPOINTS.ANALYSES.QUEUE_STATUS(queueItemId));
    }

    async getQueueSummary() {
        return this.get(CONFIG.ENDPOINTS.ANALYSES.QUEUE_SUMMARY);
    }

    async getAnalysisResults(filters = {}) {
        const params = new URLSearchParams();

        // Basic filters
        if (filters.role_id) params.append('role_id', filters.role_id);
        if (filters.naukri_user_id) params.append('naukri_user_id', filters.naukri_user_id);
        if (filters.performed_by_user_id) params.append('performed_by_user_id', filters.performed_by_user_id);

        // Pagination & Sorting
        if (filters.limit) params.append('limit', filters.limit);
        if (filters.offset !== undefined) params.append('offset', filters.offset);
        if (filters.sort_by) params.append('sort_by', filters.sort_by);
        if (filters.order) params.append('order', filters.order);

        // Score filters
        if (filters.overall_score_min !== undefined) params.append('overall_score_min', filters.overall_score_min);
        if (filters.overall_score_max !== undefined) params.append('overall_score_max', filters.overall_score_max);

        // Date filters
        if (filters.created_at_from) params.append('created_at_from', filters.created_at_from);
        if (filters.created_at_to) params.append('created_at_to', filters.created_at_to);

        // Advanced filters
        if (filters.green_count_min) params.append('green_count_min', filters.green_count_min);
        if (filters.yellow_count_min) params.append('yellow_count_min', filters.yellow_count_min);
        if (filters.red_count_max !== undefined) params.append('red_count_max', filters.red_count_max);
        if (filters.has_disqualifiers !== undefined) params.append('has_disqualifiers', filters.has_disqualifiers);

        // Search
        if (filters.search) params.append('search', filters.search);

        const endpoint = `${CONFIG.ENDPOINTS.ANALYSES.RESULTS}?${params.toString()}`;
        return this.get(endpoint);
    }

    async getFailedItems(filters = {}) {
        const params = new URLSearchParams();
        if (filters.limit) params.append('limit', filters.limit);
        if (filters.offset) params.append('offset', filters.offset);

        const endpoint = `${CONFIG.ENDPOINTS.ANALYSES.FAILED}?${params.toString()}`;
        return this.get(endpoint);
    }

    async getAnalysisDetails(analysisId) {
        return this.get(CONFIG.ENDPOINTS.ANALYSES.DETAILS(analysisId));
    }

    async exportCSV(roleId = null) {
        const params = roleId ? `?role_id=${roleId}` : '';
        const endpoint = `${CONFIG.ENDPOINTS.ANALYSES.EXPORT_CSV}${params}`;
        return this.get(endpoint);
    }

    async getUsersList() {
        return this.get(CONFIG.ENDPOINTS.USERS.LIST);
    }

    /**
     * Candidates API
     */
    async checkCandidateStatus(naukriUserIds, roleId) {
        return this.post(CONFIG.ENDPOINTS.CANDIDATES.STATUS_CHECK, {
            naukri_user_ids: naukriUserIds,
            role_id: roleId,
        });
    }

    async manageCandidateRejection(data) {
        // Support both object and individual parameter formats
        const requestData = typeof data === 'object' && data.naukri_user_id ? data : {
            naukri_user_id: arguments[0],
            role_id: arguments[1],
            rejection_status: arguments[2],
        };

        return this.post(CONFIG.ENDPOINTS.CANDIDATES.REJECTION, requestData);
    }

    async getCandidateHistory(naukriUserId, roleId = null) {
        const params = roleId ? `?role_id=${roleId}` : '';
        const endpoint = `${CONFIG.ENDPOINTS.CANDIDATES.HISTORY(naukriUserId)}${params}`;
        return this.get(endpoint);
    }

    async checkCandidatesAnalyzed(roleId, naukriUserIds, includePending = true) {
        return this.post(CONFIG.ENDPOINTS.CANDIDATES.CHECK_ANALYZED, {
            role_id: roleId,
            naukri_user_ids: naukriUserIds,
            include_pending: includePending,
        });
    }

    /**
     * LinkedIn-specific API Methods
     */

    /**
     * Submit LinkedIn profile for analysis
     * @param {Object} profileData - LinkedIn profile data
     * @param {number} profileData.role_id - Role ID to analyze against
     * @param {string} profileData.candidate_name - Candidate name
     * @param {string} profileData.profile_url - LinkedIn profile URL
     * @param {string} profileData.pdf_base64 - Base64 encoded resume data
     * @param {string} profileData.source_type - Should be 'linkedin'
     * @param {Object} profileData.linkedin_data - LinkedIn-specific data
     * @param {string} profileData.linkedin_data.profile_url - LinkedIn profile URL
     * @param {string} profileData.linkedin_data.job_id - LinkedIn job ID (optional)
     * @param {string} profileData.linkedin_data.headline - LinkedIn headline (optional)
     * @param {string} profileData.linkedin_data.location - LinkedIn location (optional)
     */
    async submitLinkedInProfile(profileData) {
        console.log('[API Service] Submitting LinkedIn profile for analysis');

        // Validate required fields
        if (!profileData.role_id) {
            throw new Error('role_id is required');
        }
        if (!profileData.candidate_name) {
            throw new Error('candidate_name is required');
        }
        if (!profileData.pdf_base64) {
            throw new Error('pdf_base64 is required');
        }
        if (!profileData.linkedin_data || !profileData.linkedin_data.profile_url) {
            throw new Error('linkedin_data.profile_url is required');
        }

        // Ensure source_type is set to 'linkedin'
        const submissionData = {
            ...profileData,
            source_type: 'linkedin'
        };

        console.log('[API Service] Submitting with data:', {
            role_id: submissionData.role_id,
            candidate_name: submissionData.candidate_name,
            source_type: submissionData.source_type,
            has_pdf: !!submissionData.pdf_base64,
            linkedin_data: submissionData.linkedin_data
        });

        // Use the generic submitAnalysis method which now handles multipart
        return this.submitAnalysis(submissionData);
    }

    /**
     * Check which LinkedIn profiles are already analyzed for a role
     * @param {number} roleId - Role ID to check against
     * @param {string[]} profileUrls - Array of LinkedIn profile URLs to check
     * @param {boolean} includePending - Include pending/processing analyses (default: true)
     * @returns {Promise<Object>} - Response with already_analyzed and not_analyzed arrays
     */
    async checkLinkedInAnalyzed(roleId, profileUrls, includePending = true) {
        console.log('[API Service] Checking LinkedIn analyzed status for', profileUrls.length, 'profiles');

        return this.post(CONFIG.ENDPOINTS.CANDIDATES.CHECK_ANALYZED, {
            role_id: roleId,
            linkedin_profile_urls: profileUrls,
            include_pending: includePending,
        });
    }

    /**
     * Check bulk status for both Naukri and LinkedIn candidates
     * Updated to support LinkedIn profiles
     */
    async checkBulkCandidateStatus(roleId, options = {}) {
        const requestData = {
            role_id: roleId
        };

        if (options.naukri_user_ids && options.naukri_user_ids.length > 0) {
            requestData.naukri_user_ids = options.naukri_user_ids;
        }

        if (options.linkedin_profile_urls && options.linkedin_profile_urls.length > 0) {
            requestData.linkedin_profile_urls = options.linkedin_profile_urls;
        }

        if (!requestData.naukri_user_ids && !requestData.linkedin_profile_urls) {
            throw new Error('Either naukri_user_ids or linkedin_profile_urls must be provided');
        }

        console.log('[API Service] Checking bulk status for role', roleId);
        return this.post(CONFIG.ENDPOINTS.CANDIDATES.STATUS_CHECK, requestData);
    }

    /**
     * Manage candidate rejection for LinkedIn profiles
     * @param {Object} data - Rejection data
     * @param {number} data.role_id - Role ID
     * @param {boolean} data.rejection_status - true to reject, false to un-reject
     * @param {string} data.linkedin_profile_url - LinkedIn profile URL (if LinkedIn)
     * @param {string} data.naukri_user_id - Naukri user ID (if Naukri)
     */
    async manageLinkedInRejection(linkedInProfileUrl, roleId, rejectionStatus) {
        console.log('[API Service] Managing LinkedIn candidate rejection');

        return this.post(CONFIG.ENDPOINTS.CANDIDATES.REJECTION, {
            linkedin_profile_url: linkedInProfileUrl,
            role_id: roleId,
            rejection_status: rejectionStatus,
        });
    }

    /**
     * Get candidate history for LinkedIn profile
     * @param {string} identifier - LinkedIn profile URL or Naukri user ID
     * @param {number} roleId - Optional role ID filter
     * @param {string} sourceType - 'linkedin' or 'naukri' (auto-detected if not provided)
     */
    async getCandidateHistoryByIdentifier(identifier, roleId = null, sourceType = null) {
        const params = new URLSearchParams();
        if (roleId) params.append('role_id', roleId);
        if (sourceType) params.append('source_type', sourceType);

        // URL encode the identifier (important for LinkedIn URLs)
        const encodedIdentifier = encodeURIComponent(identifier);
        const endpoint = `${CONFIG.ENDPOINTS.CANDIDATES.HISTORY(encodedIdentifier)}?${params.toString()}`;

        console.log('[API Service] Getting candidate history for', identifier);
        return this.get(endpoint);
    }

    /**
     * Phase 2A: SSE (Server-Sent Events) Support
     *
     * Create an SSE connection to stream queue updates in real-time.
     * Uses fetch API with ReadableStream instead of EventSource to support custom headers.
     *
     * @param {Object} handlers - Event handlers object
     * @param {Function} handlers.onQueueUpdate - Called when queue status updates (data: {queued, parsing, analyzing, completed, failed, total})
     * @param {Function} handlers.onTaskComplete - Called when a task completes (data: {queue_item_id, candidate_name, ...})
     * @param {Function} handlers.onTaskFailed - Called when a task fails (data: {queue_item_id, error_message, ...})
     * @param {Function} handlers.onError - Called on connection errors
     * @param {Function} handlers.onClose - Called when connection closes
     *
     * @returns {Object} - Connection object with close() method
     *
     * @example
     * const sseConnection = await apiService.streamQueueSummary({
     *   onQueueUpdate: (data) => console.log('Queue:', data),
     *   onTaskComplete: (data) => console.log('Task done:', data),
     *   onError: (error) => console.error('SSE error:', error),
     *   onClose: () => console.log('Connection closed')
     * });
     *
     * // Later: close connection
     * sseConnection.close();
     */
    async streamQueueSummary(handlers = {}) {
        if (!this.isConfigured()) {
            throw new Error('API key not configured');
        }

        const url = CONFIG.getApiUrl(CONFIG.ENDPOINTS.ANALYSES.QUEUE_SUMMARY_STREAM);
        const abortController = new AbortController();
        let isClosed = false;

        console.log('[API Service] Opening SSE connection to queue summary stream');

        try {
            const response = await fetch(url, {
                method: 'GET',
                headers: {
                    'X-API-Key': this.apiKey,
                    'Accept': 'text/event-stream',
                },
                signal: abortController.signal,
            });

            if (!response.ok) {
                const errorText = await response.text();
                throw new Error(`HTTP ${response.status}: ${errorText || response.statusText}`);
            }

            console.log('[API Service] ✅ SSE connection established, waiting for events...');

            // Process the SSE stream
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';

            // Read stream in background
            (async () => {
                try {
                    while (!isClosed) {
                        const { done, value } = await reader.read();

                        if (done) {
                            console.log('[API Service] SSE stream ended');
                            if (handlers.onClose) handlers.onClose({ reason: 'Stream ended' });
                            break;
                        }

                        // Decode chunk and add to buffer
                        const chunk = decoder.decode(value, { stream: true });
                        buffer += chunk;

                        // Process complete messages (separated by double newlines)
                        // Backend sends \r\n\r\n, so we need to handle both \r\n\r\n and \n\n
                        const messages = buffer.split(/\r\n\r\n|\n\n/);
                        buffer = messages.pop() || ''; // Keep incomplete message in buffer

                        console.log('[API Service] Received', messages.length, 'complete SSE messages');

                        for (const message of messages) {
                            if (!message.trim()) continue;

                            console.log('[API Service] Processing SSE message:', message);

                            // Parse SSE message format
                            // Split by \r\n or \n to handle both line ending styles
                            const lines = message.split(/\r\n|\n/);
                            let eventType = 'message';
                            let data = null;

                            for (const line of lines) {
                                const trimmedLine = line.trim();
                                if (trimmedLine.startsWith('event:')) {
                                    eventType = trimmedLine.slice(6).trim();
                                } else if (trimmedLine.startsWith('data:')) {
                                    const dataStr = trimmedLine.slice(5).trim();
                                    try {
                                        data = JSON.parse(dataStr);
                                    } catch (e) {
                                        console.warn('[API Service] Failed to parse SSE data:', dataStr);
                                        data = dataStr;
                                    }
                                }
                                // Ignore id: and comment lines (starting with :)
                            }

                            // Dispatch to appropriate handler
                            if (data) {
                                console.log(`[API Service] SSE event: ${eventType}`, data);

                                switch (eventType) {
                                    case 'queue-update':
                                        if (handlers.onQueueUpdate) handlers.onQueueUpdate(data);
                                        break;
                                    case 'parse_complete':
                                        // Parse complete event (instant via Redis)
                                        console.log('[API Service] Parse complete:', data);
                                        if (handlers.onTaskComplete) handlers.onTaskComplete(data);
                                        break;
                                    case 'analysis_complete':
                                        // Analysis complete event (instant via Redis)
                                        if (handlers.onTaskComplete) handlers.onTaskComplete(data);
                                        break;
                                    case 'task_failed':
                                        // Task failed event (instant via Redis)
                                        if (handlers.onTaskFailed) handlers.onTaskFailed(data);
                                        break;
                                    case 'close':
                                        if (handlers.onClose) handlers.onClose(data);
                                        isClosed = true;
                                        break;
                                    case 'heartbeat':
                                        // Silent heartbeat - just keep connection alive
                                        console.log('[API Service] Heartbeat received');
                                        break;
                                    default:
                                        console.warn(`[API Service] Unknown SSE event type: ${eventType}`, data);
                                }
                            }
                        }
                    }
                } catch (error) {
                    if (!isClosed) {
                        console.error('[API Service] SSE stream error:', error);
                        if (handlers.onError) handlers.onError(error);
                    }
                } finally {
                    reader.releaseLock();
                }
            })();

            // Return connection control object
            return {
                close: () => {
                    if (!isClosed) {
                        console.log('[API Service] Closing SSE connection');
                        isClosed = true;
                        abortController.abort();
                        reader.releaseLock().catch(() => { }); // Ignore errors on close
                        if (handlers.onClose) handlers.onClose({ reason: 'User closed connection' });
                    }
                },
                isClosed: () => isClosed,
            };

        } catch (error) {
            console.error('[API Service] Failed to establish SSE connection:', error);
            if (handlers.onError) handlers.onError(error);
            throw error;
        }
    }

    /**
     * Stream analysis results via Server-Sent Events (Phase 2B)
     * @param {Object} handlers - Event handlers
     * @param {Function} handlers.onHistoricalAnalyses - Called when historical batch arrives
     * @param {Function} handlers.onNewAnalysis - Called when new analysis completes
     * @param {Function} handlers.onPing - Called on heartbeat (optional)
     * @param {Function} handlers.onClose - Called when stream closes
     * @param {Function} handlers.onError - Called on error
     * @returns {Promise<Object>} Connection control object with close() method
     */
    async streamAnalysisResults(handlers = {}) {
        if (!this.isConfigured()) {
            throw new Error('API key not configured');
        }

        const url = CONFIG.getApiUrl(CONFIG.ENDPOINTS.ANALYSES.RESULTS_STREAM);
        const abortController = new AbortController();
        let isClosed = false;

        console.log('[API Service] Opening SSE connection to results stream');

        try {
            const response = await fetch(url, {
                method: 'GET',
                headers: {
                    'X-API-Key': this.apiKey,
                    'Accept': 'text/event-stream',
                },
                signal: abortController.signal,
            });

            if (!response.ok) {
                const errorText = await response.text();
                throw new Error(`HTTP ${response.status}: ${errorText || response.statusText}`);
            }

            console.log('[API Service] ✅ Results SSE connection established, waiting for events...');

            // Process the SSE stream
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';

            // Read stream in background
            (async () => {
                try {
                    while (!isClosed) {
                        const { done, value } = await reader.read();

                        if (done) {
                            console.log('[API Service] Results SSE stream ended');
                            if (handlers.onClose) handlers.onClose({ reason: 'Stream ended' });
                            break;
                        }

                        // Decode chunk and add to buffer
                        const chunk = decoder.decode(value, { stream: true });
                        buffer += chunk;

                        // Process complete messages (separated by double newlines)
                        const messages = buffer.split(/\r\n\r\n|\n\n/);
                        buffer = messages.pop() || ''; // Keep incomplete message in buffer

                        console.log('[API Service] Received', messages.length, 'complete SSE messages from results stream');

                        for (const message of messages) {
                            if (!message.trim()) continue;

                            console.log('[API Service] Processing results SSE message:', message.substring(0, 200));

                            // Parse SSE message format
                            const lines = message.split(/\r\n|\n/);
                            let eventType = 'message';
                            let data = null;

                            for (const line of lines) {
                                const trimmedLine = line.trim();
                                if (trimmedLine.startsWith('event:')) {
                                    eventType = trimmedLine.slice(6).trim();
                                } else if (trimmedLine.startsWith('data:')) {
                                    const dataStr = trimmedLine.slice(5).trim();
                                    try {
                                        data = JSON.parse(dataStr);
                                    } catch (e) {
                                        console.warn('[API Service] Failed to parse results SSE data:', dataStr);
                                        data = dataStr;
                                    }
                                }
                            }

                            // Dispatch to appropriate handler
                            if (data) {
                                console.log(`[API Service] Results SSE event: ${eventType}`, Array.isArray(data) ? `${data.length} items` : data);

                                switch (eventType) {
                                    case 'historical-analyses':
                                        // Batch of analyses from last 30 mins
                                        if (handlers.onHistoricalAnalyses) {
                                            handlers.onHistoricalAnalyses(data);
                                        }
                                        break;
                                    case 'new-analysis':
                                        // Single analysis just completed
                                        if (handlers.onNewAnalysis) {
                                            handlers.onNewAnalysis(data);
                                        }
                                        break;
                                    case 'ping':
                                        // Heartbeat - keep connection alive
                                        console.log('[API Service] Results SSE heartbeat received');
                                        if (handlers.onPing) handlers.onPing(data);
                                        break;
                                    case 'close':
                                        // Server closing connection (5-min inactivity)
                                        if (handlers.onClose) handlers.onClose(data);
                                        isClosed = true;
                                        break;
                                    case 'error':
                                        // Server error
                                        console.error('[API Service] Results SSE error from server:', data);
                                        if (handlers.onError) handlers.onError(new Error(data.error || 'Server error'));
                                        isClosed = true;
                                        break;
                                    default:
                                        console.warn(`[API Service] Unknown results SSE event type: ${eventType}`, data);
                                }
                            }
                        }
                    }
                } catch (error) {
                    if (!isClosed) {
                        console.error('[API Service] Results SSE stream error:', error);
                        if (handlers.onError) handlers.onError(error);
                    }
                } finally {
                    reader.releaseLock();
                }
            })();

            // Return connection control object
            return {
                close: () => {
                    if (!isClosed) {
                        console.log('[API Service] Closing results SSE connection');
                        isClosed = true;
                        abortController.abort();
                        reader.releaseLock().catch(() => { }); // Ignore errors on close
                        if (handlers.onClose) handlers.onClose({ reason: 'User closed connection' });
                    }
                },
                isClosed: () => isClosed,
            };

        } catch (error) {
            console.error('[API Service] Failed to establish results SSE connection:', error);
            if (handlers.onError) handlers.onError(error);
            throw error;
        }
    }


}

// Create singleton instance
const apiService = new ApiService();

// Make available globally
if (typeof window !== 'undefined') {
    window.apiService = apiService;
}

// Make available in service workers
if (typeof self !== 'undefined') {
    self.apiService = apiService;
}

// Export for use in modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = apiService;
}
