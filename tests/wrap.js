// Replaces firebase-functions-test's wrap() (its peer range stops at firebase-admin 13): a 1st-gen
// CloudFunction exposes run(data, context), which is what wrap() called.
module.exports = {
  wrap: (fn) => (data, context = {}) => fn.run(data, context),
  cleanup: () => {},
};
