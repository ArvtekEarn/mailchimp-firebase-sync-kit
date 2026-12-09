// Kit changes: region, trigger paths, secret binding, config defaults, masked API key in logs, "Member Exists".
const ENV_KEYS = Object.keys(process.env);

function loadKit(env) {
  jest.resetModules();
  for (const k of Object.keys(process.env)) if (!ENV_KEYS.includes(k)) delete process.env[k];
  for (const k of ["LOCATION", "FUNCTION_DEFAULT_REGION", "MAILCHIMP_API_KEY"]) delete process.env[k];
  Object.assign(process.env, { GCLOUD_PROJECT: "demo-kit" }, env);
  const logger = require("firebase-functions/logger");
  const spies = {
    log: jest.spyOn(logger, "log").mockImplementation(() => {}),
    error: jest.spyOn(logger, "error").mockImplementation(() => {}),
  };
  const kit = require("../src/index");
  return { kit, spies, mailchimp: require("../src/mailchimp") };
}

const endpoint = (fn) => fn.__endpoint;

afterEach(() => jest.restoreAllMocks());

describe("deploy manifest (what the Firebase CLI reads)", () => {
  test("defaults: us-central1, all five functions, feature triggers on _unused_/{documentId}", () => {
    const { kit } = loadKit({ MAILCHIMP_AUDIENCE_ID: "aud" });
    const names = Object.keys(kit).filter((k) => kit[k] && kit[k].__endpoint);
    expect(names.sort()).toEqual(["addUserToList", "memberEventsHandler", "memberTagsHandler", "mergeFieldsHandler", "removeUserFromList"]);
    expect(endpoint(kit.addUserToList).region).toEqual(["us-central1"]);
    expect(endpoint(kit.addUserToList).eventTrigger.eventType).toBe("providers/firebase.auth/eventTypes/user.create");
    expect(endpoint(kit.removeUserFromList).eventTrigger.eventType).toBe("providers/firebase.auth/eventTypes/user.delete");
    expect(endpoint(kit.memberTagsHandler).eventTrigger.eventFilters.resource)
      .toMatch(/\/documents\/_unused_\/\{documentId\}$/);
  });

  test("LOCATION and watch paths from the .env, with /{documentId} appended as extension.yaml did", () => {
    const { kit } = loadKit({
      LOCATION: "europe-west1",
      MAILCHIMP_MEMBER_TAGS_WATCH_PATH: "registrations",
      MAILCHIMP_MERGE_FIELDS_WATCH_PATH: "users/{uid}/profile",
      MAILCHIMP_MEMBER_EVENTS_WATCH_PATH: "/events/",
    });
    for (const fn of ["addUserToList", "memberTagsHandler", "mergeFieldsHandler"]) {
      expect(endpoint(kit[fn]).region).toEqual(["europe-west1"]);
    }
    expect(endpoint(kit.memberTagsHandler).eventTrigger.eventFilters.resource).toMatch(/\/documents\/registrations\/\{documentId\}$/);
    expect(endpoint(kit.mergeFieldsHandler).eventTrigger.eventFilters.resource).toMatch(/\/documents\/users\/\{uid\}\/profile\/\{documentId\}$/);
    expect(endpoint(kit.memberEventsHandler).eventTrigger.eventFilters.resource).toMatch(/\/documents\/events\/\{documentId\}$/);
  });

  test("FUNCTION_DEFAULT_REGION (newer ext:export) is used when LOCATION is absent", () => {
    const { kit } = loadKit({ FUNCTION_DEFAULT_REGION: "asia-northeast1" });
    expect(endpoint(kit.memberEventsHandler).region).toEqual(["asia-northeast1"]);
  });

  test("N/A watch path (the extension's 'feature off' marker) becomes _unused_", () => {
    const { kit } = loadKit({ MAILCHIMP_MEMBER_TAGS_WATCH_PATH: "N/A" });
    expect(endpoint(kit.memberTagsHandler).eventTrigger.eventFilters.resource).toMatch(/\/documents\/_unused_\/\{documentId\}$/);
  });

  test("API key in .env (ext:export output): no secret binding, the CLI would reject a name in both", () => {
    const { kit } = loadKit({ MAILCHIMP_API_KEY: "abc-us9" });
    expect(endpoint(kit.addUserToList).secretEnvironmentVariables).toBeUndefined();
  });

  test("API key not in .env: bound from Secret Manager on every function", () => {
    const { kit } = loadKit({});
    for (const fn of ["addUserToList", "removeUserFromList", "memberTagsHandler", "mergeFieldsHandler", "memberEventsHandler"]) {
      expect(endpoint(kit[fn]).secretEnvironmentVariables).toEqual([{ key: "MAILCHIMP_API_KEY" }]);
    }
  });
});

describe("runtime", () => {
  test("config defaults are the extension's (subscribed, 2 retries, {} configs)", () => {
    loadKit({});
    const config = require("../src/config");
    expect(config.mailchimpContactStatus).toBe("subscribed");
    expect(config.mailchimpRetryAttempts).toBe("2");
    expect(config.mailchimpMemberTags).toBe("{}");
    expect(config.mailchimpMergeFieldWatchPath).toBe("_unused_");
  });

  test("the API key is masked in the init log (the extension logged it in clear)", () => {
    const { spies } = loadKit({ MAILCHIMP_API_KEY: "0123456789abcdef-us9" });
    const logged = JSON.stringify(spies.log.mock.calls);
    expect(logged).not.toContain("0123456789abcdef");
    expect(logged).toContain("***-us9");
  });

  test("secret only at runtime: the client is configured on first use", async () => {
    const { kit, mailchimp } = loadKit({ MAILCHIMP_AUDIENCE_ID: "aud" });
    expect(mailchimp.isConfigured()).toBe(false);
    process.env.MAILCHIMP_API_KEY = "late-us5";
    const add = jest.spyOn(mailchimp.lists, "addListMember").mockResolvedValue({ id: "m1" });
    await kit.addUserToList.run({ uid: "u1", email: "u1@example.com" }, {});
    expect(mailchimp.isConfigured()).toBe(true);
    expect(mailchimp._state.server).toBe("us5");
    expect(add).toHaveBeenCalledWith("aud", { email_address: "u1@example.com", status: "subscribed" });
  });

  test("no API key anywhere: logs an init error and makes no call", async () => {
    const { kit, mailchimp, spies } = loadKit({ MAILCHIMP_AUDIENCE_ID: "aud" });
    const add = jest.spyOn(mailchimp.lists, "addListMember");
    await kit.addUserToList.run({ uid: "u1", email: "u1@example.com" }, {});
    expect(add).not.toHaveBeenCalled();
    expect(JSON.stringify(spies.error.mock.calls)).toContain("not initialized");
  });

  test("'Member Exists' is now recognised (the SDK's error had no title, so the extension logged an error)", async () => {
    const { kit, mailchimp, spies } = loadKit({ MAILCHIMP_API_KEY: "k-us9", MAILCHIMP_AUDIENCE_ID: "aud" });
    jest.spyOn(mailchimp.lists, "addListMember").mockRejectedValue(new mailchimp.MailchimpError(400, { title: "Member Exists" }));
    await kit.addUserToList.run({ uid: "u1", email: "u1@example.com" }, {});
    expect(JSON.stringify(spies.log.mock.calls)).toContain("already in mailchimp audience");
    expect(spies.error).not.toHaveBeenCalledWith("Error when adding user to Mailchimp audience", expect.anything());
  });
});
