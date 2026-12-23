/*
 * Copyright 2019 Google LLC; modifications Copyright 2026 ArvtekEarn contributors.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *    https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * mailchimp-firebase-sync-kit: the "Manage Marketing with Mailchimp" Firebase Extension
 * (mailchimp/mailchimp-firebase-sync 0.5.4) as a function kit. Kit changes are marked "Kit change".
 */
const crypto = require("crypto");
const assert = require("assert");
const _ = require("lodash");
// Kit change: firebase-functions 7 keeps the 1st-gen API under /v1 (auth onCreate/onDelete have no 2nd-gen trigger).
const functions = require("firebase-functions/v1");
const logger = require("firebase-functions/logger");
const { getApps, initializeApp } = require("firebase-admin/app");
const { Timestamp } = require("firebase-admin/firestore");
// Kit change: a small fetch client instead of @mailchimp/mailchimp_marketing (unmaintained since 2022).
const mailchimp = require("./mailchimp");
const jmespath = require("jmespath");
const validation = require("./validation");

let config = require("./config");
const logs = require("./logs");
const { nestUnderExtensionNames } = require("./extensionNames");

const CONFIG_PARAMS = Object.freeze({
  mailchimpMemberTags: validation.validateTagConfig,
  mailchimpMergeField: validation.validateMergeFieldsConfig,
  mailchimpMemberEvents: validation.validateEventsConfig,
});

if (!getApps().length) initializeApp();
logs.init(config);

function processConfig(configInput) {
  // extension.yaml receives serialized JSON inputs representing configuration settings
  //  for merge fields, tags, and custom events. the following code deserialized the JSON
  //  inputs and builds a configuration object with each custom setting path
  //  (tags, merge fields, custom events) at the root.
  config = Object.entries(configInput).reduce((acc, [key, value]) => {
    const logError = (message) => {
      logger.log(message, key, value);
      return acc;
    };
    if (configInput[key] && Object.keys(CONFIG_PARAMS).includes(key)) {
      const parsedConfig = JSON.parse(configInput[key]);
      if (!configInput[`${key}WatchPath`]) {
        // Firebase functions must listen to a document path
        // As such, a specific id (users/marie) or wildcard path (users/{userId}) must be specified
        // https://firebase.google.com/docs/firestore/extend-with-functions#wildcards-parameters
        return logError(`${key}WatchPath config property is undefined. Please ensure a proper watch path param has been provided.`);
      }
      if (configInput[`${key}WatchPath`] === "N/A") {
        // The Firebase platform requires a watch path to be provided conforming to a
        //  regular expression string/string. However, given this Mailchimp extension
        //  represents a suite of features, it's possible a user will not utilize all of them
        // As such, when a watch path of "N/A" is provided as input, it serves as an indicator
        //  to skip this feature and treat the function as NO-OP.
        return logError(`${key}WatchPath property is N/A. Setting ${configInput[key]} cloud function as NO-OP.`);
      }

      if (_.isEmpty(parsedConfig)) {
        return logError(`${key} configuration not provided.`);
      }

      const validator = CONFIG_PARAMS[key];
      const validationResult = validator(parsedConfig);
      if (!validationResult.valid) {
        return logError(`${key} syntax is invalid: \n${validationResult.errors.map((e) => e.message).join(",\n")}`);
      }

      // persist the deserialized JSON
      acc[key] = parsedConfig;
    } else {
      // persist the string value as-is (location, oAuth Token, AudienceId, Contact Status, etc.)
      acc[key] = value;
    }
    return acc;
  }, {});
}

/**
 * Kit change: the Mailchimp client is configured from MAILCHIMP_API_KEY, which can come from the codebase .env
 * (what `firebase ext:export` writes for this extension) or from Secret Manager. Secrets are not visible while the
 * Firebase CLI analyses the code before a deploy, so the client is (re)configured on first use as well.
 */
function configureMailchimp(apiKey) {
  if (!apiKey) throw new Error("MAILCHIMP_API_KEY is not set");
  const apiKeyParts = apiKey.split("-");
  if (apiKeyParts.length === 2) {
    const server = apiKeyParts.pop();
    mailchimp.setConfig({ apiKey, server, baseUrl: process.env.MAILCHIMP_API_BASE_URL });
  } else {
    throw new Error("Unable to set Mailchimp configuration");
  }
}

function ensureMailchimp() {
  if (mailchimp.isConfigured()) return true;
  try {
    configureMailchimp(config.mailchimpOAuthToken || process.env.MAILCHIMP_API_KEY);
    return true;
  } catch (err) {
    logs.initError(err);
    return false;
  }
}

try {
  // Configure mailchimp api client
  // The datacenter id is appended to the API key in the form key-dc;
  // if your API key is 0123456789abcdef0123456789abcde-us6, then the data center subdomain is us6
  // See https://mailchimp.com/developer/marketing/guides/quick-start/
  // See https://github.com/mailchimp/mailchimp-marketing-node/
  // See https://mailchimp.com/developer/marketing/guides/access-user-data-oauth-2/
  processConfig(config);
  if (config.mailchimpOAuthToken) configureMailchimp(config.mailchimpOAuthToken);
} catch (err) {
  logs.initError(err);
}

/**
 * MD5 hashes the email address, for use as the mailchimp identifier
 * @param {string} email
 * @returns {string} The MD5 Hash
 */
function subscriberHasher(email) { return crypto.createHash("md5").update(email.toLowerCase()).digest("hex"); }

/**
 * Extracts the subscriber email from a document, based on a string path.
 *  Uses lodash's "get" function.
 * @param {any} prevDoc
 * @param {any} newDoc
 * @param {string} emailPath
 * @returns {string} the subscribers email
 */
function getSubscriberEmail(prevDoc, newDoc, emailPath) {
  return _.get(prevDoc, emailPath, false) || _.get(newDoc, emailPath);
}

/**
 * Uses JMESPath to retrieve a value from a document.
 * @param {any} doc
 * @param {string | { documentPath: string }} documentPathOrConfig
 * @param {string} defaultValue
 * @returns
 */
function resolveValueFromDocumentPath(doc, documentPathOrConfig, defaultValue = undefined) {
  const documentSelector = _.isObject(documentPathOrConfig)
    ? documentPathOrConfig.documentPath : documentPathOrConfig;
  return jmespath.search(doc, documentSelector) ?? defaultValue;
}

/**
 * Determines a period to wait, based on an exponential backoff function.
 * @param {number} attempt
 * @returns {Promise<void>}
 */
async function wait(attempt) {
  const random = Math.random() + 1;
  const factor = 2;
  const minTimeout = 500;
  const maxTimeout = 2000;
  const time = Math.min(random * minTimeout * factor ** attempt, maxTimeout);
  // eslint-disable-next-line no-promise-executor-return
  return new Promise((resolve) => setTimeout(resolve, time));
}

/**
 * Converts a Firestore Timestamp type to YYYY-MM-DD format
 * @param {import('firebase-admin').firestore.Timestamp} timestamp
 * @returns {string} The date in string format.
 */
function convertTimestampToMailchimpDate(timestamp) {
  assert(timestamp instanceof Timestamp, `Value ${timestamp} is not a Timestamp`);
  const timestampDate = timestamp.toDate();
  const padNumber = (number) => _.padStart(number, 2, "0");
  return `${timestampDate.getUTCFullYear()}-${padNumber(timestampDate.getUTCMonth() + 1)}-${padNumber(timestampDate.getUTCDate())}`;
}

/**
 * Attempts the provided function
 * @template T
 * @param {() => Promise<T>} fn The function to try with retries
 * @param {(err: any) => boolean} errorFilter Return true to retry this error (optional).
 *  Default is to retry all errors.
 * @returns {Promise<T>} The response of the function or the first error thrown.
 */
async function retry(fn, errorFilter) {
  let attempt = 0; let
    firstError = null;
  const retries = Math.max(0, parseInt(config.mailchimpRetryAttempts || "0", 10));
  do {
    try {
      // eslint-disable-next-line no-await-in-loop
      const result = await fn();
      if (attempt !== 0) {
        logs.subsequentAttemptRecovered(attempt, retries);
      }
      return result;
    } catch (err) {
      if (errorFilter && !errorFilter(err)) {
        throw err;
      }

      if (!firstError) firstError = err;
      logs.attemptFailed(attempt, retries);
      attempt += 1;
      if (attempt <= retries) {
        // eslint-disable-next-line no-await-in-loop
        await wait(attempt);
      }
    }
  } while (attempt <= retries);

  throw firstError;
}

function errorFilterFor404(err) {
  return err?.status === 404;
}

// Kit change: region and trigger paths as the extension's extension.yaml declared them.
// The extension's LOCATION param picks the region (newer installs: FUNCTION_DEFAULT_REGION from `ext:export`).
const region = process.env.LOCATION || process.env.FUNCTION_DEFAULT_REGION || "us-central1";
// MAILCHIMP_API_KEY: kept in the .env (what `ext:export` writes for this plain-text param) or in Secret Manager.
// The CLI refuses a name that is both, so the secret is bound only when the .env does not set it.
const SECRET_NAMES = process.env.MAILCHIMP_API_KEY ? [] : ["MAILCHIMP_API_KEY"];
const fns = functions.region(region).runWith(SECRET_NAMES.length ? { secrets: SECRET_NAMES } : {});
// extension.yaml: `.../documents/${param:..._WATCH_PATH}/{documentId}`; `_unused_` (the default) when a feature is off.
function watchDocument(watchPath) {
  const path = !watchPath || watchPath === "N/A" ? "_unused_" : String(watchPath).replace(/^\/+|\/+$/g, "");
  return `${path}/{documentId}`;
}

exports.addUserToList = fns.auth.user().onCreate(
  async (user) => {
    logs.start();

    if (!ensureMailchimp()) {
      logs.mailchimpNotInitialized();
      return;
    }

    const { email, uid } = user;
    if (!email) {
      logs.userNoEmail();
      return;
    }

    try {
      logs.userAdding(uid, config.mailchimpAudienceId);
      // this call is not retried, as a 404 here indicates
      //  the audience ID is incorrect which will not change.
      const results = await mailchimp.lists.addListMember(config.mailchimpAudienceId, {
        email_address: email,
        status: config.mailchimpContactStatus,
      });

      logs.userAdded(
        uid,
        config.mailchimpAudienceId,
        results.id,
        config.mailchimpContactStatus,
      );
      logs.complete();
    } catch (err) {
      if (err.title === "Member Exists") {
        logs.userAlreadyInAudience();
      } else {
        logs.errorAddUser(err);
      }
    }
  },
);

exports.removeUserFromList = fns.auth.user().onDelete(
  async (user) => {
    logs.start();

    if (!ensureMailchimp()) {
      logs.mailchimpNotInitialized();
      return;
    }

    const { email, uid } = user;
    if (!email) {
      logs.userNoEmail();
      return;
    }

    try {
      const hashed = subscriberHasher(email);

      logs.userRemoving(uid, hashed, config.mailchimpAudienceId);
      await retry(() => mailchimp.lists.deleteListMember(
        config.mailchimpAudienceId,
        hashed,
      ), errorFilterFor404);
      logs.userRemoved(uid, hashed, config.mailchimpAudienceId);
      logs.complete();
    } catch (err) {
      if (err.title === "Method Not Allowed") {
        logs.userNotInAudience();
      } else {
        logs.errorRemoveUser(err);
      }
    }
  },
);

exports.memberTagsHandler = fns.firestore.document(watchDocument(config.mailchimpMemberTagsWatchPath))
  .onWrite(async (event) => {
    // If an empty JSON configuration was provided then consider function as NO-OP
    if (_.isEmpty(config.mailchimpMemberTags)) return;

    try {
      // Get the configuration settings for mailchimp tags as is defined in extension.yml
      const tagsConfig = config.mailchimpMemberTags;

      // Validate proper configuration settings were provided
      if (!ensureMailchimp()) {
        logs.mailchimpNotInitialized();
        return;
      }
      if (!tagsConfig.memberTags) {
        logger.log(`A property named 'memberTags' is required`);
        return;
      }
      if (!Array.isArray(tagsConfig.memberTags)) {
        logger.log("\"memberTags\" must be an array");
        return;
      }

      // Get snapshot of document before & after write event
      const prevDoc = event && event.before && event.before.data();
      const newDoc = event && event.after && event.after.data();

      // Retrieves subscriber tags before/after write event
      const getTagsFromEventSnapshot = (snapshot) => tagsConfig
        .memberTags
        .reduce((acc, tagConfig) => {
          const tags = resolveValueFromDocumentPath(snapshot, tagConfig);
          if (Array.isArray(tags) && tags && tags.length) {
            return [...acc, ...tags];
          } if (tags) {
            return acc.concat(tags);
          }
          return acc;
        }, []);

      // Determine all the tags prior to write event
      const prevTags = prevDoc ? getTagsFromEventSnapshot(prevDoc) : [];
      // Determine all the tags after write event
      const newTags = newDoc ? getTagsFromEventSnapshot(newDoc) : [];

      // Compute the delta between existing/new tags
      const tagsToRemove = prevTags.filter((tag) => !newTags.includes(tag)).map((tag) => ({ name: tag, status: "inactive" }));
      const tagsToAdd = newTags.filter((tag) => !prevTags.includes(tag)).map((tag) => ({ name: tag, status: "active" }));
      const tags = [...tagsToRemove, ...tagsToAdd];

      // Compute the mailchimp subscriber email hash
      const subscriberHash = subscriberHasher(
        getSubscriberEmail(prevDoc, newDoc, tagsConfig.subscriberEmail),
      );

      // Invoke mailchimp API with updated tags
      if (tags && tags.length) {
        await retry(() => mailchimp.lists.updateListMemberTags(
          config.mailchimpAudienceId,
          subscriberHash,
          { tags },
        ), errorFilterFor404);
      }
    } catch (e) {
      logger.log(e);
    }
  });

exports.mergeFieldsHandler = fns.firestore.document(watchDocument(config.mailchimpMergeFieldWatchPath))
  .onWrite(async (event) => {
    // If an empty JSON configuration was provided then consider function as NO-OP
    if (_.isEmpty(config.mailchimpMergeField)) return;

    try {
      // Get the configuration settings for mailchimp merge fields as is defined in extension.yml
      const mergeFieldsConfig = config.mailchimpMergeField;

      // Validate proper configuration settings were provided
      if (!ensureMailchimp()) {
        logs.mailchimpNotInitialized();
        return;
      }
      if (!mergeFieldsConfig.mergeFields || _.isEmpty(mergeFieldsConfig.mergeFields)) {
        logger.log(`A property named 'mergeFields' is required`);
        return;
      }
      if (!_.isObject(mergeFieldsConfig.mergeFields)) {
        logger.log("Merge Fields config must be an object");
        return;
      }

      // Get snapshot of document before & after write event
      const prevDoc = event && event.before && event.before.data();
      const newDoc = event && event.after && event.after.data();

      // Determine all the merge prior to write event
      const mergeFieldsToUpdate = Object.entries(mergeFieldsConfig.mergeFields)
        .reduce((acc, [documentPath, mergeFieldConfig]) => {
          const mergeFieldName = _.isObject(mergeFieldConfig)
            ? mergeFieldConfig.mailchimpFieldName : mergeFieldConfig;

          const prevMergeFieldValue = jmespath.search(prevDoc, documentPath);
          // lookup the same field value in new snapshot
          const newMergeFieldValue = jmespath.search(newDoc, documentPath) ?? "";

          // if delta exists or the field should always be sent, then update accumulator collection
          if (prevMergeFieldValue !== newMergeFieldValue || (_.isObject(mergeFieldConfig) && mergeFieldConfig.when && mergeFieldConfig.when === "always")) {
            const conversionToApply = _.isObject(mergeFieldConfig) && mergeFieldConfig.typeConversion ? mergeFieldConfig.typeConversion : "none";
            let finalValue = newMergeFieldValue;
            switch (conversionToApply) {
              case "timestampToDate":
                finalValue = convertTimestampToMailchimpDate(newMergeFieldValue);
                break;
              case "stringToNumber":
                finalValue = Number(newMergeFieldValue);
                assert(!isNaN(finalValue), `${newMergeFieldValue} could not be converted to a number.`);
                break;
              default:
                break;
            }
            _.set(acc, mergeFieldName, finalValue);
          }
          return acc;
        }, {});

      // Compute the mailchimp subscriber email hash
      const subscriberHash = subscriberHasher(
        getSubscriberEmail(prevDoc, newDoc, mergeFieldsConfig.subscriberEmail),
      );

      const params = {
        status_if_new: config.mailchimpContactStatus,
        email_address: _.get(newDoc, mergeFieldsConfig.subscriberEmail),
      };

      if (!_.isEmpty(mergeFieldsToUpdate)) {
        params.merge_fields = mergeFieldsToUpdate;
      }

      // sync status if opted in
      if (_.isObject(mergeFieldsConfig.statusField)) {
        const { documentPath, statusFormat } = mergeFieldsConfig.statusField;
        let prevStatusValue = jmespath.search(prevDoc, documentPath) ?? "";
        // lookup the same field value in new snapshot
        let newStatusValue = jmespath.search(newDoc, documentPath) ?? "";

        if (statusFormat && statusFormat === "boolean"
        ) {
          prevStatusValue = prevStatusValue ? "subscribed" : "unsubscribed";
          newStatusValue = newStatusValue ? "subscribed" : "unsubscribed";
        }

        if (prevStatusValue !== newStatusValue) {
          params.status = newStatusValue;
          params.status_if_new = newStatusValue;
        }
      }

      // Invoke mailchimp API with updated data
      if (params.merge_fields || params.status) {
        await retry(() => mailchimp.lists.setListMember(
          config.mailchimpAudienceId,
          subscriberHash,
          params,
        ), errorFilterFor404);
      }
    } catch (e) {
      logger.log(e);
    }
  });

exports.memberEventsHandler = fns.firestore.document(watchDocument(config.mailchimpMemberEventsWatchPath))
  .onWrite(async (event) => {
    // If an empty JSON configuration was provided then consider function as NO-OP
    if (_.isEmpty(config.mailchimpMemberEvents)) return;

    try {
      // Get the configuration settings for mailchimp custom events as is defined in extension.yml
      const eventsConfig = config.mailchimpMemberEvents;

      // Validate proper configuration settings were provided
      if (!ensureMailchimp()) {
        logs.mailchimpNotInitialized();
        return;
      }
      if (!eventsConfig.memberEvents) {
        logger.log(`A property named 'memberEvents' is required`);
        return;
      }
      if (!Array.isArray(eventsConfig.memberEvents)) {
        logger.log(`'memberEvents' property must be an array`);
        return;
      }

      // Get snapshot of document before & after write event
      const prevDoc = event && event.before && event.before.data();
      const newDoc = event && event.after && event.after.data();

      // Retrieves subscriber tags before/after write event
      const getMemberEventsFromSnapshot = (snapshot) => eventsConfig
        .memberEvents
        .reduce((acc, memberEventConfiguration) => {
          const events = resolveValueFromDocumentPath(snapshot, memberEventConfiguration);
          if (Array.isArray(events) && events && events.length) {
            return [...acc, ...events];
          }
          if (events) {
            return acc.concat(events);
          }
          return acc;
        }, []);

      // Get all member events prior to write event
      const prevEvents = prevDoc ? getMemberEventsFromSnapshot(prevDoc) : [];
      // Get all member events after write event
      const newEvents = newDoc ? getMemberEventsFromSnapshot(newDoc) : [];
      // Find the intersection of both collections
      const memberEvents = newEvents.filter((e) => !prevEvents.includes(e));

      // Compute the mailchimp subscriber email hash
      const subscriberHash = subscriberHasher(
        getSubscriberEmail(prevDoc, newDoc, eventsConfig.subscriberEmail),
      );

      // Invoke mailchimp API with new events
      if (memberEvents && memberEvents.length) {
        const requests = memberEvents.reduce((acc, name) => {
          acc.push(
            retry(() => mailchimp.lists.createListMemberEvent(
              config.mailchimpAudienceId,
              subscriberHash,
              { name },
            ), errorFilterFor404),
          );
          return acc;
        }, []);
        await Promise.all(requests);
      }
    } catch (e) {
      logger.log(e);
    }
  });

exports.processConfig = processConfig;
// Kit change: exported for tests; not deployed (Firebase deploys only CloudFunction exports).
Object.defineProperty(exports, "__kit", { enumerable: false, value: { watchDocument, SECRET_NAMES, region } });

// Kit addition (0.2.0): the same functions under the extension's names, for the codebase's index.js:
//   module.exports = require("mailchimp-firebase-sync-kit").withExtensionNames("mailchimp-firebase-sync");
// Not deployed itself (Firebase deploys only exports that carry an __endpoint).
exports.withExtensionNames = (instanceId) => nestUnderExtensionNames(exports, instanceId);
