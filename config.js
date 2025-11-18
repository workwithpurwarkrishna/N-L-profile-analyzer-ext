/**
 * Backend Configuration
 * Phase 1: Extension Migration
 */

const CONFIG = {
    // Backend API Configuration
    BACKEND_URL: 'https://naukri-job-analyzer-naukri-api.nhs9sl.easypanel.host',
    API_VERSION: 'v1',

    // API Endpoints
    ENDPOINTS: {
        // Roles Management
        ROLES: {
            LIST: '/roles',
            CREATE: '/roles',
            GET: (id) => `/roles/${id}`,
            UPDATE: (id) => `/roles/${id}`,
            DELETE: (id) => `/roles/${id}`,
            GENERATE_REQUIREMENTS: '/roles/generate-requirements',
            CLEAR_REJECTIONS: (id) => `/roles/${id}/rejections`,
        },

        // Analysis Operations
        ANALYSES: {
            SUBMIT: '/analyses/submit',
            SUBMIT_BULK: '/analyses/submit-bulk',
            QUEUE_STATUS: (id) => `/analyses/queue/${id}`,
            QUEUE_SUMMARY: '/analyses/queue-summary',
            QUEUE_SUMMARY_STREAM: '/analyses/stream/queue-summary',  // Phase 2A: SSE endpoint
            RESULTS_STREAM: '/analyses/stream/results',  // Phase 2B: SSE results endpoint
            RESULTS: '/analyses/results',  // Phase 5: Lightweight summary list
            FAILED: '/analyses/failed',
            DETAILS: (id) => `/analyses/${id}/details`,  // Phase 5: Full analysis details
            EXPORT_CSV: '/analyses/export-csv',
        },

        // Candidates
        CANDIDATES: {
            STATUS_CHECK: '/candidates/status-check',
            CHECK_ANALYZED: '/candidates/check-analyzed',
            REJECTION: '/candidates/rejection',
            HISTORY: (userId) => `/candidates/${userId}/history`,
        },

        // Users
        USERS: {
            LIST: '/users/list',
        },
    },

    // Polling Configuration (Deprecated - using manual refresh instead)
    // Keeping for backward compatibility with overlay refresh
    POLLING: {
        OVERLAY_UPDATE_INTERVAL: 30000,  // 30 seconds for overlay only
    },

    // Storage Keys
    STORAGE_KEYS: {
        API_KEY: 'naukri_backend_api_key',
        SELECTED_ROLE_ID: 'selectedRoleId',
    },

    // Build full URL
    getApiUrl(endpoint) {
        return `${this.BACKEND_URL}/${this.API_VERSION}${endpoint}`;
    },
};

// Make CONFIG available globally
if (typeof window !== 'undefined') {
    window.CONFIG = CONFIG;
}

// Make available in service workers
if (typeof self !== 'undefined') {
    self.CONFIG = CONFIG;
}

// Export for use in modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = CONFIG;
}
