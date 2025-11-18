(function interceptNetwork() {
  // Helper function to truncate long strings
  const truncateString = (str, maxLength = 100) => {
    if (!str) return str;
    return str.length > maxLength ? str.substring(0, maxLength) + '...' : str;
  };

  // Helper function to extract filename from response headers
  const extractFilename = (response) => {
    // First, try to get filename from direct 'filename' header
    const directFilename = response.headers.get('filename');
    if (directFilename) {
      console.log('[Inject] Extracted filename from direct filename header:', directFilename);
      return directFilename;
    }

    // Try to get filename from Content-Disposition header
    const contentDisposition = response.headers.get('content-disposition');
    if (contentDisposition) {
      // Look for filename parameter in Content-Disposition header
      const filenameMatch = contentDisposition.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/);
      if (filenameMatch && filenameMatch[1]) {
        // Remove quotes if present
        let filename = filenameMatch[1].replace(/['"]/g, '');
        console.log('[Inject] Extracted filename from Content-Disposition:', filename);
        return filename;
      }
    }

    // Fallback: try to extract from URL
    const url = response.url;
    if (url) {
      const urlParts = url.split('/');
      const lastPart = urlParts[urlParts.length - 1];
      if (lastPart && lastPart.includes('.')) {
        console.log('[Inject] Extracted filename from URL:', lastPart);
        return lastPart;
      }
    }

    // Default filename if nothing found
    const defaultFilename = 'downloaded_file.pdf';
    console.log('[Inject] Using default filename:', defaultFilename);
    return defaultFilename;
  };

  // Helper function to read blob data
  const readBlobData = async (blob) => {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => {
        const base64 = reader.result.split(',')[1];
        resolve(base64);
      };
      reader.readAsDataURL(blob);
    });
  };

  // Helper function to send file data
  function sendFileData(base64String, contentType, filename) {
    console.log('[Inject] Sending file data to content script:', {
      dataLength: base64String.length,
      contentType: contentType,
      filename: filename
    });

    // Create a custom event with the file data
    const event = new CustomEvent('PDF_DATA_RECEIVED', {
      detail: {
        type: 'PDF_DATA',
        base64String,
        contentType: contentType || 'application/pdf',
        filename: filename,
        timestamp: new Date().toISOString()
      }
    });

    // Dispatch the event on the document
    document.dispatchEvent(event);
    console.log('[Inject] File data event dispatched with filename:', filename);
  }

  // Intercept fetch requests
  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    const [resource, config] = args;
    const url = resource instanceof Request ? resource.url : resource;

    // Check if this is a resume download request
    if (url.includes('jsprofile/download/resume')) {
      console.log('[Inject] Intercepted resume download request:', url);
      try {
        const response = await originalFetch.apply(this, args);
        const contentType = response.headers.get('content-type') || 'application/pdf';
        const filename = extractFilename(response);

        console.log('[Inject] Response headers:', {
          contentType,
          contentLength: response.headers.get('content-length'),
          filename: filename
        });

        // --- DOWNLOAD DISABLED ---
        /*
                // Clone the response so we can read it without affecting the original
        const clonedResponse = response.clone();
        const blob = await clonedResponse.blob();
        console.log('[Inject] File blob:', {
          size: blob.size,
          type: blob.type,
          filename: filename
        });

        // Convert blob to base64
        const base64String = await readBlobData(blob);
        console.log('[Inject] Converted to base64, length:', base64String.length);

        // Send the data with filename
        sendFileData(base64String, contentType, filename);
        */

        return response;
      } catch (error) {
        console.error('[Inject] Error intercepting fetch:', error);
        return originalFetch.apply(this, args);
      }
    }
    return originalFetch.apply(this, args);
  };

  // Intercept XMLHttpRequest
  const originalXHROpen = XMLHttpRequest.prototype.open;
  const originalXHRSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url) {
    this._url = url;
    return originalXHROpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function () {
    if (this._url && this._url.includes('jsprofile/download/resume')) {
      console.log('[Inject] Intercepted XHR resume download request:', this._url);
      this.addEventListener('load', async function () {
        const contentType = this.getResponseHeader('content-type') || 'application/pdf';

        // Extract filename for XHR requests - check direct filename header first
        let filename = this.getResponseHeader('filename');

        if (!filename) {
          // Fallback to Content-Disposition header
          const contentDisposition = this.getResponseHeader('content-disposition');
          if (contentDisposition) {
            const filenameMatch = contentDisposition.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/);
            if (filenameMatch && filenameMatch[1]) {
              filename = filenameMatch[1].replace(/['"]/g, '');
            }
          }
        }

        // Use default if still no filename found
        if (!filename) {
          filename = 'downloaded_file.pdf';
        }

        console.log('[Inject] XHR Response headers:', {
          contentType,
          contentLength: this.getResponseHeader('content-length'),
          filename: filename
        });

        // --- DOWNLOAD DISABLED ---
        /*
        const blob = this.response;
        console.log('[Inject] XHR File blob:', {
          size: blob.size,
          type: blob.type,
          filename: filename
        });

        // Convert blob to base64
        const base64String = await readBlobData(blob);
        console.log('[Inject] XHR Converted to base64, length:', base64String.length);
        
        // Send the data with filename
        sendFileData(base64String, contentType, filename);
        */
      });
    }
    return originalXHRSend.apply(this, arguments);
  };

  // Log when the script is loaded
  console.log('[Inject] Resume download interceptor initialized');
})();

// Naukri Profile Vitals Fetcher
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
        type: 'NAUKRI_DATA_RESPONSE', // Use a specific response type
        userId: String(jsUserId), // Convert to string for consistent database storage
        userName: jsUserName,
        url: window.location.href
      }, '*');
      return true;
    }

    console.log('[Inject] Naukri vitals not yet available, jsUserId:', typeof jsUserId, 'jsUserName:', typeof jsUserName);
    return false;
  }

  window.addEventListener('message', function (event) {
    // Listen for a request from the content script
    if (event.data.type === 'GET_NAUKRI_DATA') {
      console.log('[Inject] Received request for page data. Attempting to send.');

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
            // Send error response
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