/*
 * Copyright 2026 ArvtekEarn contributors. Licensed under the Apache License, Version 2.0 (see LICENSE).
 *
 * Kit addition (0.2.0): deploys the kit's functions under the names the extension gave them
 * (ext-<instance id>-<function>), without the `prefix` key of firebase.json, which firebase-tools 16 rejects.
 * The Firebase SDK joins nested export groups with "-"
 * (https://firebase.google.com/docs/functions/organize-functions), so
 *   { ext: { mailchimp: { firebase: { sync: { addUserToList } } } } } is deployed as ext-mailchimp-firebase-sync-addUserToList.
 * Works the same on firebase-tools 15 and 16.
 */
const DEFAULT_INSTANCE_ID = "mailchimp-firebase-sync";
// Extension instance ids: lowercase letters, digits and dashes, from a letter to a letter or digit.
const INSTANCE_ID_RE = /^[a-z][a-z0-9-]*[a-z0-9]$/;

function nestUnderExtensionNames(functions, instanceId = DEFAULT_INSTANCE_ID) {
  if (typeof instanceId !== "string" || !INSTANCE_ID_RE.test(instanceId)) {
    throw new Error(
      `"${instanceId}" is not an extension instance id (see \`firebase ext:list\`), e.g. ${DEFAULT_INSTANCE_ID}.`,
    );
  }
  // Only the deployable functions: the SDK marks them with __endpoint.
  const deployable = Object.fromEntries(
    Object.entries(functions).filter(([, fn]) => typeof fn === "function" && fn.__endpoint),
  );
  return `ext-${instanceId}`.split("-").reduceRight((inner, part) => ({ [part]: inner }), deployable);
}

module.exports = { nestUnderExtensionNames };
