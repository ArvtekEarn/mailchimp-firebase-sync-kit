const { nestUnderExtensionNames } = require("../src/extensionNames");

const fn = () => Object.assign(() => {}, { __endpoint: {} });
const kit = { a: fn(), helper: () => {}, value: 1 };

test("nests the deployable functions, and only them, under ext-<instance id>", () => {
  expect(nestUnderExtensionNames(kit, "sms-alerts-2")).toEqual({ ext: { sms: { alerts: { 2: { a: kit.a } } } } });
});
test("default instance id is the extension's", () => {
  expect(nestUnderExtensionNames(kit)).toEqual(nestUnderExtensionNames(kit, "mailchimp-firebase-sync"));
});
test.each(["", "My-App", "ext_x", "-a", "a-", "a.b", "1a"])("refuses %j, which is no extension instance id", (id) => {
  expect(() => nestUnderExtensionNames(kit, id)).toThrow(/not an extension instance id/);
});
