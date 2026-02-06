(function() {
  'use strict';

  console.log('[Inject] Naukri Network Interceptor Loading...');

  // ============================================================================
  // STATE MANAGEMENT
  // ============================================================================

  let currentProfileTimestamp = null;

  function getProfileTimestamp() {
    if (!currentProfileTimestamp) {
      currentProfileTimestamp = Date.now();
    }
    return currentProfileTimestamp;
  }

  function clearProfileTimestamp() {
    currentProfileTimestamp = null;
  }

  // ============================================================================
  // HELPER FUNCTIONS
  // ============================================================================

  // Extract URL parameters from jsprofile URL and page location
  function extractUrlParams(url, windowLocation) {
    // Extract companyId and recruiterId from jsprofile URL
    const urlMatch = url.match(/companies\/(\d+)\/recruiters\/(\d+)/);
    const companyId = urlMatch ? urlMatch[1] : null;
    const recruiterId = urlMatch ? urlMatch[2] : null;

    // Extract sid and paramString from page URL
    const searchParams = new URLSearchParams(windowLocation.search);
    const sid = searchParams.get('sid');
    const paramString = searchParams.get('paramString');

    return { companyId, recruiterId, sid, paramString };
  }

  // ============================================================================
  // AUTOMATIC PDF DOWNLOAD FUNCTION
  // ============================================================================

  function triggerPdfDownload(profileData, jsprofileUrl) {
    console.log('[Inject] triggerPdfDownload called with profile data');

    try {
      // Extract parameters from jsprofile response
      const resId = profileData.encryptedResId;
      const uname = profileData.doubleEncryptedUserName;

      if (!resId || !uname) {
        console.error('[Inject] Missing resId or uname in profile data');
        dispatchEvent('naukriProfileError', {
          error: 'Missing resId or uname in profile data'
        });
        clearProfileTimestamp();
        return;
      }

      // Extract URL parameters from jsprofile URL and page location
      const { companyId, recruiterId, sid, paramString } = extractUrlParams(
        jsprofileUrl,
        window.location
      );

      if (!companyId || !recruiterId || !sid || !paramString) {
        console.error('[Inject] Missing URL parameters. companyId:', companyId, 'recruiterId:', recruiterId, 'sid:', sid, 'paramString:', paramString);
        dispatchEvent('naukriProfileError', {
          error: 'Missing URL parameters for PDF download'
        });
        clearProfileTimestamp();
        return;
      }

      // Generate timestamp for AT parameter
      const timestamp = Math.floor(Date.now() / 1000);

      // Construct PDF download URL (CORRECT FORMAT FROM HUNTVOX)
      const baseUrl = `https://resdex.naukri.com/cloudgateway-resdex/recruiter-js-profile-services/v0/companies/${companyId}/recruiters/${recruiterId}/jsprofile/download/resume`;
      const pdfUrl = `${baseUrl}?AT=${timestamp}&resId=${resId}&uname=${uname}&searchParamStr=${paramString}&sid=${sid}`;

      console.log('[Inject] Constructed PDF URL, initiating XHR download...');

      // Create XHR request to download PDF
      const xhr = new XMLHttpRequest();
      xhr.open('GET', pdfUrl, true);
      xhr.responseType = 'blob';

      // Add gateway headers (CRITICAL for Naukri API authentication)
      xhr.setRequestHeader('appid', '112');
      xhr.setRequestHeader('systemid', 'naukriIndia');
      xhr.setRequestHeader('content-type', 'application/json; charset=utf-8');
      xhr.setRequestHeader('x-transaction-id', `prvw${Date.now()}${Math.floor(Math.random() * 100000000)}~~${Math.random().toString(36).substring(2, 8)}`);

      console.log('[Inject] XHR headers set, sending request...');

      xhr.onload = function() {
        if (this.status === 200) {
          console.log('[Inject] PDF download successful, status:', this.status, 'size:', this.response.size);

          const blob = this.response;
          const reader = new FileReader();
          const profileTs = getProfileTimestamp();

          // Get Content-Type from response headers
          const contentType = this.getResponseHeader('Content-Type') || 'application/pdf';

          reader.onloadend = () => {
            window.__naukriInternalPdfDownload = false;
            console.log('[Inject] PDF converted to base64, size:', reader.result.length);

            dispatchEvent('naukriResumeIntercepted', {
              base64Data: reader.result,
              timestamp: profileTs,
              contentType: contentType
            });
            clearProfileTimestamp();
          };

          reader.onerror = () => {
            window.__naukriInternalPdfDownload = false;
            console.error('[Inject] FileReader error');
            dispatchEvent('naukriProfileError', {
              error: 'FileReader error - failed to read PDF blob'
            });
            clearProfileTimestamp();
          };

          reader.readAsDataURL(blob);
        } else {
          window.__naukriInternalPdfDownload = false;
          console.error('[Inject] PDF download failed with status:', this.status);
          dispatchEvent('naukriProfileError', {
            error: `PDF download HTTP error: ${this.status}`
          });
          clearProfileTimestamp();
        }
      };

      xhr.onerror = function() {
        window.__naukriInternalPdfDownload = false;
        console.error('[Inject] XHR network error during PDF download');
        dispatchEvent('naukriProfileError', {
          error: 'Network error downloading PDF'
        });
        clearProfileTimestamp();
      };

      xhr.onabort = function() {
        window.__naukriInternalPdfDownload = false;
        console.error('[Inject] XHR aborted during PDF download');
        dispatchEvent('naukriProfileError', {
          error: 'PDF download was aborted'
        });
        clearProfileTimestamp();
      };

      // Mark this as internal download to prevent double-interception
      window.__naukriInternalPdfDownload = true;
      xhr.send();

    } catch (error) {
      console.error('[Inject] Exception in triggerPdfDownload:', error);
      dispatchEvent('naukriProfileError', {
        error: `Exception in PDF download: ${error.message}`
      });
      clearProfileTimestamp();
    }
  }

  // ============================================================================
  // FETCH INTERCEPTION
  // ============================================================================

  const originalFetch = window.fetch;

  window.fetch = async function(...args) {
    const url = typeof args[0] === 'string' ? args[0] : args[0].url;

    try {
      const response = await originalFetch(...args);

      // Check for recruiter-js-profile-services URLs
      if (url.includes('/recruiter-js-profile-services/')) {
        // Check for jsprofile (not htmlcv, not download)
        if (url.includes('/jsprofile') && !url.includes('/htmlcv') && !url.includes('/download')) {
          console.log('[Inject] Intercepted fetch jsprofile API call');
          const profileTs = getProfileTimestamp();

          const clonedResponse = response.clone();
          const data = await clonedResponse.json();

          dispatchEvent('naukriJsProfileIntercepted', {
            data: data,
            timestamp: profileTs
          });
        }
      }

      return response;

    } catch (error) {
      console.error('[Inject] Error in fetch interception:', error);
      throw error;
    }
  };

  // ============================================================================
  // XHR INTERCEPTION
  // ============================================================================

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function(method, url, ...rest) {
    this._url = url;
    this._method = method;
    return originalOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function(...args) {
    const url = this._url;

    this.addEventListener('load', function() {
      if (this.readyState === 4 && this.status === 200) {
        if (url && url.includes('/recruiter-js-profile-services/')) {
          try {
            // Check for jsprofile (not htmlcv, not download)
            if (url.includes('/jsprofile') && !url.includes('/htmlcv') && !url.includes('/download')) {
              console.log('[Inject] Intercepted XHR jsprofile API call');
              const profileTs = getProfileTimestamp();

              const data = JSON.parse(this.responseText);

              // Dispatch jsprofile event
              dispatchEvent('naukriJsProfileIntercepted', {
                data: data,
                timestamp: profileTs
              });

              // TRIGGER AUTOMATIC PDF DOWNLOAD
              console.log('[Inject] Triggering automatic PDF download from XHR jsprofile');
              triggerPdfDownload(data, url);
            }
            // Check for resume PDF download (but skip our internal download)
            else if (url.includes('/jsprofile/download/resume') && !window.__naukriInternalPdfDownload) {
              console.log('[Inject] Intercepted direct PDF download via XHR');
              const profileTs = getProfileTimestamp();

              const contentType = this.getResponseHeader('Content-Type') || 'application/pdf';

              const blob = new Blob([this.response]);
              const reader = new FileReader();
              reader.onloadend = () => {
                dispatchEvent('naukriResumeIntercepted', {
                  base64Data: reader.result,
                  timestamp: profileTs,
                  contentType: contentType
                });
              };
              reader.readAsDataURL(blob);
            }
          } catch (error) {
            console.error('[Inject] Error in XHR processing:', error);
          }
        }
      }
    });

    return originalSend.call(this, ...args);
  };

  // ============================================================================
  // CUSTOM EVENT DISPATCHER
  // ============================================================================

  function dispatchEvent(eventName, detail) {
    try {
      const event = new CustomEvent(eventName, {
        detail: detail,
        bubbles: true,
        cancelable: true
      });
      document.dispatchEvent(event);
      console.log('[Inject] Dispatched event:', eventName);
    } catch (error) {
      console.error('[Inject] Error dispatching event:', eventName, error);
    }
  }

  console.log('[Inject] Network interception successfully initialized');

})();

// ============================================================================
// NAUKRI PROFILE VITALS FETCHER
// ============================================================================

(function initProfileVitalsFetcher() {
  console.log('[Inject] Profile vitals fetcher initialized');

  function sendNaukriVitals() {
    // Check if the page's global JS variables are available
    if (typeof jsUserId !== 'undefined' && typeof jsUserName !== 'undefined') {
      console.log('[Inject] Found Naukri vitals:', {
        userId: jsUserId,
        userName: jsUserName,
        url: window.location.href
      });

      window.postMessage({
        type: 'NAUKRI_DATA_RESPONSE',
        userId: String(jsUserId),
        userName: jsUserName,
        url: window.location.href
      }, '*');
      return true;
    }

    return false;
  }

  window.addEventListener('message', function (event) {
    // Listen for a request from the content script
    if (event.data.type === 'GET_NAUKRI_DATA') {
      console.log('[Inject] Received request for page data');

      // Attempt to send immediately, or poll if not ready
      if (!sendNaukriVitals()) {
        console.log('[Inject] Vitals not ready immediately, starting polling...');
        let attempts = 0;
        const maxAttempts = 20; // 5 seconds max

        const interval = setInterval(() => {
          attempts++;
          if (sendNaukriVitals()) {
            console.log('[Inject] Successfully sent vitals after', attempts, 'attempts');
            clearInterval(interval);
          } else if (attempts >= maxAttempts) {
            console.warn('[Inject] Failed to find vitals after', maxAttempts, 'attempts');
            window.postMessage({
              type: 'NAUKRI_DATA_ERROR',
              error: 'Failed to find jsUserId or jsUserName on page'
            }, '*');
            clearInterval(interval);
          }
        }, 250);
      }
    }
  });
})();
