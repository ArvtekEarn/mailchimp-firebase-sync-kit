// Jest manual mock of the kit's Mailchimp client (the extension's tests mocked @mailchimp/mailchimp_marketing the same way).
const lists = jest.fn();

lists.addListMember = jest.fn();
lists.createListMemberEvent = jest.fn();
lists.updateListMemberTags = jest.fn();
lists.setListMember = jest.fn();
lists.deleteListMember = jest.fn();
const setConfig = jest.fn();
const isConfigured = jest.fn(() => true);
module.exports = { lists, setConfig, isConfigured };
