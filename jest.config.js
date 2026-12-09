module.exports = {
  testEnvironment: "node",
  testMatch: ["<rootDir>/tests/**/*.test.js"],
  // firebase-admin 14 pulls in jose 6 (ESM only): let babel-jest turn it into CommonJS.
  transform: { "^.+\\.js$": ["babel-jest", { plugins: ["@babel/plugin-transform-modules-commonjs"] }] },
  transformIgnorePatterns: ["/node_modules/(?!jose/)"],
};
