/** @type {import('jest').Config} */
export default {
    rootDir: ".",
    // Keep the transform cache inside the repository. /tmp may be a small
    // tmpfs with per-user quota limits in dev/CI containers, which makes
    // Jest fail with "UNKNOWN: unknown error, write" during pre-commit.
    cacheDirectory: "<rootDir>/node_modules/.cache/jest",
    testEnvironment: "node",
    extensionsToTreatAsEsm: [".ts"],
    transform: {
        "^.+\\.ts$": [
            "@swc/jest",
            {
                jsc: {
                    parser: {
                        syntax: "typescript"
                    },
                    target: "es2020"
                }
            }
        ]
    },
    moduleDirectories: ["node_modules"],
    moduleNameMapper: {
        "^(\\.{1,2}/.*)\\.js$": "$1",
        "^downloadjs$": "<rootDir>/test/exporter/mocks/downloadjs.js",
        "^mathlive$": "<rootDir>/test/exporter/mocks/mathlive.js",
        "^mathml2omml$": "<rootDir>/test/exporter/mocks/mathml2omml.js",
                "^paginate-for-print$": "<rootDir>/test/exporter/mocks/paginate-for-print.js",
        "^pages-to-pdf$": "<rootDir>/test/exporter/mocks/pages-to-pdf.js",
        "^pretty$": "<rootDir>/test/exporter/mocks/pretty.js",
        "^bibliojson$": "<rootDir>/test/exporter/mocks/bibliojson.js",
        "^mathml-to-latex$": "<rootDir>/test/importer/mocks/mathml-to-latex.js",
        "^@fiduswriter/document/citations/format$": "<rootDir>/test/exporter/mocks/citations-format.js",
        "^@fiduswriter/document/mathlive/opf_includes$": "<rootDir>/test/exporter/mocks/empty-module.js",
        "^fwtoolkit/file/zip$": "<rootDir>/test/exporter/mocks/zip.js",
        "^fwtoolkit$": "<rootDir>/test/exporter/mocks/common.js",
        "^fwtoolkit/.*": "<rootDir>/test/exporter/mocks/common.js"
    },
    testMatch: ["<rootDir>/test/**/*.test.{js,ts}"],
    setupFiles: ["<rootDir>/test/setup.js"],
    moduleFileExtensions: ["ts", "js", "mjs", "json"]
}
