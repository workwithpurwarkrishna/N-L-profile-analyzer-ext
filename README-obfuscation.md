# Obfuscation & Build Guide

This project includes a build system to bundle and obfuscate the source code for the Chrome Extension. The output is a production-ready `dist` folder that protects the intellectual property of the code.

## Prerequisites

-   **Node.js** and **npm** must be installed on your machine.

## Setup

1.  Open a terminal in the project root directory.
2.  Install the required dependencies:
    ```bash
    npm install
    ```

## Generating the Obfuscated Build

To create the obfuscated extension, run the build script:

```bash
npm run build
```

This command will:
1.  Clean the `dist` directory.
2.  Bundle the JavaScript files using Webpack.
3.  Apply obfuscation (variable renaming, string encryption, control flow flattening, etc.) using `javascript-obfuscator`.
4.  Copy necessary assets (`manifest.json`, `dashboard.html`, `dashboard.css`, `icons/`, `lib/`) to the `dist` folder.

## Loading the Extension in Chrome

1.  Open Google Chrome and navigate to `chrome://extensions`.
2.  Enable **Developer mode** by toggling the switch in the top right corner.
3.  Click the **Load unpacked** button.
4.  Select the **`dist`** folder located inside this project directory.
    *   **Important**: Do NOT load the root directory. Load only the `dist` folder.

## Development Notes

-   **Source Code**: The original, readable source code is in the root directory (`background.js`, `dashboard.js`, etc.).
-   **Production Code**: The `dist` folder contains the obfuscated code which is difficult to reverse-engineer.
-   **Debugging**: Source maps are disabled for the production build to prevent easy de-obfuscation. If you need to debug, you can temporarily enable `devtool: 'inline-source-map'` in `webpack.config.js` and set `debugProtection: false` in the obfuscator options, but remember to revert these changes before distributing.
