const path = require('path');
const CopyPlugin = require('copy-webpack-plugin');
const WebpackObfuscator = require('webpack-obfuscator');

module.exports = {
    mode: 'production',
    entry: {
        background: './background.js',
        dashboard: './dashboard-entry.js',
        naukri_content: './naukri_content.js',
        linkedin_content: './linkedin_content.js',
        naukri_inject: './naukri_inject.js'
    },
    output: {
        path: path.resolve(__dirname, 'dist'),
        filename: '[name].js',
        clean: true
    },
    module: {
        rules: [
            {
                test: /\.js$/,
                exclude: /node_modules/,
                enforce: 'post',
                use: {
                    loader: WebpackObfuscator.loader,
                    options: {
                        rotateStringArray: true,
                        stringArray: true,
                        stringArrayThreshold: 0.75,
                        compact: true,
                        controlFlowFlattening: true,
                        controlFlowFlatteningThreshold: 0.75,
                        deadCodeInjection: true,
                        deadCodeInjectionThreshold: 0.4,
                        debugProtection: false,
                        disableConsoleOutput: false,
                        identifierNamesGenerator: 'hexadecimal',
                        log: false,
                        renameGlobals: false,
                        selfDefending: true,
                        splitStrings: true,
                        splitStringsChunkLength: 10,
                        stringArrayEncoding: ['base64'],
                        target: 'browser-no-eval',
                        transformObjectKeys: true,
                        unicodeEscapeSequence: false
                    }
                }
            }
        ]
    },
    plugins: [
        new CopyPlugin({
            patterns: [
                { from: 'manifest.json', to: 'manifest.json' },
                { from: 'dashboard.html', to: 'dashboard.html' },
                { from: 'dashboard.css', to: 'dashboard.css' },
                { from: 'icons', to: 'icons' },
                { from: 'lib', to: 'lib' }
            ],
        }),
    ],
    optimization: {
        minimize: false // Let obfuscator handle minification/compaction
    }
};
