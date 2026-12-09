jest.mock("../src/mailchimp");

const testEnv = require("./wrap");
const mailchimp = require("../src/mailchimp");
const { defaultConfig } = require("./utils");


// configure config mocks (so we can inject config and try different scenarios)
jest.doMock("../src/config", () => defaultConfig);

const api = require("../src/index");

describe("addUserToList", () => {
  const configureApi = (config) => {
    api.processConfig(config);
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mailchimp.lists.addListMember = jest.fn();
  });

  afterAll(() => {
    testEnv.cleanup();
  });

  it("should make no calls when email is not set", async () => {
    configureApi(defaultConfig);
    const wrapped = testEnv.wrap(api.addUserToList);

    const result = await wrapped({});

    expect(result).toBe(undefined);
    expect(mailchimp.lists.addListMember).toHaveBeenCalledTimes(0);
  });

  it("should post user when email is given", async () => {
    configureApi(defaultConfig);
    const wrapped = testEnv.wrap(api.addUserToList);

    const testUser = {
      uid: "122",
      email: "test@example.com",
    };

    mailchimp.lists.addListMember.mockReturnValue({
      id: "createdUserId",
    });

    const result = await wrapped(testUser);

    expect(result).toBe(undefined);
    expect(mailchimp.lists.addListMember).toHaveBeenCalledTimes(1);
    expect(mailchimp.lists.addListMember).toHaveBeenCalledWith(
      "mailchimpAudienceId",
      {
        email_address: "test@example.com",
        status: "mailchimpContactStatus",
      },
    );
  });
});
