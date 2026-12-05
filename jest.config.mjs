
export default {
  rootDir: process.cwd(),
  verbose: true,
  testMatch: [
    "<rootDir>/src/__tests__/*.spec.(ts|js|tsx)"
  ],
  modulePathIgnorePatterns: [
    ".*\\.layers.*",
    "<rootDir>\\/lib\\/.*"

  ],
  moduleDirectories: ["node_modules"],
  moduleFileExtensions: ["ts", "tsx", "js"],
  // The sources import each other by the `.js` name of their compiled output.
  // Jest runs the `.ts` sources, so the extension is dropped and resolved
  // again from `moduleFileExtensions`.
  moduleNameMapper: {
    "^(\\.{1,2}/.*)\\.js$": "$1"
  },
  coverageReporters: ["html"],
  // tsconfig.json only references the two build projects, so ts-jest is
  // pointed at the CommonJS one for its compiler options.
  globals: {
    "ts-jest": {
      tsconfig: "tsconfig.cjs.json"
    }
  },
  transform: {
    "\\.tsx?$": "ts-jest"
    // SWC decorator metadata missing, needs debugging - another time
    //"\\.tsx?$": ["@swc/jest"]
  }
}
