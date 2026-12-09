module.exports = {
  rootDir: __dirname,
  testEnvironment: "node",
  transform: { "^.+\\.js$": ["babel-jest", { plugins: ["@babel/plugin-transform-modules-commonjs"] }] },
  transformIgnorePatterns: ["/node_modules/(?!jose/)"],
  testMatch: ["<rootDir>/**/*.itest.js"],
  testTimeout: 30000,
  maxWorkers: 1,
};
